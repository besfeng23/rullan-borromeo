// Private, device-local recovery for Calibugan discovery. Nothing in this
// IndexedDB database is plaintext: each draft or pending media blob is
// authenticated-encrypted with a key derived from the invitation fragment.
// The fragment/key is never saved. Losing the link means losing local recovery.
// Supabase remains the durable, versioned authority after a successful save.
const encoder=new TextEncoder();
const decoder=new TextDecoder();
const cacheName="calibugan-private-discovery-cache-v1";
const recordStores=["drafts","media"];
const asBytes=data=>data instanceof ArrayBuffer?data:new Uint8Array(data).buffer;

export function createDiscoveryCache(token, {database=typeof indexedDB==="undefined"?null:indexedDB,cryptoAPI=crypto}={}) {
  const tabId=cryptoAPI.randomUUID();
  const identifier=cryptoAPI.subtle.digest("SHA-256",encoder.encode("discovery-id\0"+token))
    .then(bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join(""));
  const aesKey=cryptoAPI.subtle.digest("SHA-256",encoder.encode("discovery-device-backup\0"+token))
    .then(bytes=>cryptoAPI.subtle.importKey("raw",bytes,{name:"AES-GCM"},false,["encrypt","decrypt"]));
  let databasePromise;
  function openDB(){
    if(!databasePromise){
      databasePromise=new Promise((resolve,reject)=>{
        if(!database) return reject(Error("On-device recovery is not supported."));
        const request=database.open(cacheName,1);
        request.onupgradeneeded=()=>{
          const db=request.result;
          for(const store of recordStores){
            if(!db.objectStoreNames.contains(store)){
              const object=db.createObjectStore(store,{keyPath:"key"});
              object.createIndex("invite","invite",{unique:false});
            }
          }
        };
        request.onsuccess=()=>resolve(request.result);
        request.onerror=()=>reject(request.error||Error("Cannot open protected device storage."));
        request.onblocked=()=>reject(Error("Close older questionnaire tabs and reopen."));
      });
    }
    return databasePromise;
  }
  async function encrypt(payload){
    const iv=cryptoAPI.getRandomValues(new Uint8Array(12));
    const ciphertext=await cryptoAPI.subtle.encrypt({name:"AES-GCM",iv},await aesKey,asBytes(payload));
    return {iv:Array.from(iv),ciphertext};
  }
  async function decrypt(record){
    const bytes=await cryptoAPI.subtle.decrypt({name:"AES-GCM",iv:new Uint8Array(record.iv)},await aesKey,record.ciphertext);
    return bytes;
  }
  async function transact(store,mode,work){
    const db=await openDB();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(store,mode),object=tx.objectStore(store);
      let value;
      try{value=work(object);}catch(error){tx.abort();reject(error);return;}
      tx.oncomplete=()=>resolve(value);
      tx.onabort=()=>reject(tx.error||Error("Protected local save interrupted."));
      tx.onerror=()=>reject(tx.error||Error("Protected local save failed."));
    });
  }
  async function entries(store){
    const invite=await identifier,db=await openDB();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(store,"readonly"),req=tx.objectStore(store).index("invite").getAll(invite);
      req.onsuccess=()=>resolve(req.result||[]);
      req.onerror=()=>reject(req.error||Error("Cannot read device recovery."));
    });
  }
  async function saveDraft(data){
    const invite=await identifier;
    const encrypted=await encrypt(encoder.encode(JSON.stringify(data)));
    return transact("drafts","readwrite",object=>object.put({
      ...encrypted,key:invite+":"+tabId,invite,updatedAt:Date.now()
    }));
  }
  async function loadDrafts(){
    const docs=await entries("drafts"),results=[];
    for(const doc of docs){
      try{
        const bytes=await decrypt(doc);
        const data=JSON.parse(decoder.decode(bytes));
        if(data&&typeof data==="object"&&!Array.isArray(data)){
          results.push({...data,updatedAt:doc.updatedAt});
        }
      }catch{
        // A malformed or undecryptable backup is never used to replace server data.
      }
    }
    return results.sort((a,b)=>b.updatedAt-a.updatedAt);
  }
  async function saveMedia(id,meta,blob){
    const invite=await identifier;
    if(!/^[0-9a-f-]{36}$/i.test(id)||!blob||typeof blob.arrayBuffer!=="function")
      throw Error("Invalid media backup.");
    const bytes=await blob.arrayBuffer(),encrypted=await encrypt(bytes);
    return transact("media","readwrite",object=>object.put({
      ...encrypted,key:invite+":"+id,invite,id,
      name:String(meta.name||"").slice(0,160),
      mime:String(meta.mime||"").slice(0,60),size:blob.size,
      question:Number(meta.question),updatedAt:Date.now()
    }));
  }
  async function pendingMedia(){
    return (await entries("media")).map(({id,name,mime,size,question,updatedAt})=>
      ({id,name,mime,size,question,updatedAt}));
  }
  async function readMedia(id){
    const invite=await identifier,db=await openDB();
    const doc=await new Promise((resolve,reject)=>{
      const tx=db.transaction("media","readonly"),req=tx.objectStore("media").get(invite+":"+id);
      req.onsuccess=()=>resolve(req.result||null);
      req.onerror=()=>reject(req.error||Error("Cannot restore recording."));
    });
    if(!doc)return null;
    const plaintext=await decrypt(doc);
    return {id:doc.id,name:doc.name,mime:doc.mime,question:doc.question,
      blob:new Blob([plaintext],{type:doc.mime})};
  }
  async function removeMedia(id){
    const invite=await identifier;
    return transact("media","readwrite",object=>object.delete(invite+":"+id));
  }
  async function clearAll(){
    const invite=await identifier,db=await openDB();
    for(const store of recordStores){
      const rows=await entries(store);
      await new Promise((resolve,reject)=>{
        const tx=db.transaction(store,"readwrite"),object=tx.objectStore(store);
        for(const row of rows)object.delete(row.key);
        tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
      });
    }
  }
  return {saveDraft,loadDrafts,saveMedia,pendingMedia,readMedia,removeMedia,clearAll};
}
