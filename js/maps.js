function coordinateNumber(value){
  const text=String(value??"").trim();
  const number=Number(text.replace(",","."));
  return text&&Number.isFinite(number)?number:null;
}
function validateCoordinatePair(latitude,longitude){
  const a=String(latitude??"").trim();
  const b=String(longitude??"").trim();
  if(!a&&!b)return {point:null};
  const decimal=/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;
  const lat=coordinateNumber(a);
  const lng=coordinateNumber(b);
  if(!decimal.test(a)||!decimal.test(b)||lat===null||lng===null||Math.abs(lat)>90||Math.abs(lng)>180||(lat===0&&lng===0)){
    return {error:"Enter both valid coordinates (latitude −90 to 90, longitude −180 to 180)."};
  }
  return {point:{lat:String(lat),lng:String(lng)}};
}
function coordsFromMap(x){const raw=String(x?.maps||x?.google_maps_url||x?.map_url||'').trim();if(!raw)return null;const decoded=(()=>{try{return decodeURIComponent(raw.replace(/\+/g,'%20'))}catch(e){return raw}})();const patterns=[/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/i,/[?&](?:q|query|ll|center|destination)=(-?\d+(?:\.\d+)?)(?:%2C|,|%2c|\s)+(-?\d+(?:\.\d+)?)/i,/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/i,/!2d(-?\d+(?:\.\d+)?)!3d(-?\d+(?:\.\d+)?)/i];for(let i=0;i<patterns.length;i++){const m=decoded.match(patterns[i]);if(!m)continue;const lat=i===3?+m[2]:+m[1],lng=i===3?+m[1]:+m[2];if(Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=90&&Math.abs(lng)<=180&&!(lat===0&&lng===0))return{lat,lng};}return null;}
function buildingPoint(building){
  if(!building)return null;
  const lat=coordinateNumber(building.lat??building.latitude);
  const lng=coordinateNumber(building.lng??building.longitude??building.lon);
  if(lat!==null&&lng!==null&&Math.abs(lat)<=90&&Math.abs(lng)<=180&&(lat!==0||lng!==0))return {...building,lat,lng};
  const point=coordsFromMap(building);
  return point?{...building,...point}:null;
}
async function openBuildingMap(building){
  const point=buildingPoint(building);
  if(!point||!await ensureArchiveMap()){
    const link=externalHttpUrl(building.maps);
    if(link){window.open(link,"_blank","noopener");return;}
    alert(map?"No map location has been recorded for this cultural house.":"The map is unavailable.");
    return;
  }
  document.getElementById("map-section").scrollIntoView({behavior:"smooth"});
  map.invalidateSize();
  map.setView([point.lat,point.lng],Math.max(map.getZoom(),12));
  const marker=layer.getLayers().find(item=>item.archiveBuilding===building)||createArchiveMarker(building,point);
  marker.openPopup();
}
async function attachToMap(i,fromEditor=false){
  if(recoveryActive){alert("Leave recovery preview to edit locations.");return;}
  const building=db[i];
  if(!await ensureArchiveMap())return;
  if(fromEditor)close("editorOverlay");
  pendingMapBuilding=building??null;
  document.getElementById("map-section").scrollIntoView({behavior:"smooth"});
  addingPoint=true;
  document.getElementById("addPointBtn").textContent="CLICK ON MAP…";
  document.getElementById("map").style.cursor="crosshair";
  map.invalidateSize();
}
function markerIcon(x){
  let c=settings.marker==="same"?"#555":sc(x.visit_status);
  let shape=settings.icon||"pin";
  let symbol=shape==="symbol"?"⌂":"";
  return L.divIcon({className:"",html:`<div class="icon-marker ${shape}" style="color:${c};border-color:${c}"><span>${symbol}</span></div>`,iconSize:[30,30],iconAnchor:[15,15],popupAnchor:[0,-15]});
}
function createArchiveMarker(building,point){
  const marker=L.marker([point.lat,point.lng],{icon:markerIcon(building),draggable:!recoveryActive}).addTo(layer);
  marker.archiveBuilding=building;
  marker.bindTooltip(esc(building.name),{direction:"top",offset:[0,-8]});
  const popup=document.createElement("div");
  popup.innerHTML=`<b>${esc(building.name)}</b><br>${esc(building.settlement||"")}<br><small>${sl(building.visit_status)}</small><br><button type="button">OPEN PASSPORT</button><button type="button">EDIT</button>`;
  const [open,edit]=popup.querySelectorAll("button");
  open.onclick=()=>{const index=db.indexOf(building);if(index>=0)details(index);};
  edit.onclick=()=>{const index=db.indexOf(building);if(index>=0)editor(index);};
  marker.bindPopup(popup);
  marker.on("dragend",event=>saveMapPosition(building,event.target.getLatLng()));
  return marker;
}
function updateMarkers(){
  if(!layer)return;
  layer.clearLayers();
  filtered().forEach(building=>{
    if(mapStatus&&String(building.visit_status||"not_visited").toLowerCase()!==mapStatus)return;
    const point=buildingPoint(building);
    if(point)createArchiveMarker(building,point);
  });
}
function saveMapPosition(building,position){
  building.lat=position.lat.toFixed(6);
  building.lng=position.lng.toFixed(6);
  building.maps="https://www.google.com/maps?q="+building.lat+","+building.lng;
  markArchiveDirty(building);
  persist([building]);
}

let leafletLoading;
function loadLeaflet(){
  if(window.L)return Promise.resolve(window.L);
  if(!leafletLoading){
    leafletLoading=new Promise((resolve,reject)=>{
      const link=document.createElement("link");
      link.rel="stylesheet";
      link.href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
      document.head.append(link);
      const script=document.createElement("script");
      script.src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
      script.onload=()=>window.L?resolve(window.L):reject(new Error("Leaflet unavailable"));
      script.onerror=()=>reject(new Error("Leaflet could not be loaded"));
      document.head.append(script);
    }).catch(error=>{
      leafletLoading=null;
      console.warn(error.message);
      return null;
    });
  }
  return leafletLoading;
}
function observeMap(id,load){
  const container=document.getElementById(id);
  if(!window.IntersectionObserver){load();return;}
  const observer=new IntersectionObserver(entries=>{
    if(entries.some(entry=>entry.isIntersecting)){
      observer.disconnect();
      load();
    }
  },{rootMargin:"100px"});
  observer.observe(container);
}
async function ensureArchiveMap(){
  if(map)return map;
  const leaflet=await loadLeaflet();
  if(map)return map;
  const container=document.getElementById("map");
  if(!leaflet){
    container.textContent="The map could not be loaded. Select MAP to retry.";
    return null;
  }
  container.textContent="";
  map=leaflet.map(container,{zoomControl:true}).setView([40.18,44.51],settings.zoom);
  layer=leaflet.layerGroup().addTo(map);
  setTiles(settings.style);
  updateMarkers();
  map.on("click",event=>{
    if(!addingPoint)return;
    const building=pendingMapBuilding;
    addingPoint=false;
    pendingMapBuilding=null;
    document.getElementById("addPointBtn").textContent="＋ ADD POINT";
    container.style.cursor="";
    if(building&&db.includes(building)){
      saveMapPosition(building,event.latlng);
      map.setView(event.latlng,Math.max(map.getZoom(),12));
    }else if(!building)editor(-1,{lat:event.latlng.lat,lng:event.latlng.lng});
  });
  return map;
}
function setTiles(style){
  if(!map)return;
  if(tile){try{map.removeLayer(tile)}catch(e){}}
  let u="https://tile.openstreetmap.org/{z}/{x}/{y}.png";
  let attr="© OpenStreetMap contributors";
  if(style==="light"){
    u="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png";
    attr="© OpenStreetMap contributors © CARTO";
  }
  if(style==="topo"){
    u="https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png";
    attr="© OpenStreetMap contributors © OpenTopoMap";
  }
  tile=L.tileLayer(u,{maxZoom:19,attribution:attr,crossOrigin:true});
  const requestedTile=tile;
  tile.once("tileerror",()=>{
    if(style!=="standard")return;
    try{
      if(tile!==requestedTile)return;
      map.removeLayer(tile);
      tile=L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",{maxZoom:19,attribution:"© OpenStreetMap contributors © CARTO",crossOrigin:true}).addTo(map);
    }catch(e){console.error("Map tile fallback failed",e)}
  });
  tile.addTo(map);
}
