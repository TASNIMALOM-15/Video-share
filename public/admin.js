const $ = id => document.getElementById(id);
let timer;
const msg = t => { clearTimeout(timer); $('msg').textContent = t; if (t) timer = setTimeout(() => msg(''), 5000); };
const vform = $('vform'), lform = $('lform');
let videos = [], links = [], editing = null;

async function api(path, method = 'GET', body) {
  const r = await fetch('/api/admin/' + path, { method,
    headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login') show(false);
  if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
  return d;
}
const run = fn => async e => {
  e?.preventDefault(); msg('');
  try { await fn(e); } catch (x) { msg(x.message); }
};
function show(inside) { $('app').hidden = !inside; $('login').hidden = inside; }
function el(tag, text) { const n = document.createElement(tag); n.textContent = text; return n; }
function button(text, fn) { const b = el('button', text); b.type = 'button'; b.onclick = run(fn); return b; }
function go(tab) {
  for (const x of document.querySelectorAll('section')) x.hidden = x.dataset.tab !== tab;
  for (const x of document.querySelectorAll('nav button')) x.toggleAttribute('aria-current', x.dataset.go === tab);
  $('search').hidden = tab === 'new';
  scrollTo(0, 0);
}
for (const b of document.querySelectorAll('nav button')) b.onclick = () => {
  if (b.dataset.go === 'new' && !videos.length) return msg('Save a video first');
  go(b.dataset.go);
};
function box(cls, ...kids) { const n = el('div', ''); n.className = cls; n.append(...kids); return n; }
const span = (cls, text) => box(cls, text);
function thumb(x) {
  const n = el(x.thumbnail_url ? 'img' : 'video', '');
  n.className = 'thumb';
  if (x.thumbnail_url) Object.assign(n, { alt: '', loading: 'lazy', src: x.thumbnail_url });
  else Object.assign(n, { muted: true, playsInline: true, preload: 'metadata', src: (x.play_url || x.video_url) + '#t=3' });
  n.onerror = () => n.replaceWith(box('thumb'));
  return n;
}
async function copy(url) { await navigator.clipboard.writeText(url); msg('Copied'); }
const expired = l => l.expires_at && l.expires_at * 1000 <= Date.now();

function videoCard(x) {
  const count = links.filter(l => l.video_id === x.id).length;
  const del = button('Delete', async () => {
    if (!confirm('Delete video and all its links?')) return;
    await api('videos/' + x.id, 'DELETE'); vform.reset(); await refresh();
  });
  del.className = 'del';
  const a = el('article', '');
  a.append(box('row', thumb(x), box('', span('name', x.title),
      span('meta', count + ' links' + (x.subtitle_vtt ? ', subtitle' : '')))),
    box('acts', button('Make link', () => { lform.video_id.value = x.id; go('new'); }),
      button('Edit', () => edit(x)), del));
  return a;
}
function linkCard(l) {
  const url = location.origin + '/v/' + l.token;
  const state = l.disabled ? 'Disabled' : expired(l) ? 'Expired' : 'Active';
  const info = [l.default_speed + 'x', l.has_password ? 'password' : '', l.allow_download ? 'download' : '',
    l.expires_at ? 'until ' + new Date(l.expires_at * 1000).toLocaleString() : ''].filter(Boolean).join(', ');
  const del = button('Delete', async () => { if (confirm('Delete link?')) { await api('links/' + l.id, 'DELETE'); await refresh(); } });
  del.className = 'del';
  const a = el('article', '');
  a.append(span('name', l.title), span('state' + (state === 'Active' ? '' : ' off'), state),
    span('meta', info), span('meta', url),
    box('acts', button('Copy', () => copy(url)),
      button('Open', () => { open(url, '_blank', 'noopener'); }),
      button('Share', () => navigator.share ? navigator.share({ title: l.title, url }).catch(() => {}) : copy(url)),
      button(l.disabled ? 'Enable' : 'Disable', async () => { await api('links/' + l.id, 'PATCH', { disabled: !l.disabled }); await refresh(); }),
      del));
  return a;
}
function render() {
  const q = $('search').value.trim().toLowerCase();
  const match = x => x.title.toLowerCase().includes(q);
  const fill = (id, list, card, empty) => $(id).replaceChildren(...(list.length ? list.map(card) : [span('meta', q ? 'Nothing found' : empty)]));
  fill('videos', videos.filter(match), videoCard, 'No videos yet. Tap "Add video" above.');
  fill('links', links.filter(match), linkCard, 'No links yet. Tap "New link" below.');
  $('stats').textContent = `${videos.length} videos, ${links.length} links, ${links.filter(l => !l.disabled && !expired(l)).length} active`;
}
$('search').oninput = render;
async function refresh() {
  [videos, links] = await Promise.all([api('videos'), api('links')]);
  show(true);
  const chosen = lform.video_id.value;
  lform.video_id.replaceChildren(...videos.map(x => new Option(x.title, x.id)));
  if (videos.some(x => x.id == chosen)) lform.video_id.value = chosen;
  render();
}
function edit(x) {
  vform.reset(); editing = x; $('vhead').textContent = 'Edit video';
  for (const k of ['title', 'video_url', 'thumbnail_url']) vform.elements[k].value = x[k] || '';
  $('vbox').open = true; $('vbox').scrollIntoView();
}
async function subtitle(file) {
  let t = (await file.text()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (file.name.toLowerCase().endsWith('.srt'))
    t = 'WEBVTT\n\n' + t.replace(/(\d\d:\d\d:\d\d),(\d{3})/g, '$1.$2');
  return t;
}
vform.onreset = () => { $('prog').textContent = ''; checkId++; $('check').textContent = ''; editing = null; $('vhead').textContent = 'Add video'; $('vbox').open = false; };
async function autoName() {
  const f = vform.elements, link = f.video_url.value.trim().split(/\s+/)[0];
  if (f.title.value.trim() || !link.startsWith('https://')) return;
  const { title } = await api('name', 'POST', { video_url: link });
  if (!f.title.value.trim() && f.video_url.value.trim().startsWith(link)) f.title.value = title;
}
// Can this phone's browser show the picture? Loads the video muted and looks for decoded frames.
let checkId = 0;
function checkVideo(link) {
  const id = ++checkId, out = $('check');
  if (!/^(https|blob):/.test(link)) { out.textContent = ''; return; }
  const v = el('video', '');
  let timer;
  const done = text => {
    clearTimeout(timer); v.ontimeupdate = v.onerror = v.onloadedmetadata = null;
    v.pause(); v.removeAttribute('src'); v.load();
    if (id === checkId) out.textContent = text;
  };
  const ok = '✅ This video plays in this browser';
  const bad = '❌ Picture will not show in this browser (likely HEVC or unsupported format)';
  out.textContent = 'Checking video...';
  timer = setTimeout(() => done('⚠️ Could not check (slow or broken link). Try Open after making the link.'), 20000);
  v.muted = true; v.playsInline = true;
  v.onerror = () => done('❌ Cannot play: broken link or unsupported format');
  v.onloadedmetadata = () => {
    if (!v.videoWidth) return done(bad);
    v.play().catch(() => done('⚠️ Could not check fully. Try Open after making the link.'));
  };
  v.ontimeupdate = () => {
    if (v.currentTime > 1) done(v.getVideoPlaybackQuality?.().totalVideoFrames === 0 ? bad : ok);
  };
  v.src = link;
}
vform.elements.video_url.onchange = e => { checkVideo(e.target.value.trim().split(/\s+/)[0]); run(autoName)(); };
$('file').onchange = () => {
  const file = $('file').files[0];
  if (file) checkVideo(URL.createObjectURL(file));
};
let uploading = false;
addEventListener('beforeunload', e => { if (uploading) e.preventDefault(); });
async function retry(task) {
  for (let i = 1; ; i++) {
    try { return await task(); }
    catch (e) { if (i === 3) throw e; await new Promise(r => setTimeout(r, 2000 * i)); }
  }
}
$('up').onclick = run(async () => {
  const file = $('file').files[0];
  if (!file) return msg('Choose a video first');
  if (uploading) return;
  uploading = true; $('up').disabled = true;
  let job;
  try {
    job = await api('b2', 'POST', { action: 'start', name: file.name });
    const size = Math.max(10 * 1048576, Math.ceil(file.size / 900)), parts = Math.ceil(file.size / size);
    for (let n = 1; n <= parts; n++) {
      $('prog').textContent = `Uploading ${Math.round((n - 1) / parts * 100)}%`;
      await retry(async () => {
        const { url } = await api('b2', 'POST', { action: 'part', ...job, part: n });
        const r = await fetch(url, { method: 'PUT', body: file.slice((n - 1) * size, n * size) })
          .catch(() => { throw new Error(job.corsOk ? 'Network error' : 'Upload blocked: set CORS Rules on the B2 bucket'); });
        if (!r.ok) throw new Error('B2 upload failed: HTTP ' + r.status);
      });
    }
    const done = await api('b2', 'POST', { action: 'done', ...job, parts });
    const f = vform.elements;
    f.video_url.value = (f.video_url.value.trim() + '\n' + done.video_url).trim();
    if (!f.title.value.trim()) f.title.value = file.name.replace(/\.[^.]+$/, '').replace(/[._]+/g, ' ');
    $('prog').textContent = 'Uploaded. Now tap Save video.';
  } catch (e) {
    $('prog').textContent = 'Failed';
    if (job) api('b2', 'POST', { action: 'abort', ...job }).catch(() => {});
    throw e;
  } finally { uploading = false; $('up').disabled = false; }
});
vform.onsubmit = run(async () => {
  const f = vform.elements, file = f.sub.files[0];
  await autoName();
  const body = { title: f.title.value, video_url: f.video_url.value.trim(), thumbnail_url: f.thumbnail_url.value.trim(),
    subtitle_vtt: file ? await subtitle(file) : f.nosub.checked ? '' : editing?.subtitle_vtt || '' };
  await api(editing ? 'videos/' + editing.id : 'videos', editing ? 'PUT' : 'POST', body);
  vform.reset(); await refresh(); msg('Saved');
});

for (const s of [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]) {
  const label = el('label', ''), box = el('input', '');
  label.className = 'inline'; box.type = 'checkbox'; box.value = s; box.defaultChecked = true;
  label.append(box, ' ' + s + 'x'); $('speeds').append(label);
}
const allowed = () => [...$('speeds').querySelectorAll('input:checked')].map(b => +b.value);
function defaults() {
  const s = lform.default_speed, old = +s.value || 1, list = allowed();
  s.replaceChildren(...list.map(x => new Option(x + 'x', x)));
  s.value = list.includes(old) ? old : list[0];
}
$('speeds').onchange = defaults; defaults();
lform.onsubmit = run(async () => {
  const f = lform.elements;
  const { path } = await api('links', 'POST', {
    video_id: +f.video_id.value, allowed_speeds: allowed(), default_speed: +f.default_speed.value,
    expires_at: f.expires.value ? Math.floor(new Date(f.expires.value) / 1000) : null,
    password: f.password.value, allow_download: f.allow_download.checked, allow_share: f.allow_share.checked });
  lform.reset(); defaults(); await refresh(); go('links');
  try { await copy(location.origin + path); msg('Link created and copied'); }
  catch { msg('Link created'); }
});

$('login').onsubmit = run(async () => {
  await api('login', 'POST', { password: $('login').elements.password.value });
  $('login').reset(); await refresh();
});
$('logout').onclick = run(async () => { await api('logout', 'POST', {}); show(false); });
go('videos');
$('paste').onclick = async () => {
  const box = vform.elements.video_url;
  try {
    const text = (await navigator.clipboard.readText()).trim();
    if (!text) return msg('Clipboard is empty');
    box.value = (box.value.trim() + '\n' + text).trim();
    box.dispatchEvent(new Event('change'));
  } catch { box.focus(); msg('Paste is blocked here. Long-press the box and choose Paste.'); }
};
// opened from the Telegram bot: ?title=...&links=...
const incoming = new URLSearchParams(location.search);
if (incoming.get('links')) {
  $('vbox').open = true;
  vform.elements.video_url.value = incoming.get('links');
  vform.elements.title.value = incoming.get('title') || '';
  checkVideo(incoming.get('links').split(/\s+/)[0]);
  history.replaceState(null, '', location.pathname + location.hash);
}
run(refresh)();
