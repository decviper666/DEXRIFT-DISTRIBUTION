'use strict';
const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');
const {verifyEnvelope,listModules}=require('./catalog.cjs');
const {hubStatus}=require('./hub-update.cjs');
const URL='https://raw.githubusercontent.com/decviper666/DEXRIFT-DISTRIBUTION/main/catalog.json';
const MAX=2_100_000;
async function readEnvelope(fetcher,timeoutMs){
  const r=await fetcher(URL,{redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(timeoutMs),headers:{Accept:'application/json'}});
  if(r.status!==200||!r.body){await r.body?.cancel();throw Error('Catalogue HTTP indisponible');}
  const size=r.headers.get('content-length');if(size!==null&&(!/^\d+$/.test(size)||Number(size)>MAX)){await r.body.cancel();throw Error('Catalogue trop volumineux');}
  const reader=r.body.getReader(),chunks=[];let total=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX)throw Error('Catalogue trop volumineux');chunks.push(Buffer.from(value));}}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks,total).toString('utf8'));
}
function writeCache(file,envelope){
  fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.'+crypto.randomUUID()+'.tmp';
  try{const fd=fs.openSync(tmp,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(envelope));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(tmp,file);}finally{fs.rmSync(tmp,{force:true});}
}
class CatalogSync{
  constructor({cacheFile,publicKey,fetcher=globalThis.fetch,timeoutMs=15000,hubVersion='1.0.0',installed=()=>({}),localMetadata=()=>({}),installer,hubUpdater}={}){
    if(!cacheFile||!publicKey)throw Error('Cache et clé publique requis');
    Object.assign(this,{cacheFile,publicKey,fetcher,timeoutMs,hubVersion,installed,localMetadata,installer,hubUpdater});this.current=null;this.envelope=null;this.state='unavailable';this.error=null;this.pending=null;this.timer=null;this.lastSuccess=null;
    try{const st=fs.lstatSync(cacheFile);if(!st.isFile()||st.size>MAX)throw Error('Cache invalide');const e=JSON.parse(fs.readFileSync(cacheFile,'utf8'));this.current=verifyEnvelope(e,publicKey);this.envelope=e;this.state='cached';}catch(e){if(e.code!=='ENOENT')this.error='Cache non valide';}
  }
  refresh(){if(this.pending)return this.pending;this.pending=this._refresh().finally(()=>{this.pending=null;});return this.pending;}
  async _refresh(){
    try{const envelope=await readEnvelope(this.fetcher,this.timeoutMs);const verified=verifyEnvelope(envelope,this.publicKey,this.current);writeCache(this.cacheFile,envelope);this.current=verified;this.envelope=envelope;this.state='online';this.error=null;this.lastSuccess=new Date().toISOString();}
    catch(e){this.state=this.current?'cached':'unavailable';this.error='Synchronisation impossible : catalogue distant non disponible ou non valide';}
    return this.snapshot();
  }
  snapshot(){
    const local=this.installed();const rows=this.current?listModules(this.current.catalog,local,this.hubVersion):Object.entries(local).map(([id,installed])=>({id,installed,available:null,state:'unknown'}));
    const metadata=this.localMetadata();const fallback={id:'unclassified',name:'Other modules'};
    for(const row of rows){const saved=Object.hasOwn(metadata,row.id)?metadata[row.id]:null;if(saved?.source==='local'){row.source='local';row.state='unlisted';row.available=null;}row.name??=saved?.name??row.id;row.description??=saved?.description;row.platform??=saved?.platform??fallback;}
    const platforms=[...new Map(rows.map(r=>[r.platform.id,r.platform])).values()];
    const cat=this.current?.catalog;const news=[...(cat?.modules||[]),...(cat?.hub?[{...cat.hub,name:'DEXRIFT HUB'}]:[])].map(m=>({name:m.name,version:m.version,description:m.description,...m.releaseNews})).sort((a,b)=>(b.date||'').localeCompare(a.date||'')).slice(0,20);
    return {platforms,news,hub:hubStatus(this.current?.catalog,this.hubVersion,this.state==='online'&&!!this.hubUpdater,this.hubUpdater?.staged),state:this.state,sequence:this.current?.sequence??null,lastSuccess:this.lastSuccess,error:this.error,rows:rows.map(r=>({...r,action:this.state==='online'&&r.state==='available'?'install':this.state==='online'&&r.state==='update'?'update':null})),counts:{available:rows.filter(r=>r.state==='available').length,updates:rows.filter(r=>r.state==='update').length,installed:rows.filter(r=>r.installed!==null).length}};
  }
  async install(id){
    if(this.state!=='online'||!this.envelope||!this.installer)throw Error('Installation indisponible : actualiser le catalogue officiel');
    const row=this.snapshot().rows.find(r=>r.id===id);if(!row?.action)throw Error('Aucune installation ou mise à jour autorisée');
    const digest=this.current.digest;return this.installer.install(this.envelope,id,()=>this.state==='online'&&this.current?.digest===digest);
  }
  async stageHub(expectedVersion){
    if(this.state!=='online'||!this.envelope||!this.hubUpdater||!this.snapshot().hub.action)throw Error('HUB update unavailable');
    const verified=this.current;if(expectedVersion!==undefined&&verified.catalog.hub?.version!==expectedVersion)throw Error("Update changed; confirm again");
    return this.hubUpdater.stage(this.envelope,()=>this.state==='online'&&this.current?.digest===verified.digest);
  }
  start(intervalMs=3600000){if(!Number.isSafeInteger(intervalMs)||intervalMs<1000||intervalMs>2147483647)throw Error('Intervalle invalide');if(!this.timer){this.timer=setInterval(()=>{this.refresh().catch(()=>{});},intervalMs);this.timer.unref?.();}return this.refresh();}
  stop(){if(this.timer)clearInterval(this.timer);this.timer=null;}
}
module.exports={CatalogSync,URL,MAX};
