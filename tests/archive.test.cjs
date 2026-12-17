const assert=require("node:assert/strict");
const {before,after,test}=require("node:test");
const {createServer}=require("node:http");
const {readFile}=require("node:fs/promises");
const {join,resolve}=require("node:path");
const {chromium}=require("playwright");

const root=resolve(__dirname,"..");
const image=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfyoAAAAASUVORK5CYII=","base64");
const owner="00000000-0000-0000-0000-000000000001";
let browser, server, site;
const asset=path=>readFile(join(root,"node_modules",path));

before(async()=>{
  server=createServer(async(request,response)=>{
    const path=new URL(request.url,"http://localhost").pathname;
    try{
      if(path==="/backup-fixture.png"){
        response.writeHead(200,{"Content-Type":"image/png"}).end(image);
        return;
      }
      if(path!=="/"&&!/^\/js\/[a-z0-9./-]+$/.test(path)){response.writeHead(404).end();return;}
      response.writeHead(200,{"Content-Type":path==="/"?"text/html":"application/javascript"});
      response.end(await readFile(join(root,path==="/"?"index.html":path.slice(1))));
    }catch(error){response.end();}
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  site=`http://127.0.0.1:${server.address().port}/`;
  browser=await chromium.launch({
    executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined,
    args:["--no-sandbox"]
  });
});
after(async()=>{
  await browser?.close();
  server?.close();
});

function fixture(){
  const buildings=[
    {id:1,name:"North House",region:"North",latitude:40.18,longitude:44.51,visit_status:"visited",updated_at:"2026-08-01T10:00:00+00:00"},
    {id:2,name:"South House",region:"South",latitude:40.12,longitude:44.42,updated_at:"2026-08-01T10:00:00+00:00"},
    {id:3,name:"Unmapped House",region:"South",updated_at:"2026-08-01T10:00:00+00:00"}
  ];
  const routes=new Map();
  return {buildings,routes,offline:false,readOffline:false,edits:0};
}
async function openContext(data,options={}){
  const context=await browser.newContext(options);
  context.setDefaultTimeout(12000);
  await context.route("https://cdn.jsdelivr.net/npm/@supabase/**",async route=>{
    await route.fulfill({contentType:"application/javascript",body:await asset("@supabase/supabase-js/dist/umd/supabase.js")});
  });
  await context.route("https://unpkg.com/leaflet@1.9.4/dist/**",async route=>{
    const tail=new URL(route.request().url()).pathname.split("/dist/").pop();
    const response={body:await asset("leaflet/dist/"+tail)};
    if(tail.endsWith(".js"))response.contentType="application/javascript";
    if(tail.endsWith(".css"))response.contentType="text/css";
    await route.fulfill(response);
  });
  await context.route(/https:\/\/(?:[^/]+\.)?(?:openstreetmap\.org|basemaps\.cartocdn\.com)\//,route=>route.fulfill({contentType:"image/png",body:image}));
  await context.route("https://images.unsplash.com/**",route=>route.fulfill({contentType:"image/png",body:image}));
  await context.route("https://router.project-osrm.org/**",route=>route.fulfill({json:{routes:[{distance:7000,duration:510,geometry:{coordinates:[[44.51,40.18],[44.42,40.12]]}}]}}));
  await context.route("https://*.supabase.co/**",async route=>{
    const request=route.request(), url=new URL(request.url()),method=request.method(),table=url.pathname.split("/").pop();
    if(method==="GET"&&data.readOffline)return route.abort();
    const accept=request.headers().accept||"";
    const id=url.searchParams.get("id")?.slice(3);
    if(method==="GET"){
      let result=[];
      if(table==="buildings")result=data.buildings.filter(b=>!id||String(b.id)===id);
      if(table==="photos")result=[{building_id:1,file_url:site+"backup-fixture.png",category:"EXTERIOR",sort_order:0}];
      if(table==="archive_routes")result=[...data.routes.values()].filter(row=>!id||row.id===id);
      return route.fulfill({json:result});
    }
    if(method==="PATCH"&&table==="buildings"){
      data.edits++;
      if(data.offline)return route.fulfill({status:503,json:{message:"offline"}});
      const row=data.buildings.find(b=>String(b.id)===id&&url.searchParams.get("updated_at")==="eq."+b.updated_at);
      if(!row)return route.fulfill({json:[]});
      Object.assign(row,request.postDataJSON(),{updated_at:"2026-08-02T10:00:00+00:00"});
      return route.fulfill({json:accept.includes("object+json")?row:[row]});
    }
    if(table==="archive_routes"&&(method==="POST"||method==="PATCH")){
      const body=request.postDataJSON(),key=id||body.id;
      const updated={...data.routes.get(key),...body,id:key};
      data.routes.set(key,updated);
      return route.fulfill({json:accept.includes("object+json")?updated:[updated]});
    }
    return route.abort();
  });
  return context;
}
async function ready(page){
  await page.goto(site,{waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>document.querySelector("#cloudStatus").textContent.startsWith("CLOUD ·"));
}
async function mockEditor(page){
  await page.evaluate(async user=>{
    await archiveAuthReady;
    archiveRole="admin";
    adminUser={id:user};
    archiveSessionUser=adminUser;
    setAdminUI();
  },owner);
}

test("catalog can filter coordinates and loads maps only on demand",async()=>{
  const context=await openContext(fixture(),{viewport:{width:390,height:850}});
  try{
    const page=await context.newPage();
    await ready(page);
    assert.equal(await page.locator(".leaflet-container").count(),0);
    await page.selectOption("#catalogCoordinates","missing");
    assert.equal(await page.locator("#count").textContent(),"1 objects");
    assert.match(await page.locator("#cards").textContent(),/Unmapped House/);
    await page.click("#catalogReset");
    await page.locator("#cards [data-open]").first().click();
    const url=await page.evaluate(()=>location.href);
    assert.equal(new URL(url).searchParams.get("building"),"1");
    assert.equal(await page.locator("#objectCopyLink").isVisible(),true);
    await page.goBack();
    await page.locator("#objectOverlay").waitFor({state:"hidden"});
    await page.locator("#cards [data-map]").first().click();
    await page.locator("#map .leaflet-popup").waitFor();
    assert.match(await page.locator("#map .leaflet-popup").textContent(),/North House/);
  }finally{await context.close();}
});

test("CSV produces real records and coordinate imports validate the whole file",async()=>{
  const context=await openContext(fixture());
  try{
    const page=await context.newPage();
    await ready(page);
    const result=await page.evaluate(()=>{
      const csv=buildArchiveCSV();
      return {lines:csv.split("\r\n").filter(Boolean).length,first:readArchiveCSV(csv)[1],
        update:coordinateUpdates('id,latitude,longitude\r\n3,"40,3",44.4\r\n',db)};
    });
    assert.equal(result.lines,4);
    assert.equal(result.first[9],"visited");
    assert.equal(result.first[10],"40.18");
    assert.equal(result.first[11],"44.51");
    assert.deepEqual(result.update,[{id:"3",lat:"40.3",lng:"44.4"}]);
    await assert.rejects(page.evaluate(()=>coordinateUpdates("id,latitude,longitude\n1,190,45",db)),/valid coordinates/);
    await assert.rejects(page.evaluate(()=>coordinateUpdates("id,latitude,longitude\n1,40,45\n1,41,45",db)),/duplicate/);
  }finally{await context.close();}
});

test("offline passport edits stay queued after reload and retry once",async()=>{
  const data=fixture();
  const context=await openContext(data);
  try{
    const page=await context.newPage();
    await ready(page);
    await mockEditor(page);
    data.offline=true;
    await page.locator("#cards [data-open]").first().click();
    await page.click("#objectEdit");
    await page.fill("#f_name","North House revised");
    await page.getByText("Draft saved in this browser.",{exact:true}).waitFor();
    await page.click("#saveBtn");
    await page.getByText("SYNC FAILED · LOCAL COPY KEPT",{exact:true}).waitFor();
    assert.equal(data.buildings[0].name,"North House");
    await page.reload({waitUntil:"domcontentloaded"});
    await page.getByText("LOCAL CHANGES · NOT SYNCED",{exact:true}).waitFor();
    assert.match(await page.locator(".object-title").textContent(),/North House revised/);
    data.offline=false;
    await mockEditor(page);
    await page.click("#objectClose");
    await page.click("#retryArchiveSync");
    await page.getByText("CLOUD SAVED · 3 OBJECTS",{exact:true}).waitFor();
    assert.equal(data.buildings[0].name,"North House revised");
    assert.equal(await page.evaluate(async()=>Boolean(await dkReadRecords("pending:1"))),false);
  }finally{await context.close();}
});

test("backup restores a verified photo into an isolated browser preview",async()=>{
  const context=await openContext(fixture(),{acceptDownloads:true});
  try{
    const page=await context.newPage();
    await ready(page);
    await page.click("#backupBtn");
    const downloading=page.waitForEvent("download");
    await page.click("#backupZipBtn");
    const download=await downloading;
    const path=await download.path();
    assert.ok(path);
    page.once("dialog",dialog=>dialog.accept());
    await page.locator("#restoreBackupInput").setInputFiles({name:download.suggestedFilename(),mimeType:"application/zip",buffer:await readFile(path)});
    await page.getByText("RECOVERY PREVIEW · LOCAL COPY",{exact:true}).waitFor();
    assert.match(await page.locator("#cards img").first().getAttribute("src"),/^blob:/);
    await page.click("#exitRecovery");
    await page.getByText("CLOUD · 3 OBJECTS",{exact:true}).waitFor();
  }finally{await context.close();}
});

test("saved routes synchronize between two browser sessions of one account",async()=>{
  const data=fixture();
  const first=await openContext(data),second=await openContext(data);
  try{
    const page=await first.newPage();
    await ready(page);
    await mockEditor(page);
    await page.evaluate(id=>connectSavedRoutes(id),owner);
    await page.locator('#routeBuildingList [data-add-stop="1"]').click();
    await page.locator('#routeBuildingList [data-add-stop="2"]').click();
    await page.fill("#routeName","Two houses");
    await page.waitForFunction(()=>document.querySelector("#routeDistance").textContent==="7 km");
    const routeWrite=page.waitForResponse(response=>response.url().includes("/archive_routes")&&response.request().method()==="POST");
    const confirmation=page.waitForEvent("dialog").then(async dialog=>{
      const message=dialog.message();
      await dialog.accept();
      return message;
    });
    await page.click("#saveRouteBtn");
    const [write,message]=await Promise.all([routeWrite,confirmation]);
    assert.ok(write.ok(),message);
    assert.match(message,/Route saved/);
    await page.getByText("Routes synced to this account.",{exact:true}).waitFor();
    assert.equal(data.routes.size,1);
    const another=await second.newPage();
    await ready(another);
    await another.evaluate(id=>connectSavedRoutes(id),owner);
    assert.match(await another.locator("#savedRoutes").textContent(),/Two houses/);
  }finally{
    await first.close();
    await second.close();
  }
});

test("automatic snapshots do not replace the offline warning",async()=>{
  const data=fixture();data.readOffline=true;
  const context=await openContext(data);
  try{
    const page=await context.newPage();
    await page.goto(site,{waitUntil:"domcontentloaded"});
    await page.getByText("OFFLINE / LOCAL",{exact:true}).waitFor();
    await new Promise(resolve=>setTimeout(resolve,2300));
    assert.equal(await page.locator("#cloudStatus").textContent(),"OFFLINE / LOCAL");
    assert.match(await page.locator("#count").textContent(),/96/);
  }finally{await context.close();}
});
