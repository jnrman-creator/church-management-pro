(function(){
'use strict';
const $=id=>document.getElementById(id);
let me=null, active='Dashboard', records=[];
const money=n=>new Intl.NumberFormat('en-GH',{style:'currency',currency:(me&&me.currency)||'GHS',maximumFractionDigits:2}).format(Number(n||0));
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(action,method,data){
 const r=await fetch('/api?action='+encodeURIComponent(action),{method:method||'GET',credentials:'same-origin',headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});
 const raw=await r.text();let d={};try{d=JSON.parse(raw)}catch(e){throw new Error('The server returned an invalid response (HTTP '+r.status+').')}
 if(!r.ok)throw new Error(d.error||('Request failed (HTTP '+r.status+')'));return d;
}
const pages=[
 {name:'Dashboard',icon:'▦'},
 {name:'Members',icon:'♙',action:'members',fields:[['first_name','First name','text',1],['last_name','Last name','text',1],['phone','Phone','tel'],['email','Email','email'],['gender','Gender','select',['Male','Female','Prefer not to say']],['date_of_birth','Date of birth','date'],['member_status','Membership status','select',['visitor','attendee','active','inactive','transferred out']],['joined_on','Date joined','date'],['address','Address','text']]},
 {name:'Branches',icon:'⌂',action:'branches',fields:[['name','Branch name','text',1],['location','Location','text'],['code','Branch code','text']]},
 {name:'Contributions',icon:'₵',action:'contributions',finance:1,fields:[['amount','Amount (GHS)','number',1],['member_id','Member','members'],['fund_id','Fund','funds'],['payment_method','Payment method','select',['cash','bank transfer','mobile money','cheque','card']],['reference','Reference','text'],['received_at','Date received','date'],['notes','Notes','text']]},
 {name:'Expenses',icon:'↗',action:'expenses',finance:1,fields:[['category','Category','text',1],['description','Description','text',1],['amount','Amount (GHS)','number',1],['expense_date','Expense date','date'],['payment_method','Payment method','select',['cash','bank transfer','mobile money','cheque']],['receipt_no','Receipt number','text']]},
 {name:'Funds',icon:'◎',action:'funds',finance:1,fields:[['name','Fund name','text',1],['restricted','Restricted fund','select',['false','true']]]},
 {name:'Events',icon:'▣',action:'events',fields:[['title','Event title','text',1],['description','Description','text'],['starts_at','Starts at','datetime-local',1],['ends_at','Ends at','datetime-local'],['venue','Venue','text']]},
 {name:'Attendance',icon:'✓',action:'attendance',fields:[['service_name','Service name','text',1],['service_date','Service date','date',1],['notes','Notes','text']]},
 {name:'Departments',icon:'♧',action:'departments',fields:[['name','Department name','text',1],['description','Description','text']]},
 {name:'Staff',icon:'♙',action:'staff',manager:1,fields:[['full_name','Full name','text',1],['role_title','Role / position','text'],['phone','Phone','tel'],['email','Email','email'],['start_date','Start date','date'],['status','Status','select',['Active','On leave','Inactive']],['notes','Notes','text']]},
 {name:'Pastoral Care',icon:'♡',action:'pastoral',care:1,fields:[['person','Person / member','text',1],['record_date','Date','date'],['record_type','Care type','select',['Hospital visit','Home visit','Counselling','Bereavement','Crisis','Follow-up']],['assigned_to','Assigned pastor','text'],['summary','Private summary','textarea'],['status','Status','select',['Pending','In progress','Completed']]]},
 {name:'Sermons',icon:'✧',action:'sermons',fields:[['title','Sermon title','text'],['reference','Scripture reference','text',1],['sermon_date','Date preached','date'],['notes','Summary / notes','textarea']]},
 {name:'Assets',icon:'▤',action:'assets',manager:1,fields:[['asset_name','Asset name','text',1],['purchase_date','Purchase date','date'],['purchase_cost','Purchase cost (GHS)','number'],['condition','Condition','select',['Good','Fair','Needs repair','Retired']],['serial_number','Serial number','text'],['notes','Notes','text']]},
 {name:'Pledges',icon:'◈',action:'pledges',finance:1,fields:[['amount','Pledge amount (GHS)','number',1],['member_id','Member','members'],['fund_id','Fund','funds'],['due_date','Due date','date'],['status','Status','select',['active','completed','cancelled']],['notes','Notes','text']]},
 {name:'Settings',icon:'⚙'}
];
const columns={
 members:['member_no','full_name','phone','email','member_status','joined_on'],
 branches:['name','location','code'],
 contributions:['received_at','amount','payment_method','reference','member_id','fund_id'],
 expenses:['expense_date','category','description','amount','payment_method'],
 funds:['name','restricted','is_active'],
 events:['title','starts_at','ends_at','venue'],
 attendance:['service_name','service_date','notes'],
 departments:['name','description'],
 staff:['full_name','role_title','phone','email','status'],
 pastoral:['record_date','person','record_type','assigned_to','status'],
 sermons:['sermon_date','title','reference'],
 assets:['asset_name','purchase_date','purchase_cost','condition','serial_number'],
 pledges:['amount','due_date','status','member_id','fund_id']
};
function allowed(p){return !(p.finance&&!['owner','admin','accountant'].includes(me.role))&&!(p.care&&!['owner','admin','pastor'].includes(me.role))&&!(p.manager&&!['owner','admin'].includes(me.role));}
function showAuth(register){
 $('auth').classList.remove('hidden');$('app').classList.add('hidden');
 $('loginForm').classList.toggle('hidden',!!register);$('registerForm').classList.toggle('hidden',!register);
 $('authNotice').classList.add('hidden');$('authNotice').textContent='';
}
function nav(){
 $('nav').innerHTML=pages.filter(p=>!p.finance&&!p.care&&!p.manager||allowed(p)).map(p=>'<button class="navitem '+(active===p.name?'active':'')+'" data-name="'+esc(p.name)+'"><span class="navicon">'+p.icon+'</span><span>'+esc(p.name)+'</span></button>').join('');
 $('nav').querySelectorAll('button').forEach(b=>b.onclick=()=>openPage(b.dataset.name));
}
function frame(){
 $('auth').classList.add('hidden');$('app').classList.remove('hidden');
 $('churchLabel').textContent=me.church_name||'Church workspace';
 $('userLabel').textContent=me.full_name+' · '+me.role;
 nav();
}
function fieldHtml(f){
 const key=f[0],label=f[1],type=f[2],required=f[3]===1;
 if(type==='select'&&Array.isArray(f[3]))return '<label class="field">'+esc(label)+'<select name="'+key+'" '+(required?'required':'')+'>'+f[3].map(v=>'<option value="'+esc(v)+'">'+esc(v)+'</option>').join('')+'</select></label>';
 if(type==='members'||type==='funds')return '<label class="field">'+esc(label)+'<select name="'+key+'"><option value="">Not specified</option></select></label>';
 if(type==='textarea')return '<label class="field">'+esc(label)+'<textarea name="'+key+'" rows="3" '+(required?'required':'')+'></textarea></label>';
 return '<label class="field">'+esc(label)+'<input name="'+key+'" type="'+type+'" '+(required?'required':'')+(type==='number'?' min="0.01" step="0.01"':'')+'></label>';
}
async function fillLookups(form,p){
 for(const f of p.fields){if(f[2]!=='members'&&f[2]!=='funds')continue;
  try{const d=await api(f[2]);const list=d[f[2]]||[];const select=form.elements[f[0]];
   select.innerHTML='<option value="">Not specified</option>'+list.map(x=>'<option value="'+esc(x.id)+'">'+esc(f[2]==='members'?(x.full_name||((x.first_name||'')+' '+(x.last_name||''))):x.name)+'</option>').join('');
  }catch(e){}
 }
}
function tableHtml(p,rows){
 const keys=columns[p.action]||[];
 if(!rows.length)return '<div class="empty"><div class="emptyicon">◇</div><h3>No records yet</h3><p>Start by adding the first '+esc(p.name.toLowerCase().replace(/s$/,''))+'.</p></div>';
 return '<div class="tablewrap"><table><thead><tr>'+keys.map(k=>'<th>'+esc(k.replaceAll('_',' '))+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+keys.map(k=>'<td>'+esc(k==='amount'||k==='purchase_cost'?money(row[k]):row[k]??'—')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
}
async function openPage(name){
 active=name;nav();$('pageTitle').textContent=name;
 const host=$('content');host.innerHTML='<div class="panel loading">Loading '+esc(name)+'…</div>';
 if(name==='Dashboard'){await dashboard(host);return;}
 if(name==='Settings'){await settings(host);return;}
 const p=pages.find(x=>x.name===name);if(!p||!p.action)return;
 if(!allowed(p)){host.innerHTML='<div class="panel error">You do not have permission to view this section.</div>';return;}
 try{
  const d=await api(p.action);records=d[p.action]||[];
  host.innerHTML='<div class="panel"><div class="panelhead"><div><h2>'+esc(name)+'</h2><p class="muted">'+records.length+' records shown · Cloud database</p></div><button class="btn" id="addRecord">＋ Add '+esc(name.replace(/s$/,''))+'</button></div><div id="formSlot"></div>'+tableHtml(p,records)+'</div>';
  $('addRecord').onclick=()=>renderForm(p);
 }catch(e){host.innerHTML='<div class="panel error">'+esc(e.message)+'</div>';}
}
async function renderForm(p){
 const slot=$('formSlot');
 slot.innerHTML='<form id="recordForm" class="entryform"><div class="formgrid">'+p.fields.map(fieldHtml).join('')+'</div><div class="formactions"><button type="button" class="btn secondary" id="cancelForm">Cancel</button><button class="btn" type="submit">Save record</button></div><div id="formError" class="formerror hidden"></div></form>';
 const form=$('recordForm');await fillLookups(form,p);
 $('cancelForm').onclick=()=>{slot.innerHTML='';};
 form.onsubmit=async e=>{e.preventDefault();const data={};p.fields.forEach(f=>{let v=form.elements[f[0]].value;if(v!==''&&v!==null){if(f[2]==='number')v=Number(v);if(f[0]==='restricted')v=v==='true';data[f[0]]=v;}});
  const btn=form.querySelector('button[type=submit]');btn.disabled=true;btn.textContent='Saving…';
  try{await api(p.action,'POST',data);await openPage(p.name);}
  catch(err){$('formError').textContent=err.message;$('formError').classList.remove('hidden');btn.disabled=false;btn.textContent='Save record';}
 };
}
async function dashboard(host){
 try{const d=await api('summary');host.innerHTML='<div class="metricgrid"><div class="metriccard"><span>Church members</span><strong>'+Number(d.members||0).toLocaleString()+'</strong><small>Active church records</small></div><div class="metriccard"><span>Contributions</span><strong>'+(d.financeVisible?money(d.income):'Restricted')+'</strong><small>Total recorded giving</small></div><div class="metriccard"><span>Expenses</span><strong>'+(d.financeVisible?money(d.expenses):'Restricted')+'</strong><small>Recorded expenses</small></div><div class="metriccard"><span>Upcoming events</span><strong>'+Number(d.upcomingEvents||0).toLocaleString()+'</strong><small>Scheduled from today</small></div></div><div class="panel welcome"><div><span class="eyebrow">CHURCH WORKSPACE</span><h2>Welcome back, '+esc(me.full_name.split(' ')[0])+'</h2><p>Manage people, services, giving and ministry operations from one secure workspace.</p></div><div class="welcomeicon">✦</div></div><div class="quickgrid">'+pages.filter(p=>p.action&&allowed(p)).slice(0,8).map(p=>'<button class="quick" data-quick="'+esc(p.name)+'"><span>'+p.icon+'</span><b>'+esc(p.name)+'</b><small>Open module →</small></button>').join('')+'</div>';
 host.querySelectorAll('[data-quick]').forEach(b=>b.onclick=()=>openPage(b.dataset.quick));
 }catch(e){host.innerHTML='<div class="panel error">'+esc(e.message)+'</div>';}
}
async function settings(host){
 try{const d=await api('profile');host.innerHTML='<div class="panel settings"><h2>Church profile</h2><p class="muted">Workspace information and signed-in account.</p><form id="profileForm"><label class="field">Church name<input name="name" required value="'+esc(d.church.name)+'" '+(['owner','admin'].includes(me.role)?'':'disabled')+'></label><label class="field">Timezone<input name="timezone" value="'+esc(d.church.timezone||'Africa/Accra')+'" '+(['owner','admin'].includes(me.role)?'':'disabled')+'></label><button class="btn" '+(['owner','admin'].includes(me.role)?'':'disabled')+'>Save profile</button></form><div class="settingsline"><b>Signed in as</b><span>'+esc(d.user.full_name)+' · '+esc(d.user.email)+'</span></div><div class="settingsline"><b>Role</b><span>'+esc(d.user.role)+'</span></div><div class="settingsline"><b>Currency</b><span>'+esc(d.church.currency||'GHS')+'</span></div><div id="settingsMsg"></div></div>';
 $('profileForm').onsubmit=async e=>{e.preventDefault();try{const f=e.target;await api('profile','POST',{name:f.elements.name.value,timezone:f.elements.timezone.value});$('settingsMsg').textContent='Profile saved successfully.';me.church_name=f.elements.name.value;$('churchLabel').textContent=me.church_name;}catch(err){$('settingsMsg').textContent=err.message;}};
 }catch(e){host.innerHTML='<div class="panel error">'+esc(e.message)+'</div>';}
}
$('showRegister').onclick=e=>{e.preventDefault();showAuth(true);};
$('showLogin').onclick=e=>{e.preventDefault();showAuth(false);};
$('loginBtn').onclick=async()=>{try{const d=await api('login','POST',{email:$('loginEmail').value,password:$('loginPassword').value});me=d.user;frame();openPage('Dashboard');}catch(e){$('authNotice').textContent=e.message;$('authNotice').classList.remove('hidden');}};
$('registerBtn').onclick=async()=>{try{const d=await api('register','POST',{churchName:$('churchName').value,fullName:$('fullName').value,email:$('registerEmail').value,password:$('registerPassword').value});me=d.user;frame();openPage('Dashboard');}catch(e){$('authNotice').textContent=e.message;$('authNotice').classList.remove('hidden');}};
$('logoutBtn').onclick=async()=>{try{await api('logout','POST',{});}finally{me=null;showAuth(false);}};
(async()=>{try{const d=await api('me');me=d.user;frame();openPage('Dashboard');}catch(e){showAuth(false);}})();
})();