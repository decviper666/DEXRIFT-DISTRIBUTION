'use strict';
const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');
const {unpack}=require('../legacy/DEC-LABS-HUB-2.1.0/zip.js');
const {verifyEnvelope,verifyArchive,compare}=require('./catalog.cjs');
const {downloadArchive}=require('./download.cjs');
const {schema}=require('./lifecycle.cjs');
const exists=p=>fs.existsSync(p);const rm=p=>fs.rmSync(p,{recursive:true,force:true});
const check=(v,m)=>{if(!v)throw Error(m);};
const idOK=id=>typeof id==='string'&&/^[a-z][a-z0-9-]{1,39}$/.test(id)&&!['constructor','prototype'].includes(id);
function parseArchive(entry,bytes,reserved){
  verifyArchive(entry,bytes);const files=unpack(bytes);let m;
  try{m=JSON.parse(files.get('module.json').toString('utf8'));}catch{throw Error('module.json absent ou invalide');}
  check(m&&m.api===1&&m.id===entry.id&&m.version===entry.version,'Manifeste différent du catalogue signé');
  check(typeof m.name==='string'&&m.name.trim()&&m.name.length<=70,'Nom invalide');
  for(const field of ['name','minHubVersion','description','isNew'])if(entry[field]!==undefined&&m[field]!==undefined)check(m[field]===entry[field],'Manifeste différent du catalogue signé');
  if(entry.platform!==undefined||m.platform!==undefined)check(m.platform&&entry.platform&&m.platform.id===entry.platform.id&&m.platform.name===entry.platform.name,'Plateforme différente du catalogue signé');
  check(typeof m.entry==='string'&&/^[-a-zA-Z0-9_/]+\.(js|cjs)$/.test(m.entry)&&files.has(m.entry),'Entrée JS invalide');
  check(Array.isArray(m.ports)&&m.ports.length<=8&&new Set(m.ports).size===m.ports.length&&m.ports.every(p=>Number.isInteger(p)&&p>=1024&&p<=65535&&!reserved.includes(p)),'Ports invalides');
  check(m.page===undefined||(typeof m.page==='string'&&/^[-a-zA-Z0-9_/]+\.html$/.test(m.page)&&files.has(m.page)),'Page invalide');
  schema(m);
  return {files,manifest:m};
}
function copyData(source,target){
  if(!exists(source)){fs.mkdirSync(target,{recursive:true});return;}
  // Refuse links and special files rather than following them into unrelated data.
  const stat=fs.lstatSync(source);check(stat.isDirectory()&&!stat.isSymbolicLink(),'Données non valides');
  fs.mkdirSync(target,{recursive:true});
  for(const name of fs.readdirSync(source)){const a=path.join(source,name),b=path.join(target,name),s=fs.lstatSync(a);if(s.isDirectory())copyData(a,b);else{check(s.isFile()&&!s.isSymbolicLink(),'Lien ou fichier spécial dans les données');fs.copyFileSync(a,b,fs.constants.COPYFILE_EXCL);}}
}
// Prototype: single engine instance, owned private root, injected runtime (no module execution here).
class Installer{
  constructor(root,{publicKey,hubVersion='1.0.0',runtime,reservedPorts=[18786],fetcher}={}){
    check(publicKey&&runtime&&['isRunning','stop','start','healthy'].every(k=>typeof runtime[k]==='function'),'Runtime et clé publique requis');
    this.root=path.resolve(root);this.publicKey=publicKey;this.hubVersion=hubVersion;this.runtime=runtime;this.reservedPorts=reservedPorts;this.fetcher=fetcher;this.busy=false;this.previous=null;
    this.modules=path.join(this.root,'modules');this.transactions=path.join(this.root,'transactions');for(const p of [this.modules,this.transactions])fs.mkdirSync(p,{recursive:true});
  }
  live(id){check(idOK(id),'Identifiant invalide');return path.join(this.modules,id);}
  read(id){const p=this.live(id);return exists(p)?JSON.parse(fs.readFileSync(path.join(p,'state.json'),'utf8')):null;}
  // Call before starting any modules. Restores uncommitted transactions; returns IDs to restart if previously running.
  recover(){check(!this.busy,'Installation en cours');const restart=[];for(const name of fs.readdirSync(this.transactions)){const tx=path.join(this.transactions,name);if(/^done-[a-f0-9-]+$/.test(name)){rm(tx);continue;}check(idOK(name),'Transaction inconnue');const marker=path.join(tx,'journal.json');if(!exists(marker)){check(!exists(path.join(tx,'backup')),'Journal manquant avec sauvegarde');rm(tx);continue;}const j=JSON.parse(fs.readFileSync(marker,'utf8'));check(j.id===name&&typeof j.hadOld==='boolean'&&typeof j.wasRunning==='boolean','Journal invalide');this.rollback(tx,j);if(j.wasRunning)restart.push(name);}return restart;}
  rollback(tx,j){const live=this.live(j.id),backup=path.join(tx,'backup');if(exists(backup)){rm(live);fs.renameSync(backup,live);}else if(!j.hadOld)rm(live);rm(tx);}
  async installLocal(bytes,officialIds=[]){
    check(!this.busy,'Installation déjà en cours');this.busy=true;
    try{
      check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=16*1024*1024,'Archive invalide');
      const raw=unpack(bytes),m=JSON.parse(raw.get('module.json').toString('utf8'));
      check(idOK(m.id)&&m.id!=='hub'&&!officialIds.includes(m.id),'Identifiant officiel réservé');
      compare(m.version,m.version);check(compare(this.hubVersion,m.minHubVersion)>=0,'HUB incompatible');
      const entry={id:m.id,version:m.version,name:m.name,minHubVersion:m.minHubVersion,platform:m.platform,description:m.description,size:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
      require('./catalog.cjs').validate({schemaVersion:1,channel:'stable',status:'published',sequence:1,modules:[{...entry,url:'https://github.com/decviper666/DEXRIFT-DISTRIBUTION/releases/download/'+m.id+'-v'+m.version+'/'+m.id+'-'+m.version+'.zip'}]});
      const {files,manifest}=parseArchive(entry,bytes,[...this.reservedPorts,...Array.from({length:20},(_,i)=>18787+i)]);const old=this.read(m.id);
      check(!old||old.source==='local','Module officiel installé');check(!old||compare(m.version,old.manifest.version)>0,'Version identique ou ancienne');
      check(!old||!await this.runtime.isRunning(m.id),'Désactiver le module local avant mise à jour');
      for(const other of fs.readdirSync(this.modules))if(other!==m.id)check(!this.read(other).manifest.ports.some(p=>manifest.ports.includes(p)),'Conflit de port');
      const tx=path.join(this.transactions,m.id),stage=path.join(tx,'stage'),live=this.live(m.id);check(!exists(tx),'Récupération requise');fs.mkdirSync(tx);
      const j={id:m.id,hadOld:!!old,wasRunning:false};
      try{fs.writeFileSync(path.join(tx,'journal.json'),JSON.stringify(j),{flag:'wx'});
        fs.mkdirSync(path.join(stage,'code'),{recursive:true});for(const [name,value] of files){const f=path.join(stage,'code',...name.split('/'));fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,value,{flag:'wx'});}
        copyData(path.join(live,'data'),path.join(stage,'data'));fs.writeFileSync(path.join(stage,'state.json'),JSON.stringify({manifest,auto:false,source:'local',catalogMetadata:{name:m.name,platform:m.platform,description:m.description,source:'local'}}),{flag:'wx'});
        if(old)fs.renameSync(live,path.join(tx,'backup'));fs.renameSync(stage,live);const done=path.join(this.transactions,'done-'+crypto.randomUUID());fs.renameSync(tx,done);try{rm(done);}catch{}return {id:m.id,version:m.version,source:'local'};
      }catch(e){this.rollback(tx,j);throw e;}
    }finally{this.busy=false;}
  }
  async install(envelope,id,isCurrent=()=>true){
    check(!this.busy,'Installation déjà en cours');this.busy=true;
    try{
      const signed=verifyEnvelope(envelope,this.publicKey,this.previous);this.previous=signed;
      const entry=signed.catalog.modules.find(m=>m.id===id);check(entry,'Module absent du catalogue officiel');
      check(compare(this.hubVersion,entry.minHubVersion)>=0,'HUB incompatible');
      const old=this.read(id);check(old?.source!=='local','Module local : désinstaller avant installation officielle');check(!old||compare(entry.version,old.manifest.version)>0,'Version identique ou ancienne');
      const bytes=await downloadArchive(entry,{fetcher:this.fetcher});check(isCurrent(),'Catalogue modifié pendant le téléchargement');const {files,manifest}=parseArchive(entry,bytes,this.reservedPorts);
      for(const other of fs.readdirSync(this.modules)){if(other!==id){const state=this.read(other);check(!state.manifest.ports.some(p=>manifest.ports.includes(p)),'Conflit de port');}}
      const tx=path.join(this.transactions,id),stage=path.join(tx,'stage'),live=this.live(id);check(!exists(tx),'Récupération requise avant installation');
      fs.mkdirSync(tx);const j={id,hadOld:!!old,wasRunning:false};let stopped=false,attempted=false,committed=false;
      try{
        j.wasRunning=!!old&&await this.runtime.isRunning(id);fs.writeFileSync(path.join(tx,'journal.json'),JSON.stringify(j),{flag:'wx'});
        fs.mkdirSync(path.join(stage,'code'),{recursive:true});for(const [name,value] of files){const f=path.join(stage,'code',...name.split('/'));fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,value,{flag:'wx'});}
        if(j.wasRunning){await this.runtime.stop(id);stopped=true;}
        copyData(path.join(live,'data'),path.join(stage,'data'));
        fs.writeFileSync(path.join(stage,'state.json'),JSON.stringify({manifest,auto:old?.auto??false,catalogMetadata:{name:entry.name,...(entry.platform?{platform:entry.platform}:{}),...(entry.description?{description:entry.description}:{})}}),{flag:'wx'});
        if(old)fs.renameSync(live,path.join(tx,'backup'));fs.renameSync(stage,live);
        attempted=true;await this.runtime.start(id,live);check(await this.runtime.healthy(id),'Échec du contrôle de santé');
        if(!j.wasRunning)await this.runtime.stop(id);
        check(isCurrent(),'Catalogue modifié pendant l’installation');
        // Rename transaction directory is the logical commit point; cleanup can be retried on restart.
        const done=path.join(this.transactions,'done-'+crypto.randomUUID());fs.renameSync(tx,done);committed=true;try{rm(done);}catch{}
        return {id,version:manifest.version,wasRunning:j.wasRunning};
      }catch(err){
        if(committed)throw err;
        // If a runtime cannot be stopped, leave journal and backup intact for offline recovery.
        if(attempted){try{await this.runtime.stop(id);}catch(e){throw new AggregateError([err,e],'Arrêt impossible : récupération hors ligne requise');}}
        this.rollback(tx,j);
        if(stopped&&j.wasRunning){try{await this.runtime.start(id,live);check(await this.runtime.healthy(id),'Ancienne version non saine');}catch(e){throw new AggregateError([err,e],'Ancienne version restaurée mais redémarrage en échec');}}
        throw err;
      }
    }finally{this.busy=false;}
  }
}
module.exports={Installer,parseArchive};
