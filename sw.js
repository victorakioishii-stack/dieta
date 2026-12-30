/* Service worker: abre o app sem internet e entrega as fotos privadas em /_blob/<id> */
const SHELL="dieta-shell-v3",PHOTOS="dieta-fotos-v1",AUTH="dieta-auth";
const FILES=["./","index.html","config.js","backend.js","manifest.webmanifest","icon-192.png","icon-512.png"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(SHELL).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()))});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>![SHELL,PHOTOS,AUTH].includes(k)).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener("message",e=>{
  const d=e.data;if(!d||d.type!=="auth")return;
  e.waitUntil(caches.open(AUTH).then(c=>c.put("/__auth",new Response(JSON.stringify({url:d.url,key:d.key,token:d.token})))));
});
async function auth(){const r=await (await caches.open(AUTH)).match("/__auth");return r?r.json():null}
self.addEventListener("fetch",e=>{
  const u=new URL(e.request.url);
  if(u.origin!==location.origin||e.request.method!=="GET")return;
  const m=u.pathname.match(/\/_blob\/([\w-]{1,80})$/);
  if(m){
    e.respondWith((async()=>{
      const pc=await caches.open(PHOTOS),hit=await pc.match("/_blob/"+m[1]);
      if(hit)return hit;
      const a=await auth();
      if(!a||!a.token)return new Response("",{status:401});
      const r=await fetch(`${a.url}/storage/v1/object/authenticated/fotos/${m[1]}`,{headers:{apikey:a.key,Authorization:"Bearer "+a.token}});
      if(r.ok)pc.put("/_blob/"+m[1],r.clone());
      return r;
    })());
    return;
  }
  // app: abre na hora pela cópia guardada e atualiza em segundo plano (a versão nova vale na próxima abertura)
  e.respondWith(caches.open(SHELL).then(async c=>{
    const hit=await c.match(e.request,{ignoreSearch:true})||(e.request.mode==="navigate"?await c.match("index.html"):null);
    const net=fetch(e.request).then(r=>{if(r.ok)c.put(e.request,r.clone());return r}).catch(()=>null);
    if(hit){e.waitUntil(net);return hit}
    return (await net)||new Response("Sem conexão",{status:503});
  }));
});
