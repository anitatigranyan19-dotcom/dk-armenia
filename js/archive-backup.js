const CSV_FIELDS=[
  ["id","id"],["name","name"],["settlement","settlement"],["community","community"],
  ["region","region"],["address","address"],["year","year"],["architect","architect"],
  ["condition","condition"],["status","visit_status"],["latitude","lat"],["longitude","lng"],["source","source"]
];
function csvEscape(value,numeric=false){
  let text=String(value??"");
  if(!numeric&&/^[\t\r\n ]*[=+\-@]/.test(text))text="'"+text;
  return '"'+text.replaceAll('"','""')+'"';
}
function buildArchiveCSV(buildings=db){
  const header=CSV_FIELDS.map(([column])=>column).join(",");
  const rows=buildings.map(building=>CSV_FIELDS.map(([column,property])=>{
    const numeric=["id","latitude","longitude"].includes(column);
    const value=building[property];
    return csvEscape(numeric&&value!==""&&Number.isFinite(Number(value))?String(Number(value)):numeric?"":value,numeric);
  }).join(","));
  return [header,...rows].join("\r\n")+"\r\n";
}
function readArchiveCSV(input){
  const rows=[];
  let row=[],field="",quoted=false,afterQuote=false;
  const text=input.replace(/^\uFEFF/,"");
  const finishRow=()=>{
    row.push(field);
    if(row.some(cell=>cell.trim()))rows.push(row);
    row=[];
    field="";
    afterQuote=false;
  };
  for(let i=0;i<text.length;i++){
    const char=text[i];
    if(quoted){
      if(char!=='"')field+=char;
      else if(text[i+1]==='"'){field+='"';i++;}
      else{quoted=false;afterQuote=true;}
    }else if(char===","){
      row.push(field);
      field="";
      afterQuote=false;
    }else if(char==="\n"||char==="\r"){
      if(char==="\r"&&text[i+1]==="\n")i++;
      finishRow();
    }else if(char==='"'&&!field&&!afterQuote)quoted=true;
    else if(afterQuote||char==='"')throw new Error("Malformed CSV quotes.");
    else field+=char;
  }
  if(quoted)throw new Error("A quoted CSV field is incomplete.");
  finishRow();
  return rows;
}
function coordinateUpdates(csv,buildings){
  const [header,...rows]=readArchiveCSV(csv);
  if(!header)throw new Error("The CSV is empty.");
  const columns=header.map(value=>value.trim().toLowerCase());
  const idColumn=columns.indexOf("id");
  const latColumn=columns.indexOf("latitude");
  const lngColumn=columns.indexOf("longitude");
  if([idColumn,latColumn,lngColumn].includes(-1))throw new Error("Include the id, latitude and longitude columns.");
  const ids=new Set();
  const known=new Map(buildings.map(building=>[String(building.id),building]));
  const changes=[];
  for(const [index,row] of rows.entries()){
    if(row.length!==header.length)throw new Error(`CSV record ${index+1} has the wrong number of columns.`);
    const id=row[idColumn].trim();
    if(!known.has(id)||ids.has(id))throw new Error(`CSV record ${index+1} has an unknown or duplicate building ID.`);
    ids.add(id);
    const {point,error}=validateCoordinatePair(row[latColumn],row[lngColumn]);
    if(error)throw new Error(`Building ${id}. ${error}`);
    if(point){
      const prior=known.get(id);
      if(Number(prior.lat)!==Number(point.lat)||Number(prior.lng)!==Number(point.lng))changes.push({id,...point});
    }
  }
  return changes;
}
function downloadArchiveFile(filename,blob){
  const url=URL.createObjectURL(blob);
  const link=document.createElement("a");
  link.href=url;
  link.download=filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function archiveZip(){
  if(window.JSZip)return Promise.resolve(window.JSZip);
  return new Promise((resolve,reject)=>{
    const script=document.createElement("script");
    script.src="./js/vendor/jszip-3.10.1.min.js";
    script.onload=()=>resolve(window.JSZip);
    script.onerror=()=>reject(new Error("ZIP support could not be loaded."));
    document.head.append(script);
  });
}
function backupImageUrl(value){
  if(typeof value!=="string")return "";
  if(/^data:image\/[\w.+-]+;base64,[a-z0-9+/=\s]+$/i.test(value))return value;
  try{
    const url=new URL(value);
    return ["https:","http:","blob:"].includes(url.protocol)?url.href:"";
  }catch(error){return "";}
}
function normalizeBackupBuilding(building){
  if(!building||typeof building!=="object"||typeof building.name!=="string")throw new Error("Invalid building in the backup.");
  const {archivePending, ...fields}=building;
  const photos=Array.isArray(fields.photos)?fields.photos.map(backupImageUrl).filter(Boolean):[];
  const items=Array.isArray(fields.photo_items)?fields.photo_items.flatMap(item=>{
    const url=backupImageUrl(item?.url);
    return url?[{...item,url}]:[];
  }):[];
  return {...fields,photos,photo_items:items,_photo:backupImageUrl(fields._photo),photo_categories:Array.isArray(fields.photo_categories)?fields.photo_categories.map(String):[]};
}
async function archiveFileChecksum(bytes){
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(digest),value=>value.toString(16).padStart(2,"0")).join("");
}
async function archivePhotoJobs(items,callback){
  let index=0;
  const results=[];
  await Promise.all(Array.from({length:Math.min(items.length,4)},async()=>{
    while(index<items.length){
      const current=index++;
      results[current]=await callback(items[current],current);
    }
  }));
  return results;
}
async function makeArchiveBackup(status){
  const Zip=await archiveZip();
  const zip=new Zip();
  const buildings=db.map(normalizeBackupBuilding);
  const fieldwork=await window.getFieldworkBackup?.()||[];
  const references=new Set([
    ...buildings.flatMap(building=>[...building.photos,...building.photo_items.map(photo=>photo.url),building._photo]),
    ...fieldwork.map(report=>backupImageUrl(report.image))
  ].filter(Boolean));
  let finished=0;
  const files=await archivePhotoJobs([...references],async(url,index)=>{
    try{
      const response=await fetch(url,{signal:AbortSignal.timeout(20000)});
      if(!response.ok)throw new Error("Photo download failed");
      const blob=await response.blob();
      if(!blob.type.startsWith("image/"))throw new Error("Photo is not an image");
      const path=`photos/${index+1}`;
      const bytes=await blob.arrayBuffer();
      zip.file(path,bytes);
      return {url,path,type:blob.type,checksum:await archiveFileChecksum(bytes)};
    }catch(error){return {url,missing:true};}
    finally{status.textContent=`Collecting photos · ${++finished}/${references.size}`;}
  });
  const manifest={
    backup_version:"3.0",created_at:new Date().toISOString(),buildings,fieldwork,
    settings,workspace:{sitePages,caseIds,researchLog,articleBlocks,discoveries},
    files:files.filter(file=>!file.missing),missingPhotos:files.filter(file=>file.missing).map(file=>file.url)
  };
  zip.file("archive.json",JSON.stringify(manifest));
  return {blob:await zip.generateAsync({type:"blob",compression:"STORE"}),missing:manifest.missingPhotos.length};
}
async function readArchiveBackup(file){
  const isZip=/\.zip$/i.test(file.name);
  const zip=isZip?await (await archiveZip()).loadAsync(await file.arrayBuffer()):null;
  const entry=zip?.file("archive.json");
  if(zip&&!entry)throw new Error("The archive manifest is missing.");
  const manifest=JSON.parse(entry?await entry.async("string"):await file.text());
  if(!Array.isArray(manifest?.buildings)||!manifest.buildings.length)throw new Error("The backup does not contain buildings.");
  const buildings=manifest.buildings.map(normalizeBackupBuilding);
  const fieldwork=Array.isArray(manifest.fieldwork)?manifest.fieldwork.map(report=>({...report,image:backupImageUrl(report.image)})):[];
  const descriptors=zip?manifest.files:[];
  if(!Array.isArray(descriptors))throw new Error("The photo manifest is invalid.");
  const files=await archivePhotoJobs(descriptors,async(file)=>{
    const image=typeof file?.path==="string"&&/^photos\/\d+$/.test(file.path)?zip.file(file.path):null;
    if(!image||!backupImageUrl(file.url)||!/^image\/[\w.+-]+$/.test(file.type||""))throw new Error("The ZIP contains an invalid photo entry.");
    const bytes=await image.async("arraybuffer");
    if(await archiveFileChecksum(bytes)!==file.checksum)throw new Error("A photo checksum did not match.");
    return {url:file.url,blob:new Blob([bytes],{type:file.type})};
  });
  return {id:"recovery",active:true,db:buildings,fieldwork,files};
}
window.renderRecoveryActions=()=>{
  document.getElementById("exitRecovery").hidden=!recoveryActive;
};
document.getElementById("exitRecovery").onclick=async()=>{
  await dkWriteRecords([],["recovery"]);
  location.reload();
};
const backupStatus=document.getElementById("backupRestoreStatus");
document.getElementById("backupBtn").onclick=()=>show("backupOverlay");
document.getElementById("backupZipBtn").onclick=async event=>{
  const button=event.currentTarget;
  button.disabled=true;
  try{
    const result=await makeArchiveBackup(backupStatus);
    downloadArchiveFile("dk-armenia-"+new Date().toISOString().slice(0,10)+".zip",result.blob);
    backupStatus.textContent=result.missing
      ? `Backup downloaded. ${result.missing} photo files were unavailable and are listed in the manifest.`
      : "Backup downloaded with photo files.";
  }catch(error){backupStatus.textContent="Backup failed. "+error.message;}
  finally{button.disabled=false;}
};
document.getElementById("backupJsonBtn").onclick=async()=>{
  const data={
    backup_version:"3.0-json",created_at:new Date().toISOString(),
    buildings:db.map(normalizeBackupBuilding),fieldwork:await window.getFieldworkBackup?.()||[],
    settings,workspace:{sitePages,caseIds,researchLog,articleBlocks,discoveries}
  };
  downloadArchiveFile("dk-armenia-archive.json",new Blob([JSON.stringify(data)],{type:"application/json"}));
};
document.getElementById("backupCsvBtn").onclick=()=>{
  downloadArchiveFile("dk-armenia-buildings.csv",new Blob(["\uFEFF",buildArchiveCSV()],{type:"text/csv;charset=utf-8"}));
};
const backupInput=document.getElementById("restoreBackupInput");
document.getElementById("restoreBackupBtn").onclick=()=>backupInput.click();
backupInput.onchange=async()=>{
  const file=backupInput.files[0];
  if(!file)return;
  try{
    backupStatus.textContent="Checking backup and photos…";
    const record=await readArchiveBackup(file);
    if(!confirm(`Open a recovery preview with ${record.db.length} buildings and ${record.files.length} embedded photos?`)){
      backupStatus.textContent="";
      return;
    }
    await dkWriteRecords([record]);
    location.reload();
  }catch(error){backupStatus.textContent="Backup could not be opened. "+error.message;}
  finally{backupInput.value="";}
};
document.getElementById("recoverLocalBtn").onclick=async()=>{
  try{
    const buildings=await dkLoadArchiveSafe();
    if(!buildings.length){backupStatus.textContent="No saved browser copy was found.";return;}
    await dkWriteRecords([{id:"recovery",active:true,db:buildings.map(normalizeBackupBuilding),files:[]}]);
    location.reload();
  }catch(error){backupStatus.textContent="Local recovery failed. "+error.message;}
};

const coordinateInput=document.getElementById("coordinateImportInput");
document.getElementById("coordinateImportBtn").onclick=()=>{
  if(!adminUser||recoveryActive){alert("Sign in as an archive editor to import coordinates.");return;}
  coordinateInput.click();
};
coordinateInput.onchange=async()=>{
  const file=coordinateInput.files[0];
  if(!file)return;
  const status=document.getElementById("coordinateImportStatus");
  try{
    if(!adminUser||recoveryActive)throw new Error("Editor access required.");
    const updates=coordinateUpdates(await file.text(),db);
    if(!updates.length){status.textContent="No coordinate changes found.";return;}
    if(!confirm(`Apply coordinates to ${updates.length} existing buildings?`))return;
    const original=db;
    const byId=new Map(updates.map(item=>[item.id,item]));
    const changes=[];
    db=db.map(building=>{
      const coordinates=byId.get(String(building.id));
      if(!coordinates)return building;
      const {lat,lng}=coordinates;
      const next={...building,lat,lng,maps:`https://www.google.com/maps?q=${lat},${lng}`};
      markArchiveDirty(next);
      changes.push(next);
      return next;
    });
    window.db=db;
    if(!await persist(changes)){
      db=original;
      window.db=db;
      throw new Error("The import could not be stored.");
    }
    const result=await syncDirtyArchiveToCloud();
    status.textContent=result.ok?`Coordinates saved for ${updates.length} buildings.`:`Coordinates queued for ${updates.length} buildings. Check the archive sync status.`;
  }catch(error){status.textContent=error.message;}
  finally{coordinateInput.value="";}
};
