/* Camada de dados: entrega a mesma interface do artefato (db, user, assets) usando Supabase.
   Login por e-mail e senha, banco em tabelas, fotos em armazenamento privado. */
(function(){
  "use strict";
  const C=window.APP_CONFIG||{},URL_=(C.SUPABASE_URL||"").replace(/\/$/,""),KEY=C.SUPABASE_KEY||"";
  if(!/^https:\/\//.test(URL_)||!KEY||/COLE_AQUI/.test(URL_+KEY)){
    window.claude={use:async()=>null};return;
  }
  const LS="dieta_sessao";
  let sess=null;try{sess=JSON.parse(localStorage.getItem(LS)||"null")}catch(e){}
  let PERFIL=null;try{PERFIL=localStorage.getItem("dieta_perfil")||null}catch(e){}
  /* ao trocar de pessoa no mesmo celular, nada da anterior fica guardado */
  function wipe(){
    try{Object.keys(localStorage).filter(k=>k.indexOf("dieta_c_")===0||k==="dieta_perfil").forEach(k=>localStorage.removeItem(k))}catch(e){}
    PERFIL=null;
    try{caches.delete("dieta-fotos-v1")}catch(e){}
  }
  const save=s=>{sess=s;try{s?localStorage.setItem(LS,JSON.stringify(s)):localStorage.removeItem(LS)}catch(e){}pushToken()};
  /* o service worker precisa do token para buscar as fotos privadas */
  function pushToken(){
    if(!("serviceWorker" in navigator))return;
    navigator.serviceWorker.ready.then(r=>r.active&&r.active.postMessage({type:"auth",url:URL_,key:KEY,token:sess&&sess.access_token||""})).catch(()=>{});
  }
  async function auth(path,body){
    const r=await fetch(URL_+"/auth/v1/"+path,{method:"POST",headers:{apikey:KEY,"Content-Type":"application/json"},body:JSON.stringify(body)});
    const j=await r.json().catch(()=>({}));
    if(!r.ok)throw Object.assign(new Error(j.msg||j.error_description||"login"),{status:r.status});
    return {access_token:j.access_token,refresh_token:j.refresh_token,exp:Date.now()+(j.expires_in-60)*1000};
  }
  async function token(){
    if(!sess)throw Object.assign(new Error("sem sessão"),{code:"unauthenticated"});
    if(Date.now()>sess.exp){
      try{save(await auth("token?grant_type=refresh_token",{refresh_token:sess.refresh_token}))}
      catch(e){if(e.status&&e.status<500){save(null);location.reload()}throw e}
    }
    return sess.access_token;
  }
  async function api(path,opt={}){
    const tk=await token();
    const r=await fetch(URL_+path,{...opt,headers:{apikey:KEY,Authorization:"Bearer "+tk,...(opt.headers||{})}});
    if(!r.ok){
      const j=await r.json().catch(()=>({}));
      throw Object.assign(new Error(j.message||"erro"),{code:r.status===401||r.status===403?"invalid_argument":(r.status===413?"quota_or_state":"unavailable"),status:r.status});
    }
    return r;
  }
  /* ---------- login ---------- */
  function loginScreen(){
    return new Promise(ok=>{
      const w=document.createElement("div");w.className="login";
      w.innerHTML='<form><p class="eyebrow">Desempenho na dieta</p><h1 class="display">Entrar.</h1><p class="muted">Use o e-mail e a senha cadastrados para você.</p>'+
        '<label class="field"><span class="eyebrow">E-mail</span><span class="row"><input id="lg-email" type="email" autocomplete="username" inputmode="email" style="font:500 18px var(--sans);letter-spacing:0"></span></label>'+
        '<label class="field"><span class="eyebrow">Senha</span><span class="row"><input id="lg-pass" type="password" autocomplete="current-password" style="font:500 18px var(--sans);letter-spacing:0"></span></label>'+
        '<p class="note" id="lg-err" role="alert" hidden></p><button class="btn primary" type="submit">Entrar</button></form>';
      const st=document.createElement("style");
      st.textContent=".login{position:fixed;inset:0;z-index:100;background:var(--bg);display:grid;place-items:center;padding:24px}.login form{display:grid;gap:14px;width:min(100%,420px)}.login .btn{width:100%}";
      document.head.append(st);document.body.append(w);
      const f=w.querySelector("form"),err=w.querySelector("#lg-err");
      f.addEventListener("submit",async e=>{
        e.preventDefault();err.hidden=true;const b=f.querySelector("button");b.disabled=true;b.textContent="Entrando…";
        try{
          const novo=await auth("token?grant_type=password",{email:w.querySelector("#lg-email").value.trim(),password:w.querySelector("#lg-pass").value});
          wipe();save(novo);
          w.remove();ok();
        }catch(x){err.textContent=x.status===400?"E-mail ou senha incorretos.":"Não foi possível entrar. Verifique a conexão.";err.hidden=false;b.disabled=false;b.textContent="Entrar"}
      });
    });
  }
  async function fetchPerfil(){
    try{
      const r=await (await api("/rest/v1/perfis?select=perfil")).json();
      PERFIL=r[0]&&r[0].perfil||null;
      try{PERFIL?localStorage.setItem("dieta_perfil",PERFIL):localStorage.removeItem("dieta_perfil")}catch(e){}
    }catch(e){/* sem rede: segue com o perfil guardado */}
  }
  let ready=null;const ensure=()=>ready||(ready=(async()=>{
    if(!sess)await loginScreen();
    pushToken();
    if(!PERFIL)await fetchPerfil();else fetchPerfil();
  })());
  /* ---------- banco ---------- */
  const cache={};
  const iso=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
  let diarioDias=90; // o diário carrega só os últimos dias; os mais antigos vêm sob demanda
  const lsKey=n=>"dieta_c_"+n;
  const lerCache=n=>{try{const c=JSON.parse(localStorage.getItem(lsKey(n))||"null");return c&&c.u===PERFIL?c.rows:null}catch(e){return null}};
  const gravarCache=(n,rows)=>{try{localStorage.setItem(lsKey(n),JSON.stringify({u:PERFIL,d:diarioDias,rows}))}catch(e){/* cheio: segue sem cache */}};
  function consulta(name){
    let q=`/rest/v1/${name}?select=id,data&order=id`;
    if(name==="diario"&&PERFIL){
      const d=new Date();d.setDate(d.getDate()-diarioDias);
      q+=`&id=gte.${PERFIL}_${iso(d)}&id=lt.${PERFIL}_9999`;
    }
    return q;
  }
  const snap=(rows,fromCache)=>({docs:rows.map(r=>({id:r.id,data:()=>r.data})),metadata:{fromCache}});
  function collection(name){
    return {onSnapshot(cb,errCb){
      let last="",stop=false,t=0;
      const hit=PERFIL&&lerCache(name);
      if(hit){last=JSON.stringify(hit);cache[name]=hit;cb(snap(hit,true))}
      const pull=async()=>{
        if(stop)return;
        t=Date.now();
        try{
          const rows=await (await api(consulta(name))).json();
          gravarCache(name,rows);
          const sig=JSON.stringify(rows);
          if(sig===last&&!pull.first){return}
          pull.first=false;last=sig;
          cache[name]=rows;
          cb(snap(rows,false));
        }catch(e){if(errCb&&!last)errCb(e)}
      };
      pull.first=true;
      collection.pullers=collection.pullers||{};(collection.pullers[name]=collection.pullers[name]||[]).push(pull);
      pull();
      /* sem consulta periódica: atualiza ao voltar para o app ou ao recuperar a conexão */
      document.addEventListener("visibilitychange",()=>{if(!document.hidden&&Date.now()-t>15000)pull()});
      addEventListener("online",pull);
    }};
  }
  const refresh=name=>Promise.all((collection.pullers&&collection.pullers[name]||[]).map(p=>p()));
  const db={
    collection,
    /* carrega mais dias antigos do diário; devolve quantos dias novos chegaram */
    async maisAntigos(name){
      if(name!=="diario"||diarioDias>=3650)return 0;
      const antes=(cache.diario||[]).length;
      diarioDias+=365;
      await refresh("diario");
      return Math.max(0,(cache.diario||[]).length-antes);
    },
    doc(path){
      const [name,id]=path.split("/");
      return {
        async set(data){
          await api(`/rest/v1/${name}?on_conflict=id`,{method:"POST",headers:{"Content-Type":"application/json",Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify({id,data,updated_at:new Date().toISOString()})});
          refresh(name);
        },
        async delete(){await api(`/rest/v1/${name}?id=eq.${encodeURIComponent(id)}`,{method:"DELETE"});refresh(name)}
      };
    }
  };
  /* ---------- fotos ---------- */
  const uuid=()=>crypto.randomUUID?crypto.randomUUID():([1e7]+-1e3+-4e3+-8e3+-1e11).replace(/[018]/g,c=>(c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>c/4).toString(16));
  const assets={
    /* grava a foto e, se vier, a miniatura (mesmo nome com -t) */
    async upload(blob,{type,thumb}={}){
      const id=uuid();
      await api(`/storage/v1/object/fotos/${id}`,{method:"POST",headers:{"Content-Type":type||blob.type||"image/jpeg","x-upsert":"false"},body:blob});
      if(thumb)try{await api(`/storage/v1/object/fotos/${id}-t`,{method:"POST",headers:{"Content-Type":"image/jpeg","x-upsert":"false"},body:thumb})}catch(e){/* sem miniatura, usa a foto */}
      return {id};
    },
    async delete(id){
      await api(`/storage/v1/object/fotos/${encodeURIComponent(id)}`,{method:"DELETE"});
      try{await api(`/storage/v1/object/fotos/${encodeURIComponent(id)}-t`,{method:"DELETE"})}catch(e){}
    }
  };
  const user={can:async()=>true,perfil:()=>PERFIL,sair:()=>{wipe();save(null);location.reload()}};
  window.claude={get perfilCache(){return PERFIL},use:async n=>{
    await ensure();
    return n==="db"?db:n==="assets"?assets:n==="user"?user:null;
  }};
  /* o service worker traduz /_blob/<id> em foto privada */
  if("serviceWorker" in navigator){
    navigator.serviceWorker.register("sw.js").then(()=>{pushToken()}).catch(()=>{});
    navigator.serviceWorker.addEventListener("controllerchange",pushToken);
  }
})();
