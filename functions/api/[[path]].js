import { presign, upload } from '../../b2.js';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
const fail = (status, error) => { throw Object.assign(new Error(error), { status }); };
const now = () => Math.floor(Date.now() / 1000);
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const random = n => hex(crypto.getRandomValues(new Uint8Array(n)));

async function hmac(secret, msg) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}
function same(a, b) {
  let d = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function limit(env, key) {
  const t = now();
  const row = await env.DB.prepare(
    `INSERT INTO attempts VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN reset_at < ?3 THEN 1 ELSE count + 1 END,
       reset_at = CASE WHEN reset_at < ?3 THEN ?2 ELSE reset_at END
     RETURNING count`).bind(key, t + 900, t).first();
  if (row.count > 10) fail(429, 'Too many attempts. Try again later.');
}
async function isAdmin(req, env) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|; )session=(\d+)\.([a-f0-9]+)/);
  return !!m && +m[1] > now() && same(m[2], await hmac(env.SECRET, 'session:' + m[1] + ':' + env.ADMIN_PASSWORD));
}
const cookie = (v, age) => `session=${v}; HttpOnly; Secure; SameSite=Strict; Path=/api; Max-Age=${age}`;
const httpsUrl = (v, name) => {
  try { if (new URL(v).protocol === 'https:') return v; } catch {}
  fail(400, name + ' must be a valid https URL');
};
function videoFields(b) {
  const title = String(b.title || '').trim();
  if (!title) fail(400, 'title required');
  const vtt = String(b.subtitle_vtt || '');
  if (vtt && (!vtt.startsWith('WEBVTT') || vtt.length > 500000)) fail(400, 'subtitle must be WebVTT, max 500k');
  // one link per line = one server each (max 6)
  const links = lines(b.video_url).slice(0, 6).map(u => u.startsWith('b2:videos/') ? u : httpsUrl(u, 'video_url'));
  if (!links.length) httpsUrl('', 'video_url');
  return [title, links.join('\n'),
    b.thumbnail_url ? httpsUrl(b.thumbnail_url, 'thumbnail_url') : null, vtt || null];
}

// Best-effort file name: Content-Disposition first, then the last part of the URL
async function fileName(link) {
  let url = new URL(httpsUrl(link, 'video_url')), header = '';
  try {
    const r = await fetch(url, { headers: { range: 'bytes=0-0' }, signal: AbortSignal.timeout(8000) });
    header = r.headers.get('content-disposition') || '';
    if (r.url) url = new URL(r.url);
    await r.body?.cancel();
  } catch {}
  const star = header.match(/filename\*=(?:UTF-8'')?([^;]+)/i);
  const plain = header.match(/filename="?([^";]+)"?/i);
  let name = star?.[1] || plain?.[1] || url.searchParams.get('filename') || url.searchParams.get('name') || url.pathname.split('/').pop() || '';
  try { name = decodeURIComponent(name); } catch {}
  return name.replace(/\.(mp4|mkv|webm|mov|m4v|avi|ts)$/i, '').replace(/[._]+/g, ' ').trim().slice(0, 150) || 'Video ' + new Date().toISOString().slice(0, 10);
}

const lines = v => String(v || '').split(/\s+/).filter(Boolean);

// b2:<key> becomes a temporary private URL; other links are returned unchanged
const playUrl = (env, v, seconds, query) => v.startsWith('b2:') ? presign(env, 'GET', v.slice(3), query, seconds) : v;

async function admin(req, env, [res, id], body) {
  const db = env.DB, m = req.method;
  if (res === 'name' && m === 'POST') return json({ title: await fileName(body.video_url) });
  if (res === 'b2' && m === 'POST') return json(await upload(env, body, new URL(req.url).origin));
  if (res === 'videos') {
    if (m === 'GET') {
      const rows = (await db.prepare('SELECT * FROM videos ORDER BY id DESC').all()).results;
      for (const r of rows) r.play_url = await playUrl(env, lines(r.video_url)[0] || '', 3600);
      return json(rows);
    }
    if (m === 'POST') {
      const r = await db.prepare('INSERT INTO videos (title,video_url,thumbnail_url,subtitle_vtt,created_at) VALUES (?,?,?,?,?)')
        .bind(...videoFields(body), now()).run();
      return json({ id: r.meta.last_row_id }, 201);
    }
    if (m === 'PUT' && id) {
      await db.prepare('UPDATE videos SET title=?,video_url=?,thumbnail_url=?,subtitle_vtt=? WHERE id=?')
        .bind(...videoFields(body), id).run();
      return json({ ok: true });
    }
    if (m === 'DELETE' && id) {
      await db.batch([db.prepare('DELETE FROM links WHERE video_id=?').bind(id),
        db.prepare('DELETE FROM videos WHERE id=?').bind(id)]);
      return json({ ok: true });
    }
  }
  if (res === 'links') {
    if (m === 'GET') return json((await db.prepare(
      `SELECT l.id,l.video_id,v.title,l.token,l.default_speed,l.allowed_speeds,l.allow_download,l.allow_share,
       l.password_hash IS NOT NULL AS has_password,l.expires_at,l.disabled,l.created_at
       FROM links l JOIN videos v ON v.id=l.video_id ORDER BY l.id DESC`).all()).results);
    if (m === 'POST') {
      if (!await db.prepare('SELECT 1 FROM videos WHERE id=?').bind(body.video_id || 0).first()) fail(404, 'video not found');
      const speeds = SPEEDS.filter(s => (body.allowed_speeds || SPEEDS).includes(s));
      const def = body.default_speed ?? 1;
      if (!speeds.includes(def)) fail(400, 'default_speed must be in allowed_speeds');
      const exp = body.expires_at ?? null;
      if (exp !== null && !(Number.isInteger(exp) && exp > now())) fail(400, 'expires_at must be a future unix time');
      const token = random(16), salt = body.password ? random(16) : null;
      const hash = salt ? await hmac(env.SECRET, salt + ':' + body.password) : null;
      await db.prepare(`INSERT INTO links (video_id,token,default_speed,allowed_speeds,allow_download,allow_share,
        password_salt,password_hash,expires_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .bind(body.video_id, token, def, JSON.stringify(speeds), body.allow_download ? 1 : 0,
          body.allow_share ? 1 : 0, salt, hash, exp, now()).run();
      return json({ token, path: '/v/' + token }, 201);
    }
    if (m === 'PATCH' && id) {
      await db.prepare('UPDATE links SET disabled=? WHERE id=?').bind(body.disabled ? 1 : 0, id).run();
      return json({ ok: true });
    }
    if (m === 'DELETE' && id) {
      await db.prepare('DELETE FROM links WHERE id=?').bind(id).run();
      return json({ ok: true });
    }
  }
  fail(404, 'Not found');
}

export async function onRequest({ request: req, env }) {
  try {
    if (!env.DB || !env.SECRET || !env.ADMIN_PASSWORD) fail(500, 'Server not configured');
    const url = new URL(req.url);
    const [area, ...rest] = url.pathname.replace(/^\/api\//, '').split('/');
    let body = {};
    if (req.method !== 'GET') {
      const origin = req.headers.get('origin');
      if (origin && origin !== url.origin) fail(403, 'Bad origin');
      if (+req.headers.get('content-length') > 600000) fail(413, 'Too large');
      body = await req.json().catch(() => ({})) || {};
    }
    const ip = req.headers.get('cf-connecting-ip') || 'local';

    if (area === 'public' && req.method === 'POST') {
      const row = await env.DB.prepare('SELECT l.*,v.title,v.video_url,v.thumbnail_url,v.subtitle_vtt FROM links l JOIN videos v ON v.id=l.video_id WHERE l.token=?')
        .bind(rest[0] || '').first();
      if (!row) fail(404, 'Link not found');
      if (row.disabled || (row.expires_at && row.expires_at <= now())) fail(410, 'Link is no longer available');
      if (row.password_hash) {
        if (!body.password) fail(401, 'Password required');
        await limit(env, `link:${row.id}:${ip}`);
        if (!same(row.password_hash, await hmac(env.SECRET, row.password_salt + ':' + body.password))) fail(401, 'Wrong password');
      }
      const ttl = Math.max(60, Math.min(21600, row.expires_at ? row.expires_at - now() : 21600));
      const sources = await Promise.all(lines(row.video_url).map(async u => ({
        url: await playUrl(env, u, ttl),
        download: row.allow_download && u.startsWith('b2:')
          ? await playUrl(env, u, ttl, { 'response-content-disposition': 'attachment' }) : undefined
      })));
      return json({ title: row.title, video_url: sources[0].url, sources, thumbnail_url: row.thumbnail_url,
        subtitle_vtt: row.subtitle_vtt, default_speed: row.default_speed,
        allowed_speeds: JSON.parse(row.allowed_speeds),
        allow_download: !!row.allow_download, allow_share: !!row.allow_share });
    }
    if (area === 'admin') {
      if (rest[0] === 'login' && req.method === 'POST') {
        await limit(env, 'login:' + ip);
        if (!same(await hmac(env.SECRET, String(body.password)), await hmac(env.SECRET, env.ADMIN_PASSWORD))) fail(401, 'Wrong password');
        const exp = now() + 43200;
        return json({ ok: true }, 200, { 'set-cookie': cookie(exp + '.' + await hmac(env.SECRET, 'session:' + exp + ':' + env.ADMIN_PASSWORD), 43200) });
      }
      if (!await isAdmin(req, env)) fail(401, 'Login required');
      if (rest[0] === 'logout') return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
      return await admin(req, env, rest, body);
    }
    fail(404, 'Not found');
  } catch (e) {
    if (!e.status) console.error(e);
    return json({ error: e.status ? e.message : 'Server error' }, e.status || 500);
  }
}
