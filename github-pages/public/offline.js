const home = self.registration.scope;
const name = "jixu-shell-v1";
const asset = url => url.startsWith(home+"assets/") && /\.(js|css)$/.test(url);

async function savePage(response) {
  if (!response.ok || response.redirected || !response.headers.get("content-type")?.includes("text/html")) return;
  const html = await response.clone().text();
  const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
    .map(match => new URL(match[1],home).href).filter(asset);
  if (!urls.some(url => url.endsWith(".js")) || !urls.some(url => url.endsWith(".css"))) return;
  const cache = await caches.open(name);
  const old = await cache.match(home);
  if (old && await old.text() === html && (await Promise.all(urls.map(url=>cache.match(url)))).every(Boolean)) return;
  await cache.addAll(urls);
  await cache.put(home,response);
  for (const key of await cache.keys()) {
    if (asset(key.url) && !urls.includes(key.url)) await cache.delete(key);
  }
}

self.addEventListener("install",event=>{
  event.waitUntil(fetch(home,{cache:"reload"}).then(savePage));
});
self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));
self.addEventListener("fetch",event=>{
  const req=event.request;
  if(req.method!=="GET" || !req.url.startsWith(home)) return;
  if(req.mode==="navigate" && [home,home+"index.html"].includes(req.url.split("?")[0])){
    const fresh=fetch(req,{cache:"no-cache"});
    event.waitUntil(fresh.then(res=>savePage(res.clone())).catch(()=>{}));
    event.respondWith((async()=>{
      try {
        const res=await fresh;
        if (res.ok || res.status<500) return res;
        return (await caches.match(home,{cacheName:name})) || res;
      } catch(error) {
        const saved=await caches.match(home,{cacheName:name});
        if(saved) return saved;
        throw error;
      }
    })());
  } else if(asset(req.url)) {
    event.respondWith(caches.match(req,{cacheName:name}).then(hit=>hit||fetch(req)));
  }
});
