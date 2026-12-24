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
const { AsyncLocalStorage } = require('async_hooks');
const requestScope = new AsyncLocalStorage();
const rawPoolConnect = pool.connect.bind(pool);
const rawPoolQuery = pool.query.bind(pool);
pool.query = (...args) => {
  const scope=requestScope.getStore();
  if(!scope?.churchId)return rawPoolQuery(...args);
  return rawPoolConnect().then(async client=>{
    try{
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.church_id',$1,true)",[scope.churchId]);
      const result=await client.query(...args);
      await client.query('COMMIT');
      return result;
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
    finally{client.release();}
  });
};
pool.connect = async (...args) => {
  const client=await rawPoolConnect(...args),rawQuery=client.query.bind(client);
  let inTransaction=false;
  client.query=(...qargs)=>{
    const scope=requestScope.getStore();
    if(!scope?.churchId)return rawQuery(...qargs);
    const sql=typeof qargs[0]==='string'?qargs[0].trim().toUpperCase():'';
    if(sql.startsWith('BEGIN'))return rawQuery(...qargs).then(async result=>{inTransaction=true;await rawQuery("SELECT set_config('app.church_id',$1,true)",[scope.churchId]);return result;});
    if(sql.startsWith('COMMIT')||sql.startsWith('ROLLBACK'))return rawQuery(...qargs).then(result=>{inTransaction=false;return result;});
    if(inTransaction)return rawQuery("SELECT set_config('app.church_id',$1,true)",[scope.churchId]).then(()=>rawQuery(...qargs));
    return rawQuery('BEGIN').then(()=>rawQuery("SELECT set_config('app.church_id',$1,true)",[scope.churchId])).then(()=>rawQuery(...qargs)).then(async result=>{await rawQuery('COMMIT');return result;}).catch(async error=>{await rawQuery('ROLLBACK').catch(()=>{});throw error;});
  };
  return client;
};
const COOKIE = 'cmp_session';
const SESSION_DAYS = 7;
const json = (res, status, body, extra = {}) => {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'strict-origin-when-cross-origin','Permissions-Policy':'camera=(), microphone=(), geolocation=()','Strict-Transport-Security':'max-age=63072000; includeSubDomains; preload',...extra});
  res.end(JSON.stringify(body));
};
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const token = () => crypto.randomBytes(32).toString('base64url');
const encryptionKey = () => {
  const key=Buffer.from(process.env.PASTORAL_ENCRYPTION_KEY||'','hex');
  if(key.length!==32)throw new Error('Pastoral encryption key is not configured');
  return key;
};
const encryptField = value => {
  const nonce=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',encryptionKey(),nonce);
  const ciphertext=Buffer.concat([cipher.update(String(value),'utf8'),cipher.final()]);
  return {ciphertext:ciphertext.toString('base64'),nonce:nonce.toString('base64'),auth_tag:cipher.getAuthTag().toString('base64')};
};
const decryptField = row => {
  const decipher=crypto.createDecipheriv('aes-256-gcm',encryptionKey(),Buffer.from(row.nonce,'base64'));
  decipher.setAuthTag(Buffer.from(row.auth_tag,'base64'));
  return Buffer.concat([decipher.update(Buffer.from(row.ciphertext,'base64')),decipher.final()]).toString('utf8');
};
const b32chars='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const base32Encode=buf=>{let bits=0,value=0,out='';for(const byte of buf){value=(value<<8)|byte;bits+=8;while(bits>=5){out+=b32chars[(value>>>(bits-5))&31];bits-=5;}}if(bits)out+=b32chars[(value<<(5-bits))&31];return out;};
const base32Decode=str=>{let bits=0,value=0,out=[];for(const ch of String(str).toUpperCase().replace(/=+$/,'')){const n=b32chars.indexOf(ch);if(n<0)throw new Error('Invalid authenticator secret');value=(value<<5)|n;bits+=5;if(bits>=8){out.push((value>>>(bits-8))&255);bits-=8;}}return Buffer.from(out);};
const totpCode=(secret,at=Date.now())=>{const counter=Math.floor(at/30000),buf=Buffer.alloc(8);buf.writeBigUInt64BE(BigInt(counter));const h=crypto.createHmac('sha1',base32Decode(secret)).update(buf).digest(),offset=h[h.length-1]&15;const n=(h.readUInt32BE(offset)&0x7fffffff)%1000000;return String(n).padStart(6,'0');};
const verifyTotp=(secret,code)=>/^\d{6}$/.test(String(code||''))&&[-1,0,1].some(step=>totpCode(secret,Date.now()+step*30000)===String(code));
const makeTotpSecret=()=>base32Encode(crypto.randomBytes(20));
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(v=>v.trim()).filter(Boolean).map(v=>{const i=v.indexOf('=');return [v.slice(0,i),decodeURIComponent(v.slice(i+1))];}));
const cookieHeader = (value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const sameOrigin = req => {const origin=req.headers.origin;if(!origin)return true;try{return new URL(origin).host===req.headers.host;}catch{return false;}};
const rawBodyOf = req => new Promise((resolve,reject)=>{const chunks=[];let size=0;req.on('data',chunk=>{size+=chunk.length;if(size>1000000){reject(new Error('Request too large'));return;}chunks.push(chunk);});req.on('end',()=>resolve(Buffer.concat(chunks)));req.on('error',reject);});
const bodyOf = async req => {const raw=await rawBodyOf(req);try{return raw.length?JSON.parse(raw.toString('utf8')):{};}catch{throw new Error('Invalid JSON');}};
const slugify = s => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,48) || 'church';
async function audit(client, churchId, userId, action, entityType, entityId, metadata={}) {
  await client.query('INSERT INTO audit_log(church_id,user_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5,$6)',[churchId,userId,action,entityType,entityId,metadata]).catch(()=>{});
}
async function getSession(req) {
  const raw=cookies(req)[COOKIE]; if(!raw)return null;
  const q=await pool.query(
    `WITH session_row AS MATERIALIZED (
       SELECT id AS session_id,user_id,church_id,expires_at FROM user_sessions WHERE token_hash=$1 AND expires_at>NOW()
     ), context AS MATERIALIZED (
       SELECT set_config('app.church_id',church_id::text,true) AS applied FROM session_row
     )
     SELECT sr.session_id,sr.expires_at,u.id,u.email,u.full_name,u.is_platform_admin,
            c.id AS church_id,c.name AS church_name,cm.role,
            (SELECT bm.branch_id FROM branch_memberships bm JOIN branches bb ON bb.id=bm.branch_id WHERE bm.user_id=u.id AND bb.church_id=c.id ORDER BY bm.created_at LIMIT 1) AS branch_id
     FROM session_row sr CROSS JOIN context
     JOIN app_users u ON u.id=sr.user_id
     JOIN church_memberships cm ON cm.user_id=u.id AND cm.church_id=sr.church_id AND cm.status='active'
     JOIN churches c ON c.id=cm.church_id LIMIT 1`,[sha(raw)]);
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
module.exports=(req,res)=>requestScope.run({},async()=>{
 try {
  if(!process.env.DATABASE_URL)throw new Error('Database is not configured');
  const method=req.method||'GET';
  const action=new URL(req.url,'https://app.invalid').searchParams.get('action')||'';
  if(['POST','PUT','PATCH','DELETE'].includes(method)&&action!=='paystack-webhook'){if(!req.headers.origin||!sameOrigin(req))return json(res,403,{error:'A valid same-origin request is required.'});}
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
    await client.query("SELECT set_config('app.church_id',$1,true)",[c.rows[0].id]);
    await client.query(`INSERT INTO chart_accounts(church_id,code,name,account_type,is_system)
      VALUES($1,'1000','Cash on Hand','asset',true),($1,'1010','Bank Account','asset',true),($1,'1020','Mobile Money','asset',true),
      ($1,'1200','Accounts Receivable','asset',true),($1,'2000','Accounts Payable','liability',true),($1,'2100','Restricted Funds Held','liability',true),
      ($1,'3000','Opening / Accumulated Funds','equity',true),($1,'4000','Tithes','income',true),($1,'4010','Offerings','income',true),
      ($1,'4020','Donations','income',true),($1,'4030','Other Church Income','income',true),($1,'5000','Administration Expenses','expense',true),
      ($1,'5010','Ministry Expenses','expense',true),($1,'5020','Welfare and Benevolence','expense',true),($1,'5030','Utilities and Maintenance','expense',true)`,[c.rows[0].id]);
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
   const q=await pool.query(`WITH selected AS MATERIALIZED (
      SELECT u.id,u.email,u.full_name,u.password_hash,cm.church_id,c.name AS church_name,cm.role
      FROM app_users u JOIN church_memberships cm ON cm.user_id=u.id AND cm.status='active'
      JOIN churches c ON c.id=cm.church_id WHERE lower(u.email)=lower($1) ORDER BY cm.created_at LIMIT 1
    ), context AS MATERIALIZED (SELECT set_config('app.church_id',church_id::text,true) AS applied FROM selected)
    SELECT selected.*,(SELECT bm.branch_id FROM branch_memberships bm JOIN branches bb ON bb.id=bm.branch_id
      WHERE bm.user_id=selected.id AND bb.church_id=selected.church_id ORDER BY bm.created_at LIMIT 1) AS branch_id
    FROM selected CROSS JOIN context`,[email]);
   const user=q.rows[0],ok=user&&await bcrypt.compare(password,user.password_hash);
   if(!ok)return json(res,401,{error:'Invalid email or password.'});
   const mfa=await pool.query('SELECT enabled_at FROM user_mfa WHERE user_id=$1',[user.id]);
   if(mfa.rows[0]?.enabled_at){
    const challenge=token();
    await pool.query("INSERT INTO mfa_login_challenges(token_hash,user_id,expires_at,rate_key) VALUES($1,$2,NOW()+INTERVAL '5 minutes',$3)",[sha(challenge),user.id,key]);
    delete user.password_hash;
    return json(res,202,{mfa_required:true,challenge_token:challenge,message:'Enter the six-digit code from your authenticator app.'});
   }
   const raw=token();
   await pool.query("INSERT INTO user_sessions(user_id,church_id,token_hash,expires_at) VALUES($1,$2,$3,NOW()+($4::text||' days')::interval)",[user.id,user.church_id,sha(raw),SESSION_DAYS]);
   await pool.query('DELETE FROM auth_rate_limits WHERE rate_key=$1',[key]);
   delete user.password_hash;
   return json(res,200,{user},{'Set-Cookie':cookieHeader(raw,SESSION_DAYS*86400)});
  }
  if(action==='mfa-verify-login'&&method==='POST'){
   const b=await bodyOf(req),challenge=String(b.challenge_token||''),code=String(b.code||'');
   if(!challenge||!/^\d{6}$/.test(code))return json(res,400,{error:'Enter the six-digit authenticator code.'});
   const client=await pool.connect();
   try{
    await client.query('BEGIN');
    const ch=await client.query('SELECT * FROM mfa_login_challenges WHERE token_hash=$1 AND expires_at>NOW() FOR UPDATE',[sha(challenge)]);
    if(!ch.rowCount||ch.rows[0].attempts>=5){await client.query('ROLLBACK');return json(res,401,{error:'This sign-in challenge has expired. Sign in again.'});}
    const m=await client.query('SELECT * FROM user_mfa WHERE user_id=$1 AND enabled_at IS NOT NULL',[ch.rows[0].user_id]);
    if(!m.rowCount){await client.query('DELETE FROM mfa_login_challenges WHERE id=$1',[ch.rows[0].id]);await client.query('COMMIT');return json(res,401,{error:'Multi-factor setup is unavailable. Sign in again.'});}
    const secret=decryptField({ciphertext:m.rows[0].secret_ciphertext,nonce:m.rows[0].secret_nonce,auth_tag:m.rows[0].secret_auth_tag});
    if(!verifyTotp(secret,code)){await client.query('UPDATE mfa_login_challenges SET attempts=attempts+1 WHERE id=$1',[ch.rows[0].id]);await client.query('COMMIT');return json(res,401,{error:'Incorrect authenticator code.'});}
    const q=await client.query(`WITH selected AS MATERIALIZED (
      SELECT u.id,u.email,u.full_name,cm.church_id,c.name AS church_name,cm.role
      FROM app_users u JOIN church_memberships cm ON cm.user_id=u.id AND cm.status='active' JOIN churches c ON c.id=cm.church_id
      WHERE u.id=$1 ORDER BY cm.created_at LIMIT 1
    ), context AS MATERIALIZED (SELECT set_config('app.church_id',church_id::text,true) AS applied FROM selected)
    SELECT selected.*,(SELECT bm.branch_id FROM branch_memberships bm JOIN branches bb ON bb.id=bm.branch_id
      WHERE bm.user_id=selected.id AND bb.church_id=selected.church_id ORDER BY bm.created_at LIMIT 1) AS branch_id
    FROM selected CROSS JOIN context`,[ch.rows[0].user_id]);
    if(!q.rowCount){await client.query('ROLLBACK');return json(res,401,{error:'Account access is no longer active.'});}
    const raw=token();await client.query("INSERT INTO user_sessions(user_id,church_id,token_hash,expires_at) VALUES($1,$2,$3,NOW()+($4::text||' days')::interval)",[q.rows[0].id,q.rows[0].church_id,sha(raw),SESSION_DAYS]);
    await client.query('DELETE FROM mfa_login_challenges WHERE user_id=$1',[q.rows[0].id]);
    if(ch.rows[0].rate_key)await client.query('DELETE FROM auth_rate_limits WHERE rate_key=$1',[ch.rows[0].rate_key]);
    await client.query('COMMIT');return json(res,200,{user:q.rows[0]},{'Set-Cookie':cookieHeader(raw,SESSION_DAYS*86400)});
   }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  }
  if(action==='logout'&&method==='POST'){
   const raw=cookies(req)[COOKIE];if(raw)await pool.query('DELETE FROM user_sessions WHERE token_hash=$1',[sha(raw)]);
   return json(res,200,{ok:true},{'Set-Cookie':cookieHeader('',0)});
  }

  if(action==='paystack-webhook'&&method==='POST'){
   const secret=process.env.PAYSTACK_SECRET_KEY;
   if(!secret)return json(res,503,{error:'Payment provider is not configured.'});
   const raw=await rawBodyOf(req),signature=String(req.headers['x-paystack-signature']||'');
   const expected=crypto.createHmac('sha512',secret).update(raw).digest('hex');
   const a=Buffer.from(signature),b=Buffer.from(expected);
   if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return json(res,401,{error:'Invalid webhook signature.'});
   let event;try{event=JSON.parse(raw.toString('utf8'));}catch{return json(res,400,{error:'Invalid webhook JSON.'});}
   if(event.event!=='charge.success')return json(res,200,{received:true,ignored:true});
   if(String(event.data?.status||'').toLowerCase()!=='success')return json(res,400,{error:'Payment event is not marked successful.'});
   const reference=String(event.data?.reference||'');if(!reference)return json(res,400,{error:'Missing payment reference.'});
   const client=await pool.connect();
   try{await client.query('BEGIN');
    const tx=await client.query('SELECT * FROM public.cmp_paystack_payment_lookup($1)',[reference]);
    if(!tx.rowCount){await client.query('ROLLBACK');return json(res,404,{error:'Payment reference not found.'});}
    const payment=tx.rows[0];
    await client.query("SELECT set_config('app.church_id',$1,true)",[payment.church_id]);
    if(payment.status==='success'){await client.query('COMMIT');return json(res,200,{received:true,duplicate:true});}
    if(Number(event.data.amount)!==Math.round(Number(payment.amount)*100)||String(event.data.currency||'').toUpperCase()!==String(payment.currency).toUpperCase()){await client.query('ROLLBACK');return json(res,400,{error:'Payment amount or currency does not match.'});}
    const c=await client.query("INSERT INTO contributions(church_id,member_id,fund_id,amount,currency,payment_method,reference,received_at) VALUES($1,$2,$3,$4,$5,'paystack',$6,NOW()) RETURNING id",[payment.church_id,payment.member_id,payment.fund_id,payment.amount,payment.currency,reference]);
    const bank=await client.query('SELECT id FROM chart_accounts WHERE church_id=$1 AND code=$2',[payment.church_id,'1010']);
    const income=await client.query('SELECT id FROM chart_accounts WHERE church_id=$1 AND code=$2',[payment.church_id,'4030']);
    if(!bank.rowCount||!income.rowCount)throw new Error('Default ledger accounts are missing.');
    const j=await client.query("INSERT INTO journal_entries(church_id,entry_date,reference,description,status,posted_at) VALUES($1,CURRENT_DATE,$2,'Online giving via Paystack','posted',NOW()) RETURNING id",[payment.church_id,reference]);
    await client.query('INSERT INTO journal_lines(entry_id,account_id,description,debit,credit) VALUES($1,$2,$3,$4,0),($1,$5,$3,0,$4)',[j.rows[0].id,bank.rows[0].id,'Paystack contribution',payment.amount,income.rows[0].id]);
    await client.query("UPDATE payment_transactions SET status='success',paid_at=NOW(),contribution_id=$1,provider_response=$2 WHERE id=$3",[c.rows[0].id,event.data,payment.id]);
    await audit(client,payment.church_id,null,'payment.succeeded','payment_transaction',payment.id,{reference});
    await client.query('COMMIT');return json(res,200,{received:true});
   }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  }

  const user=await getSession(req);
  if(action==='me'&&method==='GET')return user?json(res,200,{user}):json(res,401,{error:'Not signed in'});
  if(!user)return json(res,401,{error:'Authentication required'});
  requestScope.enterWith({churchId:user.church_id});
  if(action==='mfa-status'&&method==='GET'){
   const q=await pool.query('SELECT enabled_at FROM user_mfa WHERE user_id=$1',[user.id]);
   return json(res,200,{enabled:!!q.rows[0]?.enabled_at});
  }
  if(action==='mfa-setup'&&method==='POST'){
   const q=await pool.query('SELECT enabled_at FROM user_mfa WHERE user_id=$1',[user.id]);
   if(q.rows[0]?.enabled_at)return json(res,409,{error:'Multi-factor authentication is already enabled.'});
   const secret=makeTotpSecret(),encrypted=encryptField(secret);
   await pool.query(`INSERT INTO user_mfa(user_id,secret_ciphertext,secret_nonce,secret_auth_tag,enabled_at,updated_at)
     VALUES($1,$2,$3,$4,NULL,NOW()) ON CONFLICT(user_id) DO UPDATE SET secret_ciphertext=EXCLUDED.secret_ciphertext,secret_nonce=EXCLUDED.secret_nonce,secret_auth_tag=EXCLUDED.secret_auth_tag,enabled_at=NULL,updated_at=NOW()`,
     [user.id,encrypted.ciphertext,encrypted.nonce,encrypted.auth_tag]);
   const label=encodeURIComponent('Church Management Pro:'+user.email);
   return json(res,200,{secret,otpauth_url:'otpauth://totp/'+label+'?secret='+secret+'&issuer=Church%20Management%20Pro&algorithm=SHA1&digits=6&period=30'});
  }
  if(action==='mfa-enable'&&method==='POST'){
   const b=await bodyOf(req),q=await pool.query('SELECT * FROM user_mfa WHERE user_id=$1',[user.id]);
   if(!q.rowCount)return json(res,400,{error:'Start multi-factor setup first.'});
   const secret=decryptField({ciphertext:q.rows[0].secret_ciphertext,nonce:q.rows[0].secret_nonce,auth_tag:q.rows[0].secret_auth_tag});
   if(!verifyTotp(secret,b.code))return json(res,400,{error:'Authenticator code is not valid. Check your device time and try again.'});
   await pool.query('UPDATE user_mfa SET enabled_at=COALESCE(enabled_at,NOW()),updated_at=NOW() WHERE user_id=$1',[user.id]);
   await audit(pool,user.church_id,user.id,'security.mfa_enabled','user',user.id);
   return json(res,200,{enabled:true,message:'Multi-factor authentication is enabled.'});
  }
  if(action==='mfa-disable'&&method==='POST'){
   const b=await bodyOf(req),q=await pool.query('SELECT * FROM user_mfa WHERE user_id=$1 AND enabled_at IS NOT NULL',[user.id]);
   if(!q.rowCount)return json(res,400,{error:'Multi-factor authentication is not enabled.'});
   const secret=decryptField({ciphertext:q.rows[0].secret_ciphertext,nonce:q.rows[0].secret_nonce,auth_tag:q.rows[0].secret_auth_tag});
   if(!verifyTotp(secret,b.code))return json(res,400,{error:'Authenticator code is not valid.'});
   await pool.query('DELETE FROM user_mfa WHERE user_id=$1',[user.id]);
   await audit(pool,user.church_id,user.id,'security.mfa_disabled','user',user.id);
   return json(res,200,{enabled:false,message:'Multi-factor authentication is disabled.'});
  }
  if(action==='bible-passages'&&method==='GET'){
   const reference=String(new URL(req.url,'https://app.invalid').searchParams.get('reference')||'').trim();
   if(!reference||reference.length>100)return json(res,400,{error:'Enter a valid Bible reference.'});
   const q=await pool.query('SELECT reference,versions,updated_at FROM church_bible_passage_cache WHERE church_id=$1 AND lower(reference)=lower($2)',[user.church_id,reference]);
   return json(res,200,{cached:!!q.rowCount,reference:q.rows[0]?.reference||reference,versions:q.rows[0]?.versions||[]});
  }
  if(action==='bible-passages'&&method==='POST'){
   const b=await bodyOf(req),reference=String(b.reference||'').trim(),versions=Array.isArray(b.versions)?b.versions:[];
   const allowed=['KJV','World English Bible','American Standard Version','Darby','Young’s Literal Translation'];
   if(!reference||reference.length>100||versions.length!==5||versions.some(v=>!v||!allowed.includes(String(v.name))||typeof v.text!=='string'||v.text.length>50000))return json(res,400,{error:'A reference and all five Bible versions are required.'});
   const q=await pool.query('INSERT INTO church_bible_passage_cache(church_id,reference,versions,updated_at) VALUES($1,$2,$3::jsonb,NOW()) ON CONFLICT(church_id,reference) DO UPDATE SET versions=EXCLUDED.versions,updated_at=NOW() RETURNING reference,updated_at',[user.church_id,reference,JSON.stringify(versions)]);
   await audit(pool,user.church_id,user.id,'bible.passages_cached','bible_passage',null,{reference,versions:5});
   return json(res,200,{saved:true,reference:q.rows[0].reference,updated_at:q.rows[0].updated_at});
  }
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


  if(action==='members-import'&&method==='POST'){
   if(!['owner','admin','pastor'].includes(user.role))return json(res,403,{error:'Pastor or administrator permission is required.'});
   const b=await bodyOf(req),rows=Array.isArray(b.rows)?b.rows:[];
   if(!rows.length||rows.length>1000)return json(res,400,{error:'Upload between 1 and 1,000 member rows per import.'});
   const client=await pool.connect();let inserted=0,duplicates=0,invalid=0;const errors=[];
   try{await client.query('BEGIN');
    for(let i=0;i<rows.length;i++){
     const r=rows[i]||{},first=String(r.first_name||'').trim(),last=String(r.last_name||'').trim(),email=String(r.email||'').trim().toLowerCase(),phone=String(r.phone||'').trim();
     if(!first||!last){invalid++;if(errors.length<30)errors.push({row:i+2,error:'First name and last name are required.'});continue;}
     if(email||phone){
      const dupe=await client.query('SELECT id FROM members WHERE church_id=$1 AND ((length($2)>0 AND lower(email)=lower($2)) OR (length($3)>0 AND phone=$3)) LIMIT 1',[user.church_id,email,phone]);
      if(dupe.rowCount){duplicates++;continue;}
     }
     const branchId=r.branch_id||user.branch_id||null;
     if(branchId){const branch=await client.query('SELECT 1 FROM branches WHERE id=$1 AND church_id=$2',[branchId,user.church_id]);if(!branch.rowCount){invalid++;if(errors.length<30)errors.push({row:i+2,error:'Branch does not belong to this church.'});continue;}}
     await client.query(`INSERT INTO members(church_id,branch_id,member_no,first_name,last_name,phone,email,gender,date_of_birth,address,marital_status,member_status,joined_on,notes)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
       [user.church_id,branchId,r.member_no||null,first,last,phone||null,email||null,r.gender||null,r.date_of_birth||null,r.address||null,r.marital_status||null,r.member_status||'active',r.joined_on||null,r.notes||null]);
     inserted++;
    }
    await audit(client,user.church_id,user.id,'members.imported','members',null,{inserted,duplicates,invalid});
    await client.query('COMMIT');
    return json(res,200,{inserted,duplicates,invalid,errors});
   }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  }

  if(action==='households'&&method==='GET'){
   const f=branchScope(user,'h');
   const q=await pool.query(`SELECT h.id,h.household_name,h.address,h.branch_id,h.primary_contact_member_id,h.created_at,
      COUNT(hm.member_id)::int AS member_count
      FROM households h LEFT JOIN household_members hm ON hm.household_id=h.id
      WHERE \${f.sql} GROUP BY h.id ORDER BY h.household_name LIMIT 500`,f.values);
   return json(res,200,{households:q.rows});
  }
  if(action==='households'&&method==='POST'){
   if(!isManager(user)&&user.role!=='pastor')return json(res,403,{error:'Pastor or administrator permission is required.'});
   const b=await bodyOf(req),name=String(b.household_name||'').trim(),branchId=b.branch_id||user.branch_id||null;
   if(!name)return json(res,400,{error:'Household name is required.'});
   if(branchId){const br=await pool.query('SELECT 1 FROM branches WHERE id=$1 AND church_id=$2',[branchId,user.church_id]);if(!br.rowCount)return json(res,400,{error:'Invalid branch.'});}
   const c=await pool.connect();
   try{
    await c.query('BEGIN');
    const h=await c.query('INSERT INTO households(church_id,branch_id,household_name,address,primary_contact_member_id) VALUES($1,$2,$3,$4,$5) RETURNING *',[user.church_id,branchId,name,b.address||null,b.primary_contact_member_id||null]);
    for(const item of (Array.isArray(b.members)?b.members:[])){
     const member=await c.query('SELECT id FROM members WHERE id=$1 AND church_id=$2',[item.member_id,user.church_id]);
     if(!member.rowCount)continue;
     await c.query('INSERT INTO household_members(household_id,member_id,relationship,is_guardian,is_primary_contact) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[h.rows[0].id,item.member_id,item.relationship||'member',!!item.is_guardian,!!item.is_primary_contact]);
    }
    await audit(c,user.church_id,user.id,'household.created','household',h.rows[0].id);
    await c.query('COMMIT');return json(res,201,{household:h.rows[0]});
   }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  }
  if(action==='household-members'&&method==='GET'){
   const id=new URL(req.url,'https://app.invalid').searchParams.get('household_id');
   const q=await pool.query(`SELECT hm.member_id,hm.relationship,hm.is_guardian,hm.is_primary_contact,
      m.member_no,m.first_name,m.last_name,m.phone,m.email
      FROM household_members hm JOIN households h ON h.id=hm.household_id
      JOIN members m ON m.id=hm.member_id WHERE h.id=$1 AND h.church_id=$2 ORDER BY hm.is_primary_contact DESC,m.first_name,m.last_name`,[id,user.church_id]);
   return json(res,200,{members:q.rows});
  }
  if(action==='household-members'&&method==='POST'){
   if(!isManager(user)&&user.role!=='pastor')return json(res,403,{error:'Pastor or administrator permission is required.'});
   const b=await bodyOf(req);
   const chk=await pool.query('SELECT 1 FROM households WHERE id=$1 AND church_id=$2',[b.household_id,user.church_id]);
   const mem=await pool.query('SELECT 1 FROM members WHERE id=$1 AND church_id=$2',[b.member_id,user.church_id]);
   if(!chk.rowCount||!mem.rowCount)return json(res,400,{error:'Choose a household and member belonging to this church.'});
   await pool.query('INSERT INTO household_members(household_id,member_id,relationship,is_guardian,is_primary_contact) VALUES($1,$2,$3,$4,$5) ON CONFLICT(household_id,member_id) DO UPDATE SET relationship=EXCLUDED.relationship,is_guardian=EXCLUDED.is_guardian,is_primary_contact=EXCLUDED.is_primary_contact',[b.household_id,b.member_id,b.relationship||'member',!!b.is_guardian,!!b.is_primary_contact]);
   await audit(pool,user.church_id,user.id,'household.member_added','household',b.household_id);
   return json(res,201,{ok:true});
  }
  if(action==='groups'&&method==='GET'){
   const q=await pool.query(`SELECT g.*,COUNT(gm.member_id)::int AS member_count
    FROM ministry_groups g LEFT JOIN ministry_group_members gm ON gm.group_id=g.id AND gm.status='active'
    WHERE g.church_id=$1 GROUP BY g.id ORDER BY g.name`,[user.church_id]);
   return json(res,200,{groups:q.rows});
  }
  if(action==='groups'&&method==='POST'){
   if(!['owner','admin','pastor'].includes(user.role))return json(res,403,{error:'Pastor or administrator permission is required.'});
   const b=await bodyOf(req),name=String(b.name||'').trim();
   if(!name)return json(res,400,{error:'Group name is required.'});
   if(b.leader_member_id){const m=await pool.query('SELECT 1 FROM members WHERE id=$1 AND church_id=$2',[b.leader_member_id,user.church_id]);if(!m.rowCount)return json(res,400,{error:'Invalid group leader.'});}
   const q=await pool.query('INSERT INTO ministry_groups(church_id,branch_id,department_id,name,description,group_type,leader_member_id) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[user.church_id,b.branch_id||user.branch_id||null,b.department_id||null,name,b.description||null,b.group_type||'ministry',b.leader_member_id||null]);
   await audit(pool,user.church_id,user.id,'group.created','ministry_group',q.rows[0].id);
   return json(res,201,{group:q.rows[0]});
  }
  if(action==='group-members'&&method==='GET'){
   const q=await pool.query(`SELECT gm.*,m.first_name,m.last_name,m.phone,m.email,g.name AS group_name
    FROM ministry_group_members gm JOIN ministry_groups g ON g.id=gm.group_id
    JOIN members m ON m.id=gm.member_id WHERE g.church_id=$1 ORDER BY g.name,m.first_name`,[user.church_id]);
   return json(res,200,{members:q.rows});
  }
  if(action==='group-members'&&method==='POST'){
   if(!['owner','admin','pastor'].includes(user.role))return json(res,403,{error:'Pastor or administrator permission is required.'});
   const b=await bodyOf(req);
   const g=await pool.query('SELECT id FROM ministry_groups WHERE id=$1 AND church_id=$2',[b.group_id,user.church_id]);
   const m=await pool.query('SELECT id FROM members WHERE id=$1 AND church_id=$2',[b.member_id,user.church_id]);
   if(!g.rowCount||!m.rowCount)return json(res,400,{error:'Choose a valid group and church member.'});
   await pool.query('INSERT INTO ministry_group_members(group_id,member_id,role,status) VALUES($1,$2,$3,$4) ON CONFLICT(group_id,member_id) DO UPDATE SET role=EXCLUDED.role,status=EXCLUDED.status',[b.group_id,b.member_id,b.role||'member',b.status||'active']);
   return json(res,201,{ok:true});
  }
  if(action==='volunteers'&&method==='GET'){
   const q=await pool.query(`SELECT v.*,m.first_name,m.last_name,g.name AS group_name,e.title AS event_title
    FROM volunteer_assignments v JOIN members m ON m.id=v.member_id
    LEFT JOIN ministry_groups g ON g.id=v.group_id LEFT JOIN events e ON e.id=v.event_id
    WHERE v.church_id=$1 ORDER BY v.starts_at DESC NULLS LAST LIMIT 500`,[user.church_id]);
   return json(res,200,{volunteers:q.rows});
  }
  if(action==='volunteers'&&method==='POST'){
   if(!['owner','admin','pastor'].includes(user.role))return json(res,403,{error:'Pastor or administrator permission is required.'});
   const b=await bodyOf(req);
   const m=await pool.query('SELECT id FROM members WHERE id=$1 AND church_id=$2',[b.member_id,user.church_id]);
   if(!m.rowCount||!String(b.role_name||'').trim())return json(res,400,{error:'Choose a church member and enter a volunteer role.'});
   const q=await pool.query('INSERT INTO volunteer_assignments(church_id,branch_id,member_id,event_id,group_id,role_name,starts_at,ends_at,status,notes,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',[user.church_id,b.branch_id||user.branch_id||null,b.member_id,b.event_id||null,b.group_id||null,String(b.role_name).trim(),b.starts_at||null,b.ends_at||null,b.status||'assigned',b.notes||null,user.id]);
   await audit(pool,user.church_id,user.id,'volunteer.assigned','volunteer_assignment',q.rows[0].id);
   return json(res,201,{assignment:q.rows[0]});
  }
  if(action==='child-checkins'&&method==='GET'){
   const q=await pool.query(`SELECT cc.id,cc.service_name,cc.checked_in_at,cc.status,cc.pickup_name,
    cm.first_name AS child_first_name,cm.last_name AS child_last_name,
    gm.first_name AS guardian_first_name,gm.last_name AS guardian_last_name
    FROM child_checkins cc JOIN members cm ON cm.id=cc.child_member_id
    JOIN members gm ON gm.id=cc.guardian_member_id
    WHERE cc.church_id=$1 AND cc.status='checked_in' ORDER BY cc.checked_in_at DESC LIMIT 200`,[user.church_id]);
   return json(res,200,{checkins:q.rows});
  }
  if(action==='child-checkins'&&method==='POST'){
   if(!['owner','admin','pastor','staff'].includes(user.role))return json(res,403,{error:'Staff permission is required.'});
   const b=await bodyOf(req),child=b.child_member_id,guardian=b.guardian_member_id;
   if(!child||!guardian||child===guardian||!String(b.service_name||'').trim()||!String(b.pickup_name||'').trim())return json(res,400,{error:'Child, guardian, service and authorised pickup name are required.'});
   const relation=await pool.query(`SELECT 1 FROM household_members child
    JOIN household_members guardian ON guardian.household_id=child.household_id
    JOIN households h ON h.id=child.household_id
    WHERE child.member_id=$1 AND guardian.member_id=$2 AND child.relationship IN ('child','son','daughter','ward') AND guardian.is_guardian=true AND h.church_id=$3 LIMIT 1`,[child,guardian,user.church_id]);
   if(!relation.rowCount)return json(res,403,{error:'The selected guardian is not authorised for this child in the same household.'});
   const code=String(crypto.randomInt(100000,1000000));
   const q=await pool.query('INSERT INTO child_checkins(church_id,branch_id,child_member_id,guardian_member_id,service_name,pickup_name,pickup_code_hash,checked_in_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,service_name,checked_in_at,status',[user.church_id,user.branch_id||null,child,guardian,String(b.service_name).trim(),String(b.pickup_name).trim(),sha(code),user.id]);
   await audit(pool,user.church_id,user.id,'child.checked_in','child_checkin',q.rows[0].id);
   return json(res,201,{checkin:q.rows[0],pickup_code:code,note:'Give this one-time pickup code to the authorised guardian. It is not stored in readable form.'});
  }
  if(action==='child-checkout'&&method==='POST'){
   if(!['owner','admin','pastor','staff'].includes(user.role))return json(res,403,{error:'Staff permission is required.'});
   const b=await bodyOf(req),code=String(b.pickup_code||''),released=String(b.released_to||'').trim();
   if(!b.checkin_id||!/^\d{6}$/.test(code)||!released)return json(res,400,{error:'Check-in, six-digit pickup code and recipient name are required.'});
   const q=await pool.query("UPDATE child_checkins SET status='checked_out',checked_out_at=NOW(),checked_out_by=$1,released_to=$2 WHERE id=$3 AND church_id=$4 AND status='checked_in' AND pickup_code_hash=$5 RETURNING id,checked_out_at,status,released_to",[user.id,released,b.checkin_id,user.church_id,sha(code)]);
   if(!q.rowCount)return json(res,403,{error:'Pickup code is invalid or this child has already been released.'});
   await audit(pool,user.church_id,user.id,'child.checked_out','child_checkin',q.rows[0].id);
   return json(res,200,{checkin:q.rows[0]});
  }
  if(action==='accounting-accounts'&&method==='POST'){
   if(!['owner','admin','accountant'].includes(user.role))return json(res,403,{error:'Finance permission is required.'});
   const b=await bodyOf(req),code=String(b.code||'').trim().toUpperCase(),name=String(b.name||'').trim(),type=String(b.account_type||'');
   if(!/^[A-Z0-9-]{2,20}$/.test(code)||!name||name.length>120||!['asset','liability','equity','income','expense'].includes(type))return json(res,400,{error:'Enter a valid account code, name and account type.'});
   try{
    const q=await pool.query('INSERT INTO chart_accounts(church_id,code,name,account_type,is_system,is_active) VALUES($1,$2,$3,$4,FALSE,TRUE) RETURNING id,code,name,account_type,is_system,is_active',[user.church_id,code,name,type]);
    await audit(pool,user.church_id,user.id,'account.created','chart_account',q.rows[0].id,{code,type});
    return json(res,201,{account:q.rows[0]});
   }catch(e){if(e.code==='23505')return json(res,409,{error:'That account code already exists in this church.'});throw e;}
  }
  if(action==='accounting-accounts'&&method==='GET'){
   if(!['owner','admin','accountant'].includes(user.role))return json(res,403,{error:'Finance permission is required.'});
   const q=await pool.query('SELECT id,code,name,account_type,is_system,is_active FROM chart_accounts WHERE church_id=$1 ORDER BY code',[user.church_id]);
   return json(res,200,{accounts:q.rows});
  }
  if(action==='accounting-journals'&&method==='GET'){
   if(!['owner','admin','accountant'].includes(user.role))return json(res,403,{error:'Finance permission is required.'});
   const q=await pool.query(`SELECT j.id,j.entry_date,j.reference,j.description,j.status,j.created_at,
     COALESCE(SUM(l.debit),0)::numeric AS debit_total,COALESCE(SUM(l.credit),0)::numeric AS credit_total
     FROM journal_entries j LEFT JOIN journal_lines l ON l.entry_id=j.id
     WHERE j.church_id=$1 GROUP BY j.id ORDER BY j.entry_date DESC,j.created_at DESC LIMIT 500`,[user.church_id]);
   return json(res,200,{journals:q.rows});
  }
  if(action==='accounting-journals'&&method==='POST'){
   if(!['owner','admin','accountant'].includes(user.role))return json(res,403,{error:'Finance permission is required.'});
   const b=await bodyOf(req),lines=Array.isArray(b.lines)?b.lines:[];
   if(!String(b.description||'').trim()||lines.length<2)return json(res,400,{error:'Description and at least two journal lines are required.'});
   let debit=0,credit=0;
   for(const line of lines){const d=Number(line.debit||0),c=Number(line.credit||0);if(!line.account_id||!Number.isFinite(d)||!Number.isFinite(c)||d<0||c<0||((d>0)===(c>0)))return json(res,400,{error:'Each line must contain either a positive debit or a positive credit.'});debit+=d;credit+=c;}
   if(Math.abs(debit-credit)>0.005)return json(res,400,{error:'Journal is not balanced. Total debit must equal total credit.'});
   const ids=[...new Set(lines.map(x=>x.account_id))];
   const ac=await pool.query('SELECT id FROM chart_accounts WHERE church_id=$1 AND is_active=true AND id=ANY($2::uuid[])',[user.church_id,ids]);
   if(ac.rowCount!==ids.length)return json(res,400,{error:'One or more accounts are invalid for this church.'});
   const client=await pool.connect();
   try{await client.query('BEGIN');
    const h=await client.query("INSERT INTO journal_entries(church_id,branch_id,entry_date,reference,description,status,created_by) VALUES($1,$2,$3,$4,$5,'draft',$6) RETURNING *",[user.church_id,user.branch_id||null,b.entry_date||new Date().toISOString().slice(0,10),b.reference||null,String(b.description).trim(),user.id]);
    for(const line of lines)await client.query('INSERT INTO journal_lines(entry_id,account_id,description,debit,credit) VALUES($1,$2,$3,$4,$5)',[h.rows[0].id,line.account_id,line.description||null,Number(line.debit||0),Number(line.credit||0)]);
    await audit(client,user.church_id,user.id,'journal.created','journal_entry',h.rows[0].id,{debit,credit});
    await client.query('COMMIT');return json(res,201,{journal:h.rows[0],debit,credit});
   }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  }
  if(action==='accounting-post'&&method==='POST'){
   if(!['owner','admin','accountant'].includes(user.role))return json(res,403,{error:'Finance permission is required.'});
   const b=await bodyOf(req),client=await pool.connect();
   try{await client.query('BEGIN');
    const h=await client.query('SELECT id,status FROM journal_entries WHERE id=$1 AND church_id=$2 FOR UPDATE',[b.journal_id,user.church_id]);
    if(!h.rowCount||h.rows[0].status!=='draft'){await client.query('ROLLBACK');return json(res,409,{error:'Only an existing draft journal can be posted.'});}
    const totals=await client.query('SELECT COALESCE(SUM(debit),0) AS debit,COALESCE(SUM(credit),0) AS credit,COUNT(*)::int AS lines FROM journal_lines WHERE entry_id=$1',[b.journal_id]);
    const t=totals.rows[0];if(t.lines<2||Math.abs(Number(t.debit)-Number(t.credit))>0.005){await client.query('ROLLBACK');return json(res,400,{error:'Journal must have at least two balanced lines before posting.'});}
    await client.query("UPDATE journal_entries SET status='posted',posted_by=$1,posted_at=NOW() WHERE id=$2",[user.id,b.journal_id]);
    await audit(client,user.church_id,user.id,'journal.posted','journal_entry',b.journal_id,{debit:t.debit,credit:t.credit});
    await client.query('COMMIT');return json(res,200,{ok:true,journal_id:b.journal_id});
   }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  }
  if(action==='accounting-trial-balance'&&method==='GET'){
   if(!['owner','admin','accountant'].includes(user.role))return json(res,403,{error:'Finance permission is required.'});
   const q=await pool.query(`SELECT a.id,a.code,a.name,a.account_type,
     COALESCE(SUM(CASE WHEN j.id IS NOT NULL THEN l.debit ELSE 0 END),0)::numeric AS debit,COALESCE(SUM(CASE WHEN j.id IS NOT NULL THEN l.credit ELSE 0 END),0)::numeric AS credit,
     COALESCE(SUM(CASE WHEN j.id IS NOT NULL THEN l.debit-l.credit ELSE 0 END),0)::numeric AS net
     FROM chart_accounts a LEFT JOIN journal_lines l ON l.account_id=a.id
     LEFT JOIN journal_entries j ON j.id=l.entry_id AND j.status='posted' AND j.church_id=a.church_id
     WHERE a.church_id=$1 AND a.is_active=true GROUP BY a.id ORDER BY a.code`,[user.church_id]);
   return json(res,200,{accounts:q.rows});
  }

  if(action==='giving-transactions'&&method==='GET'){
   if(!['owner','admin','accountant'].includes(user.role))return json(res,403,{error:'Finance permission is required.'});
   const q=await pool.query('SELECT id,member_id,fund_id,reference,amount,currency,donor_email,status,authorization_url,created_at,paid_at FROM payment_transactions WHERE church_id=$1 ORDER BY created_at DESC LIMIT 300',[user.church_id]);
   return json(res,200,{transactions:q.rows,paystack_configured:!!process.env.PAYSTACK_SECRET_KEY});
  }
  if(action==='giving-checkout'&&method==='POST'){
   if(!['owner','admin','accountant'].includes(user.role))return json(res,403,{error:'Finance permission is required.'});
   if(!process.env.PAYSTACK_SECRET_KEY)return json(res,503,{error:'Paystack is not configured. Add PAYSTACK_SECRET_KEY in Vercel project settings.'});
   const b=await bodyOf(req),amount=Number(b.amount),email=String(b.email||'').trim().toLowerCase();
   if(!Number.isFinite(amount)||amount<=0||amount>1000000||Math.round(amount*100)!==amount*100||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return json(res,400,{error:'Enter a valid amount up to GHS 1,000,000 and donor email.'});
   const rateKey='paystack:'+user.id;const rate=await pool.query("INSERT INTO auth_rate_limits(rate_key,attempts,window_started) VALUES($1,1,NOW()) ON CONFLICT(rate_key) DO UPDATE SET attempts=CASE WHEN auth_rate_limits.window_started<NOW()-INTERVAL '15 minutes' THEN 1 ELSE auth_rate_limits.attempts+1 END,window_started=CASE WHEN auth_rate_limits.window_started<NOW()-INTERVAL '15 minutes' THEN NOW() ELSE auth_rate_limits.window_started END RETURNING attempts",[rateKey]);if(rate.rows[0].attempts>10)return json(res,429,{error:'Too many checkout attempts. Please try again later.'});
   if(b.member_id){const m=await pool.query('SELECT 1 FROM members WHERE id=$1 AND church_id=$2',[b.member_id,user.church_id]);if(!m.rowCount)return json(res,400,{error:'Invalid member.'});}
   if(b.fund_id){const f=await pool.query('SELECT 1 FROM funds WHERE id=$1 AND church_id=$2',[b.fund_id,user.church_id]);if(!f.rowCount)return json(res,400,{error:'Invalid fund.'});}
   const reference='CMP-'+crypto.randomBytes(12).toString('hex').toUpperCase();
   const origin='https://church-management-pro.vercel.app';
   const response=await fetch('https://api.paystack.co/transaction/initialize',{method:'POST',headers:{Authorization:'Bearer '+process.env.PAYSTACK_SECRET_KEY,'Content-Type':'application/json'},body:JSON.stringify({email,amount:Math.round(amount*100),currency:'GHS',reference,callback_url:origin+'/?payment=return',metadata:{church_id:user.church_id,member_id:b.member_id||null,fund_id:b.fund_id||null}})});
   const payload=await response.json();
   if(!response.ok||!payload.status||!payload.data?.authorization_url)return json(res,502,{error:payload.message||'Paystack could not initialize checkout.'});
   const q=await pool.query("INSERT INTO payment_transactions(church_id,member_id,fund_id,reference,amount,currency,donor_email,status,authorization_url,provider_response) VALUES($1,$2,$3,$4,$5,'GHS',$6,'pending',$7,$8) RETURNING id,reference,amount,currency,status,authorization_url,created_at",[user.church_id,b.member_id||null,b.fund_id||null,reference,amount,email,payload.data.authorization_url,payload.data]);
   return json(res,201,{transaction:q.rows[0]});
  }

  if(action==='giving-plans'&&method==='GET'){
   if(!['owner','admin','accountant'].includes(user.role))return json(res,403,{error:'Finance permission is required.'});
   const q=await pool.query('SELECT * FROM giving_plans WHERE church_id=$1 ORDER BY created_at DESC LIMIT 500',[user.church_id]);
   return json(res,200,{plans:q.rows,online_provider_configured:!!process.env.PAYSTACK_SECRET_KEY});
  }
  if(action==='giving-plans'&&method==='POST'){
   if(!['owner','admin','accountant'].includes(user.role))return json(res,403,{error:'Finance permission is required.'});
   const b=await bodyOf(req),amount=Number(b.amount);
   if(!Number.isFinite(amount)||amount<=0||!['weekly','monthly','quarterly','annually'].includes(b.frequency)||!b.next_due_date)return json(res,400,{error:'Enter a valid amount, frequency and next due date.'});
   if(b.member_id){const m=await pool.query('SELECT 1 FROM members WHERE id=$1 AND church_id=$2',[b.member_id,user.church_id]);if(!m.rowCount)return json(res,400,{error:'Invalid member.'});}
   const q=await pool.query("INSERT INTO giving_plans(church_id,member_id,fund_id,amount,frequency,next_due_date,status,provider) VALUES($1,$2,$3,$4,$5,$6,'pending_setup','paystack') RETURNING *",[user.church_id,b.member_id||null,b.fund_id||null,amount,b.frequency,b.next_due_date]);
   return json(res,201,{plan:q.rows[0],online_provider_configured:!!process.env.PAYSTACK_SECRET_KEY,note:process.env.PAYSTACK_SECRET_KEY?'Payment provider is configured; hosted checkout activation is the next step.':'Add PAYSTACK_SECRET_KEY in Vercel environment settings before activating live online giving.'});
  }
  if(action==='communications'&&method==='GET'){
   if(!isManager(user))return json(res,403,{error:'Administrator permission is required.'});
   const q=await pool.query('SELECT id,channel,recipient,subject,status,created_at,sent_at,error_message,provider_message_id FROM communication_outbox WHERE church_id=$1 ORDER BY created_at DESC LIMIT 200',[user.church_id]);
   return json(res,200,{messages:q.rows,email_configured:!!process.env.RESEND_API_KEY&&!!process.env.RESEND_FROM_EMAIL,sms_configured:!!process.env.HUBTEL_SMS_CLIENT_ID&&!!process.env.HUBTEL_SMS_CLIENT_SECRET&&!!process.env.HUBTEL_SMS_SENDER_ID});
  }
  if(action==='communications'&&method==='POST'){
   if(!isManager(user))return json(res,403,{error:'Administrator permission is required.'});
   const b=await bodyOf(req),channel=String(b.channel||''),recipient=String(b.recipient||'').trim(),messageBody=String(b.body||'').trim(),subject=String(b.subject||'').trim();
   if(!['email','sms'].includes(channel)||!recipient||!messageBody)return json(res,400,{error:'Channel, recipient and message body are required.'});
   if(channel==='email'&&(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)||!subject))return json(res,400,{error:'Enter a valid email address and email subject.'});
   if(channel==='sms'&&!/^\+?[0-9]{9,15}$/.test(recipient.replace(/[\s()-]/g,'')))return json(res,400,{error:'Enter a valid phone number with country code, e.g. 233XXXXXXXXX.'});
   const configured=channel==='email'?!!process.env.RESEND_API_KEY&&!!process.env.RESEND_FROM_EMAIL:!!process.env.HUBTEL_SMS_CLIENT_ID&&!!process.env.HUBTEL_SMS_CLIENT_SECRET&&!!process.env.HUBTEL_SMS_SENDER_ID;
   if(!configured)return json(res,503,{error:channel==='email'?'Email delivery is not configured. Add RESEND_API_KEY and RESEND_FROM_EMAIL in Vercel.':'SMS delivery is not configured. Add HUBTEL_SMS_CLIENT_ID, HUBTEL_SMS_CLIENT_SECRET and HUBTEL_SMS_SENDER_ID in Vercel.'});
   const q=await pool.query("INSERT INTO communication_outbox(church_id,channel,recipient,subject,body,status,created_by) VALUES($1,$2,$3,$4,$5,'queued',$6) RETURNING id,channel,recipient,status,created_at",[user.church_id,channel,recipient,subject||null,messageBody,user.id]);
   const item=q.rows[0];
   try{
    let providerId=null;
    if(channel==='email'){
     const sent=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':item.id},body:JSON.stringify({from:process.env.RESEND_FROM_EMAIL,to:[recipient],subject,text:messageBody})});
     const payload=await sent.json().catch(()=>({}));
     if(!sent.ok||!payload.id)throw new Error(payload.message||payload.error||('Email provider rejected the request (HTTP '+sent.status+').'));
     providerId=payload.id;
    }else{
     const phone=recipient.replace(/[\s()-]/g,'').replace(/^\+/,'');
     const auth=Buffer.from(process.env.HUBTEL_SMS_CLIENT_ID+':'+process.env.HUBTEL_SMS_CLIENT_SECRET).toString('base64');
     const sent=await fetch('https://sms.hubtel.com/v1/messages/send',{method:'POST',headers:{Authorization:'Basic '+auth,'Content-Type':'application/json'},body:JSON.stringify({From:process.env.HUBTEL_SMS_SENDER_ID,To:phone,Content:messageBody})});
     const payload=await sent.json().catch(()=>({}));
     if(!sent.ok||!(payload.status===0||payload.status==='0'||payload.messageId))throw new Error(payload.statusDescription||payload.message||('SMS provider rejected the request (HTTP '+sent.status+').'));
     providerId=payload.messageId||null;
    }
    const done=await pool.query("UPDATE communication_outbox SET status='sent',provider_message_id=$1,sent_at=NOW(),error_message=NULL WHERE id=$2 AND church_id=$3 RETURNING id,channel,recipient,subject,status,created_at,sent_at,provider_message_id",[providerId,item.id,user.church_id]);
    await audit(pool,user.church_id,user.id,'communication.sent','communication_outbox',item.id,{channel});
    return json(res,200,{message:done.rows[0],note:'Provider accepted the message for delivery.'});
   }catch(deliveryError){
    const safeError=String(deliveryError.message||'Delivery failed').slice(0,500);
    const failed=await pool.query("UPDATE communication_outbox SET status='failed',error_message=$1 WHERE id=$2 AND church_id=$3 RETURNING id,channel,recipient,subject,status,created_at,error_message",[safeError,item.id,user.church_id]);
    await audit(pool,user.church_id,user.id,'communication.failed','communication_outbox',item.id,{channel,error:safeError});
    return json(res,502,{message:failed.rows[0],error:safeError});
   }
  }


  if(action==='team'&&method==='GET'){
   if(!isManager(user))return json(res,403,{error:'Administrator permission is required.'});
   const q=await pool.query(`SELECT cm.id,cm.user_id,cm.role,cm.status,cm.created_at,u.full_name,u.email,
     (SELECT COUNT(*)::int FROM user_sessions us WHERE us.user_id=u.id AND us.church_id=cm.church_id AND us.expires_at>NOW()) AS active_sessions
     FROM church_memberships cm JOIN app_users u ON u.id=cm.user_id WHERE cm.church_id=$1 ORDER BY cm.created_at`,[user.church_id]);
   const inv=await pool.query("SELECT id,email,role,expires_at,created_at FROM church_invitations WHERE church_id=$1 AND accepted_at IS NULL AND expires_at>NOW() ORDER BY created_at DESC",[user.church_id]);
   return json(res,200,{members:q.rows,invitations:inv.rows});
  }
  if(action==='team'&&method==='POST'){
   if(!isManager(user))return json(res,403,{error:'Administrator permission is required.'});
   const b=await bodyOf(req),email=String(b.email||'').trim().toLowerCase(),role=String(b.role||'staff');
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return json(res,400,{error:'Enter a valid email address.'});
   if(!['admin','pastor','accountant','staff','viewer'].includes(role))return json(res,400,{error:'Choose a valid role.'});
   if(role==='admin'&&user.role!=='owner')return json(res,403,{error:'Only the church owner can add another administrator.'});
   const existing=await pool.query('SELECT id FROM app_users WHERE lower(email)=lower($1)',[email]);
   if(!existing.rowCount)return json(res,404,{error:'This email has no registered Church Management Pro account yet. Ask the person to register first, then add them here.'});
   const prior=await pool.query('SELECT id FROM church_memberships WHERE church_id=$1 AND user_id=$2',[user.church_id,existing.rows[0].id]);
   if(prior.rowCount)return json(res,409,{error:'This person already belongs to this church.'});
   const q=await pool.query("INSERT INTO church_memberships(church_id,user_id,role,status) VALUES($1,$2,$3,'active') RETURNING id,user_id,role,status,created_at",[user.church_id,existing.rows[0].id,role]);
   const branch=await pool.query("SELECT id FROM branches WHERE church_id=$1 AND is_headquarters=true ORDER BY created_at LIMIT 1",[user.church_id]);
   if(branch.rowCount)await pool.query("INSERT INTO branch_memberships(branch_id,user_id,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",[branch.rows[0].id,existing.rows[0].id,role]);
   await audit(pool,user.church_id,user.id,'team.member_added','church_membership',q.rows[0].id,{email,role});
   return json(res,201,{membership:q.rows[0],message:'Existing account added to this church.'});
  }
  if(action==='team-role'&&method==='POST'){
   if(!isManager(user))return json(res,403,{error:'Administrator permission is required.'});
   const b=await bodyOf(req),membershipId=String(b.membership_id||''),role=String(b.role||''),status=String(b.status||'active');
   if(!['owner','admin','pastor','accountant','staff','viewer'].includes(role)||!['active','suspended'].includes(status))return json(res,400,{error:'Invalid role or status.'});
   const q=await pool.query("SELECT id,user_id,role FROM church_memberships WHERE id=$1 AND church_id=$2",[membershipId,user.church_id]);
   if(!q.rowCount)return json(res,404,{error:'Team member not found.'});
   if(q.rows[0].role==='owner'||q.rows[0].user_id===user.id)return json(res,403,{error:'The church owner cannot be changed or suspended here.'});
   if((role==='owner'||role==='admin'||q.rows[0].role==='admin')&&user.role!=='owner')return json(res,403,{error:'Only the church owner can change administrator access.'});
   await pool.query('UPDATE church_memberships SET role=$1,status=$2 WHERE id=$3',[role,status,membershipId]);
   if(status==='suspended')await pool.query('DELETE FROM user_sessions WHERE user_id=$1 AND church_id=$2',[q.rows[0].user_id,user.church_id]);
   await audit(pool,user.church_id,user.id,'team.access_updated','church_membership',membershipId,{role,status});
   return json(res,200,{ok:true});
  }
  if(action==='team-remove'&&method==='POST'){
   if(!isManager(user))return json(res,403,{error:'Administrator permission is required.'});
   const b=await bodyOf(req),membershipId=String(b.membership_id||'');
   const q=await pool.query("SELECT id,user_id,role FROM church_memberships WHERE id=$1 AND church_id=$2",[membershipId,user.church_id]);
   if(!q.rowCount)return json(res,404,{error:'Team member not found.'});
   if(q.rows[0].role==='owner'||q.rows[0].user_id===user.id)return json(res,403,{error:'The owner cannot remove their own access.'});
   if(q.rows[0].role==='admin'&&user.role!=='owner')return json(res,403,{error:'Only the owner can remove an administrator.'});
   await pool.query("DELETE FROM church_memberships WHERE id=$1",[membershipId]);
   await pool.query("DELETE FROM user_sessions WHERE user_id=$1 AND church_id=$2",[q.rows[0].user_id,user.church_id]);
   await audit(pool,user.church_id,user.id,'team.removed','church_membership',membershipId);
   return json(res,200,{ok:true});
  }
  if(action==='sessions'&&method==='GET'){
   const q=await pool.query("SELECT id,created_at,expires_at,(token_hash=$1) AS current FROM user_sessions WHERE user_id=$2 AND church_id=$3 AND expires_at>NOW() ORDER BY created_at DESC",[sha(cookies(req)[COOKIE]||''),user.id,user.church_id]);
   return json(res,200,{sessions:q.rows});
  }
  if(action==='sessions-revoke'&&method==='POST'){
   const b=await bodyOf(req),id=String(b.session_id||'');
   if(id==='all-others'){await pool.query("DELETE FROM user_sessions WHERE user_id=$1 AND church_id=$2 AND token_hash<>$3",[user.id,user.church_id,sha(cookies(req)[COOKIE]||'')]);}
   else{await pool.query("DELETE FROM user_sessions WHERE id=$1 AND user_id=$2 AND church_id=$3 AND token_hash<>$4",[id,user.id,user.church_id,sha(cookies(req)[COOKIE]||'')]);}
   await audit(pool,user.church_id,user.id,'security.sessions_revoked','user_session',null,{scope:id});
   return json(res,200,{ok:true});
  }
  if(action==='password-change'&&method==='POST'){
   const b=await bodyOf(req),current=String(b.current_password||''),next=String(b.new_password||'');
   if(next.length<12)return json(res,400,{error:'New password must contain at least 12 characters.'});
   const q=await pool.query('SELECT password_hash FROM app_users WHERE id=$1',[user.id]);
   if(!q.rowCount||!await bcrypt.compare(current,q.rows[0].password_hash))return json(res,400,{error:'Current password is incorrect.'});
   await pool.query('UPDATE app_users SET password_hash=$1 WHERE id=$2',[await bcrypt.hash(next,12),user.id]);
   await pool.query('DELETE FROM user_sessions WHERE user_id=$1 AND church_id=$2 AND token_hash<>$3',[user.id,user.church_id,sha(cookies(req)[COOKIE]||'')]);
   await audit(pool,user.church_id,user.id,'security.password_changed','app_user',user.id);
   return json(res,200,{ok:true});
  }
  if(action==='audit'&&method==='GET'){
   if(!isManager(user))return json(res,403,{error:'Administrator permission is required.'});
   const q=await pool.query(`SELECT a.id,a.action,a.entity_type,a.entity_id,a.metadata,a.created_at,u.full_name,u.email
     FROM audit_log a LEFT JOIN app_users u ON u.id=a.user_id WHERE a.church_id=$1 ORDER BY a.created_at DESC LIMIT 300`,[user.church_id]);
   return json(res,200,{entries:q.rows});
  }
  if(action==='profile'&&method==='GET'){
   const q=await pool.query('SELECT id,name,currency,timezone,legal_name,email,phone,address,website,logo_url,country FROM churches WHERE id=$1',[user.church_id]);
   return json(res,200,{church:q.rows[0]||{id:user.church_id,name:user.church_name,currency:'GHS',timezone:'Africa/Accra'},user:{id:user.id,email:user.email,full_name:user.full_name,role:user.role}});
  }
  if(action==='profile'&&method==='POST'){
   if(!isManager(user))return json(res,403,{error:'Administrator permission is required.'});
   const b=await bodyOf(req),name=String(b.name||'').trim(),currency=String(b.currency||'GHS').toUpperCase(),timezone=String(b.timezone||'Africa/Accra').trim(),legal=String(b.legal_name||'').trim(),email=String(b.email||'').trim(),phone=String(b.phone||'').trim(),address=String(b.address||'').trim(),website=String(b.website||'').trim(),logo=String(b.logo_url||'').trim();
   if(!name)return json(res,400,{error:'Church name is required.'});
   if(!['GHS','USD','GBP','EUR','NGN','AED'].includes(currency))return json(res,400,{error:'Choose a supported currency.'});
   try{new Intl.DateTimeFormat('en',{timeZone:timezone});}catch{return json(res,400,{error:'Enter a valid timezone, for example Africa/Accra.'});}
   if(logo&&!/^https:\/\//i.test(logo))return json(res,400,{error:'Logo must use a secure https URL.'});
   const q=await pool.query('UPDATE churches SET name=$1,currency=$2,timezone=$3,legal_name=$4,email=$5,phone=$6,address=$7,website=$8,logo_url=$9,updated_at=NOW() WHERE id=$10 RETURNING id,name,currency,timezone,legal_name,email,phone,address,website,logo_url,country',[name,currency,timezone,legal,email,phone,address,website,logo||null,user.church_id]);
   await audit(pool,user.church_id,user.id,'church.profile_updated','church',user.church_id,{currency,timezone});
   return json(res,200,{church:q.rows[0]});
  }
  if(action==='pastoral-cases'&&method==='GET'){
   if(!['owner','admin','pastor'].includes(user.role))return json(res,403,{error:'Pastor permission is required.'});
   if(!process.env.PASTORAL_ENCRYPTION_KEY)return json(res,503,{error:'Encrypted pastoral notes are unavailable until the encryption key is configured.'});
   const q=await pool.query("SELECT * FROM pastoral_secure_notes WHERE church_id=$1 AND ($2 IN ('owner','admin') OR created_by=$3 OR assigned_to=$3) ORDER BY created_at DESC LIMIT 300",[user.church_id,user.role,user.id]);
   const cases=q.rows.map(row=>({id:row.id,member_id:row.member_id,case_title:row.case_title,case_status:row.case_status,sensitivity:row.sensitivity,assigned_to:row.assigned_to,created_at:row.created_at,note:decryptField(row)}));
   await audit(pool,user.church_id,user.id,'pastoral.secure_read','pastoral_secure_notes',null,{count:cases.length});
   return json(res,200,{cases});
  }
  if(action==='pastoral-cases'&&method==='POST'){
   if(!['owner','admin','pastor'].includes(user.role))return json(res,403,{error:'Pastor permission is required.'});
   if(!process.env.PASTORAL_ENCRYPTION_KEY)return json(res,503,{error:'Encrypted pastoral notes are unavailable until the encryption key is configured.'});
   const b=await bodyOf(req),title=String(b.case_title||'').trim(),note=String(b.note||'').trim();
   if(!title||!note)return json(res,400,{error:'Case title and confidential note are required.'});
   if(b.member_id){const m=await pool.query('SELECT 1 FROM members WHERE id=$1 AND church_id=$2',[b.member_id,user.church_id]);if(!m.rowCount)return json(res,400,{error:'Invalid church member.'});}
   const enc=encryptField(note);
   const q=await pool.query('INSERT INTO pastoral_secure_notes(church_id,member_id,case_title,case_status,sensitivity,ciphertext,nonce,auth_tag,created_by,assigned_to) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id,case_title,case_status,sensitivity,created_at',[user.church_id,b.member_id||null,title,b.case_status||'open',b.sensitivity||'high',enc.ciphertext,enc.nonce,enc.auth_tag,user.id,b.assigned_to||user.id]);
   await audit(pool,user.church_id,user.id,'pastoral.secure_created','pastoral_secure_note',q.rows[0].id);
   return json(res,201,{case:q.rows[0]});
  }

  if(action==='accounting-balance-sheet'&&method==='GET'){
   if(!['owner','admin','accountant'].includes(user.role))return json(res,403,{error:'Finance permission is required.'});
   const q=await pool.query(`SELECT a.id,a.code,a.name,a.account_type,
    COALESCE(SUM(CASE WHEN j.id IS NOT NULL THEN l.debit ELSE 0 END),0)::numeric AS debit,
    COALESCE(SUM(CASE WHEN j.id IS NOT NULL THEN l.credit ELSE 0 END),0)::numeric AS credit
    FROM chart_accounts a LEFT JOIN journal_lines l ON l.account_id=a.id
    LEFT JOIN journal_entries j ON j.id=l.entry_id AND j.church_id=a.church_id AND j.status='posted'
    WHERE a.church_id=$1 AND a.is_active=true AND a.account_type IN ('asset','liability','equity')
    GROUP BY a.id ORDER BY a.code`,[user.church_id]);
   const report=q.rows.map(r=>({...r,balance:['asset'].includes(r.account_type)?Number(r.debit)-Number(r.credit):Number(r.credit)-Number(r.debit)}));
   return json(res,200,{report});
  }

  if(action==='accounting-report'&&method==='GET'){
   if(!['owner','admin','accountant'].includes(user.role))return json(res,403,{error:'Finance permission is required.'});
   const url=new URL(req.url,'https://app.invalid'),from=url.searchParams.get('from')||'1900-01-01',to=url.searchParams.get('to')||'2999-12-31',type=url.searchParams.get('type')||'profit-loss';
   const q=await pool.query(`SELECT a.code,a.name,a.account_type,
     COALESCE(SUM(CASE WHEN j.id IS NOT NULL THEN l.debit ELSE 0 END),0)::numeric AS debit,
     COALESCE(SUM(CASE WHEN j.id IS NOT NULL THEN l.credit ELSE 0 END),0)::numeric AS credit
     FROM chart_accounts a LEFT JOIN journal_lines l ON l.account_id=a.id
     LEFT JOIN journal_entries j ON j.id=l.entry_id AND j.church_id=a.church_id AND j.status='posted' AND j.entry_date BETWEEN $2 AND $3
     WHERE a.church_id=$1 AND a.is_active=true GROUP BY a.id ORDER BY a.code`,[user.church_id,from,to]);
   const rows=q.rows.map(r=>({...r,net:Number(r.debit)-Number(r.credit)}));
   if(type==='balance-sheet')return json(res,200,{report:rows.filter(r=>['asset','liability','equity'].includes(r.account_type)),from,to});
   return json(res,200,{report:rows.filter(r=>['income','expense'].includes(r.account_type)),from,to});
  }

  if(action==='pastoral')return json(res,410,{error:'The legacy unencrypted pastoral endpoint is disabled. Use the encrypted Pastoral Care module.'});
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
   if(action==='members'&&b.full_name&&!b.first_name){const parts=String(b.full_name).trim().split(/\s+/);b.first_name=parts.shift();b.last_name=parts.join(' ')||'-';}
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
   const client=await pool.connect();
   try{
    await client.query('BEGIN');
    const q=await client.query(`INSERT INTO \${cfg.table}(\${cols.join(',')}) VALUES(\${marks.join(',')}) RETURNING *`,vals);
    let ledger=null;
    if(action==='contributions'||action==='expenses'){
     const method=String(b.payment_method||'cash').toLowerCase();
     const cashCode=method.includes('bank')||method.includes('cheque')?'1010':method.includes('mobile')?'1020':'1000';
     const debitCode=action==='contributions'?cashCode:'5000';
     const creditCode=action==='contributions'?'4030':cashCode;
     const debitAccount=await client.query('SELECT id FROM chart_accounts WHERE church_id=$1 AND code=$2',[user.church_id,debitCode]);
     const creditAccount=await client.query('SELECT id FROM chart_accounts WHERE church_id=$1 AND code=$2',[user.church_id,creditCode]);
     if(!debitAccount.rowCount||!creditAccount.rowCount)throw new Error('Default accounting accounts are missing. Run the chart-of-accounts migration.');
     const amount=Number(b.amount);
     const je=await client.query("INSERT INTO journal_entries(church_id,branch_id,entry_date,reference,description,status,created_by,posted_by,posted_at) VALUES($1,$2,$3,$4,$5,'posted',$6,$6,NOW()) RETURNING id",
      [user.church_id,branchId,action==='contributions'?(b.received_at||new Date().toISOString().slice(0,10)):(b.expense_date||new Date().toISOString().slice(0,10)),b.reference||b.receipt_no||null,action==='contributions'?'Contribution received':'Expense: '+String(b.description||b.category),user.id]);
     await client.query('INSERT INTO journal_lines(entry_id,account_id,description,debit,credit) VALUES($1,$2,$3,$4,0),($1,$5,$3,0,$4)',[je.rows[0].id,debitAccount.rows[0].id,action==='contributions'?'Contribution':'Expense',amount,creditAccount.rows[0].id]);
     ledger={journal_id:je.rows[0].id,status:'posted'};
    }
    await audit(client,user.church_id,user.id,action+'.created',action,q.rows[0].id,ledger||{});
    await client.query('COMMIT');
    return json(res,201,{record:q.rows[0],ledger});
   }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  }
  return json(res,404,{error:'Unknown action or method'});
 }catch(error){console.error('Church Management Pro API error:',error);return json(res,500,{error:'Server error'});}
});