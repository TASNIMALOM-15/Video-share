// Optional viewer accounts: /api/user/{signup,login,logout,me,saved}
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const now = () => Math.floor(Date.now() / 1000);
const json = (d, status = 200, headers = {}) => new Response(JSON.stringify(d), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
const fail = (status, error) => json({ error }, status);
const cookie = (v, age) => ({ 'set-cookie': `user=${v}; HttpOnly; Secure; SameSite=Lax; Path=/api/user; Max-Age=${age}` });

async function sign(env, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(env.SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}
async function hashPw(env, salt, pw) {
  const k = await crypto.subtle.importKey('raw', enc.encode(await sign(env, 'pw:' + pw)), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 20000 }, k, 256));
}
async function session(env, id) {
  const exp = now() + 2592000;
  return cookie(`${id}.${exp}.${await sign(env, `user:${id}:${exp}`)}`, 2592000);
}
async function userId(req, env) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|; )user=(\d+)\.(\d+)\.([a-f0-9]{64})/);
  return m && +m[2] > now() && m[3] === await sign(env, `user:${m[1]}:${m[2]}`) ? +m[1] : 0;
}

let ready = false;
async function tables(db) {
  if (ready) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL)'),
    db.prepare('CREATE TABLE IF NOT EXISTS saved (user_id INTEGER NOT NULL, token TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (user_id, token))')
  ]);
  ready = true;
}

async function handle(req, env) {
  if (!env.DB || !env.SECRET) return fail(500, 'Server not configured');
  const url = new URL(req.url), action = url.pathname.split('/')[3], db = env.DB;
  const origin = req.headers.get('origin');
  if (req.method !== 'GET' && origin && origin !== url.origin) return fail(403, 'Bad origin');
  await tables(db);
  const body = req.method === 'GET' ? {} : await req.json().catch(() => ({})) || {};

  if ((action === 'signup' || action === 'login') && req.method === 'POST') {
    const t = now(), key = `${action}:${req.headers.get('cf-connecting-ip') || 'local'}`;
    const { count } = await db.prepare(`INSERT INTO attempts VALUES (?1, 1, ?2) ON CONFLICT(key) DO UPDATE SET
      count = CASE WHEN reset_at < ?3 THEN 1 ELSE count + 1 END,
      reset_at = CASE WHEN reset_at < ?3 THEN ?2 ELSE reset_at END RETURNING count`).bind(key, t + 900, t).first();
    if (count > 10) return fail(429, 'Too many attempts. Try again in 15 minutes.');
    const name = String(body.name || '').trim().toLowerCase(), pw = String(body.password || '');
    if (!/^[a-z0-9_.]{3,20}$/.test(name)) return fail(400, 'Username: 3-20 English letters or numbers');
    if (pw.length < 6 || pw.length > 100) return fail(400, 'Password: at least 6 characters');
    if (action === 'signup') {
      const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      const row = await db.prepare('INSERT OR IGNORE INTO users (name, salt, hash) VALUES (?, ?, ?) RETURNING id')
        .bind(name, salt, await hashPw(env, salt, pw)).first();
      return row ? json({ name }, 201, await session(env, row.id)) : fail(409, 'Username already taken');
    }
    const u = await db.prepare('SELECT * FROM users WHERE name = ?').bind(name).first();
    if (!u || u.hash !== await hashPw(env, u.salt, pw)) return fail(401, 'Wrong username or password');
    return json({ name }, 200, await session(env, u.id));
  }
  if (action === 'logout') return json({ ok: true }, 200, cookie('', 0));

  const id = await userId(req, env);
  const me = id && await db.prepare('SELECT name FROM users WHERE id = ?').bind(id).first();
  if (!me) return fail(401, 'Login required');
  if (action === 'me') return json(me);
  if (action === 'saved') {
    if (req.method === 'GET') return json((await db.prepare(`SELECT s.token, v.title, v.thumbnail_url FROM saved s
      JOIN links l ON l.token = s.token JOIN videos v ON v.id = l.video_id
      WHERE s.user_id = ? ORDER BY s.created_at DESC`).bind(id).all()).results);
    const token = String(body.token || '');
    if (req.method === 'POST') {
      if (!await db.prepare('SELECT 1 FROM links WHERE token = ?').bind(token).first()) return fail(404, 'Link not found');
      await db.prepare('INSERT OR IGNORE INTO saved VALUES (?, ?, ?)').bind(id, token, now()).run();
      return json({ ok: true });
    }
    if (req.method === 'DELETE') {
      await db.prepare('DELETE FROM saved WHERE user_id = ? AND token = ?').bind(id, token).run();
      return json({ ok: true });
    }
  }
  return fail(404, 'Not found');
}

export const user = (req, env) => handle(req, env).catch(e => { console.error(e); return fail(500, 'Server error'); });
