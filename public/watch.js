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

const clock = t => {
  t = Math.floor(t) || 0;
  const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, x = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};

function controls(v, d) {
  const box = $('box'), seek = $('seek'), speed = $('speed');
  let timer, last = 0;
  const wake = () => {
    box.classList.remove('idle'); clearTimeout(timer);
    timer = setTimeout(() => { if (!v.paused) box.classList.add('idle'); }, 3000);
  };
  const toggle = () => v.paused ? v.play().catch(() => {}) : v.pause();
  const skip = s => { v.currentTime = Math.max(0, v.currentTime + s); wake(); };
  $('pp').onclick = toggle;
  $('back').onclick = () => skip(-10);
  $('fwd').onclick = () => skip(10);
  v.onplay = v.onpause = () => { $('pp').textContent = v.paused ? '▶' : '❚❚'; wake(); };
  v.ontimeupdate = () => { $('time').textContent = clock(v.currentTime); seek.value = v.currentTime / v.duration * 1000 || 0; };
  v.ondurationchange = () => { $('dur').textContent = clock(v.duration); };
  seek.oninput = () => { if (v.duration) v.currentTime = seek.value / 1000 * v.duration; wake(); };
  speed.replaceChildren(...d.allowed_speeds.map(x => new Option(x + 'x', x)));
  speed.value = d.default_speed;
  speed.onchange = () => { v.playbackRate = +speed.value; wake(); };
  $('fit').onclick = () => { v.style.objectFit = v.style.objectFit === 'cover' ? 'contain' : 'cover'; wake(); };
  $('full').onclick = async () => {
    try {
      if (document.fullscreenElement) return await document.exitFullscreen();
      if (!box.requestFullscreen) return v.webkitEnterFullscreen?.();
      await box.requestFullscreen();
      if (v.videoWidth > v.videoHeight) await screen.orientation.lock('landscape');
    } catch {}
  };
  // single tap shows/hides controls, double tap on a side seeks 10s
  $('ui').onclick = e => {
    if (e.target.closest('button,select,input')) return wake();
    const r = box.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, t = Date.now();
    if (t - last < 300 && (x < .4 || x > .6)) skip(x < .5 ? -10 : 10);
    else if (box.classList.contains('idle') || v.paused) wake();
    else box.classList.add('idle');
    last = t;
  };
}

const unsupported = 'This phone browser cannot show this video format (for example H.265/HEVC or 10-bit).';

function play(d) {
  const v = $('video');
  document.title = $('title').textContent = d.title;
  if (d.thumbnail_url) v.poster = d.thumbnail_url;
  if (d.subtitle_vtt) {
    const t = document.createElement('track');
    Object.assign(t, { kind: 'subtitles', label: 'Subtitles', default: true,
      src: URL.createObjectURL(new Blob([d.subtitle_vtt], { type: 'text/vtt' })) });
    v.append(t);
    $('cc').hidden = false;
    $('cc').onclick = () => {
      const x = v.textTracks[0], on = x.mode === 'showing';
      x.mode = on ? 'hidden' : 'showing'; $('cc').style.opacity = on ? .5 : 1;
    };
  }
  controls(v, d);
  v.addEventListener('error', () => msg('Cannot play: the link expired or the format is not supported.'));
  v.addEventListener('loadedmetadata', () => { msg(v.videoWidth ? '' : unsupported); v.playbackRate = d.default_speed; });
  v.addEventListener('timeupdate', () => {
    if (v.currentTime > 3 && v.getVideoPlaybackQuality?.().totalVideoFrames === 0) msg(unsupported);
  });
  v.defaultPlaybackRate = d.default_speed;
  const list = d.sources || [{ url: d.video_url }];
  const buttons = list.map((x, i) => {
    const b = document.createElement('button');
    b.textContent = 'Server ' + (i + 1);
    b.onclick = () => use(i);
    return b;
  });
  $('servers').replaceChildren(...buttons);
  let resume = 0, resumePlay = false;
  v.addEventListener('loadedmetadata', () => {
    if (resume) v.currentTime = resume;
    if (resumePlay) v.play().catch(() => {});
    v.playbackRate = +$('speed').value;
    resume = 0; resumePlay = false;
  });
  function use(i) {
    const { url, download } = list[i];
    // keep the position when switching servers
    if (v.src) { resume = v.currentTime || resume; resumePlay = resumePlay || !v.paused; msg(''); }
    buttons.forEach((b, n) => { b.style.background = n === i ? '#ffb547' : ''; b.style.color = n === i ? '#111' : ''; });
    v.src = url + (d.thumbnail_url || url.includes('#') ? '' : '#t=0.1');
    if (d.allow_download && /Android/i.test(navigator.userAgent)) {
      const u = new URL(url);
      Object.assign($('app'), { hidden: false,
        href: `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;action=android.intent.action.VIEW;type=video/*;end` });
    }
    if (d.allow_download) Object.assign($('dl'), { href: download || url, hidden: false });
  }
  use(0);
  $('view').hidden = false;
  $('share').hidden = !d.allow_share;
  $('share').onclick = async () => {
    try {
      if (navigator.share) await navigator.share({ title: d.title, url: location.href });
      else { await navigator.clipboard.writeText(location.href); $('share').textContent = 'Copied'; }
    } catch {}
  };
}

$('save').onclick = async () => {
  try {
    const r = await fetch('/api/user/saved', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
    if (r.status === 401) location.href = '/saved?add=' + encodeURIComponent(token);
    else $('save').textContent = r.ok ? 'Saved' : 'Try again';
  } catch { $('save').textContent = 'Try again'; }
};

$('lock').onsubmit = e => { e.preventDefault(); load($('pw').value); };
load();
