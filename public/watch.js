const $ = id => document.getElementById(id);
const token = location.pathname.split('/')[2] || '';
const msg = t => { $('msg').textContent = t; $('msg').hidden = !t; };

async function load(password) {
  msg('Loading…');
  try {
    const r = await fetch('/api/public/' + encodeURIComponent(token), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
    const d = await r.json();
    if (r.status === 401) { $('lock').hidden = false; msg(password ? d.error : ''); return; }
    if (!r.ok) return msg(d.error);
    $('lock').hidden = true;
    play(d);
  } catch { msg('Network error. Reload the page.'); }
}

function play(d) {
  const v = $('video');
  document.title = $('title').textContent = d.title;
  if (d.thumbnail_url) v.poster = d.thumbnail_url;
  if (d.subtitle_vtt) {
    const t = document.createElement('track');
    Object.assign(t, { kind: 'subtitles', label: 'Subtitles', default: true,
      src: URL.createObjectURL(new Blob([d.subtitle_vtt], { type: 'text/vtt' })) });
    v.append(t);
  }
  v.addEventListener('error', () => msg('This video cannot be played (link expired or unsupported format).'));
  v.addEventListener('loadedmetadata', () => { msg(''); v.playbackRate = d.default_speed; });
  v.addEventListener('ratechange', () => {
    if (!d.allowed_speeds.includes(v.playbackRate)) v.playbackRate = d.default_speed;
  });
  v.defaultPlaybackRate = d.default_speed;
  v.src = d.video_url;
  $('view').hidden = false;
  if (window.Plyr) new Plyr(v, {
    iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/plyr/3.7.8/plyr.svg',
    storage: { enabled: false },
    controls: ['play-large', 'play', 'progress', 'current-time', 'duration', 'mute', 'volume',
      'captions', 'settings', 'pip', 'fullscreen'],
    speed: { selected: d.default_speed, options: d.allowed_speeds },
    captions: { active: true, update: true }
  });
  if (d.allow_download) Object.assign($('dl'), { href: d.video_url, hidden: false });
  else v.setAttribute('controlslist', 'nodownload');
  $('share').hidden = !d.allow_share;
  $('share').onclick = async () => {
    try {
      if (navigator.share) await navigator.share({ title: d.title, url: location.href });
      else { await navigator.clipboard.writeText(location.href); $('share').textContent = 'Copied'; }
    } catch {}
  };
}

$('lock').onsubmit = e => { e.preventDefault(); load($('pw').value); };
load();
