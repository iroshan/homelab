// No Cache Storage. Always go to the server for authentication and private data.
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
  const req=event.request;
  if(req.method!=='GET' || req.mode!=='navigate')return;
  const url=new URL(req.url);
  if(url.origin!==self.location.origin || url.pathname.startsWith('/cdn-cgi/'))return;
  event.respondWith(fetch(req).catch(()=>new Response(`<!doctype html>
<html lang="en-GB"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connection lost · SCA Studio</title>
<style>body{margin:0;background:#f6faf8;color:#123833;font:1rem/1.55 system-ui;display:grid;place-items:center;min-height:100dvh}
main{max-width:26rem;padding:1.5rem}h1{font-size:1.65rem}a{display:inline-block;background:#006b58;color:white;border-radius:32px;padding:.8rem 1.5rem;text-decoration:none;font-weight:600}</style>
<main><strong>SCA Studio</strong><h1>Studio can’t connect</h1><p>Check your connection and try again. You need internet access to open a station or play a recording.</p>
<a href="">Try again</a></main></html>`,{status:503,headers:{
    'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
  }})));
});
