const DK_LOCAL_IDB="dk-armenia-local-v2";
const DK_LOCAL_STORE="archive";
const DK_DIRTY_IDS_KEY="dk_archive_dirty_ids_v1";
let archiveStorageWrites=Promise.resolve();

function readBrowserValue(key,fallback=null){
  try{return JSON.parse(localStorage.getItem(key)??"null")??fallback;}
  catch(error){return fallback;}
}
function dkOpenLocalDB(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DK_LOCAL_IDB,1);
    request.onupgradeneeded=()=>request.result.createObjectStore(DK_LOCAL_STORE,{keyPath:"id"});
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}
async function dkReadRecords(key){
  await archiveStorageWrites.catch(()=>{});
  const database=await dkOpenLocalDB();
  try{
    return await new Promise((resolve,reject)=>{
      const store=database.transaction(DK_LOCAL_STORE,"readonly").objectStore(DK_LOCAL_STORE);
      const request=key?store.get(key):store.getAll();
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
  }finally{database.close();}
}
function dkWriteRecords(records,remove=[]){
  const copies=structuredClone(records);
  const write=archiveStorageWrites.catch(()=>{}).then(async()=>{
    const database=await dkOpenLocalDB();
    try{
      await new Promise((resolve,reject)=>{
        const transaction=database.transaction(DK_LOCAL_STORE,"readwrite");
        const store=transaction.objectStore(DK_LOCAL_STORE);
        for(const record of copies)store.put(record);
        for(const key of remove)store.delete(key);
        transaction.oncomplete=resolve;
        transaction.onabort=()=>reject(transaction.error);
        transaction.onerror=()=>reject(transaction.error);
      });
    }finally{database.close();}
  });
  archiveStorageWrites=write;
  return write;
}
function archiveBuildingKey(building){
  return building.archiveClientId||String(building.id??"");
}
function archivePendingRecord(building){
  return {id:"pending:"+archiveBuildingKey(building),building};
}
function getDirtyArchiveIds(){
  const ids=readBrowserValue(DK_DIRTY_IDS_KEY,[]);
  return Array.isArray(ids)?ids.map(String):[];
}
function updateLegacyDirtyIds(){
  try{
    const ids=db.filter(building=>building.archivePending).map(archiveBuildingKey);
    if(ids.length){
      localStorage.setItem(DK_DIRTY_IDS_KEY,JSON.stringify(ids));
      localStorage.setItem("dk_archive_dirty_v1","1");
    }else{
      localStorage.removeItem(DK_DIRTY_IDS_KEY);
      localStorage.removeItem("dk_archive_dirty_v1");
    }
  }catch(error){console.warn("Archive storage unavailable",error);}
}
function markArchiveDirty(building,photos){
  if(!building.id&&!building.archiveClientId)building.archiveClientId=crypto.randomUUID();
  const old=building.archivePending;
  building.archivePending={
    mutation:crypto.randomUUID(),
    baseUpdatedAt:old?.baseUpdatedAt||building.archiveUpdatedAt||building.updated||"",
    photos:photos??old?.photos??null
  };
}
async function dkSaveArchiveSafe(list,backup=false){
  if(!Array.isArray(list))return {ok:false,error:new Error("Invalid archive")};
  try{
    const snapshot={id:"current",db:list,savedAt:new Date().toISOString()};
    await dkWriteRecords(backup?[snapshot,{...snapshot,id:"previous-local"}]:[snapshot]);
    return {ok:true,indexedOk:true};
  }catch(error){
    console.warn("Archive IndexedDB save failed",error);
    return {ok:false,error};
  }
}
async function dkLoadArchiveSafe(){
  const ids=new Set(getDirtyArchiveIds());
  let records=[];
  try{records=await dkReadRecords();}catch(error){console.warn("Archive IndexedDB read failed",error);}
  const stored=records.find(record=>record.id==="current")?.db;
  const compact=readBrowserValue("dk_archive_v9",[]);
  const backup=readBrowserValue("dk_passport_backup_v2",[]);
  const source=[stored,compact,backup].find(list=>Array.isArray(list)&&list.length)||[];
  const buildings=new Map();
  for(const building of source){
    if(!building||typeof building!=="object")continue;
    if(!building.id&&!building.archiveClientId)building.archiveClientId=crypto.randomUUID();
    if(!building.archivePending&&(ids.has(archiveBuildingKey(building))||(!building.id&&ids.has("__new__")))){
      const photos=building.photos?.some(url=>String(url).startsWith("data:"))
        ? {items:building.photos.map((url,index)=>({url,category:building.photo_categories?.[index]})),removed:[]}
        : null;
      markArchiveDirty(building,photos);
    }
    buildings.set(archiveBuildingKey(building),building);
  }
  for(const record of records){
    if(record.id.startsWith("pending:")&&record.building)buildings.set(archiveBuildingKey(record.building),record.building);
  }
  return [...buildings.values()];
}

function hydrateArchiveRecovery(record){
  const photos=new Map((record.files||[]).map(file=>[file.url,URL.createObjectURL(file.blob)]));
  const replace=url=>photos.get(url)||url;
  return {
    buildings:record.db.map(building=>({
      ...building,
      photos:building.photos.map(replace),
      _photo:replace(building._photo),
      photo_items:building.photo_items?.map(item=>({...item,url:replace(item.url)}))
    })),
    fieldwork:(record.fieldwork||[]).map(report=>({...report,image:replace(report.image)}))
  };
}

function dkAcknowledgeArchiveEdit(key,mutation,buildings){
  const snapshot=structuredClone({id:"current",db:buildings,savedAt:new Date().toISOString()});
  const write=archiveStorageWrites.catch(()=>{}).then(async()=>{
    const database=await dkOpenLocalDB();
    try{
      await new Promise((resolve,reject)=>{
        const transaction=database.transaction(DK_LOCAL_STORE,"readwrite");
        const store=transaction.objectStore(DK_LOCAL_STORE);
        const id="pending:"+key;
        const request=store.get(id);
        request.onsuccess=()=>{
          if(request.result&&request.result.building.archivePending?.mutation!==mutation)return;
          store.put(snapshot);
          store.delete(id);
        };
        transaction.oncomplete=resolve;
        transaction.onabort=()=>reject(transaction.error);
        transaction.onerror=()=>reject(transaction.error);
      });
    }finally{database.close();}
  });
  archiveStorageWrites=write;
  return write;
}
