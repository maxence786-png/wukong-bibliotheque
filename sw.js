const CACHE="wukong-shell-v7-5-2";
const ASSETS=["./","./index.html","./styles.css","./app.js","./manifest.webmanifest","./icon.svg"];
self.addEventListener("install",e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("wukong-shell-")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",e=>{const r=e.request;if(r.method!=="GET")return;const u=new URL(r.url);if(u.origin!==self.location.origin)return;e.respondWith((async()=>{const hit=await caches.match(r);if(hit)return hit;try{const res=await fetch(r);if(res.ok&&res.type==="basic")caches.open(CACHE).then(c=>c.put(r,res.clone()));return res;}catch(err){if(r.mode==="navigate")return caches.match("./index.html");throw err;}})());});
