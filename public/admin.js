const $ = id => document.getElementById(id);
const msg = t => { $('msg').textContent = t; if (t) $('msg').scrollIntoView({ block: 'nearest' }); };
const vform = $('vform'), lform = $('lform');
let videos = [], editing = null;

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
function card(text, ...buttons) { const a = el('article', ''); a.append(el('div', text), ...buttons); return a; }

async function refresh() {
  const [v, links] = await Promise.all([api('videos'), api('links')]);
  videos = v; show(true);
  lform.video_id.replaceChildren(...v.map(x => new Option(x.title, x.id)));
  $('videos').replaceChildren(...v.map(x => card(x.title + (x.subtitle_vtt ? ' (subtitle)' : ''),
    button('Edit', () => edit(x)),
    button('Delete', async () => {
      if (!confirm('Delete video and all its links?')) return;
      await api('videos/' + x.id, 'DELETE'); vform.reset(); await refresh();
    }))));
  $('links').replaceChildren(...links.map(l => {
    const url = location.origin + '/v/' + l.token;
    const state = l.disabled ? 'Disabled' : l.expires_at && l.expires_at * 1000 <= Date.now() ? 'Expired' : 'Active';
    const info = [l.title, state, l.default_speed + 'x', l.has_password ? 'password' : '',
      l.expires_at ? 'until ' + new Date(l.expires_at * 1000).toLocaleString() : ''].filter(Boolean).join(' · ');
    return card(info + '\n' + url,
      button('Copy', async () => { await navigator.clipboard.writeText(url); msg('Copied'); }),
      button(l.disabled ? 'Enable' : 'Disable', async () => { await api('links/' + l.id, 'PATCH', { disabled: !l.disabled }); await refresh(); }),
      button('Delete', async () => { if (confirm('Delete link?')) { await api('links/' + l.id, 'DELETE'); await refresh(); } }));
  }));
  for (const d of $('links').querySelectorAll('article > div')) d.style.whiteSpace = 'pre-line';
}
function edit(x) {
  vform.reset(); editing = x; $('vhead').textContent = 'Edit video';
  for (const k of ['title', 'video_url', 'thumbnail_url']) vform.elements[k].value = x[k] || '';
  vform.scrollIntoView();
}
async function subtitle(file) {
  let t = (await file.text()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (file.name.toLowerCase().endsWith('.srt'))
    t = 'WEBVTT\n\n' + t.replace(/(\d\d:\d\d:\d\d),(\d{3})/g, '$1.$2');
  return t;
}
vform.onreset = () => { editing = null; $('vhead').textContent = 'Add video'; };
vform.onsubmit = run(async () => {
  const f = vform.elements, file = f.sub.files[0];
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
  lform.reset(); defaults(); await refresh();
  msg('Link: ' + location.origin + path);
});

$('login').onsubmit = run(async () => {
  await api('login', 'POST', { password: $('login').elements.password.value });
  $('login').reset(); await refresh();
});
$('logout').onclick = run(async () => { await api('logout', 'POST', {}); show(false); });
run(refresh)();
