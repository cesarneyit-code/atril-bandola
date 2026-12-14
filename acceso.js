'use strict';
(() => {
 const $=id=>document.getElementById(id), input=$('clave'), entrar=$('entrar'), estado=$('estado');
 const base=new URL('./',location.href), sw=new URL('sw.js',base).href;
 const enc=new TextEncoder(),dec=new TextDecoder();
 const storage='atril-bandola.avance.v1';
 const random=n=>crypto.getRandomValues(new Uint8Array(n));
 const pack=x=>btoa(Array.from(new Uint8Array(x),b=>String.fromCharCode(b)).join(''));
 const unpack=x=>Uint8Array.from(atob(x),a=>a.charCodeAt(0));
 let session=null, avance=null, stateKey=null, version=0, writing=Promise.resolve(),busy=false;
 const timed=(p,ms)=>new Promise((resolve,reject)=>{
   const t=setTimeout(()=>reject(new Error('tiempo')),ms);
   p.then(x=>{clearTimeout(t);resolve(x)},e=>{clearTimeout(t);reject(e)});
 });
 function toggle(hide){
  input.type=hide?'password':'text';
  $('ver').textContent=hide?'Mostrar':'Ocultar';
  $('ver').setAttribute('aria-pressed',String(!hide));
 }
 $('ver').addEventListener('click',()=>toggle(input.type==='text'));
 async function configure(){
   if(!('serviceWorker' in navigator)||!crypto.subtle||!window.DecompressionStream)
    throw Error('compatibilidad');
   navigator.serviceWorker.addEventListener('message',e=>{
     if(e.source?.scriptURL!==sw ||!e.ports[0]||e.data?.tipo!=='reanudar')return;
     e.ports[0].postMessage(session&&e.data.sid===session.sid ? session : null);
   });
   await navigator.serviceWorker.register(sw,{scope:base.pathname,updateViaCache:'none'});
   const registration=await navigator.serviceWorker.ready;
   if(registration.scope!==base.href)throw Error('alcance');
   if(navigator.serviceWorker.controller?.scriptURL!==sw)await new Promise(res=>{
    function watch(){if(navigator.serviceWorker.controller?.scriptURL===sw){
     navigator.serviceWorker.removeEventListener('controllerchange',watch);res()
    }}
    navigator.serviceWorker.addEventListener('controllerchange',watch);watch();
   });
 }
 function send(data){
   const w=navigator.serviceWorker.controller;
   if(w?.scriptURL!==sw)throw Error('control');
   return timed(new Promise((resolve,reject)=>{
    const pipe=new MessageChannel();
    pipe.port1.onmessage=e=>{pipe.port1.close();if(e.data===true)resolve();else reject(Error('sesión'))};
    w.postMessage(data,[pipe.port2]);
   }),7000);
 }
 async function keyFor(raw,salt,usages){
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},raw,
   {name:'AES-GCM',length:256},false,usages);
 }
 async function restore(){
   try{
    const saved=localStorage.getItem(storage);
    if(!saved)return null;
    const [iv,cipher]=JSON.parse(saved);
    return dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unpack(iv),additionalData:enc.encode(storage)},stateKey,unpack(cipher)));
   }catch{return undefined}
 }
 window.leerAvance=()=>avance;
 window.guardarAvance=s=>{
   if(avance===undefined||!stateKey)return Promise.reject(Error('avance'));
   if(avance===s)return writing;
   avance=s;
   const rev=++version,iv=random(12);
   writing=crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(storage)},stateKey,enc.encode(s))
    .then(cipher=>{if(rev===version)localStorage.setItem(storage,JSON.stringify([pack(iv),pack(cipher)]))});
   return writing;
 };
 function reset(){
   if(session)try{send({tipo:'cerrar',sid:session.sid}).catch(()=>{})}catch{}
   session=null;stateKey=null;avance=null;input.value='';toggle(true);
   $('lector').replaceChildren();$('lector').hidden=true;$('portada').hidden=false;
 }
 window.cerrarAtril=async()=>{
   await writing.catch(()=>{});
   reset();location.replace(base.href);
 };
 addEventListener('pagehide',reset);
 if(window.top!==window.self){estado.textContent='Abre la portada directamente en otra pestaña.';return}
 timed(configure(),16000).then(()=>{estado.textContent='';entrar.disabled=false}).catch(()=>{
   estado.textContent='No se pudo preparar el lector. Abre esta página en una ventana normal de Safari, Chrome, Firefox o Edge actualizado y vuelve a cargarla.';
 });
 $('abrir').addEventListener('submit',async e=>{
  e.preventDefault();
  if(entrar.disabled||busy)return;
  busy=true;entrar.disabled=true;toggle(true);
  estado.textContent='Abriendo la biblioteca…';
  try{
    const pw=input.value.trim().toLowerCase().replace(/[-\s]/g,'');
    if(!/^[a-f0-9]{40}$/.test(pw))throw Error('clave');
    const raw=await crypto.subtle.importKey('raw',enc.encode(pw),'PBKDF2',false,['deriveKey']);
    const res=await fetch(new URL(location.hash==='#clase'?'catalogo.bin?v=2':'catalogo.bin',base),{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!res.ok)throw Error('red');
    const data=new Uint8Array(await res.arrayBuffer());
    const [key,notes]=await Promise.all([keyFor(raw,data.slice(0,16),['decrypt']),keyFor(raw,enc.encode(storage),['encrypt','decrypt'])]);
    let clear;
    try{clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(16,28),additionalData:enc.encode('catalogo-v1')},key,data.slice(28))}
    catch{throw Error('clave')}
    const {B,records,practice}=JSON.parse(dec.decode(clear));
    if(!records['Inicio.html'])throw Error('red');
    stateKey=notes;avance=await restore();
    const sid=Array.from(random(16),v=>v.toString(16).padStart(2,'0')).join('');
    session={sid,key,B,records};
    await send({tipo:'abrir',...session});
    input.value='';
    const frame=document.createElement('iframe');
    frame.title='Método de bandola llanera';
    frame.allow='autoplay; fullscreen';
    const entry=location.hash==='#clase'&&practice&&Object.hasOwn(records,practice)?practice:'Inicio.html';
    frame.src=new URL('material/'+sid+'/'+entry,base).href;
    $('lector').replaceChildren(frame);$('lector').hidden=false;$('portada').hidden=true;
    estado.textContent='';
  }catch(err){
    reset();
    estado.textContent=err.message==='clave'?'La clave no coincide. Copia el bloque completo de tu archivo privado y vuelve a intentarlo.':'No se pudo abrir el método. Comprueba la conexión y vuelve a cargar la página.';
    input.focus();
  }finally{entrar.disabled=false;busy=false}
 });
})();

