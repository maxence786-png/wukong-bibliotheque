const CACHE="wukong-shell-v10-67";
const ASSETS=["./","./index.html","./styles.css","./app.js","./manifest.webmanifest","./icon.svg"];
const SHELL=new Set(["/","/index.html","/styles.css","/app.js","/manifest.webmanifest","/icon.svg"]);
self.addEventListener("install",event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener("message",event=>{if(event.data&&event.data.type==="SKIP_WAITING")self.skipWaiting();});
self.addEventListener("activate",event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith("wukong-shell-")&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",event=>{
 const request=event.request;
 if(request.method!=="GET")return;
 const url=new URL(request.url);
 if(url.origin!==self.location.origin)return;
 const isShell=SHELL.has(url.pathname);
 if(isShell||request.mode==="navigate"){
  event.respondWith((async()=>{
   try{
    const fresh=await fetch(new Request(request,{cache:"no-store"}));
    if(fresh.ok&&fresh.type==="basic"){const cache=await caches.open(CACHE);cache.put(request,fresh.clone());return fresh;}const cached=await caches.match(request)||await caches.match("./index.html");if(cached)return cached;return fresh;
   }catch(error){
    const cached=await caches.match(request)||await caches.match("./index.html");
    if(cached)return cached;
    throw error;
   }
  })());
  return;
 }
 event.respondWith((async()=>{
  const cached=await caches.match(request);
  if(cached)return cached;
  try{
   const fresh=await fetch(request);
   if(fresh.ok&&fresh.type==="basic"){const cache=await caches.open(CACHE);cache.put(request,fresh.clone());}
   return fresh;
  }catch(error){throw error;}
 })());
});