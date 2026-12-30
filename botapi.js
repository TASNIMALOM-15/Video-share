// The Telegram bot adds a video and gets a share link: POST /api/bot/add (Bearer BOT_KEY)
const enc = new TextEncoder();
const json = (d, status = 200) => new Response(JSON.stringify(d), { status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const digest = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));

export async function bot(req, env) {
  try {
    if (req.method !== 'POST') return json({ error: 'Not found' }, 404);
    if (!env.BOT_KEY || env.BOT_KEY.length < 32) return json({ error: 'BOT_KEY is not set (32+ characters)' }, 500);
    const [a, b] = await Promise.all([digest(req.headers.get('authorization') || ''), digest('Bearer ' + env.BOT_KEY)]);
    if (a.reduce((diff, x, i) => diff | (x ^ b[i]), 0)) return json({ error: 'Wrong BOT_KEY' }, 401);

    const body = await req.json().catch(() => ({})) || {};
    const links = (Array.isArray(body.links) ? body.links : []).map(String)
      .filter(u => /^https:\/\/\S+$/.test(u) && u.length < 500).slice(0, 6);
    if (!links.length) return json({ error: 'No https links' }, 400);
    const db = env.DB, url = links.join('\n'), now = Math.floor(Date.now() / 1000);
    const title = String(body.title || '').trim().slice(0, 150) || 'Video';

    let video = await db.prepare('SELECT id FROM videos WHERE video_url = ?').bind(url).first();
    if (!video) video = await db.prepare('INSERT INTO videos (title, video_url, created_at) VALUES (?, ?, ?) RETURNING id')
      .bind(title, url, now).first();
    let link = await db.prepare('SELECT token FROM links WHERE video_id = ? AND disabled = 0 AND password_hash IS NULL AND expires_at IS NULL ORDER BY id DESC')
      .bind(video.id).first();
    if (!link) {
      link = { token: [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('') };
      await db.prepare('INSERT INTO links (video_id, token, allowed_speeds, allow_share, created_at) VALUES (?, ?, ?, 1, ?)')
        .bind(video.id, link.token, JSON.stringify([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]), now).run();
    }
    return json({ url: `${new URL(req.url).origin}/v/${link.token}`, servers: links.length });
  } catch (e) {
    console.error(e);
    return json({ error: 'Server error' }, 500);
  }
}
