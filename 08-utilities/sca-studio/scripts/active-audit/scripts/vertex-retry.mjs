import {setTimeout as delay} from 'node:timers/promises';

// Retry explicit capacity responses before any output is received.
export function capacityDelay(status, body, retryAfter, attempt) {
  if (![429,503].includes(status) || /per[\s_-]*day|daily quota|limit:\s*0\b/i.test(body)) return null;
  const hint=String(retryAfter||'').trim();
  const serverMs=/^\d+(\.\d+)?$/.test(hint)?Number(hint)*1000:Date.parse(hint)-Date.now();
  const detailMs=Number(body.match(/"retryDelay"\s*:\s*"([\d.]+)s"/)?.[1]||0)*1000;
  const ms=Math.max(serverMs||0,detailMs,Math.min(90000,10000*2**attempt));
  return ms>180000?null:Math.ceil(ms+Math.random()*3000);
}

export async function retryBackground(send,signal,log,sleep=delay) {
  for(let n=0;;n++){
    signal?.throwIfAborted();
    const res=await send();
    if(n===3||![429,503].includes(res.status))return res;
    const wait=capacityDelay(res.status,await res.clone().text(),res.headers.get('retry-after'),n);
    if(wait===null)return res;
    await res.body?.cancel();
    log?.('Vertex '+res.status+' · retry '+(n+1)+'/3 in '+Math.ceil(wait/1000)+'s');
    await sleep(wait,undefined,{signal});
  }
}
