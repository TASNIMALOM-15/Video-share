const $ = id => document.getElementById(id);
const msg = t => { $('msg').textContent = t; };
let add = new URLSearchParams(location.search).get('add');

async function api(path, method = 'GET', body) {
  const r = await fetch('/api/user/' + path, { method,
    headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || 'HTTP ' + r.status), { status: r.status });
  return d;
}
async function load() {
  try {
    const me = await api('me');
    if (add) { await api('saved', 'POST', { token: add }); add = null; history.replaceState(null, '', '/saved'); msg('Video saved'); }
    const list = await api('saved');
    $('auth').hidden = true; $('app').hidden = false; $('who').textContent = me.name;
    $('list').replaceChildren(...list.map(x => {
      const row = document.createElement('article'), a = document.createElement('a'), del = document.createElement('button');
      if (x.thumbnail_url) { const i = document.createElement('img'); i.src = x.thumbnail_url; i.alt = ''; row.append(i); }
      a.href = '/v/' + x.token; a.textContent = x.title;
      del.textContent = 'Remove';
      del.onclick = async () => { try { await api('saved', 'DELETE', { token: x.token }); await load(); } catch (e) { msg(e.message); } };
      row.append(a, del);
      return row;
    }));
    if (!list.length) $('list').textContent = 'No saved videos yet. Open a video link and tap Save.';
  } catch (e) {
    if (e.status === 401) { $('auth').hidden = false; $('app').hidden = true; if (add) msg('Login to save this video'); }
    else msg(e.message);
  }
}
$('auth').onsubmit = async e => {
  e.preventDefault(); msg('');
  const f = $('auth').elements;
  try {
    await api(e.submitter?.value || 'login', 'POST', { name: $('auth').querySelector('[name=name]').value, password: f.password.value });
    $('auth').reset(); await load();
  } catch (x) { msg(x.message); }
};
$('logout').onclick = async () => { await api('logout', 'POST', {}); msg(''); load(); };
load();
