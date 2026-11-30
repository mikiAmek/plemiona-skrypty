// TW Nexus: only static, same-origin shell. Never intercept API or external requests.
const CACHE='tw-nexus-v4.38.3';
const SHELL=['/index.html','/cloud-config.js','/manifest.webmanifest','/icons/icon-192.png','/icons/icon-512.png','/icons/icon-maskable-512.png'];
self.addEventListener('install',event=>event.waitUntil((async()=>{const cache=await caches.open(CACHE);const request=url=>new Request(url,{cache:'reload',credentials:'omit',redirect:'error'});const index=await fetch(request('/'));if(!index.ok||index.redirected)throw Error('Nie można pobrać powłoki TW Nexus');await cache.put('/index.html',index);await cache.addAll(SHELL.filter(url=>url!=='/index.html').map(request));})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('tw-nexus-v')&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('message',event=>{if(event.data?.type==='ACTIVATE_UPDATE')event.waitUntil(self.skipWaiting());});
self.addEventListener('fetch',event=>{
 const req=event.request,u=new URL(req.url);if(req.method!=='GET'||u.origin!==self.location.origin||u.pathname.startsWith('/api/'))return;
 const isIndex=u.pathname==='/'||u.pathname==='/index.html';if(!isIndex&&!SHELL.includes(u.pathname))return;
 event.respondWith((async()=>{const key=isIndex?'/index.html':u.pathname;try{const response=await fetch(req);if(response.ok&&!response.redirected&&response.type==='basic'&&!u.search){try{await (await caches.open(CACHE)).put(key,response.clone());}catch(e){/* sieć działa; błąd zapisu nie blokuje strony */}}return response;}catch(e){const saved=await (await caches.open(CACHE)).match(key);if(saved)return saved;throw e;}})());
});
