import fs from 'node:fs';
import {listen,policyClient} from './access-policy.mjs';

process.umask(0o077);
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const ledger='/state/members.json';
const sync=policyClient({
  ...json('/private/policy.json'),
  protectedEmails:json('/private/protected.json'),
  token:fs.readFileSync('/private/token','utf8').trim(),
  load:()=>json(ledger),
  save:values=>{
    fs.writeFileSync(ledger+'.next',JSON.stringify(values),{mode:0o600,flush:true});
    fs.renameSync(ledger+'.next',ledger);
  }
});
listen('/bridge/access.sock',sync);
