const { Pool } = require('pg');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: true } : undefined,
  max: 5,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 10000
});
const COOKIE = 'cmp_session';
const SESSION_DAYS = 14;
const json = (res, status, body, extra = {}) => {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra});
  res.end(JSON.stringify(body));
};
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const token = () => crypto.randomBytes(32).toString('base64url');
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(v=>v.trim()).filter(Boolean).map(v=>{const i=v.indexOf('=');return [v.slice(0,i),decodeURIComponent(v.slice(i+1))];}));
const cookieHeader = (value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const sameOrigin = req => {const origin=req.headers.origin;if(!origin)return true;try{return new URL(origin).host===req.headers.host;}catch{return false;}};
const bodyOf = req => new Promise((resolve,reject)=>{let raw='';req.on('data',chunk=>{raw+=chunk;if(raw.length>1000000)reject(new Error('Request too large'));});req.on('end',()=>{try{resolve(raw?JSON.parse(raw):{});}catch{reject(new Error('Invalid JSON'));}});req.on('error',reject);});
const slugify = s => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,48) || 'church';
async function audit(client, churchId, userId, action, entityType, entityId, metadata={}) {
  await client.query('INSERT INTO audit_log(church_id,user_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5,$6)',[churchId,userId,action,entityType,entityId,metadata]).catch(()=>{});
}
async function getSession(req) {
  const raw=cookies(req)[COOKIE]; if(!raw)return null;
  const q=await pool.query(
    `SELECT s.id AS session_id,s.expires_at,u.id,u.email,u.full_name,u.is_platform_admin,
            c.id AS church_id,c.name AS church_name,cm.role,
            (SELECT bm.branch_id FROM branch_memberships bm WHERE bm.user_id=u.id ORDER BY bm.created_at LIMIT 1) AS branch_id
     FROM user_sessions s JOIN app_users u ON u.id=s.user_id
     JOIN church_memberships cm ON cm.user_id=u.id AND cm.church_id=s.church_id AND cm.status='active'
     JOIN churches c ON c.id=cm.church_id
     WHERE s.token_hash=$1 AND s.expires_at>NOW() LIMIT 1`,[sha(raw)]);
  return q.rows[0]||null;
}
const isManager = u => ['owner','admin'].includes(u.role);
const branchScope = (u, alias='') => {
  const p=alias?alias+'.':'';
  return isManager(u)?{sql:`${p}church_id=$1`,values:[u.church_id]}:{sql:`${p}church_id=$1 AND ${p}branch_id=$2`,values:[u.church_id,u.branch_id]};
};
const resourceConfig = {
  members:{table:'members',select:"id,church_id,branch_id,member_no,concat_ws(' ',first_name,last_name) AS full_name,first_name,last_name,phone,email,gender,date_of_birth,address,member_status AS status,joined_on,notes,created_at,updated_at",fields:['first_name','last_name','phone','email','gender','date_of_birth','address','branch_id','member_status','joined_on','notes','member_no'],required:['first_name','last_name']},
  contributions:{table:'contributions',select:'*',fields:['member_id','fund_id','amount','payment_method','reference','received_at','notes','branch_id'],required:['amount'],finance:true},
  expenses:{table:'expenses',select:'*',fields:['category','description','amount','expense_date','payment_method','branch_id','receipt_no'],required:['amount','category','description'],finance:true},
  events:{table:'events',select:'*',fields:['title','description','starts_at','ends_at','venue','branch_id'],required:['title','starts_at']},
  funds:{table:'funds',select:'*',fields:['name','restricted','is_active'],required:['name'],finance:true,noBranch:true,order:'t.name ASC'},
  departments:{table:'departments',select:'*',fields:['name','description'],required:['name'],noBranch:true},
  staff:{table:'cmp_staff',select:'*',fields:['full_name','role_title','phone','email','start_date','status','notes'],required:['full_name'],manager:true,noBranch:true},
  sermons:{table:'cmp_sermons',select:'*',fields:['sermon_date','reference','title','notes'],required:['reference'],noBranch:true},
  pastoral:{table:'cmp_pastoral_records',select:'*',fields:['person','record_date','record_type','assigned_to','summary','status'],required:['person','record_type'],care:true,noBranch:true},
  assets:{table:'assets',select:'*',fields:['asset_name','purchase_date','purchase_cost','condition','serial_number','notes','branch_id'],required:['asset_name'],manager:true},
  pledges:{table:'pledges',select:'*',fields:['member_id','fund_id','amount','due_date','status','notes'],required:['amount'],finance:true,noBranch:true},
  attendance:{table:'attendance_sessions',select:'*',fields:['service_name','service_date','notes','branch_id'],required:['service_name','service_date']}
};
module.exports=async(req,res)=>{
 try {
  if(!process.env.DATABASE_URL)throw new Error('Database is not configured');
  const method=req.method||'GET';
  const action=new URL(req.url,'https://app.invalid').searchParams.get('action')||'';
  if(['POST','PUT','PATCH','DELETE'].includes(method)&&!sameOrigin(req))return json(res,403,{error:'Origin not allowed'});
  if(action==='health'&&method==='GET'){await pool.query('SELECT 1');return json(res,200,{ok:true,service:'church-management-pro'});}
  if(action==='register'&&method==='POST'){
   const b=await bodyOf(req),church=String(b.churchName||'').trim(),name=String(b.fullName||'').trim(),email=String(b.email||'').trim().toLowerCase(),password=String(b.password||'');
   if(!church||!name||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||password.length<12)return json(res,400,{error:'Enter church, full name, valid email and a password of at least 12 characters.'});
   const client=await pool.connect();
   try{
    await client.query('BEGIN');
    const exists=await client.query('SELECT 1 FROM app_users WHERE lower(email)=lower($1)',[email]);
    if(exists.rowCount){await client.query('ROLLBACK');return json(res,409,{error:'Email is already registered.'});}
    const u=await client.query('INSERT INTO app_users(full_name,email,password_hash) VALUES($1,$2,$3) RETURNING id,email,full_name',[name,email,await bcrypt.hash(password,12)]);
    const base=slugify(church),slug=base+'-'+crypto.randomBytes(3).toString('hex');
    const c=await client.query('INSERT INTO churches(name,slug) VALUES($1,$2) RETURNING id,name',[church,slug]);
    await client.query("INSERT INTO church_memberships(church_id,user_id,role,status) VALUES($1,$2,'owner','active')",[c.rows[0].id,u.rows[0].id]);
    const branch=await client.query("INSERT INTO branches(church_id,name,code,is_headquarters) VALUES($1,'Headquarters','HQ',TRUE) RETURNING id",[c.rows[0].id]);
    await client.query("INSERT INTO branch_memberships(branch_id,user_id,role) VALUES($1,$2,'owner')",[branch.rows[0].id,u.rows[0].id]);
    const raw=token();
    await client.query("INSERT INTO user_sessions(user_id,church_id,token_hash,expires_at) VALUES($1,$2,$3,NOW()+($4::text||' days')::interval)",[u.rows[0].id,c.rows[0].id,sha(raw),SESSION_DAYS]);
    await audit(client,c.rows[0].id,u.rows[0].id,'church.registered','church',c.rows[0].id);
    await client.query('COMMIT');
    return json(res,201,{user:{...u.rows[0],church_id:c.rows[0].id,church_name:c.rows[0].name,role:'owner',branch_id:branch.rows[0].id},church:c.rows[0]},{'Set-Cookie':cookieHeader(raw,SESSION_DAYS*86400)});
   }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  }
  if(action==='login'&&method==='POST'){
   const b=await bodyOf(req),email=String(b.email||'').trim().toLowerCase(),password=String(b.password||'');
   const ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress||'').split(',')[0].trim(),key=sha(ip+':'+email);
   const lim=await pool.query(`INSERT INTO auth_rate_limits(rate_key,attempts,window_started) VALUES($1,1,NOW())
    ON CONFLICT(rate_key) DO UPDATE SET attempts=CASE WHEN auth_rate_limits.window_started<NOW()-INTERVAL '15 minutes' THEN 1 ELSE auth_rate_limits.attempts+1 END,
    window_started=CASE WHEN auth_rate_limits.window_started<NOW()-INTERVAL '15 minutes' THEN NOW() ELSE auth_rate_limits.window_started END RETURNING attempts`,[key]);
   if(lim.rows[0].attempts>8)return json(res,429,{error:'Too many login attempts. Try again later.'});
   const q=await pool.query(`SELECT u.id,u.email,u.full_name,u.password_hash,cm.church_id,c.name AS church_name,cm.role,
      (SELECT bm.branch_id FROM branch_memberships bm WHERE bm.user_id=u.id AND bm.branch_id IN (SELECT id FROM branches WHERE church_id=cm.church_id) ORDER BY bm.created_at LIMIT 1) AS branch_id
      FROM app_users u JOIN church_memberships cm ON cm.user_id=u.id AND cm.status='active'
      JOIN churches c ON c.id=cm.church_id WHERE lower(u.email)=lower($1) ORDER BY cm.created_at LIMIT 1`,[email]);
   const user=q.rows[0],ok=user&&await bcrypt.compare(password,user.password_hash);
   if(!ok)return json(res,401,{error:'Invalid email or password.'});
   const raw=token();
   await pool.query("INSERT INTO user_sessions(user_id,church_id,token_hash,expires_at) VALUES($1,$2,$3,NOW()+($4::text||' days')::interval)",[user.id,user.church_id,sha(raw),SESSION_DAYS]);
   await pool.query('DELETE FROM auth_rate_limits WHERE rate_key=$1',[key]);
   delete user.password_hash;
   return json(res,200,{user},{'Set-Cookie':cookieHeader(raw,SESSION_DAYS*86400)});
  }
  if(action==='logout'&&method==='POST'){
   const raw=cookies(req)[COOKIE];if(raw)await pool.query('DELETE FROM user_sessions WHERE token_hash=$1',[sha(raw)]);
   return json(res,200,{ok:true},{'Set-Cookie':cookieHeader('',0)});
  }
  const user=await getSession(req);
  if(action==='me'&&method==='GET')return user?json(res,200,{user}):json(res,401,{error:'Not signed in'});
  if(!user)return json(res,401,{error:'Authentication required'});
  if(action==='summary'&&method==='GET'){
   const f=branchScope(user,'m'),inc=branchScope(user,'co'),exp=branchScope(user,'ex'),ev=branchScope(user,'e');
   const [m,i,x,e]=await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS count FROM members m WHERE ${f.sql} AND m.member_status<>'archived'`,f.values),
    pool.query(`SELECT COALESCE(SUM(co.amount),0)::numeric AS total FROM contributions co WHERE ${inc.sql}`,inc.values),
    pool.query(`SELECT COALESCE(SUM(ex.amount),0)::numeric AS total FROM expenses ex WHERE ${exp.sql}`,exp.values),
    pool.query(`SELECT COUNT(*)::int AS count FROM events e WHERE ${ev.sql} AND e.starts_at>=NOW()`,ev.values)
   ]);
   return json(res,200,{members:m.rows[0].count,income:i.rows[0].total,expenses:x.rows[0].total,upcomingEvents:e.rows[0].count});
  }
  if(action==='branches'&&method==='GET'){
   const q=isManager(user)?await pool.query('SELECT id,name,address AS location,TRUE AS is_active FROM branches WHERE church_id=$1 ORDER BY name',[user.church_id]):
    await pool.query('SELECT b.id,b.name,b.address AS location,TRUE AS is_active FROM branches b JOIN branch_memberships bm ON bm.branch_id=b.id WHERE b.church_id=$1 AND bm.user_id=$2 ORDER BY b.name',[user.church_id,user.id]);
   return json(res,200,{branches:q.rows});
  }
  if(action==='branches'&&method==='POST'){
   if(!isManager(user))return json(res,403,{error:'Not permitted'});
   const b=await bodyOf(req),name=String(b.name||'').trim();if(!name)return json(res,400,{error:'Branch name is required'});
   const q=await pool.query('INSERT INTO branches(church_id,name,address) VALUES($1,$2,$3) RETURNING id,name,address AS location',[user.church_id,name,String(b.location||'').trim()]);
   await audit(pool,user.church_id,user.id,'branch.created','branch',q.rows[0].id);
   return json(res,201,{branch:{...q.rows[0],is_active:true}});
  }
  const cfg=resourceConfig[action];
  if(cfg&&cfg.finance&&!['owner','admin','accountant'].includes(user.role))return json(res,403,{error:'You do not have permission to access finance records.'});
  if(cfg&&cfg.care&&!['owner','admin','pastor'].includes(user.role))return json(res,403,{error:'You do not have permission to access pastoral care records.'});
  if(cfg&&cfg.manager&&!isManager(user))return json(res,403,{error:'Administrator permission is required.'});
  if(cfg&&method==='GET'){
   const f=cfg.noBranch?{sql:'t.church_id=$1',values:[user.church_id]}:branchScope(user,'t');
   const q=await pool.query(`SELECT ${cfg.select} FROM ${cfg.table} t WHERE ${f.sql} ORDER BY ${cfg.order||'t.created_at DESC'} LIMIT 500`,f.values);
   return json(res,200,{[action]:q.rows});
  }
  if(cfg&&method==='POST'){
   const b=await bodyOf(req);
   if(action==='members'&&b.full_name&&!b.first_name){const parts=String(b.full_name).trim().split(/\\s+/);b.first_name=parts.shift();b.last_name=parts.join(' ')||'-';}
   if(action==='members'&&!b.first_name)return json(res,400,{error:'Member name is required'});
   for(const f of cfg.required)if(b[f]===undefined||b[f]===null||b[f]==='')return json(res,400,{error:f+' is required'});
   let branchId=b.branch_id||user.branch_id||null;
   if(!isManager(user)&&branchId!==user.branch_id)return json(res,403,{error:'Branch access denied'});
   if(branchId){const chk=await pool.query('SELECT 1 FROM branches WHERE id=$1 AND church_id=$2',[branchId,user.church_id]);if(!chk.rowCount)return json(res,400,{error:'Invalid branch'});}
   if(action==='members'&&b.full_name&&!b.first_name){const parts=String(b.full_name).trim().split(/\s+/);b.first_name=parts.shift();b.last_name=parts.join(' ')||'-';}
   if(action==='members'&&!b.member_status)b.member_status='active';
   if(action==='contributions'&&b.member_id){const q=await pool.query('SELECT 1 FROM members WHERE id=$1 AND church_id=$2',[b.member_id,user.church_id]);if(!q.rowCount)return json(res,400,{error:'Invalid member'});}
   if(action==='contributions'&&b.fund_id){const q=await pool.query('SELECT 1 FROM funds WHERE id=$1 AND church_id=$2',[b.fund_id,user.church_id]);if(!q.rowCount)return json(res,400,{error:'Invalid fund'});}
   const fields=cfg.fields.filter(f=>b[f]!==undefined);
   if(branchId&&!fields.includes('branch_id'))fields.push('branch_id');
   const cols=['church_id',...fields],vals=[user.church_id,...fields.map(f=>f==='branch_id'?branchId:b[f])],marks=cols.map((_,i)=>'$'+(i+1));
   const q=await pool.query(`INSERT INTO ${cfg.table}(${cols.join(',')}) VALUES(${marks.join(',')}) RETURNING *`,vals);
   await audit(pool,user.church_id,user.id,action+'.created',action,q.rows[0].id);
   return json(res,201,{record:q.rows[0]});
  }
  return json(res,404,{error:'Unknown action or method'});
 }catch(error){console.error('Church Management Pro API error:',error);return json(res,500,{error:'Server error'});}
};