function fill(){let r=document.getElementById("region"),c=document.getElementById("condition"),rv=r.value,cv=c.value,rs=[...new Set(db.map(x=>x.region).filter(Boolean))].sort(),cs=[...new Set(db.map(x=>x.condition).filter(Boolean))].sort();r.innerHTML='<option value="">ALL MARZES</option>'+rs.map(x=>`<option>${esc(x)}</option>`).join("");c.innerHTML='<option value="">ALL CONDITIONS</option>'+cs.map(x=>`<option>${esc(x)}</option>`).join("");r.value=rv;c.value=cv;}
let catalogStatusFilter="";
function filtered(){
  const coordinateFilter=document.getElementById("catalogCoordinates").value;
  return filterCatalog().filter(building=>!coordinateFilter||Boolean(buildingPoint(building))===(coordinateFilter==="located"));
}
function filterCatalog(){let q=document.getElementById("search").value.trim().toLowerCase(),r=document.getElementById("region").value,c=document.getElementById("condition").value,u=document.getElementById("usage").value,sort=document.getElementById("catalogSort")?.value||"default";let out=db.filter(x=>(!q||[x.name,x.settlement,x.community,x.architect_style,x.region].join(" ").toLowerCase().includes(q))&&(!r||x.region===r)&&(!c||x.condition===c)&&(!u||x.usage===u)&&(!catalogStatusFilter||String(x.visit_status||"not_visited").toLowerCase()===catalogStatusFilter));if(sort!=="default"){out=out.slice().sort((a,b)=>{if(sort==="name")return String(a.name||"").localeCompare(String(b.name||""),"hy");if(sort==="region")return String(a.region||"").localeCompare(String(b.region||""),"hy");let ay=parseInt(a.year)||0,by=parseInt(b.year)||0;return sort==="year-new"?by-ay:ay-by;});}return out;}
function renderStats(){document.getElementById("statObjects").textContent=db.length;document.getElementById("statSettlements").textContent=new Set(db.map(x=>x.settlement).filter(Boolean)).size;document.getElementById("statRegions").textContent=new Set(db.map(x=>x.region).filter(Boolean)).size;let abandoned=db.length?db.filter(x=>/լք|abandon/i.test(x.condition||"")).length/db.length*100:0;document.getElementById("statAbandoned").textContent=Math.round(abandoned)+"%";}
function catalogPageSize(){
  const size=Number(settings.pageSize);
  return Number.isInteger(size)&&size>=1&&size<=100?size:12;
}
let catalogPage=1;
function setCatalogView(v){settings.view=v;catalogPage=1;localStorage.setItem("dk_settings_v9",JSON.stringify(settings));applyInterface();render();}
function renderPagination(total){
  const pageSize=catalogPageSize();
  const pag=document.getElementById("pagination"), summary=document.getElementById("pageSummary");
  const pages=Math.max(1,Math.ceil(total/pageSize)); catalogPage=Math.min(catalogPage,pages);
  const from=total?((catalogPage-1)*pageSize)+1:0, to=Math.min(total,catalogPage*pageSize);
  if(summary)summary.textContent=`SHOWING ${from}–${to} OF ${total}`;
  if(!pag)return;
  if(pages<=1){pag.innerHTML="";return;}
  let nums=[];
  const add=n=>{if(!nums.includes(n))nums.push(n)};
  add(1); add(pages); for(let n=catalogPage-2;n<=catalogPage+2;n++)if(n>1&&n<pages)add(n); nums.sort((a,b)=>a-b);
  let html=`<button ${catalogPage===1?"disabled":""} data-page="${catalogPage-1}">← PREVIOUS</button><div class="page-buttons">`;
  let prev=0; nums.forEach(n=>{if(prev&&n-prev>1)html+='<span style="padding:8px 4px;color:var(--muted)">…</span>';html+=`<button class="${n===catalogPage?"active":""}" data-page="${n}">${n}</button>`;prev=n;});
  html+=`</div><button ${catalogPage===pages?"disabled":""} data-page="${catalogPage+1}">NEXT →</button>`; pag.innerHTML=html;
  pag.querySelectorAll("[data-page]").forEach(b=>b.onclick=()=>{if(b.disabled)return;catalogPage=+b.dataset.page;render();document.getElementById("catalog").scrollIntoView({behavior:"smooth",block:"start"});});
}
function render(){
  db.forEach(x=>{if(!x.usage&&x.used){const v=String(x.used).toLowerCase();x.usage=(v.includes("մասն")||v.includes("partial"))?"partially_used":(v.includes("այո")||v.includes("yes")||v.includes("used"))?"used":"";}});
  fill();renderStats();window.refreshAboutStats?.();let list=filtered();document.getElementById("count").textContent=list.length+" objects";
  let box=document.getElementById("cards");box.className="cards "+(settings.view==="list"?"list-view":settings.view==="compact"?"compact-view":"");box.innerHTML="";
  const pageSize=catalogPageSize();
  let pages=Math.max(1,Math.ceil(list.length/pageSize));catalogPage=Math.min(catalogPage,pages);let pageList=list.slice((catalogPage-1)*pageSize,catalogPage*pageSize);
  if(!pageList.length)box.innerHTML='<div class="catalog-empty" role="status">No cultural houses match these filters.</div>';
  pageList.forEach(x=>{let i=db.indexOf(x),has=!!buildingPoint(x);let e=document.createElement("article");e.className="card";let status=String(x.visit_status||"not_visited").toLowerCase(),statusText=status==="visited"?"● VISITED":status==="planned"?"◐ PLANNED":status==="researched"?"◆ RESEARCHED":"○ NOT VISITED";e.innerHTML=`<div class="card-status ${status}">${statusText}</div><div class="thumb">${(x.photos&&x.photos.length)?`<img loading="lazy" decoding="async" src="${esc(x.photos[0])}" alt="${esc(x.name)}">`:(x._photo?`<img loading="lazy" decoding="async" src="${esc(x._photo)}" alt="${esc(x.name)}">`:"IMAGE / NOT ADDED")}</div><div class="cardinfo"><div><div class="name">${esc(x.name)}</div><div class="place">${esc(x.region)} · ${esc(x.settlement)}</div></div><div class="no">${String(i+1).padStart(2,"0")}</div></div><div class="tagline">${esc(x.condition||"CONDITION UNKNOWN")} · ${esc(x.year||"YEAR UNKNOWN")}</div><div class="cardmap"><button class="maplink" data-open="${i}">OPEN OBJECT →</button><button class="maplink ${has?"ready":""}" data-map="${i}">${has?"VIEW ON MAP":"＋ ADD TO MAP"}</button></div>`;e.querySelector("[data-open]").onclick=ev=>{ev.stopPropagation();details(i)};e.querySelector("[data-map]").onclick=ev=>{ev.stopPropagation();if(has)openBuildingMap(x);else attachToMap(i)};e.onclick=()=>details(i);box.appendChild(e)});
  renderPagination(list.length);updateMarkers();renderFieldwork();renderData();
  if(window.renderRoutes)window.renderRoutes();
  if(window.renderSupport)window.renderSupport();
  if(window.renderSelection)window.renderSelection();
}
function renderFieldwork(){ window.refreshFieldwork?.(); }
function toggleRoute(i){routeIds=routeIds.includes(i)?routeIds.filter(x=>x!==i):[...routeIds,i];localStorage.setItem("dk_route_v10",JSON.stringify(routeIds));renderFieldwork();}
function renderRoute(){
  let box=document.getElementById("routeItems"); if(!routeIds.length){box.innerHTML='<div class="small">Select buildings below to create a route.</div>';return;}
  box.innerHTML=routeIds.map((i,n)=>{let x=db[i];return `<div class="route-item"><span>${n+1}. ${esc(x.name)}<small style="display:block;color:var(--muted)">${esc(x.settlement)}</small></span><button data-remove-route="${i}">×</button></div>`}).join("");
  box.querySelectorAll("[data-remove-route]").forEach(b=>b.onclick=()=>toggleRoute(+b.dataset.removeRoute));
}
function barChart(elId,obj){
  let el=document.getElementById(elId), vals=Object.entries(obj).sort((a,b)=>b[1]-a[1]);let max=Math.max(1,...vals.map(x=>x[1]));
  el.innerHTML=vals.map(([k,v])=>`<div class="barrow"><span>${esc(k||"Unknown")}</span><div class="bar"><i style="width:${v/max*100}%"></i></div><b>${v}</b></div>`).join("");
}
function renderData(){
  const regions=Object.create(null),conds=Object.create(null),periods=Object.create(null);
  let visited=0;
  db.forEach(x=>{
    let r=x.region||"Unknown",c=x.condition||"Unknown";
    regions[r]=(regions[r]||0)+1;conds[c]=(conds[c]||0)+1;
    if(String(x.visit_status||"").toLowerCase()==="visited")visited++;
    let y=parseInt(x.year);let p=!y?"Unknown":y<1950?"Before 1950":y<1970?"1950–1969":y<1990?"1970–1989":"1990+";periods[p]=(periods[p]||0)+1;
  });
  barChart("regionChart",regions);barChart("conditionChart",conds);barChart("periodChart",periods);
  window.refreshDataLabels?.();

  const setText=(id,v)=>{let el=document.getElementById(id);if(el)el.textContent=v};
  setText("dataTotal",db.length);
  setText("dataRegions",Object.keys(regions).filter(x=>x&&x!=="Unknown").length);
  setText("dataVisited",visited);
  setText("dataRemaining",Math.max(0,db.length-visited));

  const sourceEl=document.getElementById("sourceList");
  if(sourceEl){const sources=Object.create(null);db.forEach(x=>{if(x.source)sources[x.source]=(sources[x.source]||0)+1});sourceEl.innerHTML=Object.keys(sources).length?'<div class="small" style="margin-top:28px">INFORMATION SOURCES</div>'+Object.entries(sources).sort((a,b)=>b[1]-a[1]).slice(0,6).map(([k,v])=>`<div class="source-row"><b>${esc(k)}</b><span>${v} objects</span></div>`).join(""):"";}
}
function renderDataTable(){
  const body=document.getElementById("dataTableBody");if(!body)return;
  const q=(document.getElementById("dataSearch")?.value||"").trim().toLowerCase();
  const region=document.getElementById("dataRegionFilter")?.value||"";
  const condition=document.getElementById("dataConditionFilter")?.value||"";
  const usage=document.getElementById("dataUsageFilter")?.value||"";
  const rows=db.filter(x=>{
    const text=[x.name,x.region,x.settlement,x.year,x.condition,usageLabel(x.usage)].join(" ").toLowerCase();
    return (!q||text.includes(q))&&(!region||x.region===region)&&(!condition||x.condition===condition)&&(!usage||usageLabel(x.usage)===usage);
  });
  body.innerHTML=rows.length?rows.map((x,i)=>`<tr><td>${String(i+1).padStart(2,"0")}</td><td class="data-table-name">${esc(x.name||"Unnamed object")}</td><td>${esc(x.region||"—")}</td><td>${esc(x.year||"—")}</td><td>${esc(x.condition||"—")}</td><td>${esc(usageLabel(x.usage)||"—")}</td></tr>`).join(""):'<tr><td colspan="6" class="data-empty">NO OBJECTS FOUND</td></tr>';
  const count=document.getElementById("dataResultCount");if(count)count.textContent=`${rows.length} OBJECT${rows.length===1?"":"S"}`;
}
