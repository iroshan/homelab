import fs from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import http from 'node:http';

function check(ok, reason) { if (!ok) throw Error(reason); }
const valid = s => typeof s==='string' && s.length<=254 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(s);
const same = (a,b) => a.size===b.size && [...a].every(x=>b.has(x));
const emailRule = email => ({email:{email}});

export function policyClient({account,policy,protectedEmails,token,load,save,request=fetch}) {
  check(/^[0-9a-f]{32}$/.test(account) && /^[0-9a-f-]{36}$/.test(policy) && token,'configuration');
  const url='https://api.cloudflare.com/client/v4/accounts/'+account+'/access/policies/'+policy;
  const pinned=new Set(protectedEmails);
  check(pinned.size===3 && protectedEmails.every(valid),'protected addresses');
  const settings={
    name:'SCA Studio - approved emails',decision:'allow',session_duration:'720h',
    exclude:[],require:[],connection_rules:{rdp:{
      allowed_clipboard_local_to_remote_formats:['text'],allowed_clipboard_remote_to_local_formats:['text']
    }}
  };
  async function call(body) {
    const response=await request(url,{
      method:body?'PUT':'GET',redirect:'error',signal:AbortSignal.timeout(8000),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:body && JSON.stringify(body)
    });
    check(response.ok,'provider HTTP '+response.status);
    const data=await response.json();
    check(data.success && data.result,'provider response');
    return data.result;
  }
  async function read(){
    const p=await call();
    const {id,uid,app_count,reusable,created_at,updated_at,include,...controls}=p;
    check((id||uid)===policy && (!uid||uid===policy) && reusable===true && app_count===1 &&
      isDeepStrictEqual(controls,settings),'policy settings changed');
    const emails=new Set();
    for(const rule of include){
      const value=rule.email?.email;
      check(valid(value) && isDeepStrictEqual(rule,emailRule(value)) && !emails.has(value),'unexpected rule');
      emails.add(value);
    }
    check([...pinned].every(e=>emails.has(e)),'protected address missing');
    return emails;
  }
  return async function reconcile(desired) {
    check(Array.isArray(desired) && desired.every(valid),'invalid membership');
    const wanted=new Set(desired);
    const owned=load();
    check(Array.isArray(owned) && owned.every(e=>valid(e)&&!pinned.has(e)),'invalid ledger');
    const current=await read();
    const next=new Set(current);
    const managed=new Set(owned);
    for(const e of owned) if(!wanted.has(e))next.delete(e);
    for(const e of wanted) if(!current.has(e)){next.add(e);managed.add(e);}
    const changed=!same(current,next);
    // Record additions before PUT so a lost response or process restart can be reconciled.
    if(changed){
      check(same(current,await read()),'concurrent edit');
      if(managed.size!==owned.length)save([...managed]);
      await call({...settings,include:[...next].map(emailRule)});
      check(same(next,await read()),'verification failed');
    }
    const retained=[...managed].filter(e=>wanted.has(e));
    if(retained.length!==managed.size)save(retained);
    return changed;
  };
}

// Private Unix socket only. No caller can supply credentials, a URL, policy ID or settings.
export function listen(socket,reconcile) {
  let tail=Promise.resolve();
  const server=http.createServer(async(req,res)=>{
    try {
      check(req.method==='POST' && req.url==='/sync','invalid request');
      let text='';
      for await(const chunk of req){text+=chunk;check(text.length<65536,'request too large');}
      const desired=JSON.parse(text);
      const work=tail.then(()=>reconcile(desired));
      tail=work.catch(()=>{});
      const changed=await work;
      console.log('Studio membership verified',changed?'updated':'unchanged');
      res.writeHead(204).end();
    } catch(e){
      console.error('Studio membership check failed',/^(provider HTTP \d{3}|concurrent edit|policy settings changed|protected address missing|unexpected rule|verification failed)$/.test(e.message)?e.message:e.name);
      res.writeHead(503).end();
    }
  });
  if(fs.existsSync(socket)){
    check(fs.lstatSync(socket).isSocket(),'unexpected socket path');
    fs.unlinkSync(socket);
  }
  return server.listen(socket);
}
