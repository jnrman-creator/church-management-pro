const { Pool } = require('pg');
const crypto = require('crypto');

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
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extra
  });
  res.end(JSON.stringify(body));
};
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const token = () => crypto.randomBytes(32).toString('base64url');
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(v => v.trim()).filter(Boolean).map(v => {
  const i = v.indexOf('=');
  return [v.slice(0, i), decodeURIComponent(v.slice(i + 1))];
}));
const sameOrigin = req => {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
};
const bodyOf = req => new Promise((resolve, reject) => {
  let raw = '';
  req.on('data', chunk => {
    raw += chunk;
    if (raw.length > 1_000_000) reject(new Error('Request too large'));
  });
  req.on('end', () => {
    try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error('Invalid JSON')); }
  });
  req.on('error', reject);
});
const cookieHeader = (value, maxAge) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const audit = async (client, churchId, userId, action, entity, entityId, metadata = {}) => {
  await client.query(
    'INSERT INTO audit_logs (church_id,user_id,action,entity,entity_id,metadata) VALUES ($1,$2,$3,$4,$5,$6)',
    [churchId, userId, action, entity, entityId, metadata]
  ).catch(() => {});
};
const requireDb = () => {
  if (!process.env.DATABASE_URL) throw new Error('Database is not configured');
};
async function session(req) {
  const raw = cookies(req)[COOKIE];
  if (!raw) return null;
  const result = await pool.query(
    `SELECT s.id AS session_id,s.expires_at,u.id,u.church_id,u.email,u.full_name,u.role,u.branch_id,c.name AS church_name
     FROM user_sessions s JOIN users u ON u.id=s.user_id JOIN churches c ON c.id=u.church_id
     WHERE s.token_hash=$1 AND s.expires_at>NOW() AND u.is_active=TRUE`,
    [sha(raw)]
  );
  return result.rows[0] || null;
}
const scoped = (user, alias='') => {
  const p = alias ? alias + '.' : '';
  return user.role === 'owner' || user.role === 'admin'
    ? { sql: `${p}church_id=$1`, values: [user.church_id] }
    : { sql: `${p}church_id=$1 AND ${p}branch_id=$2`, values: [user.church_id, user.branch_id] };
};

module.exports = async (req, res) => {
  try {
    requireDb();
    const method = req.method || 'GET';
    const action = new URL(req.url, 'https://app.invalid').searchParams.get('action') || '';
    if (['POST','PUT','PATCH','DELETE'].includes(method) && !sameOrigin(req))
      return json(res, 403, { error: 'Origin not allowed' });

    if (action === 'health' && method === 'GET') {
      await pool.query('SELECT 1');
      return json(res, 200, { ok: true, service: 'church-management-pro' });
    }

    if (action === 'register' && method === 'POST') {
      const b = await bodyOf(req);
      const church = String(b.churchName || '').trim();
      const name = String(b.fullName || '').trim();
      const email = String(b.email || '').trim().toLowerCase();
      const password = String(b.password || '');
      if (!church || !name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12)
        return json(res, 400, { error: 'Enter church, full name, valid email and a password of at least 12 characters.' });
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const exists = await client.query('SELECT 1 FROM users WHERE lower(email)=lower($1)', [email]);
        if (exists.rowCount) { await client.query('ROLLBACK'); return json(res, 409, { error: 'Email is already registered.' }); }
        const c = await client.query('INSERT INTO churches(name) VALUES($1) RETURNING id,name', [church]);
        const pass = await require('bcryptjs').hash(password, 12);
        const u = await client.query(
          "INSERT INTO users(church_id,full_name,email,password_hash,role,is_active) VALUES($1,$2,$3,$4,'owner',TRUE) RETURNING id,church_id,full_name,email,role",
          [c.rows[0].id, name, email, pass]
        );
        const raw = token();
        await client.query(`INSERT INTO user_sessions(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+($3 || ' days')::interval)`, [u.rows[0].id, sha(raw), SESSION_DAYS]);
        await audit(client, c.rows[0].id, u.rows[0].id, 'church.registered', 'church', c.rows[0].id);
        await client.query('COMMIT');
        return json(res, 201, { user: u.rows[0], church: c.rows[0] }, { 'Set-Cookie': cookieHeader(raw, SESSION_DAYS*86400) });
      } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    }

    if (action === 'login' && method === 'POST') {
      const b = await bodyOf(req);
      const email = String(b.email || '').trim().toLowerCase();
      const password = String(b.password || '');
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
      const key = sha(ip + ':' + email);
      const limit = await pool.query(
        `INSERT INTO auth_rate_limits(key_hash,attempts,window_started_at) VALUES($1,1,NOW())
         ON CONFLICT(key_hash) DO UPDATE SET attempts=CASE WHEN auth_rate_limits.window_started_at<NOW()-INTERVAL '15 minutes' THEN 1 ELSE auth_rate_limits.attempts+1 END,
         window_started_at=CASE WHEN auth_rate_limits.window_started_at<NOW()-INTERVAL '15 minutes' THEN NOW() ELSE auth_rate_limits.window_started_at END
         RETURNING attempts`, [key]
      );
      if (limit.rows[0].attempts > 8) return json(res, 429, { error: 'Too many login attempts. Try again later.' });
      const q = await pool.query('SELECT id,church_id,full_name,email,password_hash,role,branch_id,is_active FROM users WHERE lower(email)=lower($1)', [email]);
      const user = q.rows[0];
      const ok = user && user.is_active && await require('bcryptjs').compare(password, user.password_hash);
      if (!ok) return json(res, 401, { error: 'Invalid email or password.' });
      const raw = token();
      await pool.query(`INSERT INTO user_sessions(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+($3 || ' days')::interval)`, [user.id, sha(raw), SESSION_DAYS]);
      await pool.query('DELETE FROM auth_rate_limits WHERE key_hash=$1', [key]);
      delete user.password_hash;
      return json(res, 200, { user }, { 'Set-Cookie': cookieHeader(raw, SESSION_DAYS*86400) });
    }

    if (action === 'logout' && method === 'POST') {
      const raw = cookies(req)[COOKIE];
      if (raw) await pool.query('DELETE FROM user_sessions WHERE token_hash=$1', [sha(raw)]);
      return json(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader('', 0) });
    }

    const user = await session(req);
    if (action === 'me' && method === 'GET') return user ? json(res,200,{user}) : json(res,401,{error:'Not signed in'});
    if (!user) return json(res, 401, { error: 'Authentication required' });

    if (action === 'summary' && method === 'GET') {
      const f = scoped(user, 'm');
      const [members, income, expenses, events] = await Promise.all([
        pool.query(`SELECT COUNT(*)::int AS count FROM members m WHERE ${f.sql} AND m.status<>'archived'`, f.values),
        pool.query(`SELECT COALESCE(SUM(amount),0)::numeric AS total FROM contributions WHERE church_id=$1`, [user.church_id]),
        pool.query(`SELECT COALESCE(SUM(amount),0)::numeric AS total FROM expenses WHERE church_id=$1`, [user.church_id]),
        pool.query(`SELECT COUNT(*)::int AS count FROM events WHERE church_id=$1 AND event_date>=CURRENT_DATE`, [user.church_id])
      ]);
      return json(res,200,{members:members.rows[0].count,income:income.rows[0].total,expenses:expenses.rows[0].total,upcomingEvents:events.rows[0].count});
    }

    if (action === 'branches' && method === 'GET') {
      const result = user.role === 'owner' || user.role === 'admin'
        ? await pool.query('SELECT id,name,location,is_active FROM branches WHERE church_id=$1 ORDER BY name',[user.church_id])
        : await pool.query('SELECT id,name,location,is_active FROM branches WHERE church_id=$1 AND id=$2',[user.church_id,user.branch_id]);
      return json(res,200,{branches:result.rows});
    }
    if (action === 'branches' && method === 'POST') {
      if (user.role !== 'owner' && user.role !== 'admin') return json(res,403,{error:'Not permitted'});
      const b=await bodyOf(req), name=String(b.name||'').trim();
      if(!name) return json(res,400,{error:'Branch name is required'});
      const result=await pool.query('INSERT INTO branches(church_id,name,location) VALUES($1,$2,$3) RETURNING id,name,location',[user.church_id,name,String(b.location||'').trim()]);
      await pool.query('INSERT INTO audit_logs(church_id,user_id,action,entity,entity_id) VALUES($1,$2,$3,$4,$5)',[user.church_id,user.id,'branch.created','branch',result.rows[0].id]);
      return json(res,201,{branch:result.rows[0]});
    }

    const resources = {
      members: { table:'members', fields:['full_name','phone','email','gender','date_of_birth','address','branch_id','status'], required:['full_name'] },
      contributions: { table:'contributions', fields:['member_id','fund_id','amount','payment_method','reference','contribution_date','notes','branch_id'], required:['amount'] },
      expenses: { table:'expenses', fields:['category','description','amount','expense_date','payment_method','branch_id'], required:['amount','category'] },
      events: { table:'events', fields:['title','description','event_date','start_time','end_time','location','branch_id'], required:['title','event_date'] }
    };
    if (resources[action]) {
      const cfg=resources[action];
      if (method==='GET') {
        const values=[user.church_id], where=['church_id=$1'];
        if (user.role!=='owner' && user.role!=='admin') { values.push(user.branch_id); where.push(`branch_id=$${values.length}`); }
        const result=await pool.query(`SELECT * FROM ${cfg.table} WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT 500`,values);
        return json(res,200,{[action]:result.rows});
      }
      if (method==='POST') {
        const b=await bodyOf(req);
        for(const f of cfg.required) if(b[f]===undefined || b[f]===null || b[f]==='') return json(res,400,{error:`${f} is required`});
        const fields=cfg.fields.filter(f=>b[f]!==undefined);
        if (user.role!=='owner' && user.role!=='admin' && fields.includes('branch_id') && String(b.branch_id)!==String(user.branch_id))
          return json(res,403,{error:'Branch access denied'});
        if (action==='members' && b.branch_id) {
          const check=await pool.query('SELECT 1 FROM branches WHERE id=$1 AND church_id=$2',[b.branch_id,user.church_id]);
          if(!check.rowCount) return json(res,400,{error:'Invalid branch'});
        }
        if (action==='contributions') {
          if(b.member_id){const x=await pool.query('SELECT 1 FROM members WHERE id=$1 AND church_id=$2',[b.member_id,user.church_id]);if(!x.rowCount)return json(res,400,{error:'Invalid member'});}
          if(b.fund_id){const x=await pool.query('SELECT 1 FROM funds WHERE id=$1 AND church_id=$2',[b.fund_id,user.church_id]);if(!x.rowCount)return json(res,400,{error:'Invalid fund'});}
        }
        if (user.role!=='owner' && user.role!=='admin' && fields.includes('branch_id') && !b.branch_id)
          b.branch_id=user.branch_id;
        const values=fields.map(f=>b[f]===undefined?null:b[f]);
        values.unshift(user.church_id);
        const cols=['church_id',...fields], marks=cols.map((_,i)=>`$${i+1}`);
        const result=await pool.query(`INSERT INTO ${cfg.table}(${cols.join(',')}) VALUES(${marks.join(',')}) RETURNING *`,values);
        await audit(pool,user.church_id,user.id,`${action}.created`,action,result.rows[0].id);
        return json(res,201,{record:result.rows[0]});
      }
    }
    return json(res,404,{error:'Unknown action or method'});
  } catch (error) {
    console.error('Church Management Pro API error:', error);
    return json(res,500,{error:'Server error'});
  }
};
