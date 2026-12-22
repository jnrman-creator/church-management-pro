(function(){
'use strict';
const $=id=>document.getElementById(id);function readUiPrefs(){try{return Object.assign({theme:'light',accent:'violet',compact:false},JSON.parse(localStorage.getItem('cmp_ui_preferences')||'{}'));}catch(e){return {theme:'light',accent:'violet',compact:false};}}
function writeUiPrefs(p){try{localStorage.setItem('cmp_ui_preferences',JSON.stringify(p));}catch(e){}}
function applyUiPrefs(p){const b=document.body;b.classList.toggle('cmp-dark',p.theme==='dark');b.classList.toggle('cmp-compact',!!p.compact);b.dataset.accent=p.accent||'violet';}

let me=null, active='Dashboard', records=[];
applyUiPrefs(readUiPrefs());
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
 {name:'Pastoral Care',icon:'♡',action:'pastoral-cases',care:1,fields:[['case_title','Case title','text',1],['member_id','Member','members'],['note','Confidential case note','textarea',1],['case_status','Case status','select',['open','follow_up','closed']],['sensitivity','Sensitivity','select',['high','critical']]]},
 {name:'Sermons',icon:'✧',action:'sermons',fields:[['title','Sermon title','text'],['reference','Scripture reference','text',1],['sermon_date','Date preached','date'],['notes','Summary / notes','textarea']]},
 {name:'Assets',icon:'▤',action:'assets',manager:1,fields:[['asset_name','Asset name','text',1],['purchase_date','Purchase date','date'],['purchase_cost','Purchase cost (GHS)','number'],['condition','Condition','select',['Good','Fair','Needs repair','Retired']],['serial_number','Serial number','text'],['notes','Notes','text']]},
 {name:'Pledges',icon:'◈',action:'pledges',finance:1,fields:[['amount','Pledge amount (GHS)','number',1],['member_id','Member','members'],['fund_id','Fund','funds'],['due_date','Due date','date'],['status','Status','select',['active','completed','cancelled']],['notes','Notes','text']]},
 {name:'Households',icon:'⌂',action:'households',fields:[['household_name','Household name','text',1],['address','Address','text']]},
 {name:'Ministry Groups',icon:'♧',action:'groups',fields:[['name','Group name','text',1],['description','Description','text'],['group_type','Group type','select',['ministry','small group','choir','youth','children','outreach']]]},
 {name:'Volunteers',icon:'✚',action:'volunteers',fields:[['member_id','Member','members',1],['role_name','Volunteer role','text',1],['starts_at','Starts at','datetime-local'],['ends_at','Ends at','datetime-local'],['status','Status','select',['assigned','confirmed','completed','cancelled']],['notes','Notes','text']]},
 {name:'Child Check-in',icon:'♧',action:'child-checkins',fields:[['child_member_id','Child','members',1],['guardian_member_id','Authorised guardian','members',1],['service_name','Service','text',1],['pickup_name','Authorised pickup name','text',1]]},
 {name:'Giving Plans',icon:'↻',action:'giving-plans',finance:1,fields:[['member_id','Member','members'],['amount','Amount (GHS)','number',1],['frequency','Frequency','select',['weekly','monthly','quarterly','annually']],['next_due_date','Next due date','date',1]]},
 {name:'Online Giving',icon:'₵',action:'giving-transactions',finance:1},
 {name:'Communications',icon:'✉',action:'communications',manager:1,fields:[['channel','Channel','select',['email','sms']],['recipient','Recipient email / phone','text',1],['subject','Subject (email)','text'],['body','Message','textarea',1]]},
 {name:'Accounting',icon:'▤',finance:1},
 {name:'Presentation',icon:'▣'},
 {name:'Settings',icon:'⚙'}
];
const columns={
 members:['member_no','full_name','phone','email','status','joined_on'],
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
 pledges:['amount','due_date','status','member_id','fund_id'],
 households:['household_name','address','member_count'],groups:['name','group_type','member_count','is_active'],volunteers:['first_name','last_name','role_name','starts_at','status','group_name','event_title'],
 'child-checkins':['child_first_name','child_last_name','guardian_first_name','guardian_last_name','service_name','pickup_name','checked_in_at'],
 'giving-plans':['amount','frequency','next_due_date','status'],communications:['channel','recipient','subject','status','created_at'],
 'pastoral-cases':['case_title','case_status','sensitivity','created_at','note']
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
 if(name==='Members'){await membersPage(host);return;}
 if(name==='Settings'){await settings(host);return;}
 if(name==='Presentation'){await presentationPage(host);return;}
 if(name==='Accounting'){await accountingPage(host);return;}
 if(name==='Online Giving'){await onlineGivingPage(host);return;}
 if(name==='Communications'){await communicationsPage(host);return;}
 if(name==='Child Check-in'){await childCheckinPage(host);return;}
 if(name==='Households'){await householdsPage(host);return;}
 if(name==='Ministry Groups'){await groupsPage(host);return;}
 const p=pages.find(x=>x.name===name);if(!p||!p.action)return;
 if(!allowed(p)){host.innerHTML='<div class="panel error">You do not have permission to view this section.</div>';return;}
 try{
  const d=await api(p.action);records=d[p.action]||d.cases||d.plans||d.messages||d.volunteers||d.groups||d.households||[];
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
  try{const result=await api(p.action,'POST',data);if(p.action==='pastoral-cases'){$('formError').textContent='Encrypted pastoral note saved.';$('formError').classList.remove('hidden');}await openPage(p.name);}
  catch(err){$('formError').textContent=err.message;$('formError').classList.remove('hidden');btn.disabled=false;btn.textContent='Save record';}
 };
}


function parseCSV(text){
 const rows=[];let row=[],field='',quoted=false;
 for(let i=0;i<text.length;i++){const ch=text[i],next=text[i+1];
  if(quoted){if(ch==='"'&&next==='"'){field+='"';i++;}else if(ch==='"')quoted=false;else field+=ch;}
  else if(ch==='"')quoted=true;
  else if(ch===','){row.push(field.trim());field='';}
  else if(ch==='\n'){row.push(field.trim());field='';if(row.some(x=>x!==''))rows.push(row);row=[];}
  else if(ch!=='\r')field+=ch;
 }
 if(field!==''||row.length){row.push(field.trim());if(row.some(x=>x!==''))rows.push(row);}
 if(!rows.length)return [];
 const headers=rows.shift().map(x=>x.toLowerCase().replace(/[\s-]+/g,'_'));
 return rows.map(values=>Object.fromEntries(headers.map((h,i)=>[h,values[i]||''])));
}
async function membersPage(host){
 const p=pages.find(x=>x.name==='Members');
 try{
  const d=await api('members'),rows=d.members||[];
  host.innerHTML='<div class="panel"><div class="panelhead"><div><h2>Member register</h2><p class="muted">'+rows.length+' members · Import CSV or export your register</p></div><div class="formactions"><button class="btn secondary" id="exportMembers">Export CSV</button><label class="btn secondary" for="memberCsv" style="cursor:pointer">Import CSV</label><input id="memberCsv" type="file" accept=".csv,text/csv" hidden><button class="btn" id="addRecord">＋ Add member</button></div></div><div id="csvPreview"></div><div id="formSlot"></div>'+tableHtml(p,rows)+'</div>';
  $('addRecord').onclick=()=>renderForm(p);
  $('exportMembers').onclick=()=>{const keys=['member_no','first_name','last_name','phone','email','gender','date_of_birth','address','member_status','joined_on'];const q=v=>'"'+String(v??'').replace(/"/g,'""')+'"';const csv=[keys.join(','),...rows.map(r=>keys.map(k=>q(k==='member_status'?r.status:r[k])).join(','))].join('\r\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='church-members.csv';a.click();URL.revokeObjectURL(url);};
  $('memberCsv').onchange=async e=>{const file=e.target.files&&e.target.files[0];if(!file)return;const raw=await file.text();const parsed=parseCSV(raw);if(!parsed.length){$('csvPreview').innerHTML='<p class="formerror">No member rows found in this CSV.</p>';return;}const normalized=parsed.map(r=>({member_no:r.member_no||r.member_number||'',first_name:r.first_name||r.firstname||'',last_name:r.last_name||r.lastname||'',phone:r.phone||r.mobile||'',email:r.email||'',gender:r.gender||'',date_of_birth:r.date_of_birth||r.dob||'',address:r.address||'',marital_status:r.marital_status||'',member_status:r.member_status||r.status||'active',joined_on:r.joined_on||r.date_joined||'',notes:r.notes||''}));window.__cmpImportRows=normalized;$('csvPreview').innerHTML='<div class="entryform"><b>Import preview</b><p class="muted">'+normalized.length+' rows found. Required columns: first_name and last_name. Existing email/phone duplicates will be skipped.</p><div class="tablewrap"><table><thead><tr><th>First name</th><th>Last name</th><th>Phone</th><th>Email</th></tr></thead><tbody>'+normalized.slice(0,8).map(r=>'<tr><td>'+esc(r.first_name)+'</td><td>'+esc(r.last_name)+'</td><td>'+esc(r.phone)+'</td><td>'+esc(r.email)+'</td></tr>').join('')+'</tbody></table></div><button class="btn" id="confirmMemberImport">Import '+normalized.length+' rows</button><button class="btn secondary" id="cancelMemberImport">Cancel</button><div id="importResult"></div></div>';$('confirmMemberImport').onclick=async()=>{const b=$('confirmMemberImport');b.disabled=true;b.textContent='Importing…';try{const result=await api('members-import','POST',{rows:normalized});$('importResult').textContent='Imported: '+result.inserted+' · Duplicates skipped: '+result.duplicates+' · Invalid: '+result.invalid;await membersPage(host);}catch(err){$('importResult').textContent=err.message;b.disabled=false;b.textContent='Try import again';}};$('cancelMemberImport').onclick=()=>{$('csvPreview').innerHTML='';window.__cmpImportRows=null;};};
 }catch(e){host.innerHTML='<div class="panel error">'+esc(e.message)+'</div>';}
}


async function onlineGivingPage(host){
 try{
  const [tx,m,f]=await Promise.all([api('giving-transactions'),api('members'),api('funds')]);
  const members=m.members||[],funds=f.funds||[],rows=tx.transactions||[];
  const memberOpts=members.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.full_name||((x.first_name||'')+' '+(x.last_name||'')))+'</option>').join('');
  const fundOpts=funds.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name)+'</option>').join('');
  host.innerHTML='<div class="panel"><h2>Hosted online giving</h2><p class="muted">Create a secure Paystack checkout link. A successful signed webhook records the contribution and posts its ledger entry automatically.</p>'+(!tx.paystack_configured?'<div class="notice">Paystack is not configured yet. Add PAYSTACK_SECRET_KEY in Vercel environment settings to activate checkout.</div>':'')+'<form id="givingCheckoutForm" class="entryform"><div class="formgrid"><label class="field">Donor email<input type="email" name="email" required></label><label class="field">Amount (GHS)<input type="number" name="amount" min="0.01" step="0.01" required></label><label class="field">Member (optional)<select name="member_id"><option value="">Not linked</option>'+memberOpts+'</select></label><label class="field">Fund (optional)<select name="fund_id"><option value="">General giving</option>'+fundOpts+'</select></label></div><button class="btn" '+(!tx.paystack_configured?'disabled':'')+'>Create secure checkout</button><div id="givingMsg" class="formerror hidden"></div></form></div><div class="panel"><h2>Online payment transactions</h2><div class="tablewrap"><table><thead><tr><th>Date</th><th>Reference</th><th>Donor</th><th>Amount</th><th>Status</th><th>Checkout</th></tr></thead><tbody>'+rows.map(x=>'<tr><td>'+esc(x.created_at)+'</td><td>'+esc(x.reference)+'</td><td>'+esc(x.donor_email)+'</td><td>'+esc(money(x.amount))+'</td><td>'+esc(x.status)+'</td><td>'+(x.status==='pending'&&x.authorization_url?'<a href="'+esc(x.authorization_url)+'" target="_blank" rel="noopener">Open link</a>':'—')+'</td></tr>').join('')+'</tbody></table></div></div>';
  $('givingCheckoutForm').onsubmit=async e=>{e.preventDefault();const form=e.target,button=form.querySelector('button');button.disabled=true;button.textContent='Creating checkout…';try{const r=await api('giving-checkout','POST',{email:form.elements.email.value,amount:Number(form.elements.amount.value),member_id:form.elements.member_id.value||null,fund_id:form.elements.fund_id.value||null});window.location.href=r.transaction.authorization_url;}catch(err){$('givingMsg').textContent=err.message;$('givingMsg').classList.remove('hidden');button.disabled=false;button.textContent='Create secure checkout';}};
 }catch(e){host.innerHTML='<div class="panel error">'+esc(e.message)+'</div>';}
}

async function accountingPage(host){
 try{
  const [a,j,t,r,bs]=await Promise.all([api('accounting-accounts'),api('accounting-journals'),api('accounting-trial-balance'),api('accounting-report'),api('accounting-balance-sheet')]);
  const accounts=a.accounts||[],journals=j.journals||[],tb=t.accounts||[],report=r.report||[],balanceSheet=bs.report||[];
  const income=report.filter(x=>x.account_type==='income').reduce((n,x)=>n+Number(x.credit)-Number(x.debit),0),expenses=report.filter(x=>x.account_type==='expense').reduce((n,x)=>n+Number(x.debit)-Number(x.credit),0);
  const accountOptions=accounts.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.code+' · '+x.name)+'</option>').join('');
  host.innerHTML='<div class="panel"><div class="panelhead"><div><h2>Double-entry journal</h2><p class="muted">Every journal must balance before posting. Posted entries are retained in the ledger.</p></div><span class="muted">'+accounts.length+' accounts</span></div><form id="journalForm" class="entryform"><div class="formgrid"><label class="field">Entry date<input name="entry_date" type="date" required value="'+new Date().toISOString().slice(0,10)+'"></label><label class="field">Reference<input name="reference"></label><label class="field">Description<input name="description" required></label></div><h3>Journal lines</h3><div class="tablewrap"><table><thead><tr><th>Account</th><th>Description</th><th>Debit (GHS)</th><th>Credit (GHS)</th></tr></thead><tbody>'+[0,1,2,3].map(i=>'<tr><td><select name="account_'+i+'" required><option value="">Select account</option>'+accountOptions+'</select></td><td><input name="line_desc_'+i+'"></td><td><input name="debit_'+i+'" type="number" min="0" step="0.01" value="0"></td><td><input name="credit_'+i+'" type="number" min="0" step="0.01" value="0"></td></tr>').join('')+'</tbody></table></div><div class="formactions"><button class="btn" type="submit">Save draft journal</button></div><div id="journalMsg" class="formerror hidden"></div></form></div><div class="panel"><h2>Journal register</h2><div class="tablewrap"><table><thead><tr><th>Date</th><th>Reference</th><th>Description</th><th>Debit</th><th>Credit</th><th>Status</th><th>Action</th></tr></thead><tbody>'+journals.map(x=>'<tr><td>'+esc(x.entry_date)+'</td><td>'+esc(x.reference||'—')+'</td><td>'+esc(x.description)+'</td><td>'+esc(money(x.debit_total))+'</td><td>'+esc(money(x.credit_total))+'</td><td>'+esc(x.status)+'</td><td>'+(x.status==='draft'?'<button class="btn" data-post="'+esc(x.id)+'">Post</button>':'—')+'</td></tr>').join('')+'</tbody></table></div></div><div class="metricgrid"><div class="metriccard"><span>Recorded income</span><strong>'+money(income)+'</strong><small>Posted journal entries</small></div><div class="metriccard"><span>Recorded expenses</span><strong>'+money(expenses)+'</strong><small>Posted journal entries</small></div><div class="metriccard"><span>Net surplus / deficit</span><strong>'+money(income-expenses)+'</strong><small>Income less expenses</small></div></div><div class="panel"><h2>Trial balance</h2><div class="tablewrap"><table><thead><tr><th>Code</th><th>Account</th><th>Type</th><th>Debit</th><th>Credit</th></tr></thead><tbody>'+tb.map(x=>'<tr><td>'+esc(x.code)+'</td><td>'+esc(x.name)+'</td><td>'+esc(x.account_type)+'</td><td>'+esc(money(Math.max(Number(x.net),0)))+'</td><td>'+esc(money(Math.max(-Number(x.net),0)))+'</td></tr>').join('')+'</tbody></table></div></div><div class="panel"><h2>Balance sheet</h2><div class="tablewrap"><table><thead><tr><th>Code</th><th>Account</th><th>Type</th><th>Balance</th></tr></thead><tbody>'+balanceSheet.map(x=>'<tr><td>'+esc(x.code)+'</td><td>'+esc(x.name)+'</td><td>'+esc(x.account_type)+'</td><td>'+esc(money(x.balance))+'</td></tr>').join('')+'</tbody></table></div></div>';
  $('journalForm').onsubmit=async e=>{e.preventDefault();const f=e.target,lines=[];for(let i=0;i<4;i++){const account_id=f.elements['account_'+i].value,debit=Number(f.elements['debit_'+i].value||0),credit=Number(f.elements['credit_'+i].value||0);if(account_id&&(debit>0||credit>0))lines.push({account_id,debit,credit,description:f.elements['line_desc_'+i].value});}try{await api('accounting-journals','POST',{entry_date:f.elements.entry_date.value,reference:f.elements.reference.value,description:f.elements.description.value,lines});await accountingPage(host);}catch(err){$('journalMsg').textContent=err.message;$('journalMsg').classList.remove('hidden');}};
  host.querySelectorAll('[data-post]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{await api('accounting-post','POST',{journal_id:b.dataset.post});await accountingPage(host);}catch(e){alert(e.message);b.disabled=false;}});
 }catch(e){host.innerHTML='<div class="panel error">'+esc(e.message)+'</div>';}
}

async function householdsPage(host){
 try{
  const [h,m]=await Promise.all([api('households'),api('members')]);
  const households=h.households||[],members=m.members||[];
  const memberOpts=members.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.full_name||((x.first_name||'')+' '+(x.last_name||'')))+'</option>').join('');
  host.innerHTML='<div class="panel"><h2>Household register</h2><form id="householdForm" class="entryform"><div class="formgrid"><label class="field">Household name<input name="household_name" required></label><label class="field">Address<input name="address"></label></div><button class="btn">Create household</button></form><div class="tablewrap"><table><thead><tr><th>Household</th><th>Address</th><th>Members</th><th>Manage</th></tr></thead><tbody>'+households.map(x=>'<tr><td>'+esc(x.household_name)+'</td><td>'+esc(x.address||'—')+'</td><td>'+esc(x.member_count)+'</td><td><button class="btn" data-house="'+esc(x.id)+'" data-house-name="'+esc(x.household_name)+'">Add member</button></td></tr>').join('')+'</tbody></table></div></div><div class="panel"><h2>Add a member to a household</h2><form id="householdMemberForm" class="entryform"><div class="formgrid"><label class="field">Household<select name="household_id" required><option value="">Select household</option>'+households.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.household_name)+'</option>').join('')+'</select></label><label class="field">Member<select name="member_id" required><option value="">Select member</option>'+memberOpts+'</select></label><label class="field">Relationship<input name="relationship" value="member"></label><label class="field">Guardian<select name="is_guardian"><option value="false">No</option><option value="true">Yes</option></select></label><label class="field">Primary contact<select name="is_primary_contact"><option value="false">No</option><option value="true">Yes</option></select></label></div><button class="btn">Save household member</button><div id="householdMsg" class="formerror hidden"></div></form></div>';
  $('householdForm').onsubmit=async e=>{e.preventDefault();const f=e.target;try{await api('households','POST',{household_name:f.elements.household_name.value,address:f.elements.address.value});await householdsPage(host);}catch(err){alert(err.message);}};
  $('householdMemberForm').onsubmit=async e=>{e.preventDefault();const f=e.target;try{await api('household-members','POST',{household_id:f.elements.household_id.value,member_id:f.elements.member_id.value,relationship:f.elements.relationship.value,is_guardian:f.elements.is_guardian.value==='true',is_primary_contact:f.elements.is_primary_contact.value==='true'});$('householdMsg').textContent='Household member saved.';$('householdMsg').classList.remove('hidden');}catch(err){$('householdMsg').textContent=err.message;$('householdMsg').classList.remove('hidden');}};
  host.querySelectorAll('[data-house]').forEach(b=>b.onclick=()=>{const f=$('householdMemberForm');f.elements.household_id.value=b.dataset.house;f.scrollIntoView({behavior:'smooth'});});
 }catch(e){host.innerHTML='<div class="panel error">'+esc(e.message)+'</div>';}
}
async function groupsPage(host){
 try{
  const [g,m]=await Promise.all([api('groups'),api('members')]),groups=g.groups||[],members=m.members||[];
  const groupOpts=groups.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name)+'</option>').join(''),memberOpts=members.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.full_name||((x.first_name||'')+' '+(x.last_name||'')))+'</option>').join('');
  host.innerHTML='<div class="panel"><h2>Ministry groups</h2><form id="groupForm" class="entryform"><div class="formgrid"><label class="field">Group name<input name="name" required></label><label class="field">Type<select name="group_type"><option>ministry</option><option>small group</option><option>choir</option><option>youth</option><option>children</option><option>outreach</option></select></label><label class="field">Description<input name="description"></label></div><button class="btn">Create group</button></form><div class="tablewrap"><table><thead><tr><th>Group</th><th>Type</th><th>Members</th><th>Status</th></tr></thead><tbody>'+groups.map(x=>'<tr><td>'+esc(x.name)+'</td><td>'+esc(x.group_type)+'</td><td>'+esc(x.member_count)+'</td><td>'+esc(x.is_active?'Active':'Inactive')+'</td></tr>').join('')+'</tbody></table></div></div><div class="panel"><h2>Assign member to group</h2><form id="groupMemberForm" class="entryform"><div class="formgrid"><label class="field">Group<select name="group_id" required><option value="">Select group</option>'+groupOpts+'</select></label><label class="field">Member<select name="member_id" required><option value="">Select member</option>'+memberOpts+'</select></label><label class="field">Role<input name="role" value="member"></label></div><button class="btn">Add member</button><div id="groupMsg" class="formerror hidden"></div></form></div>';
  $('groupForm').onsubmit=async e=>{e.preventDefault();const f=e.target;try{await api('groups','POST',{name:f.elements.name.value,group_type:f.elements.group_type.value,description:f.elements.description.value});await groupsPage(host);}catch(err){alert(err.message);}};
  $('groupMemberForm').onsubmit=async e=>{e.preventDefault();const f=e.target;try{await api('group-members','POST',{group_id:f.elements.group_id.value,member_id:f.elements.member_id.value,role:f.elements.role.value});$('groupMsg').textContent='Member added to group.';$('groupMsg').classList.remove('hidden');}catch(err){$('groupMsg').textContent=err.message;$('groupMsg').classList.remove('hidden');}};
 }catch(e){host.innerHTML='<div class="panel error">'+esc(e.message)+'</div>';}
}

async function childCheckinPage(host){
 try{
  const d=await api('child-checkins'),rows=d.checkins||[];
  const m=await api('members'),members=m.members||[];
  const opts=members.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.full_name||((x.first_name||'')+' '+(x.last_name||'')))+'</option>').join('');
  host.innerHTML='<div class="panel"><h2>Secure child check-in</h2><p class="muted">A child must be linked to a household with an authorised guardian before check-in.</p><form id="childForm" class="entryform"><div class="formgrid"><label class="field">Child<select name="child_member_id" required><option value="">Select child</option>'+opts+'</select></label><label class="field">Authorised guardian<select name="guardian_member_id" required><option value="">Select guardian</option>'+opts+'</select></label><label class="field">Service<input name="service_name" required value="Sunday Service"></label><label class="field">Authorised pickup name<input name="pickup_name" required></label></div><button class="btn">Check in child</button><div id="childMsg" class="formerror hidden"></div></form></div><div class="panel"><h2>Children currently checked in</h2><div class="tablewrap"><table><thead><tr><th>Child</th><th>Guardian</th><th>Service</th><th>Pickup authorised</th><th>Checked in</th><th>Release</th></tr></thead><tbody>'+rows.map(x=>'<tr><td>'+esc(x.child_first_name+' '+x.child_last_name)+'</td><td>'+esc(x.guardian_first_name+' '+x.guardian_last_name)+'</td><td>'+esc(x.service_name)+'</td><td>'+esc(x.pickup_name)+'</td><td>'+esc(x.checked_in_at)+'</td><td><button class="btn" data-checkout="'+esc(x.id)+'">Release</button></td></tr>').join('')+'</tbody></table></div></div>';
  $('childForm').onsubmit=async e=>{e.preventDefault();const f=e.target;try{const r=await api('child-checkins','POST',{child_member_id:f.elements.child_member_id.value,guardian_member_id:f.elements.guardian_member_id.value,service_name:f.elements.service_name.value,pickup_name:f.elements.pickup_name.value});alert('Pickup code: '+r.pickup_code+'\\nShare this code only with the authorised guardian.');await childCheckinPage(host);}catch(err){$('childMsg').textContent=err.message;$('childMsg').classList.remove('hidden');}};
  host.querySelectorAll('[data-checkout]').forEach(b=>b.onclick=async()=>{const code=prompt('Enter the 6-digit pickup code:');if(!code)return;const name=prompt('Enter the name of the person receiving the child:');if(!name)return;try{await api('child-checkout','POST',{checkin_id:b.dataset.checkout,pickup_code:code,released_to:name});await childCheckinPage(host);}catch(e){alert(e.message);}});
 }catch(e){host.innerHTML='<div class="panel error">'+esc(e.message)+'</div>';}
}

async function dashboard(host){
 try{
  const d=await api('summary');
  const shortcuts=['Members','Contributions','Attendance','Events','Accounting','Households','Ministry Groups','Volunteers'];
  const chosen=shortcuts.map(n=>pages.find(p=>p.name===n)).filter(p=>p&&allowed(p));
  const actions=[
   {icon:'♙',title:'Review your member register',detail:'Keep member information and household records organised.',page:'Members'},
   {icon:'✓',title:'Prepare for the next service',detail:'Open attendance and keep service records up to date.',page:'Attendance'},
   {icon:'₵',title:'Review church finances',detail:'View giving, expenses and accounting activity.',page:'Accounting'}
  ].filter(x=>allowed(pages.find(p=>p.name===x.page)||{}));
  host.innerHTML=
   '<section class="executive-hero"><div class="executive-hero-copy"><span class="eyebrow">CHURCH MANAGEMENT · OVERVIEW</span><h2>Good day, '+esc((me.full_name||'there').split(' ')[0])+'.</h2><p>Your church workspace brings people, stewardship and ministry operations together. Here is a quick overview of the information currently recorded.</p></div><div class="hero-mark">✦</div></section>'+
   '<div class="metricgrid">'+
    '<div class="metriccard"><div class="metricicon">♙</div><span>Church members</span><strong>'+Number(d.members||0).toLocaleString()+'</strong><small>Member records in your workspace</small></div>'+
    '<div class="metriccard"><div class="metricicon">₵</div><span>Total recorded giving</span><strong>'+(d.financeVisible?money(d.income):'Restricted')+'</strong><small>Recorded contributions</small></div>'+
    '<div class="metriccard"><div class="metricicon">↗</div><span>Recorded expenses</span><strong>'+(d.financeVisible?money(d.expenses):'Restricted')+'</strong><small>Expenses entered in the system</small></div>'+
    '<div class="metriccard"><div class="metricicon">▣</div><span>Upcoming events</span><strong>'+Number(d.upcomingEvents||0).toLocaleString()+'</strong><small>Scheduled future events</small></div>'+
   '</div>'+
   '<div class="workspace-section"><div><h2>Workspace shortcuts</h2><p>Go directly to the tools your team uses most.</p></div></div>'+
   '<div class="quickgrid">'+chosen.map(p=>'<button class="quick" data-quick="'+esc(p.name)+'"><span>'+p.icon+'</span><b>'+esc(p.name)+'</b><small>Open workspace →</small></button>').join('')+'</div>'+
   '<div class="dashboard-lower"><section class="dashboard-card"><h3>Suggested next actions</h3><p class="sub">Useful places to continue managing your church.</p><div class="action-list">'+actions.map(a=>'<button class="action-row" data-quick="'+esc(a.page)+'" style="width:100%;text-align:left;cursor:pointer"><span class="action-symbol">'+a.icon+'</span><span><b>'+esc(a.title)+'</b><small>'+esc(a.detail)+'</small></span><span class="action-arrow">→</span></button>').join('')+'</div></section>'+
   '<section class="dashboard-card"><h3>Workspace snapshot</h3><p class="sub">A quick view of the current setup.</p><div class="action-list"><div class="action-row"><span class="action-symbol">⌂</span><span><b>'+esc(me.church_name||'Church workspace')+'</b><small>Current church account</small></span></div><div class="action-row"><span class="action-symbol">♙</span><span><b>'+esc(me.full_name||'Signed-in user')+'</b><small>'+esc(me.role||'User')+' access</small></span></div><div class="action-row"><span class="action-symbol">◎</span><span><b>'+esc(me.currency||'GHS')+'</b><small>Workspace currency</small></span></div></div><div class="dashboard-note"><b>Keep your records current</b><p>Update attendance, member details and financial entries regularly so your reports reflect the latest information.</p></div></section></div>';
  host.querySelectorAll('[data-quick]').forEach(b=>b.onclick=()=>openPage(b.dataset.quick));
 }catch(e){host.innerHTML='<div class="panel error">'+esc(e.message)+'</div>';}
}
async function communicationsPage(host){
 try{
  const d=await api('communications'),messages=d.messages||[];
  host.innerHTML=`
   <div class="settings-intro"><div><span class="eyebrow">CHURCH COMMUNICATIONS</span><h2>Message centre</h2><p>Send email and SMS messages and review provider delivery submissions.</p></div><span class="settings-shield">✉</span></div>
   <div class="settings-layout">
    <section class="settings-card"><div class="settings-cardhead"><span class="settings-icon">✉</span><div><h3>Email delivery</h3><p>Transactional email through Resend.</p></div></div><span class="role-pill">${d.email_configured?'Configured':'Credentials required'}</span><p class="settings-hint">Requires RESEND_API_KEY and RESEND_FROM_EMAIL in Vercel.</p></section>
    <section class="settings-card"><div class="settings-cardhead"><span class="settings-icon">▣</span><div><h3>SMS delivery</h3><p>Ghana SMS delivery through Hubtel.</p></div></div><span class="role-pill">${d.sms_configured?'Configured':'Credentials required'}</span><p class="settings-hint">Requires HUBTEL_SMS_CLIENT_ID, HUBTEL_SMS_CLIENT_SECRET and HUBTEL_SMS_SENDER_ID in Vercel.</p></section>
    <section class="settings-card settings-wide"><div class="settings-cardhead"><span class="settings-icon">＋</span><div><h3>Compose a message</h3><p>Messages are submitted immediately to the selected provider. Provider acceptance is not the same as confirmed delivery.</p></div></div>
     <form id="communicationForm"><div class="formgrid">
      <label class="field">Channel<select name="channel" id="commChannel"><option value="email">Email</option><option value="sms">SMS</option></select></label>
      <label class="field">Recipient<input name="recipient" required placeholder="Email address or international phone number"></label>
      <label class="field" id="commSubjectWrap">Subject<input name="subject" placeholder="Message subject"></label>
     </div><label class="field">Message<textarea name="body" required rows="5" placeholder="Write your message here..."></textarea></label>
     <button class="btn" type="submit">Send message</button><div id="commFeedback" class="settings-feedback" aria-live="polite"></div></form>
    </section>
    <section class="settings-card settings-wide"><div class="settings-cardhead"><span class="settings-icon">▤</span><div><h3>Message history</h3><p>Latest 200 message submissions for this church.</p></div></div>
     <div class="tablewrap"><table><thead><tr><th>Date</th><th>Channel</th><th>Recipient</th><th>Subject</th><th>Status</th><th>Provider / error</th></tr></thead><tbody>${messages.map(x=>'<tr><td>'+esc(new Date(x.created_at).toLocaleString())+'</td><td>'+esc(x.channel)+'</td><td>'+esc(x.recipient)+'</td><td>'+esc(x.subject||'—')+'</td><td>'+esc(x.status)+'</td><td>'+esc(x.provider_message_id||x.error_message||'—')+'</td></tr>').join('')||'<tr><td colspan="6">No messages have been submitted.</td></tr>'}</tbody></table></div>
    </section>
   </div>`;
  const channel=$('commChannel'),subjectWrap=$('commSubjectWrap');
  const updateChannel=()=>{subjectWrap.style.display=channel.value==='email'?'':'none';};
  channel.onchange=updateChannel;updateChannel();
  $('communicationForm').onsubmit=async e=>{e.preventDefault();const f=e.target,btn=f.querySelector('button[type=submit]'),box=$('commFeedback');btn.disabled=true;box.textContent='Submitting message to provider…';box.className='settings-feedback';
   try{const result=await api('communications','POST',{channel:f.elements.channel.value,recipient:f.elements.recipient.value,subject:f.elements.subject.value,body:f.elements.body.value});box.textContent=result.note||'Message submitted.';box.className='settings-feedback success';await communicationsPage(host);}
   catch(err){box.textContent=err.message;box.className='settings-feedback error';}
   finally{btn.disabled=false;}
  };
 }catch(e){host.innerHTML='<div class="panel error">'+esc(e.message)+'</div>';}
}
async function settings(host){
 try{
  const canManage=['owner','admin'].includes(me.role);
  const [profile,team,sessions,auditData]=await Promise.all([
   api('profile'),
   canManage?api('team'):{members:[],invitations:[]},
   api('sessions'),
   canManage?api('audit'):{entries:[]}
  ]);
  const d=profile,people=team.members||[],invites=team.invitations||[],activeSessions=sessions.sessions||[],logs=auditData.entries||[];
  const currencies=['GHS','USD','GBP','EUR','NGN','AED'];
  const peopleRows=people.map(x=>{
   if(x.role==='owner'||x.user_id===me.id)return '<tr><td><b>'+esc(x.full_name)+'</b><small>'+esc(x.email)+'</small></td><td>'+esc(x.role)+'</td><td>'+esc(x.status)+'</td><td>Protected</td></tr>';
   const roles=['pastor','accountant','staff','viewer'].concat(me.role==='owner'?['admin']:[]);
   const options=roles.map(role=>'<option value="'+role+'" '+(x.role===role?'selected':'')+'>'+role+'</option>').join('');
   return '<tr><td><b>'+esc(x.full_name)+'</b><small>'+esc(x.email)+'</small></td><td>'+esc(x.role)+'</td><td>'+esc(x.status)+'</td><td><select data-team-role="'+esc(x.id)+'">'+options+'</select> <button class="btn" data-team-toggle="'+esc(x.id)+'" data-next="'+(x.status==='active'?'suspended':'active')+'">'+(x.status==='active'?'Suspend':'Reactivate')+'</button> <button class="btn danger" data-team-remove="'+esc(x.id)+'">Remove</button></td></tr>';
  }).join('')||'<tr><td colspan="4">No team members found.</td></tr>';

  host.innerHTML=`
   <div class="settings-intro"><div><span class="eyebrow">WORKSPACE CONTROL CENTRE</span><h2>Settings & administration</h2><p>Manage your church identity, team access, account security and activity records.</p></div><span class="settings-shield">⚙</span></div>
   <div class="settings-layout">
    <section class="settings-card settings-wide"><div class="settings-cardhead"><span class="settings-icon">⌂</span><div><h3>Church profile & contact</h3><p>Details used to identify your church and contact its administration.</p></div></div>
     <form id="profileForm"><div class="formgrid">
      <label class="field">Church name<input name="name" required maxlength="140" value="${esc(d.church.name||'')}" ${canManage?'':'disabled'}></label>
      <label class="field">Legal name<input name="legal_name" value="${esc(d.church.legal_name||'')}" ${canManage?'':'disabled'}></label>
      <label class="field">Church email<input name="email" type="email" value="${esc(d.church.email||'')}" ${canManage?'':'disabled'}></label>
      <label class="field">Phone number<input name="phone" value="${esc(d.church.phone||'')}" ${canManage?'':'disabled'}></label>
      <label class="field">Address<input name="address" value="${esc(d.church.address||'')}" ${canManage?'':'disabled'}></label>
      <label class="field">Website<input name="website" value="${esc(d.church.website||'')}" placeholder="https://..." ${canManage?'':'disabled'}></label>
      <label class="field">Logo image URL<input name="logo_url" value="${esc(d.church.logo_url||'')}" placeholder="https://..." ${canManage?'':'disabled'}></label>
      <label class="field">Currency<select name="currency" ${canManage?'':'disabled'}>${currencies.map(x=>'<option value="'+x+'" '+((d.church.currency||'GHS')===x?'selected':'')+'>'+x+'</option>').join('')}</select></label>
      <label class="field">Timezone<input name="timezone" value="${esc(d.church.timezone||'Africa/Accra')}" ${canManage?'':'disabled'}></label>
     </div><div class="settings-formfoot"><small>Logo URL must be a secure HTTPS image address.</small><button class="btn" type="submit" ${canManage?'':'disabled'}>Save church details</button></div><div id="settingsMsg" class="settings-feedback" aria-live="polite"></div></form>
    </section>
    <section class="settings-card"><div class="settings-cardhead"><span class="settings-icon">◐</span><div><h3>Appearance</h3><p>Personalise this browser.</p></div></div>
     <label class="field">Colour mode<select id="prefTheme"><option value="light">Light mode</option><option value="dark">Dark mode</option></select></label>
     <label class="field">Accent colour<select id="prefAccent"><option value="violet">Royal violet</option><option value="blue">Ocean blue</option><option value="teal">Teal</option><option value="rose">Rose</option></select></label>
     <label class="settings-toggle"><span><b>Compact layout</b><small>Reduce spacing to show more information.</small></span><input id="prefCompact" type="checkbox"></label>
     <p class="settings-hint">Appearance choices are saved on this device only.</p>
    </section>
    <section class="settings-card"><div class="settings-cardhead"><span class="settings-icon">◎</span><div><h3>My account</h3><p>Signed-in account details.</p></div></div>
     <div class="settings-detail"><small>FULL NAME</small><b>${esc(d.user.full_name||'—')}</b></div>
     <div class="settings-detail"><small>EMAIL ADDRESS</small><b>${esc(d.user.email||'—')}</b></div>
     <div class="settings-detail"><small>ACCESS ROLE</small><b class="role-pill">${esc(d.user.role||'user')}</b></div>
     <form id="passwordForm" class="entryform"><h3>Change password</h3><label class="field">Current password<input name="current_password" type="password" required autocomplete="current-password"></label><label class="field">New password<input name="new_password" type="password" minlength="12" required autocomplete="new-password"></label><button class="btn">Update password</button><div id="passwordMsg" class="settings-feedback" aria-live="polite"></div></form>
    </section>
    <section class="settings-card settings-wide"><div class="settings-cardhead"><span class="settings-icon">♙</span><div><h3>Team & access management</h3><p>Add registered accounts to this church and manage their church-level role and access.</p></div></div>
     ${canManage?`<form id="inviteForm" class="entryform"><div class="formgrid"><label class="field">Invite by email<input name="email" type="email" required placeholder="person@example.com"></label><label class="field">Role<select name="role"><option value="pastor">Pastor</option><option value="accountant">Accountant</option><option value="staff">Staff</option><option value="viewer">Viewer</option>${me.role==='owner'?'<option value="admin">Administrator</option>':''}</select></label></div><button class="btn">Add team member</button><div id="inviteMsg" class="settings-feedback" aria-live="polite"></div></form>`:'<p class="settings-hint">Only owners and administrators can manage team access.</p>'}
     <div class="tablewrap"><table><thead><tr><th>Team member</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead><tbody>${peopleRows}</tbody></table></div>
     <h3>Pending invitations (legacy)</h3><div class="tablewrap"><table><thead><tr><th>Email</th><th>Role</th><th>Expires</th></tr></thead><tbody>${invites.map(x=>'<tr><td>'+esc(x.email)+'</td><td>'+esc(x.role)+'</td><td>'+esc(new Date(x.expires_at).toLocaleString())+'</td></tr>').join('')||'<tr><td colspan="3">No pending invitations.</td></tr>'}</tbody></table></div>
    </section>
    <section class="settings-card settings-wide"><div class="settings-cardhead"><span class="settings-icon">🔐</span><div><h3>Active sessions</h3><p>Review signed-in sessions for this account and revoke sessions you no longer use.</p></div></div>
     <button class="btn" id="revokeOthers">Sign out other sessions</button><div class="tablewrap"><table><thead><tr><th>Started</th><th>Expires</th><th>Session</th><th>Action</th></tr></thead><tbody>${activeSessions.map(x=>'<tr><td>'+esc(new Date(x.created_at).toLocaleString())+'</td><td>'+esc(new Date(x.expires_at).toLocaleString())+'</td><td>'+(x.current?'This device':'Other session')+'</td><td>'+(x.current?'Current':'<button class="btn" data-revoke="'+esc(x.id)+'">Revoke</button>')+'</td></tr>').join('')||'<tr><td colspan="4">No active sessions found.</td></tr>'}</tbody></table></div>
    </section>
    <section class="settings-card settings-wide"><div class="settings-cardhead"><span class="settings-icon">▤</span><div><h3>Audit activity</h3><p>Recent administrative and account activity in this church workspace.</p></div></div>
     <div class="tablewrap"><table><thead><tr><th>Date</th><th>User</th><th>Activity</th><th>Record</th></tr></thead><tbody>${logs.map(x=>'<tr><td>'+esc(new Date(x.created_at).toLocaleString())+'</td><td>'+esc(x.full_name||x.email||'System')+'</td><td>'+esc(x.action)+'</td><td>'+esc(x.entity_type)+'</td></tr>').join('')||'<tr><td colspan="4">No audit activity available.</td></tr>'}</tbody></table></div>
    </section>
    <section class="settings-card settings-wide"><div class="settings-cardhead"><span class="settings-icon">▣</span><div><h3>Backup & recovery</h3><p>Protect the church's records before major changes.</p></div></div>
     <div class="settings-guidance"><div><b>Latest manual backup</b><p>A Neon database snapshot was created on 22 December 2026 at 13:17 UTC. Snapshot reference: snap-wandering-butterfly-bjst3l0v. It captures the complete database branch, not just selected church records.</p></div><div><b>Restore test passed</b><p>The snapshot was restored successfully to an isolated branch named cmp-recovery-test-2026-12-22. The restored branch is READY and contains all 41 database tables, including churches and members. The live database was not replaced.</p></div><div><b>Automated schedule limitation</b><p>Automatic snapshot scheduling and protected branches are not enabled for the current Neon project plan. Create additional manual snapshots in Neon Console until the plan supports scheduling. Do not restore over the live branch without a separately approved recovery window.</p></div></div>
    </section>
   </div>`;
  const prefs=readUiPrefs();$('prefTheme').value=prefs.theme;$('prefAccent').value=prefs.accent;$('prefCompact').checked=!!prefs.compact;
  const savePrefs=()=>{const next={theme:$('prefTheme').value,accent:$('prefAccent').value,compact:$('prefCompact').checked};writeUiPrefs(next);applyUiPrefs(next);};
  $('prefTheme').onchange=savePrefs;$('prefAccent').onchange=savePrefs;$('prefCompact').onchange=savePrefs;
  $('profileForm').onsubmit=async e=>{e.preventDefault();const f=e.target,btn=f.querySelector('button[type=submit]');btn.disabled=true;try{const result=await api('profile','POST',{name:f.elements.name.value.trim(),legal_name:f.elements.legal_name.value,email:f.elements.email.value,phone:f.elements.phone.value,address:f.elements.address.value,website:f.elements.website.value,logo_url:f.elements.logo_url.value,currency:f.elements.currency.value,timezone:f.elements.timezone.value.trim()});me.church_name=result.church.name;me.currency=result.church.currency||'GHS';$('churchLabel').textContent=me.church_name;$('settingsMsg').textContent='Church profile saved successfully.';$('settingsMsg').className='settings-feedback success';}catch(err){$('settingsMsg').textContent=err.message;$('settingsMsg').className='settings-feedback error';}finally{btn.disabled=false;}};
  if($('inviteForm'))$('inviteForm').onsubmit=async e=>{e.preventDefault();const f=e.target,box=$('inviteMsg');try{const r=await api('team','POST',{email:f.elements.email.value,role:f.elements.role.value});box.textContent=r.message||'Team member added successfully.';box.className='settings-feedback success';await settings(host); }catch(err){box.textContent=err.message;box.className='settings-feedback error';}};
  host.querySelectorAll('[data-team-role]').forEach(el=>el.onchange=async()=>{const row=people.find(x=>x.id===el.dataset.teamRole);try{await api('team-role','POST',{membership_id:row.id,role:el.value,status:row.status});await settings(host);}catch(err){alert(err.message);}});
  host.querySelectorAll('[data-team-toggle]').forEach(el=>el.onclick=async()=>{const row=people.find(x=>x.id===el.dataset.teamToggle);try{await api('team-role','POST',{membership_id:row.id,role:row.role,status:el.dataset.next});await settings(host);}catch(err){alert(err.message);}});
  host.querySelectorAll('[data-team-remove]').forEach(el=>el.onclick=async()=>{if(!confirm("Remove this person's access to the church workspace?"))return;try{await api('team-remove','POST',{membership_id:el.dataset.teamRemove});await settings(host);}catch(err){alert(err.message);}});
  host.querySelectorAll('[data-revoke]').forEach(el=>el.onclick=async()=>{try{await api('sessions-revoke','POST',{session_id:el.dataset.revoke});await settings(host);}catch(err){alert(err.message);}});
  $('revokeOthers').onclick=async()=>{if(!confirm('Sign out all other sessions for this account?'))return;try{await api('sessions-revoke','POST',{session_id:'all-others'});await settings(host);}catch(err){alert(err.message);}};
  $('passwordForm').onsubmit=async e=>{e.preventDefault();const f=e.target,box=$('passwordMsg');try{await api('password-change','POST',{current_password:f.elements.current_password.value,new_password:f.elements.new_password.value});box.textContent='Password updated. Other sessions have been signed out.';box.className='settings-feedback success';f.reset();}catch(err){box.textContent=err.message;box.className='settings-feedback error';}};
 }catch(e){host.innerHTML='<div class="panel error">'+esc(e.message)+'</div>';}
}

async function presentationPage(host){
 const key='cmp_presentation_'+(me&&me.church_id||me&&me.church_name||'church');
 const load=()=>{try{return JSON.parse(localStorage.getItem(key)||'{"items":[]}').items||[];}catch(e){return [];}};
 const save=items=>{try{localStorage.setItem(key,JSON.stringify({items}));}catch(e){}};
 const versions=[['King James Version','kjv'],['World English Bible','web'],['American Standard Version','asv'],['Darby Bible','darby'],['Young’s Literal Translation','ylt']];
 let items=load(),recognition=null,listening=false,lastRef='',deck=[],idx=0;
 const safe=x=>esc(x||'');
 host.innerHTML='<div class="cmp-pres-home"><header class="cmp-pres-hero"><div><span class="cmp-pres-kicker">CHURCH MANAGEMENT PRO · WORSHIP TOOLS</span><h2>Presentation Studio</h2><p>Prepare scripture, worship lyrics and service announcements in one focused workspace.</p></div><div class="cmp-pres-hero-actions"><span class="cmp-pres-live"><i></i> SERVICE READY</span><button class="btn secondary" id="presHelp">Presentation tips</button></div></header><div class="cmp-pres-stats"><div><span>SLIDES IN SERVICE</span><b id="presSlideCount">'+items.length+'</b><small>Saved on this device</small></div><div><span>SCRIPTURE TOOLS</span><b>5</b><small>Bible translations</small></div><div><span>DISPLAY MODE</span><b>16:9</b><small>Projector friendly</small></div></div><div class="cmp-pres-workspace"><section class="cmp-pres-main"><div class="cmp-pres-sectionhead"><div><span class="cmp-pres-step">01 · SCRIPTURE</span><h3>Smart Bible search</h3><p>Type a reference or use your microphone to find the passage in five translations.</p></div><span class="cmp-pres-sectionicon">✦</span></div><div class="cmp-pres-searchrow"><label class="field">Bible reference<input id="presReference" placeholder="e.g. John 3:16 or Psalm 23"></label><button class="btn" id="presFind">Search passages</button><button class="btn secondary" id="presMic">🎙 Microphone</button></div><label class="field cmp-pres-transcript">Recognised speech<input id="presTranscript" placeholder="Your spoken reference will appear here"></label><p class="cmp-pres-feedback" id="presMicStatus" aria-live="polite">Tip: say “John chapter three verse sixteen”. Microphone works on supported browsers over HTTPS.</p><div id="presBibleResult"></div><div class="cmp-pres-rule"></div><div class="cmp-pres-sectionhead"><div><span class="cmp-pres-step">02 · SERVICE CONTENT</span><h3>Create a slide</h3><p>Add lyrics, hymns, scripture notes or announcements to your service playlist.</p></div></div><form id="presItemForm" class="cmp-pres-editor"><div class="cmp-pres-editorgrid"><label class="field">Slide category<select name="type"><option value="song">Worship song</option><option value="hymn">Hymn</option><option value="announcement">Announcement</option><option value="scripture">Scripture / sermon note</option></select></label><label class="field">Slide title<input name="title" required placeholder="Enter a clear title"></label></div><label class="field">Slide content<textarea name="content" rows="6" required placeholder="Enter lyrics, announcement or scripture text. Use a blank line to separate verses or sections."></textarea></label><div class="cmp-pres-editorfoot"><small>Keep each slide focused and readable on a projector.</small><button class="btn" type="submit">＋ Add to service</button></div></form></section><aside class="cmp-pres-side"><div class="cmp-pres-sidehead"><div><span class="cmp-pres-step">03 · SERVICE ORDER</span><h3>Slide playlist</h3></div><span class="cmp-pres-count" id="presPlaylistCount">'+items.length+' slides</span></div><div class="cmp-pres-playlist" id="presPlaylist"></div><div class="cmp-pres-sidefoot"><button class="btn" id="presStart" '+(items.length?'':'disabled')+'>▶ Start presentation</button><p>Use arrow keys to move between slides. Press Esc to exit.</p></div></aside></div><div class="cmp-pres-bottomnote"><span>✦</span><div><b>Designed for the sanctuary</b><p>Use full-screen mode on your projector or second display for a clean, distraction-free service experience.</p></div></div></div><div id="presStage" class="cmp-pres-stage" hidden><div class="cmp-pres-stagebar"><span class="cmp-pres-brand">✦ CHURCH PRESENTATION</span><div><button class="cmp-pres-stagebtn" id="presFullscreen">⛶ Full screen</button><button class="cmp-pres-stagebtn" id="presExit">✕ Exit</button></div></div><div class="cmp-pres-content" id="presStageContent"></div><div class="cmp-pres-controls"><button class="cmp-pres-stagebtn" id="presPrev">← Previous</button><span id="presCounter"></span><button class="cmp-pres-stagebtn" id="presNext">Next →</button></div></div><div id="presHelpPanel" class="cmp-pres-help" hidden><div><button id="presHelpClose" class="cmp-pres-helpclose">✕</button><span class="cmp-pres-step">QUICK GUIDE</span><h3>Present with confidence</h3><ul><li>Add worship songs, hymns and announcements to the playlist.</li><li>Search a Bible reference and choose the translation to display.</li><li>Start presentation to show slides full-screen.</li><li>Use ← and → to navigate, F for full screen and Esc to exit.</li></ul><p>Playlist content is saved in this browser on this device.</p></div></div>';
 const result=$('presBibleResult'),refInput=$('presReference'),transcript=$('presTranscript'),micBtn=$('presMic'),status=$('presMicStatus');
 function render(){const box=$('presPlaylist');$('presSlideCount').textContent=items.length;$('presPlaylistCount').textContent=items.length+' slides';$('presStart').disabled=!items.length;box.innerHTML=items.length?items.map((x,i)=>'<article class="cmp-pres-slideitem"><span class="cmp-pres-slideindex">'+String(i+1).padStart(2,'0')+'</span><div class="cmp-pres-slidedetail"><b>'+safe(x.title)+'</b><small>'+safe(x.type)+' · '+safe(x.content.slice(0,64))+'</small></div><div class="cmp-pres-slideactions"><button title="Move up" data-up="'+i+'" '+(!i?'disabled':'')+'>↑</button><button title="Move down" data-down="'+i+'" '+(i===items.length-1?'disabled':'')+'>↓</button><button title="Present slide" data-present="'+i+'">▶</button><button title="Delete slide" data-delete="'+i+'">×</button></div></article>').join(''):'<div class="cmp-pres-empty"><span>▤</span><b>Your service playlist is empty</b><p>Add your first song, hymn or announcement to get started.</p></div>';box.querySelectorAll('[data-present]').forEach(b=>b.onclick=()=>{deck=items.map(x=>({...x}));showStage(Number(b.dataset.present));});box.querySelectorAll('[data-delete]').forEach(b=>b.onclick=()=>{items.splice(Number(b.dataset.delete),1);save(items);render();});box.querySelectorAll('[data-up]').forEach(b=>b.onclick=()=>{const i=Number(b.dataset.up);[items[i-1],items[i]]=[items[i],items[i-1]];save(items);render();});box.querySelectorAll('[data-down]').forEach(b=>b.onclick=()=>{const i=Number(b.dataset.down);[items[i+1],items[i]]=[items[i],items[i+1]];save(items);render();});}
 function showStage(i){if(!deck.length)return;idx=Math.max(0,Math.min(i,deck.length-1));$('presStage').hidden=false;document.body.classList.add('cmp-pres-active');drawStage();}
 function drawStage(){const x=deck[idx];if(!x)return;$('presStageContent').innerHTML='<div class="cmp-pres-type">'+safe(x.type)+'</div><h1>'+safe(x.title)+'</h1><div class="cmp-pres-text">'+safe(x.content)+'</div>';$('presCounter').textContent=(idx+1)+' / '+deck.length;}
 function move(n){if(deck.length){idx=Math.max(0,Math.min(idx+n,deck.length-1));drawStage();}}
 function exit(){ $('presStage').hidden=true;document.body.classList.remove('cmp-pres-active');if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});}
 function bibleStage(v){deck=[{type:v.name,title:v.reference,content:v.text}];showStage(0);}
 $('presExit').onclick=exit;$('presPrev').onclick=()=>move(-1);$('presNext').onclick=()=>move(1);$('presFullscreen').onclick=()=>{const el=$('presStage');if(!document.fullscreenElement)el.requestFullscreen?.().catch(()=>{});else document.exitFullscreen?.().catch(()=>{});};$('presStart').onclick=()=>{deck=items.map(x=>({...x}));showStage(0);};$('presHelp').onclick=()=>$('presHelpPanel').hidden=false;$('presHelpClose').onclick=()=>$('presHelpPanel').hidden=true;
 window.onkeydown=e=>{if($('presStage').hidden)return;if(e.key==='Escape'){exit();return;}if(e.key==='ArrowRight'||e.key===' '){e.preventDefault();move(1);}if(e.key==='ArrowLeft'){e.preventDefault();move(-1);}if(e.key.toLowerCase()==='f')$('presFullscreen').click();};
 $('presItemForm').onsubmit=e=>{e.preventDefault();const f=e.target;items.push({type:f.elements.type.value,title:f.elements.title.value.trim(),content:f.elements.content.value.trim()});save(items);f.reset();render();};
 async function find(ref){if(!ref.trim())return;lastRef=ref.trim();result.innerHTML='<div class="cmp-pres-loading">Checking the church database for Bible translations…</div>';let entries=[];try{const cached=await fetch('/api?action=bible-passages&reference='+encodeURIComponent(lastRef),{credentials:'same-origin'});if(cached.ok){const data=await cached.json();if(data.cached&&Array.isArray(data.versions)&&data.versions.length===5)entries=data.versions;}}catch(e){}if(!entries.length){result.innerHTML='<div class="cmp-pres-loading">Loading Bible translations…</div>';entries=await Promise.all(versions.map(async v=>{try{const r=await fetch('https://bible-api.com/'+encodeURIComponent(lastRef)+'?translation='+v[1]);if(!r.ok)throw Error();const d=await r.json();return{name:v[0],reference:d.reference||lastRef,text:(d.verses||[]).map(z=>z.text.trim()).join(' ')||'No verse text returned.'};}catch(e){return{name:v[0],reference:lastRef,text:'This translation is unavailable for this reference.'};}}));try{await api('bible-passages','POST',{reference:lastRef,versions:entries});status.textContent='Translations loaded and saved to your church database.';}catch(e){status.textContent='Passages loaded, but database saving failed: '+e.message;}}else status.textContent='Loaded all five translations from your church database.';result.innerHTML='<div class="cmp-pres-biblehead"><b>Available translations</b><span>'+safe(lastRef)+'</span></div><div class="cmp-bible-grid">'+entries.map((v,i)=>'<article class="cmp-bible-version"><div class="cmp-pres-versiontop"><b>'+safe(v.name)+'</b><span>VERSION '+(i+1)+'</span></div><small>'+safe(v.reference)+'</small><p>'+safe(v.text)+'</p><button class="btn secondary" data-bv="'+i+'">Present this passage →</button></article>').join('')+'</div>';result.querySelectorAll('[data-bv]').forEach(b=>b.onclick=()=>bibleStage(entries[Number(b.dataset.bv)]));}
 $('presFind').onclick=()=>find(refInput.value);
 function parse(s){const t=s.replace(/\bchapter\b/ig,' ').replace(/\bverses?\b/ig,':').replace(/\s+/g,' ').trim();const m=t.match(/\b(Genesis|Exodus|Leviticus|Numbers|Deuteronomy|Joshua|Judges|Ruth|Samuel|Kings|Chronicles|Ezra|Nehemiah|Esther|Job|Psalms?|Proverbs|Ecclesiastes|Isaiah|Jeremiah|Lamentations|Ezekiel|Daniel|Matthew|Mark|Luke|John|Acts|Romans|Corinthians|Galatians|Ephesians|Philippians|Colossians|Thessalonians|Timothy|Titus|Philemon|Hebrews|James|Peter|Jude|Revelation)\s+(\d+)(?:\s*[: ]\s*(\d+))?/i);return m?m[1]+' '+m[2]+(m[3]?':'+m[3]:''):'';}
 const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;if(Speech){recognition=new Speech();recognition.continuous=true;recognition.interimResults=true;recognition.lang='en-GH';recognition.onstart=()=>{listening=true;micBtn.textContent='■ Stop listening';status.textContent='Listening for scripture references…';};recognition.onend=()=>{listening=false;micBtn.textContent='🎙 Microphone';};recognition.onerror=e=>status.textContent='Microphone error: '+e.error+'. You can type the reference instead.';recognition.onresult=e=>{let spoken='';for(let i=e.resultIndex;i<e.results.length;i++)spoken+=e.results[i][0].transcript+' ';transcript.value=spoken;const ref=parse(spoken);if(ref){refInput.value=ref;if(ref!==lastRef)find(ref);}};micBtn.onclick=()=>{if(listening)recognition.stop();else try{recognition.start();}catch(e){status.textContent='Microphone is starting.';}};}else{micBtn.disabled=true;status.textContent='Speech recognition is not supported in this browser. Type the Bible reference.';}
 render();
}

$('showRegister').onclick=e=>{e.preventDefault();showAuth(true);};
$('showLogin').onclick=e=>{e.preventDefault();showAuth(false);};
$('loginBtn').onclick=async()=>{try{const d=await api('login','POST',{email:$('loginEmail').value,password:$('loginPassword').value});me=d.user;frame();openPage('Dashboard');}catch(e){$('authNotice').textContent=e.message;$('authNotice').classList.remove('hidden');}};
$('registerBtn').onclick=async()=>{try{const d=await api('register','POST',{churchName:$('churchName').value,fullName:$('fullName').value,email:$('registerEmail').value,password:$('registerPassword').value});me=d.user;frame();openPage('Dashboard');}catch(e){$('authNotice').textContent=e.message;$('authNotice').classList.remove('hidden');}};
$('logoutBtn').onclick=async()=>{try{await api('logout','POST',{});}finally{me=null;showAuth(false);}};
(async()=>{try{const d=await api('me');me=d.user;frame();openPage('Dashboard');}catch(e){showAuth(false);}})();
})();