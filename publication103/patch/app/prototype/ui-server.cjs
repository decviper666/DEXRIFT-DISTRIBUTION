'use strict';
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const dir=path.join(__dirname,'ui');
const assets={'/app.js':['app.js','application/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8'],'/manifest.webmanifest':['manifest.webmanifest','application/manifest+json'],'/sw.js':['sw.js','application/javascript; charset=utf-8'],'/icon-192.png':['icon-192.png','image/png'],'/icon-512.png':['icon-512.png','image/png']};
function createUiServer(sync,{demo=false,lifecycle=null,widgetAccess=null,preferences=null,requestHubApply=null}={}){
 if(!sync||!['snapshot','refresh','install'].every(k=>typeof sync[k]==='function'))throw Error('CatalogSync requis');
 async function snapshot(){const snap=sync.snapshot();if(lifecycle){for(const row of snap.rows){if(row.installed!==null){try{Object.assign(row,await lifecycle.status(row.id));}catch{row.controlError=true;}}}}return {...snap,busy,demo,controls:!!lifecycle,localInstall:typeof lifecycle?.installer?.installLocal==='function',...(preferences?{preferences:preferences.snapshot()}:{})};}
 const token=crypto.randomBytes(32).toString('hex');let busy=false;
 const server=http.createServer({requestTimeout:30000,headersTimeout:10000,keepAliveTimeout:5000},async(req,res)=>{
  const send=(status,body,type='application/json; charset=utf-8')=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"});res.end(type.startsWith('application/json')?JSON.stringify(body):body);};
  const origin=`http://127.0.0.1:${server.address().port}`;
  if(req.headers.host!==origin.slice(7))return send(403,{error:'forbidden'});
  // Separate read-only widget channel. Disabled until explicit pairing configuration.
  const match=/^\/widget\/v1\/status\/([a-z][a-z0-9-]{1,39})$/.exec(req.url);
  if(match){const id=match[1],access=widgetAccess instanceof Map?widgetAccess.get(id):null;const o=req.headers.origin;
   if(!access||typeof access.token!=='string'||access.token.length<32||(o&&!access.origins?.includes(o)))return send(403,{error:'forbidden'});
   if(o){res.setHeader('Access-Control-Allow-Origin',o);res.setHeader('Vary','Origin');}
   if(req.method==='OPTIONS'&&o&&req.headers['access-control-request-method']==='GET'){res.setHeader('Access-Control-Allow-Methods','GET');res.setHeader('Access-Control-Allow-Headers','X-Dexrift-Widget-Token');res.writeHead(204);return res.end();}
   const supplied=req.headers['x-dexrift-widget-token'];const good=typeof supplied==='string'&&Buffer.byteLength(supplied)===Buffer.byteLength(access.token)&&crypto.timingSafeEqual(Buffer.from(supplied),Buffer.from(access.token));
   if(req.method!=='GET'||!good)return send(403,{error:'forbidden'});
   try{const snap=sync.snapshot(),r=snap.rows.find(x=>x.id===id);if(!r)return send(404,{error:'not_found'});const active=r.installed!==null&&lifecycle?!!(await lifecycle.status(id)).active:false;return send(200,{api:1,id,installed:r.installed,available:r.available,active,updateAvailable:r.state==='update',catalogState:snap.state});}catch{return send(503,{error:'status_unavailable'});}
  }
  if(req.headers.origin&&req.headers.origin!==origin)return send(403,{error:'forbidden'});
  const p=req.url;
  try{
   if(req.method==='GET'&&p==='/')return send(200,fs.readFileSync(path.join(dir,'index.html'),'utf8').replace('__TOKEN__',token).replace('</head>',demo?'<meta name="dexrift-demo" content="true"></head>':'</head>'),'text/html; charset=utf-8');
   if(req.method==='GET'&&Object.hasOwn(assets,p)){const [name,type]=assets[p];return send(200,fs.readFileSync(path.join(dir,name)),type);}
   if(!p.startsWith('/api/'))return send(404,{error:'not_found'});
   if(req.headers['x-dexrift-token']!==token)return send(403,{error:'forbidden'});
   if(req.method==='GET'&&p==='/api/state')return send(200,await snapshot());
   if(req.method==='GET'&&p==='/api/diagnostics'&&lifecycle)return send(200,await lifecycle.diagnostics(sync.snapshot().rows));
   const controls=['/api/module/active','/api/module/auto','/api/module/config','/api/module/admin','/api/module/save','/api/module/remove'];
   if(req.method!=='POST'||!['/api/refresh','/api/install','/api/hub/stage',...(requestHubApply?['/api/hub/apply']:[]),...(preferences?['/api/preferences']:[]),...(lifecycle?controls:[]),...(typeof lifecycle?.installer?.installLocal==='function'?['/api/module/local']:[])].includes(p))return send(404,{error:'not_found'});
   if(req.headers.origin!==origin||req.headers['content-type']!=='application/json')return send(403,{error:'forbidden'});
   if(busy)return send(409,{error:'busy'});busy=true;
   try{
    const chunks=[];let total=0;for await(const chunk of req){total+=chunk.length;if(total>(p==='/api/module/local'?22400000:p==='/api/module/save'||p==='/api/module/admin'?16384:1024)){return send(413,{error:'too_large'});}chunks.push(chunk);}
    let data;try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,total)));}catch{return send(400,{error:'invalid'});}
    if(!data||typeof data!=='object'||Array.isArray(data))return send(400,{error:'invalid'});
    if(p==='/api/module/local'){if(data.confirm!==true||Object.keys(data).length!==2||typeof data.archive!=='string'||data.archive.length>22369624)return send(400,{error:'invalid'});const bytes=Buffer.from(data.archive,'base64');if(bytes.toString('base64')!==data.archive)return send(400,{error:'invalid'});await lifecycle.installer.installLocal(bytes,sync.current?.catalog.modules.map(m=>m.id)||[]);}
    else if(p==='/api/preferences'){preferences.save(data);}
    else if(p==='/api/refresh'){if(Object.keys(data).length)return send(400,{error:'invalid'});await sync.refresh();}
    else if(p==='/api/hub/stage'){if(Object.keys(data).length)return send(400,{error:'invalid'});if(typeof sync.stageHub!=='function'||!sync.snapshot().hub?.action)return send(409,{error:'unavailable'});await sync.stageHub();}
    else if(p==='/api/hub/apply'){if(Object.keys(data).length!==1||typeof data.version!=='string'||data.version!==sync.snapshot().hub?.available||!sync.snapshot().hub?.action)return send(409,{error:'unavailable'});const staged=await sync.stageHub(data.version);if(staged.version!==data.version||sync.snapshot().hub?.available!==data.version)throw Error('Update changed');res.once('finish',()=>requestHubApply(data.version));}
    else if(p==='/api/install'){if(Object.keys(data).length!==1||typeof data.id!=='string'||!/^[a-z][a-z0-9-]{1,39}$/.test(data.id))return send(400,{error:'invalid'});const row=sync.snapshot().rows.find(x=>x.id===data.id);if(!row?.action)return send(409,{error:'unavailable'});await sync.install(data.id);}
    else {const id=data.id;if(typeof id!=='string'||!/^[a-z][a-z0-9-]{1,39}$/.test(id)||['constructor','prototype'].includes(id))return send(400,{error:'invalid'});const row=sync.snapshot().rows.find(x=>x.id===id);if(!row||row.installed===null)return send(409,{error:'unavailable'});const fields=Object.keys(data);if(p.endsWith('/active')||p.endsWith('/auto')){if(fields.length!==2||typeof data.value!=='boolean')return send(400,{error:'invalid'});await (p.endsWith('/active')?lifecycle.setActive(id,data.value):lifecycle.setAuto(id,data.value));}else if(p.endsWith('/admin')){if(fields.length!==3||!Object.hasOwn(data,'action')||!Object.hasOwn(data,'values'))return send(400,{error:'invalid'});return send(200,await lifecycle.admin(id,data.action,data.values));}else if(p.endsWith('/save')){if(!Object.hasOwn(data,'values')||!fields.every(k=>['id','values','apply'].includes(k))||Object.hasOwn(data,'apply')&&typeof data.apply!=='boolean')return send(400,{error:'invalid'});await lifecycle.saveConfig(id,data.values,{apply:data.apply===true});}else{if(fields.length!==1)return send(400,{error:'invalid'});if(p.endsWith('/config'))return send(200,await lifecycle.config(id));await lifecycle.uninstall(id);}}
    return send(200,{...await snapshot(),busy:false});
   }catch{return send(409,{error:'operation_failed'});}finally{busy=false;}
  }catch{return send(500,{error:'internal'});}
 });
 return server;
}
module.exports={createUiServer};
