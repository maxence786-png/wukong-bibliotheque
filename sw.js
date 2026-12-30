const CACHE="wukong-shell-v10-174";
const ASSETS=["./","./index.html","./styles.css","./app.js","./manifest.webmanifest","./icon.svg"];
const OPTIONAL_ASSETS=[
 "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
 "https://cdn.jsdelivr.net/npm/@zip.js/zip.js@2.29.0/index-native.min.js",
 "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js"
];
const SHELL=new Set(["/","/index.html","/styles.css","/app.js","/manifest.webmanifest","/icon.svg"]);
self.addEventListener("install",event=>event.waitUntil((async()=>{
 const cache=await caches.open(CACHE);
 await cache.addAll(ASSETS);
 // Les dépendances PDF et ZIP sont facultatives pour l'installation : leur indisponibilité
 // ne doit jamais empêcher l'ouverture de l'application ou la mise à jour du shell.
 await Promise.allSettled(OPTIONAL_ASSETS.map(asset=>cache.add(asset)));
 await self.skipWaiting();
})()));
self.addEventListener("message",event=>{if(event.data&&event.data.type==="SKIP_WAITING")self.skipWaiting();});
self.addEventListener("activate",event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith("wukong-shell-")&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",event=>{
 const request=event.request;
 if(request.method!=="GET")return;
 const url=new URL(request.url);
 // Les dépendances PDF.js et ZIP.js, épinglées à une version précise, sont
 // mises en cache hors origine. Les appels API et les autres domaines restent réseau.
 if(OPTIONAL_ASSETS.includes(url.href)){
  event.respondWith((async()=>{
   const cache=await caches.open(CACHE),cached=await cache.match(request);
   if(cached)return cached;
   const fresh=await fetch(request);
   if(fresh.ok||fresh.type==="opaque")await cache.put(request,fresh.clone());
   return fresh;
  })());
  return;
 }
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
