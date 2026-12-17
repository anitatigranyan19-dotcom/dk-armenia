let passportDraftTimer=null;
let passportDraftGeneration=0;

function passportDraftKey(){
  return editing<0?"new":archiveBuildingKey(db[editing]);
}
function queuePassportDraft(){
  if(recoveryActive||document.getElementById("editorOverlay").style.display==="none")return;
  const key=passportDraftKey();
  if(!key)return;
  passportDraftGeneration++;
  const values={};
  for(const field of document.querySelectorAll("#editorOverlay input[id],#editorOverlay select[id],#editorOverlay textarea[id]")){
    if(field.type!=="file")values[field.id]=field.type==="checkbox"?field.checked:field.value;
  }
  const record={
    id:"draft:"+key,
    values,
    photos:window.editPhotoItems||[],
    removedPhotos:window.editPhotoRemovedUrls||[],
    photosChanged:!!window.editPhotoItemsChanged,
    selection:readEditorSelection(),
    fields:readEditorPassportFields()
  };
  clearTimeout(passportDraftTimer);
  const status=document.getElementById("passportDraftStatus");
  status.textContent="Saving draft…";
  passportDraftTimer=setTimeout(async()=>{
    try{
      await dkWriteRecords([record]);
      if(passportDraftKey()===key)status.textContent="Draft saved in this browser.";
    }catch(error){
      if(passportDraftKey()===key)status.textContent="Draft storage unavailable. Keep this editor open.";
    }
  },150);
}
window.discardPassportDraftTimer=()=>{
  clearTimeout(passportDraftTimer);
  passportDraftGeneration++;
};
window.restorePassportDraft=async()=>{
  const key=passportDraftKey();
  const generation=++passportDraftGeneration;
  const status=document.getElementById("passportDraftStatus");
  status.textContent="";
  try{
    const record=await dkReadRecords("draft:"+key);
    if(!record||passportDraftGeneration!==generation||document.getElementById("editorOverlay").style.display==="none")return;
    for(const [id,value] of Object.entries(record.values)){
      const field=document.getElementById(id);
      if(!field)continue;
      if(field.type==="checkbox")field.checked=value;
      else field.value=value;
    }
    window.editPhotoItems=record.photos||[];
    window.editPhotoRemovedUrls=record.removedPhotos||[];
    window.editPhotoItemsChanged=record.photosChanged;
    const passport={extra_data:{selection:record.selection,passportFields:record.fields}};
    renderPhotoManager();
    renderEditorSelection(passport);
    renderEditorPassportFields(passport);
    status.textContent="Recovered this building’s local draft.";
  }catch(error){
    console.warn("Passport draft recovery failed",error);
  }
};
for(const event of ["input","change"]){
  document.getElementById("editorOverlay").addEventListener(event,queuePassportDraft);
}
document.getElementById("editorOverlay").addEventListener("click",event=>{
  if(event.target.closest("#addPassportCustomField,[data-delete-passport-field]"))queueMicrotask(queuePassportDraft);
});
