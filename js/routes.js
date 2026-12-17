(function(){
  const storage=createRouteSync(items=>{
    routes=items;
    renderSaved();
  },message=>{document.getElementById("routeSyncStatus").textContent=message;});
  let routes=storage.guestRoutes();
  window.connectSavedRoutes=storage.connect;
  let draft={id:null,name:'',description:'',stops:[]};
  let selectedId=null, routesMap=null, routesLayer=null, routeMapVisible=false;
  // Real road route data (automatically follows roads between selected cultural houses)
  let routedKm=null,routedSeconds=null,routeController=null,mapTimer=null;
  const saveStore=async (id,route)=>{
    if(recoveryActive)throw new Error("Leave recovery preview to save routes.");
    const saved=await storage.save(id,route);
    routes=routes.filter(item=>item.id!==id);
    if(saved)routes.unshift(saved);
  };
  const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
  const archiveData=()=>Array.isArray(db)?db:(Array.isArray(window.db)?window.db:[]);
  const byId=id=>{
    const archive=archiveData(),key=String(id);
    return archive.find(x=>String(x.id)===key)||archive.find(x=>x.id==null&&String(x.no)===key);
  };
  const photo=x=>{const p=(x.photos&&x.photos[0])||x._photo;return p?`<img loading="lazy" decoding="async" src="${esc(p)}" alt="">`:'<div class="route-building-ph"></div>'};
  const hav=(a,b)=>{const R=6371,rad=v=>v*Math.PI/180;const dLat=rad(+b.lat-(+a.lat)),dLon=rad(+b.lng-(+a.lng));const A=Math.sin(dLat/2)**2+Math.cos(rad(+a.lat))*Math.cos(rad(+b.lat))*Math.sin(dLon/2)**2;return 2*R*Math.asin(Math.sqrt(A));};
  const routePoints=()=>draft.stops.map(byId).map(buildingPoint).filter(Boolean);
  const missingRoutePoints=()=>draft.stops.filter(id=>!buildingPoint(byId(id)));
  const distance=()=>{const p=routePoints();let d=0;for(let i=1;i<p.length;i++)d+=hav(p[i-1],p[i]);return d;};
  function setRouteStatus(text,type=''){const el=document.getElementById('routeRoutingStatus');if(el){el.className='route-routing-status '+type;el.textContent=text;}}
  async function ensureMap(){
    if(routesMap)return;
    const leaflet=await loadLeaflet();
    if(routesMap||!leaflet)return;
    routesMap=leaflet.map('routesMap',{zoomControl:true}).setView([40.2,44.5],8);
    leaflet.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:18,attribution:'© OpenStreetMap contributors'}).addTo(routesMap);
    routesLayer=leaflet.layerGroup().addTo(routesMap);
  }
  async function drawMap(){
    routeMapVisible=true;
    clearTimeout(mapTimer);
    routeController?.abort();
    const controller=new AbortController();
    routeController=controller;
    await ensureMap();
    if(controller.signal.aborted)return;
    if(!routesLayer){setRouteStatus('The map could not be loaded.','error');return;}
    routesLayer.clearLayers();
    const pts=routePoints();
    const missing=missingRoutePoints();
    if(missing.length){routedKm=null;routedSeconds=null;setRouteStatus(`${missing.length} selected stop${missing.length>1?'s have':' has'} no map coordinates. Add coordinates in Edit Passport or place the building on the main map first.`,'error');renderStats();if(pts.length)routesMap.fitBounds(L.latLngBounds(pts.map(x=>[+x.lat,+x.lng])).pad(.22));return;}
    if(!pts.length){routedKm=null;routedSeconds=null;setRouteStatus('Add at least two cultural houses with map coordinates.');renderStats();return;}
    const directLatLngs=[];
    pts.forEach((x,n)=>{
      const ll=[+x.lat,+x.lng]; directLatLngs.push(ll);
      const icon=L.divIcon({className:'',html:`<div class="route-marker">${String(n+1).padStart(2,'0')}</div>`,iconSize:[30,30],iconAnchor:[15,15]});
      L.marker(ll,{icon}).bindPopup(`<b>${esc(x.name)}</b><br>${esc(x.settlement||'')}`).addTo(routesLayer);
    });
    if(directLatLngs.length===1){
      routesMap.setView(directLatLngs[0],12);
      setRouteStatus('Add one more cultural house with map coordinates.');
      renderStats();
      return;
    }

    // Immediately show a temporary connection, then replace it with the real road route.
    const fallback=L.polyline(directLatLngs,{color:'#777',weight:2,dashArray:'6 6',opacity:.7}).addTo(routesLayer);
    routesMap.fitBounds(L.latLngBounds(directLatLngs).pad(.22));
    routedKm=null; routedSeconds=null; setRouteStatus('Building route along the road network…','loading'); renderStats();

    try{
      const coords=pts.map(x=>`${+x.lng},${+x.lat}`).join(';');
      const endpoints=['https://router.project-osrm.org/route/v1/driving/','https://routing.openstreetmap.de/routed-car/route/v1/driving/'];
      let route=null,lastErr=null;
      for(const base of endpoints){
        try{
          const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(6000)]);
          const res=await fetch(base+coords+'?overview=full&geometries=geojson&steps=false',{signal});
          if(!res.ok)throw new Error('HTTP '+res.status);
          const json=await res.json();
          const candidate=json.routes?.[0];
          if(Array.isArray(candidate?.geometry?.coordinates)&&candidate.geometry.coordinates.length&&Number.isFinite(candidate.distance)&&Number.isFinite(candidate.duration)){route=candidate;break;}
        }catch(error){
          if(controller.signal.aborted)return;
          lastErr=error;
        }
      }
      if(controller.signal.aborted)return;
      if(!route)throw (lastErr||new Error('No route found'));
      if(routesLayer.hasLayer(fallback))routesLayer.removeLayer(fallback);
      const roadLatLngs=route.geometry.coordinates.map(c=>[c[1],c[0]]);
      L.polyline(roadLatLngs,{color:'#171717',weight:4,opacity:.95}).addTo(routesLayer);
      routedKm=route.distance/1000;
      routedSeconds=route.duration;
      setRouteStatus('Road route built successfully. Distance and driving time are calculated automatically.','ok');
      renderStats();
      if(roadLatLngs.length)routesMap.fitBounds(L.latLngBounds(roadLatLngs).pad(.15));
    }catch(err){
      if(controller.signal.aborted)return;
      // If online routing is unavailable, keep the straight-line fallback.
      routedKm=null; routedSeconds=null; setRouteStatus('Road routing service is temporarily unavailable. Only the temporary straight connection is visible; road distance is not being used.','error'); renderStats();
      console.warn('Road routing unavailable:',err);
    }
  }
  function setDraft(r){routedKm=null;routedSeconds=null;draft=r?{id:r.id,name:r.name||'',description:r.description||'',stops:[...(r.stops||[])]}:{id:null,name:'',description:'',stops:[]};selectedId=draft.id||null;renderRoutes();}
  function renderSaved(){const box=document.getElementById('savedRoutes');if(!box)return;document.getElementById('routesCount').textContent=`${routes.length} SAVED ROUTE${routes.length===1?'':'S'}`;document.getElementById('routesCountSmall').textContent=String(routes.length).padStart(2,'0');if(!routes.length){box.innerHTML='<div class="route-empty">No saved routes yet. Create your first architectural journey.</div>';return;}box.innerHTML=routes.map((r,i)=>{const first=(r.stops||[]).map(byId).find(Boolean);const img=first&&((first.photos&&first.photos[0])||first._photo);const meta=`${(r.stops||[]).length} STOPS · ${r.distance||'—'} · ${r.duration||'—'}`;return `<div class="saved-route ${selectedId===r.id?'active':''}" data-open-route="${r.id}">${img?`<img loading="lazy" decoding="async" alt="" class="saved-route-thumb" src="${esc(img)}">`:'<div class="saved-route-thumb"></div>'}<div><div class="saved-route-title">${String(i+1).padStart(2,'0')} · ${esc(r.name||'UNTITLED ROUTE')}</div><div class="saved-route-meta">${meta}</div>${r.description?`<div class="saved-route-desc">${esc(r.description)}</div>`:''}<button class="saved-route-open" data-open-route="${r.id}">OPEN ROUTE →</button></div><button class="route-menu" data-delete-route="${r.id}" title="Delete">×</button></div>`}).join('');box.querySelectorAll('[data-open-route]').forEach(el=>el.onclick=e=>{if(e.target.closest('[data-delete-route]'))return;setDraft(routes.find(r=>r.id===el.dataset.openRoute));document.getElementById('routes').scrollIntoView({behavior:'smooth'});});box.querySelectorAll('[data-delete-route]').forEach(b=>b.onclick=async e=>{e.stopPropagation();if(confirm('Delete this route?')){try{await saveStore(b.dataset.deleteRoute,null);setDraft(null);}catch(error){alert('The route could not be removed from browser storage.');}}});}
  function renderBuildings(){const box=document.getElementById('routeBuildingList');if(!box)return;const q=(document.getElementById('routeBuildingSearch').value||'').toLowerCase();const data=archiveData().filter(x=>!draft.stops.map(String).includes(String(x.id??x.no))).filter(x=>!q||[x.name,x.region,x.settlement,x.community].join(' ').toLowerCase().includes(q)).slice(0,60);box.innerHTML=data.length?data.map(x=>`<div class="route-building">${photo(x)}<div><div class="route-building-name">${esc(x.name)}</div><div class="route-building-meta">${esc(x.region||'')} · ${esc(x.settlement||'')}</div></div><button class="route-add" data-add-stop="${esc(x.id||x.no)}">＋</button></div>`).join(''):'<div class="route-empty">No more matching cultural houses.</div>';box.querySelectorAll('[data-add-stop]').forEach(b=>b.onclick=()=>{draft.stops.push(String(b.dataset.addStop));routedKm=null;routedSeconds=null;renderRoutes();});}
  function renderStops(){const box=document.getElementById('routeStops'),mini=document.getElementById('routeDetailStops');if(!box||!mini)return;const items=draft.stops.map((id,n)=>({x:byId(id),n}));const html=items.length?items.map(({x,n})=>`<div class="route-stop" draggable="true" data-stop-index="${n}"><div class="route-stop-num">${String(n+1).padStart(2,'0')}</div><div><div class="route-stop-name">${esc(x?.name||'Object unavailable')}</div><div class="route-stop-meta">${esc(x?.settlement||'')} · ${esc(x?.region||'')}</div></div><button class="route-remove" data-remove-stop="${n}">×</button></div>`).join(''):'<div class="route-empty">Add cultural houses from the catalog to build your route.</div>';box.innerHTML=html;mini.innerHTML=items.length?items.map(({x,n})=>`<div class="route-stop-mini"><span>${String(n+1).padStart(2,'0')}</span><span>${esc(x?.name||'Object unavailable')}</span></div>`).join(''):'<div class="route-empty">No stops selected.</div>';box.querySelectorAll('[data-remove-stop]').forEach(b=>b.onclick=()=>{draft.stops.splice(+b.dataset.removeStop,1);routedKm=null;routedSeconds=null;renderRoutes();});let drag=null;box.querySelectorAll('.route-stop').forEach(el=>{el.addEventListener('dragstart',()=>{drag=+el.dataset.stopIndex;el.classList.add('dragging')});el.addEventListener('dragend',()=>el.classList.remove('dragging'));el.addEventListener('dragover',e=>e.preventDefault());el.addEventListener('drop',e=>{e.preventDefault();const to=+el.dataset.stopIndex;if(drag===null||drag===to)return;const [m]=draft.stops.splice(drag,1);draft.stops.splice(to,0,m);drag=null;routedKm=null;routedSeconds=null;renderRoutes();});});}
  function renderStats(){
    const count=draft.stops.length;
    document.getElementById('routeStopsCount').textContent=count;
    document.getElementById('routeDistance').textContent=routedKm!=null?`${Math.round(routedKm)} km`:'—';
    if(routedSeconds!=null){const mins=Math.max(1,Math.round(routedSeconds/60));const h=Math.floor(mins/60),m=mins%60;document.getElementById('routeDuration').textContent=h<24?(m?`${h} h ${m} min`:`${h} h`):`${Math.floor(h/24)} d ${h%24} h`;}
    else document.getElementById('routeDuration').textContent='—';
    document.getElementById('routeName').value=draft.name||'';
    document.getElementById('routeDescription').value=draft.description||'';
  }
  function scheduleRouteMap(){
    if(!routeMapVisible)return;
    routeController?.abort();
    clearTimeout(mapTimer);
    mapTimer=setTimeout(drawMap,30);
  }
  window.renderRoutes=function(){
    if(!document.getElementById('routes'))return;
    renderSaved();renderBuildings();renderStops();renderStats();scheduleRouteMap();
  };
  async function saveRoute(){
    draft.name=(document.getElementById('routeName').value||'').trim();
    draft.description=(document.getElementById('routeDescription').value||'').trim();
    if(!draft.name){alert('Please enter a route name.');return;}
    if(draft.stops.length<2){alert('Add at least two cultural houses to create a route.');return;}
    if(missingRoutePoints().length){alert('Every stop needs coordinates before a road route can be built. Add coordinates in Edit Passport or place each building on the main map.');return;}

    const btn=document.getElementById('saveRouteBtn');
    const oldText=btn?btn.textContent:'';
    const stops=[...draft.stops];
    const savingDraft=draft;
    if(btn){btn.disabled=true;btn.textContent='SAVING…';}
    try{
      // If the user clicks SAVE before the automatic routing request finishes,
      // wait for one routing attempt instead of refusing to save the route.
      if(routedKm==null)await drawMap();
      if(savingDraft!==draft||stops.length!==draft.stops.length||stops.some((id,index)=>id!==draft.stops[index])){
        alert('The stops changed while saving. Save the updated route again.');
        return;
      }
      if(missingRoutePoints().length){alert('The coordinates of a stop are unavailable.');return;}

      let d=routedKm;
      let seconds=routedSeconds;
      let estimated=false;
      // Emergency fallback: the route itself can still be saved even if the
      // public routing service is temporarily unavailable.
      if(d==null){
        d=distance();
        seconds=Math.max(60,Math.round(d/55*3600));
        estimated=true;
      }
      const mins=Math.max(1,Math.round((seconds||0)/60));
      const h=Math.floor(mins/60),m=mins%60;
      const duration=h<24?(m?`${h} h ${m} min`:`${h} h`):`${Math.floor(h/24)} d ${h%24} h`;
      const data={...draft,id:draft.id||uid(),updated:new Date().toISOString(),distance:`${Math.round(d)} km${estimated?' (est.)':''}`,duration:estimated?`${duration} (est.)`:duration,stopsCount:draft.stops.length};
      await saveStore(data.id,data);
      draft={...data,stops:[...data.stops]};
      selectedId=data.id;
      renderRoutes();
      alert(estimated?'Route saved with estimated distance/time.':'Route saved.');
    }catch(error){
      console.warn('Route save failed',error);
      alert('The route could not be saved in this browser.');
    }finally{
      if(btn){btn.disabled=false;btn.textContent=oldText||'SAVE ROUTE';}
    }
  }
  observeMap('routesMap',drawMap);
  if(archiveSessionUser)storage.connect(archiveSessionUser.id);
  document.getElementById("createRouteBtn").onclick=()=>setDraft(null);
  document.getElementById("cancelRouteBtn").onclick=()=>setDraft(null);
  document.getElementById("saveRouteBtn").onclick=saveRoute;
  document.getElementById("routeBuildingSearch").oninput=renderBuildings;
  document.getElementById("routeName").oninput=event=>{draft.name=event.target.value;};
  document.getElementById("routeDescription").oninput=event=>{draft.description=event.target.value;};
  document.getElementById("routeFitBtn").onclick=drawMap;
  document.getElementById("routeClearMapBtn").onclick=()=>{
    clearTimeout(mapTimer);
    routeController?.abort();
    routesLayer?.clearLayers();
  };
  window.renderRoutes();
})();
