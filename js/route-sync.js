function createRouteSync(onChange,onStatus){
  const guestKey="dk_routes_v1";
  const guestRoutes=()=>{
    const list=readBrowserValue(guestKey,[]);
    return Array.isArray(list)?list.filter(item=>item&&Array.isArray(item.stops)):[];
  };
  let session=null;
  let sessionChange=0;
  let writes=Promise.resolve();

  function enqueue(work){
    const next=writes.catch(()=>{}).then(work);
    writes=next;
    return next;
  }
  function list(state){
    return Object.values(state.entries)
      .filter(item=>item.route)
      .map(item=>item.route)
      .sort((a,b)=>(b.updated||"").localeCompare(a.updated||""));
  }
  function newEdit(route,revision=0){
    return {route,revision,mutation:crypto.randomUUID()};
  }
  async function saveState(state){
    await dkWriteRecords([{id:"routes:"+state.owner,entries:state.entries}]);
  }
  function show(state){
    if(session!==state)return;
    onChange(list(state));
  }
  function status(state,text){
    if(session===state)onStatus(text);
  }
  async function connect(owner){
    const request=++sessionChange;
    return enqueue(async()=>{
      if(request!==sessionChange)return;
      if(!owner){
        session=null;
        onChange(guestRoutes());
        onStatus("Routes are saved in this browser. Sign in to sync across devices.");
        return;
      }
      if(session?.owner===owner){await sync(session);return;}
      let cached;
      try{cached=await dkReadRecords("routes:"+owner);}
      catch(error){onStatus("Route storage is unavailable.");return;}
      if(request!==sessionChange)return;
      const state={owner,entries:Object.assign(Object.create(null),cached?.entries)};
      session=state;
      const guestOwner=await dkReadRecords("route-guest-owner").catch(()=>null);
      if(!guestOwner){
        for(const route of guestRoutes()){
          if(/^[A-Za-z0-9-]{1,64}$/.test(String(route.id))){
            state.entries[route.id]??=newEdit(route);
          }
        }
        try{
          await dkWriteRecords([{id:"route-guest-owner",owner},{id:"routes:"+owner,entries:state.entries}]);
        }catch(error){onStatus("Browser routes could not be copied to this account.");}
      }
      show(state);
      await sync(state);
    });
  }
  async function send(state,id,entry){
    const payload={route:entry.route,mutation_id:entry.mutation,revision:entry.revision+1};
    const select="id,route,revision,mutation_id";
    const from=()=>supabaseClient.from("archive_routes");
    const write=entry.revision
      ? await from().update(payload).eq("owner_id",state.owner).eq("id",id).eq("revision",entry.revision).select(select).maybeSingle()
      : await from().insert({...payload,id,owner_id:state.owner}).select(select).single();
    if(write.data)return write.data;
    if(write.error&&write.error.code!=="23505")throw write.error;
    const current=await from().select(select).eq("owner_id",state.owner).eq("id",id).maybeSingle();
    if(current.error)throw current.error;
    if(current.data?.mutation_id===entry.mutation)return current.data;
    return null;
  }
  async function sync(state){
    if(session!==state||!supabaseClient||recoveryActive)return;
    status(state,"Syncing routes…");
    try{
      const {data,error}=await supabaseClient.from("archive_routes")
        .select("id,route,revision,mutation_id").eq("owner_id",state.owner);
      if(error)throw error;
      const cloud=new Map((data||[]).map(row=>[row.id,row]));
      let conflict=false;
      for(const [id,original] of Object.entries(state.entries)){
        if(!original.mutation)continue;
        const saved=await send(state,id,original);
        if(saved){
          cloud.set(id,saved);
          state.entries[id]={route:saved.route,revision:saved.revision};
          await saveState(state);
          continue;
        }
        const latest=await supabaseClient.from("archive_routes").select("id,route,revision")
          .eq("owner_id",state.owner).eq("id",id).maybeSingle();
        if(latest.error)throw latest.error;
        if(latest.data)cloud.set(id,latest.data);else cloud.delete(id);
        if(original.route){
          const copyId=crypto.randomUUID();
          const copy={...original.route,id:copyId,name:`${original.route.name} (local copy)`};
          state.entries[copyId]=newEdit(copy);
        }
        delete state.entries[id];
        conflict=true;
        await saveState(state);
      }
      for(const id of Object.keys(state.entries)){
        if(!state.entries[id].mutation&&!cloud.has(id))delete state.entries[id];
      }
      for(const [id,row] of cloud){
        if(!state.entries[id]?.mutation)state.entries[id]={route:row.route,revision:row.revision};
      }
      await saveState(state);
      show(state);
      status(state,conflict?"A route changed on another device. Local edits were kept as a separate copy.":"Routes synced to this account.");
      if(conflict)window.setTimeout(()=>refresh(),500);
    }catch(error){
      console.warn("Route sync failed",error);
      show(state);
      status(state,"Route sync unavailable. Saved browser routes are available here.");
    }
  }
  async function save(id,route){
    const state=session;
    return enqueue(async()=>{
      if(state!==session)throw new Error("Account changed while saving the route.");
      if(!state){
        const routes=guestRoutes().filter(item=>item.id!==id);
        if(route)routes.unshift(route);
        localStorage.setItem(guestKey,JSON.stringify(routes));
        return route;
      }
      const prior=state.entries;
      const entries=Object.assign(Object.create(null),prior);
      entries[id]=newEdit(route,entries[id]?.revision);
      state.entries=entries;
      try{await saveState(state);}
      catch(error){state.entries=prior;throw error;}
      status(state,"Saved in this browser · awaiting sync.");
      queueMicrotask(()=>refresh());
      return route;
    });
  }
  function refresh(){
    const state=session;
    if(state)return enqueue(()=>sync(state));
  }
  window.addEventListener("online",refresh);
  window.addEventListener("focus",refresh);
  return {save,connect,guestRoutes};
}
