'use strict';
const content=document.getElementById('content');
const notice=document.getElementById('notice');
const links=document.getElementById('links');
const channel=new BroadcastChannel('sca-studio-account');
let active;
const params=new URLSearchParams(location.hash.slice(1));
const purpose=['owner','invite','reset','verify'].find(key=>params.has(key));
if(purpose)history.replaceState(null,'','/account');
channel.onmessage=()=>location.reload();
window.addEventListener('hashchange',()=>{if(location.hash)location.reload();});
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
if(localStorage.getItem('sca-theme-v2')==='dark')document.documentElement.dataset.theme='dark';

function el(tag,text='',className=''){
  const item=document.createElement(tag);
  if(text)item.textContent=text;
  if(className)item.className=className;
  return item;
}
function message(text,error=false){
  notice.className=error?'error':'';
  notice.hidden=false;
  notice.replaceChildren(document.createTextNode(text));
}
function showError(error){message(error.message,true);}
async function request(body){
  const response=await fetch('/account/api',body?{
    method:'POST',
    headers:{'Content-Type':'application/json','X-Studio-Account':active?.id||''},
    body:JSON.stringify(body)
  }:{cache:'no-store'});
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'Please sign in again.');
  return result;
}
function button(label,fn,style='quiet'){
  const node=el('button',label,style);
  node.type='button';
  node.onclick=async()=>{
    node.disabled=true;
    try{await fn();}catch(error){showError(error);}
    finally{node.disabled=false;}
  };
  return node;
}
function field(form,label,name,type,complete,value=''){
  const wrap=el('label',label);
  const input=el('input');
  input.type=type;
  input.name=name;
  input.autocomplete=complete;
  input.required=true;
  input.value=value;
  if(complete==='new-password'){input.minLength=12;input.maxLength=256;}
  wrap.append(input);
  form.append(wrap);
  return input;
}
function select(form,label,choices,current){
  const wrap=el('label',label);
  const input=el('select');
  for(const [key,text] of Object.entries(choices))input.add(new Option(text,key));
  input.value=current;
  wrap.append(input);
  form.append(wrap);
  return input;
}
function submit(form,label,fn){
  const save=el('button',label,'primary');
  save.type='submit';
  form.append(save);
  form.onsubmit=async event=>{
    event.preventDefault();
    save.disabled=true;
    try{await fn(Object.fromEntries(new FormData(form)));}
    catch(error){showError(error);}
    finally{save.disabled=false;}
  };
}
function card(title,entry=false){
  const box=el('section','',entry?'card entry':'card');
  box.append(el(entry?'h1':'h2',title));
  content.append(box);
  return box;
}
function switchAccount(url){
  channel.postMessage('changed');
  location.replace(url);
}
function entryPage(mode,mail){
  content.replaceChildren();
  const heading={owner:'Set up your administrator account',invite:'Accept invitation',reset:'Choose a new password',
    forgot:'Reset your password',signin:'Sign in',verify:'Verify your email'};
  const box=card(heading[mode],true);
  const form=el('form');
  if(mode==='verify'){
    box.append(button('Verify email',async()=>{
      await request({action:'verify',token:params.get(mode)});
      location.replace('/account');
    },'primary'));
    return;
  }
  if(mode==='signin')box.append(el('p','New to Studio? Open the invitation from your administrator to join.','meta'));
  if(mode==='forgot'&&!mail){
    box.append(el('p','Email recovery is awaiting setup. Contact the administrator for help.','meta'));
  }else{
    if(mode==='owner'||mode==='forgot')field(form,'Email address','email','email','email');
    if(mode==='owner'||mode==='invite')field(form,'Choose a username','username','text','username');
    if(mode==='signin')field(form,'Username or email','login','text','username');
    if(mode!=='forgot'){
      const existing=mode==='signin';
      field(form,existing?'Password':'Password · at least 12 characters','password','password',existing?'current-password':'new-password');
    }
    submit(form,mode==='owner'?'Create administrator account':mode==='forgot'?'Email reset link':heading[mode],async values=>{
      if(mode==='forgot'){
        await request({action:'forgot',...values});
        message('If your account is active, check your email for a reset link.');
        form.reset();
        return;
      }
      await request({action:mode==='signin'?'signin':'redeem',purpose:mode,token:params.get(mode),...values});
      switchAccount('/');
    });
    box.append(form);
  }
  if(mode==='signin')box.append(button('Forgot password?',()=>entryPage('forgot',mail)));
  else box.append(button('Back to sign in',()=>entryPage('signin',mail)));
}
function adminPage(data){
  if(data.mailbox){
    const box=card('Email delivery');
    box.id='mailbox';
    const {address,host}=data.mailbox;
    box.append(el('p',(data.mail?'Connected · ':'')+address+' · '+host+' · TLS on port 465','meta'));
    const panel=el('details');
    panel.open=!data.mail;
    panel.append(el('summary',data.mail?'Update mailbox password':'Connect MXroute'));
    const settings=el('form');
    settings.append(el('p','Use the password for '+address+'. Studio checks the login before saving it. No email is sent during this check.','meta'));
    const input=field(settings,'Mailbox password','mailboxPassword','password','off');
    input.maxLength=512;
    const status=el('p');
    status.setAttribute('role','status');
    submit(settings,'Test and save',async values=>{
      input.value='';
      status.textContent='Checking the connection…';
      try {
        await request({action:'connectMailbox',...values});
      } catch(error) { status.textContent=error.message; return; }
      await openPage();
      message('MXroute connected. Use Verify my email to test delivery.');
      window.scrollTo(0,0);
    });
    settings.append(status);
    panel.append(settings);
    box.append(panel);
    if(location.hash==='#mailbox')requestAnimationFrame(()=>box.scrollIntoView());
  }
  const invite=card('Invite a member');
  if(data.access){
    const {pending,checked}=data.access;
    invite.append(el('p','Cloudflare access is managed automatically for invitations and active members. Original and manually added addresses are preserved.','meta'));
    const status=pending?'Cloudflare sync pending. Studio will retry automatically.':
      checked?'Cloudflare checked '+new Date(checked).toLocaleString('en-GB'):'Checking Cloudflare access…';
    invite.append(el('p',status,pending?'error':'meta'),button('Sync Cloudflare now',async()=>{
      const result=await request({action:'syncAccess'});
      await openPage();
      message(result.pending?'Cloudflare sync pending. Studio will retry automatically.':'Cloudflare membership verified.',result.pending);
    }));
  }
  const form=el('form');
  field(form,'Email address','email','email','off');
  submit(form,data.mail?'Send invitation':'Create private invitation link',async values=>{
    const response=await request({action:'invite',...values});
    await openPage();
    if(response.link){
      message('Send this link privately to '+values.email+'. It expires in 72 hours.');
      const input=el('input');
      input.readOnly=true;
      input.value=response.link;
      input.setAttribute('aria-label','Private invitation link');
      input.onfocus=()=>input.select();
      notice.append(input,button('Copy link',async()=>{
        await navigator.clipboard.writeText(response.link);
        message('Invitation link copied.');
      }),button('Dismiss',()=>{notice.hidden=true;notice.replaceChildren();}));
    }else message('Invitation sent.');
  });
  invite.append(form);
  for(const pending of data.pending){
    const row=el('div','','person');
    row.append(el('span',pending.email+' · expires '+new Date(pending.expires).toLocaleDateString('en-GB'),'profile'),
      button('Revoke',async()=>{
        const result=await request({action:'cancelInvite',email:pending.email});
        await openPage();
        message(result.pending?'Invitation revoked. Cloudflare removal pending.':'Invitation revoked.',result.pending);
      }));
    invite.append(row);
  }
  const people=card('Members and usage');
  people.append(el('p','Daily limits count AI requests, including live connections and individual audio generation calls. Limits reset at midnight UTC. Consultation costs are estimates and exclude episode generation.','meta'));
  for(const person of data.people){
    const row=el('form','','person');
    const intro=el('div','','profile');
    intro.append(el('strong',person.username+(person.id==='owner'?' · Administrator':'')),
      el('div',person.email+(person.verified?' · Verified':' · Unverified'),'meta'),
      el('div',person.completed+' stations · '+person.used+' requests today','meta'),
      el('div','Estimated usage charge · £'+person.charges.month+' this month · £'+person.charges.total+' since tracking began','meta'),
      el('div','Consultations only · £'+person.estimated+' estimated cost across all stations','meta'));
    row.append(intro);
    if(person.id!=='owner'){
      const plan=select(row,'Plan',{free:'Free',premium:'Premium'},person.plan);
      const limit=field(row,'Daily limit','daily','number','off',String(person.daily));
      limit.min=0;
      limit.max=10000;
      const access=select(row,'Access',{active:'Active',suspended:'Suspended'},person.disabled?'suspended':'active');
      submit(row,'Save',async()=>{
        const result=await request({action:'manage',id:person.id,daily:Number(limit.value),plan:plan.value,disabled:access.value==='suspended'});
        await openPage();
        message('Saved changes for '+person.username+'.'+(result.pending?' Cloudflare sync pending.':''),result.pending);
      });
    }
    people.append(row);
  }
  if(data.review.length){
    const review=card('Cases awaiting review');
    for(const item of data.review){
      const details=el('details');
      details.append(el('summary',item.filename+' · '+item.username),el('pre',item.content));
      for(const [decision,label] of [['approved','Approve and publish'],['declined','Decline']]){
        details.append(button(label,async()=>{
          await request({action:'moderate',id:item.id,content:item.content,decision});
          await openPage();
          message(decision==='approved'?'Case published.':'Submission declined.');
        }));
      }
      review.append(details);
    }
  }
}
async function openPage(){
  const data=await request();
  active=data.info;
  content.replaceChildren();
  links.replaceChildren();
  if(purpose||!active)return entryPage(purpose||'signin',data.mail);
  const back=el('a','Back to Studio');
  back.href='/';
  links.append(back,button('Sign out',async()=>{
    await request({action:'logout'});
    switchAccount('/account');
  }));
  const profile=card(active.username);
  profile.append(el('p',active.email+' · '+(active.id==='owner'?'Administrator':active.plan==='premium'?'Premium':'Free')),
    el('p',active.used+(active.daily===null?'':' of '+active.daily)+' AI requests today','meta'));
  if(!active.verified&&data.mail)profile.append(button('Verify my email',async()=>{
    await request({action:'verifyRequest'});
    message('Check your inbox for the verification link.');
  }));
  const change=el('details');
  const form=el('form');
  field(form,'Current password','current','password','current-password');
  field(form,'New password · at least 12 characters','password','password','new-password');
  submit(form,'Save password',async values=>{
    await request({action:'changePassword',...values});
    channel.postMessage('changed');
    form.reset();
    change.open=false;
    message('Password updated. Other sessions have been signed out.');
  });
  change.append(el('summary','Change password'),form);
  profile.append(change);
  if(data.people)adminPage(data);
  if(data.submissions.length){
    const box=card('My case submissions');
    for(const item of data.submissions)box.append(el('p',item.filename+' · '+item.status));
  }
}
openPage().catch(showError);
