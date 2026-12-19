'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {openHub}=require('./real-hub.cjs');
function options(env=process.env,platform=process.platform,base=__dirname){
 if(platform!=='win32')throw Error('Windows required');
 if(!env.LOCALAPPDATA||!path.win32.isAbsolute(env.LOCALAPPDATA))throw Error('LOCALAPPDATA missing');
 return {root:path.win32.join(env.LOCALAPPDATA,'DEXRIFT','HubData'),keyFile:path.join(base,'catalog-public.pem')};
}
function readKey(file){const st=fs.lstatSync(file);if(!st.isFile()||st.size>4096)throw Error('Invalid public key file');const k=crypto.createPublicKey(fs.readFileSync(file));if(k.asymmetricKeyType!=='ed25519')throw Error('Ed25519 required');return k;}
function readVersion(file){const st=fs.lstatSync(file);if(!st.isFile()||st.size>4096)throw Error('Invalid installation manifest');const m=JSON.parse(fs.readFileSync(file,'utf8'));if(m.product!=='DEXRIFT-HUB')throw Error('Invalid product');const v=m.hubReleaseVersion??(m.version==='1.0.0-alpha.1'?'1.0.0':m.version);require('./catalog.cjs').compare(v,v);return v;}
async function desktop({root,publicKey,fetcher,hubVersion='1.0.0',stdin=process.stdin,stdout=process.stdout,open=openHub,port=18787,startup=null}){
 let hub,closing=false,closePromise,statusTimer;const close=()=>{closing=true;return closePromise??=hub?.close();};
 // The tray owns stdin. EOF is also a shutdown request, including if the tray dies.
 stdin.once('end',close);stdin.once('error',close);stdin.resume();
 try{hub=await open({root,publicKey,fetcher,hubVersion,port,startup,stablePort:true,requestHubApply:version=>stdout.write("DEXRIFT_APPLY "+version+"\n")});if(closing){await close();return;}stdout.write(hub.url+'\n');if(hub.sync){let last='';const status=()=>{try{const line=trayStatus(hub);if(line!==last){last=line;stdout.write(line+'\n');}}catch{}};status();statusTimer=setInterval(status,3000);statusTimer.unref?.();}
 await new Promise((resolve,reject)=>{const done=()=>Promise.resolve(close()).then(resolve,reject);if(closing||stdin.readableEnded)done();else {stdin.once('end',done);stdin.once('error',done);}});
 }finally{clearInterval(statusTimer);await close();stdin.pause();}
}
function trayStatus(hub){const s=hub.sync.snapshot(),n=(s.counts?.updates||0)+Number(s.hub?.state==='update');const error=hub.runtime?.errors?.size||0;return 'DEXRIFT_STATUS '+(error||s.state==='unavailable'?'error':n?'updates':s.state==='online'?'ready':'offline')+' '+n;}
if(require.main===module){(async()=>{const {root,keyFile}=options();fs.mkdirSync(root,{recursive:true});if(fs.existsSync(path.join(path.dirname(root),'Hub-update-journal.json')))throw Error('Pending update recovery');await desktop({root:fs.realpathSync(root),publicKey:readKey(keyFile),startup:require('./preferences.cjs').windowsStartup(),hubVersion:readVersion(path.join(__dirname,'..','..','installation.json'))});})().catch(()=>{console.error('DEXRIFT startup/shutdown failed. Check installation, instance lock and catalog key.');process.exitCode=1;});}
module.exports={options,readKey,readVersion,desktop,trayStatus};
