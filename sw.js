'use strict';
const base=new URL(self.registration.scope), prefix=base.pathname+'material/', sessions=new Map(), pending=new Map();
const enc=new TextEncoder();
function isCover(client){
 if(!client?.url)return false;
 const u=new URL(client.url);
 return u.origin===base.origin&&(u.pathname===base.pathname||u.pathname===base.pathname+'index.html');
}
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
function register(client,info){
 if(!isCover(client)||!info?.key||!info.records||!(/^[a-f0-9]{32}$/.test(info.sid)))return false;
 sessions.set(info.sid,{...info,owner:client.id,cache:new Map()});
 return true;
}
self.addEventListener('message',e=>{
 if(!isCover(e.source))return;
 const x=e.data;
 if(x?.tipo==='abrir')e.ports[0]?.postMessage(register(e.source,x));
 if(x?.tipo==='cerrar'){
  if(sessions.get(x.sid)?.owner===e.source.id)sessions.delete(x.sid);
  e.ports[0]?.postMessage(true);
 }
});
async function recover(sid){
 const clients=(await self.clients.matchAll({type:'window',includeUncontrolled:true})).filter(isCover);
 if(!clients.length)return null;
 return new Promise(resolve=>{
  let left=clients.length;
  const t=setTimeout(()=>resolve(null),4500);
  for(const c of clients){
   const ch=new MessageChannel();
   ch.port1.onmessage=e=>{
    ch.port1.close();
    if(e.data?.sid===sid && register(c,e.data)){clearTimeout(t);resolve(sessions.get(sid))}
    else if(--left===0){clearTimeout(t);resolve(null)}
   };
   c.postMessage({tipo:'reanudar',sid},[ch.port2]);
  }
 });
}
async function current(sid){
 const s=sessions.get(sid);
 if(s){
  if(isCover(await self.clients.get(s.owner)))return s;
  sessions.delete(sid);
 }
 if(!pending.has(sid))pending.set(sid,recover(sid).finally(()=>pending.delete(sid)));
 return pending.get(sid);
}
async function readBlock(s,id){
 if(!/^[a-f0-9]{32}$/.test(id))throw Error('bloque');
 for(let attempt=0;attempt<3;attempt++){
  try{
   const r=await fetch(new URL('b/'+id+'.bin',base),{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:attempt?'reload':'default',signal:AbortSignal.timeout(60000)});
   if(!r.ok)throw Error('descarga');
   const b=new Uint8Array(await r.arrayBuffer());
   return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:b.slice(0,12),additionalData:enc.encode(id)},s.key,b.slice(12)));
  }catch(err){if(attempt===2)throw err}
 }
}
function block(s,id){
 const cached=s.cache.get(id);
 if(cached){s.cache.delete(id);s.cache.set(id,cached);return cached}
 const task=readBlock(s,id).catch(err=>{s.cache.delete(id);throw err});
 s.cache.set(id,task);
 if(s.cache.size>10)s.cache.delete(s.cache.keys().next().value);
 return task;
}
function rangeFor(header,size){
 const a=/^bytes=(\d*)-(\d*)$/i.exec(header||'');
 if(!a||(!a[1]&&!a[2]))return null;
 const lo=a[1]?Number(a[1]):Math.max(0,size-Number(a[2]));
 const hi=a[1]&&a[2]?Math.min(Number(a[2]),size-1):size-1;
 return lo<=hi&&lo>=0&&Number.isSafeInteger(hi)?[lo,hi]:null;
}
const basic={'Cache-Control':'private, no-store, max-age=0','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
function errorResponse(code){return new Response('Material no disponible. Vuelve a la portada para abrir el método.',{status:code,headers:{...basic,'Content-Type':'text/plain; charset=utf-8'}})}
// Add the download helper to reader pages after decryption. Preserve the
// encrypted originals, media byte ranges and non-navigation requests.
function withDownloads(stream){
 const tag='<script defer src="'+base.pathname+'descargas.js?v=3"></script>';
 const marker='<meta charset="utf-8">';
 let head='',done=false;
 return stream.pipeThrough(new TextDecoderStream()).pipeThrough(new TransformStream({
  transform(chunk,out){
   if(done){out.enqueue(chunk);return}
   head+=chunk;
   if(head.includes(marker)||head.length>=1024){
    out.enqueue(head.replace(marker,marker+tag));
    head='';done=true;
   }
  },
  flush(out){if(head)out.enqueue(head)}
 })).pipeThrough(new TextEncoderStream());
}
async function serve(request,url){
 if(!['GET','HEAD'].includes(request.method))return errorResponse(405);
 const parts=url.pathname.slice(prefix.length).split('/'),sid=parts.shift();
 if(!/^[a-f0-9]{32}$/.test(sid))return errorResponse(404);
 const s=await current(sid);
 if(!s)return request.mode==='navigate'?Response.redirect(base.href):errorResponse(403);
 let name;
 try{name=decodeURIComponent(parts.join('/')).normalize('NFC')}catch{return errorResponse(400)}
 if(!Object.hasOwn(s.records,name))return errorResponse(404);
 const {size,type,ids,zip}=s.records[name];
 const h=new Headers({...basic,'Content-Type':type,'Accept-Ranges':'bytes'});
 if(type.startsWith('text/html'))h.set('Content-Security-Policy',"default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; base-uri 'self'; form-action 'none'; frame-ancestors 'self'");
 const range=request.headers.get('Range');
 const bounds=range?rangeFor(range,size):[0,size-1];
 if(!bounds){h.set('Content-Range','bytes */'+size);return new Response(null,{status:416,headers:h})}
 const [lo,hi]=bounds;
 if(range)h.set('Content-Range','bytes '+lo+'-'+hi+'/'+size);
 h.set('Content-Length',String(hi-lo+1));
 const init={status:range?206:200,headers:h};
 if(request.method==='HEAD'||!size)return new Response(null,init);
 let i=zip?0:Math.floor(lo/s.B),last=zip?ids.length-1:Math.floor(hi/s.B),canceled=false;
 let stream=new ReadableStream({
  async pull(out){
   if(canceled)return;
   if(!sessions.has(sid))throw Error('cerrado');
   const buf=await block(s,ids[i]);
   if(canceled)return;
   const offset=i*s.B;
   out.enqueue(zip?buf:buf.subarray(Math.max(0,lo-offset),Math.min(buf.length,hi+1-offset)));
   if(++i>last)out.close();
  },cancel(){canceled=true}
 });
 if(zip){
  stream=stream.pipeThrough(new DecompressionStream('gzip'));
  if(range){
   const data=new Uint8Array(await new Response(stream).arrayBuffer());
   return new Response(data.subarray(lo,hi+1),init);
  }
 }
 if(!range&&request.mode==='navigate'&&type.startsWith('text/html')){
  h.delete('Content-Length');
  stream=withDownloads(stream);
 }
 return new Response(stream,init);
}
self.addEventListener('fetch',e=>{
 const url=new URL(e.request.url);
 if(url.origin===base.origin&&url.pathname.startsWith(prefix))e.respondWith(serve(e.request,url).catch(()=>errorResponse(503)));
});
