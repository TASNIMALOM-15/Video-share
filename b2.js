// Backblaze B2 (S3-compatible API): SigV4 presigned URLs and multipart upload
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const uri = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
async function mac(key, msg) {
  const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? enc.encode(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, enc.encode(msg));
}

export async function sign({ method, host, path, query = {}, keyId, secret, region, expires, date = new Date() }) {
  const stamp = date.toISOString().replace(/[-:]|\.\d{3}/g, ''), day = stamp.slice(0, 8);
  const scope = `${day}/${region}/s3/aws4_request`;
  const q = { ...query, 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${keyId}/${scope}`,
    'X-Amz-Date': stamp, 'X-Amz-Expires': String(expires), 'X-Amz-SignedHeaders': 'host' };
  const qs = Object.keys(q).sort().map(k => uri(k) + '=' + uri(q[k])).join('&');
  const request = [method, path, qs, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const text = ['AWS4-HMAC-SHA256', stamp, scope, hex(await crypto.subtle.digest('SHA-256', enc.encode(request)))].join('\n');
  let key = 'AWS4' + secret;
  for (const part of [day, region, 's3', 'aws4_request']) key = await mac(key, part);
  return `https://${host}${path}?${qs}&X-Amz-Signature=${hex(await mac(key, text))}`;
}

export function presign(env, method, key, query = {}, expires = 3600) {
  const need = ['B2_ENDPOINT', 'B2_REGION', 'B2_BUCKET', 'B2_ACCESS_KEY_ID', 'B2_SECRET_ACCESS_KEY'].filter(n => !env[n]);
  if (need.length) fail(500, 'Missing: ' + need.join(', '));
  const host = env.B2_ENDPOINT.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const path = '/' + env.B2_BUCKET.trim() + (key ? '/' + key.split('/').map(uri).join('/') : '');
  return sign({ method, host, path, query, expires, region: env.B2_REGION.trim(),
    keyId: env.B2_ACCESS_KEY_ID.trim(), secret: env.B2_SECRET_ACCESS_KEY.trim() });
}

async function call(env, method, key, query, init = {}) {
  const r = await fetch(await presign(env, method, key, query), { method, ...init });
  const text = await r.text();
  if (!r.ok || text.includes('<Error>')) fail(502, 'B2: ' + (text.match(/<Message>([^<]*)/)?.[1] || 'HTTP ' + r.status));
  return text;
}

// Lets this site upload from the browser. Needs a key allowed to change bucket settings.
async function cors(env, origin) {
  const xml = `<CORSConfiguration><CORSRule><AllowedOrigin>${origin}</AllowedOrigin><AllowedMethod>PUT</AllowedMethod><AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod><AllowedHeader>*</AllowedHeader><ExposeHeader>ETag</ExposeHeader><MaxAgeSeconds>3600</MaxAgeSeconds></CORSRule></CORSConfiguration>`;
  try {
    const md5 = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('MD5', enc.encode(xml)))));
    await call(env, 'PUT', '', { cors: '' }, { body: xml, headers: { 'content-md5': md5 } });
    return true;
  } catch (e) { console.error(e); return false; }
}

const TYPES = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', mov: 'video/quicktime' };

export async function upload(env, body, origin) {
  const { action, key, uploadId } = body;
  if (action === 'start') {
    const name = String(body.name || 'video.mp4').replace(/[^\p{L}\p{M}\p{N}._-]+/gu, '_').slice(-120);
    const type = TYPES[name.split('.').pop().toLowerCase()];
    if (!type) fail(400, 'Only mp4, m4v, webm, mkv or mov');
    const id = hex(crypto.getRandomValues(new Uint8Array(8))), newKey = `videos/${id}/${name}`;
    const corsOk = await cors(env, origin);
    const xml = await call(env, 'POST', newKey, { uploads: '' }, { headers: { 'content-type': type } });
    return { key: newKey, uploadId: xml.match(/<UploadId>([^<]+)/)[1], corsOk };
  }
  if (!String(key).startsWith('videos/') || !uploadId) fail(400, 'Bad upload');
  if (action === 'part') return { url: await presign(env, 'PUT', key, { partNumber: String(body.part), uploadId }) };
  if (action === 'abort') { await call(env, 'DELETE', key, { uploadId }); return { ok: true }; }
  if (action === 'done') {
    const list = await call(env, 'GET', key, { uploadId });
    const parts = [...list.matchAll(/<Part>([\s\S]*?)<\/Part>/g)].map(([, p]) =>
      `<Part><PartNumber>${p.match(/<PartNumber>(\d+)/)[1]}</PartNumber><ETag>${p.match(/<ETag>([^<]+)/)[1]}</ETag></Part>`);
    if (parts.length !== body.parts) fail(400, 'Upload incomplete');
    await call(env, 'POST', key, { uploadId }, { body: `<CompleteMultipartUpload>${parts.join('')}</CompleteMultipartUpload>` });
    return { video_url: 'b2:' + key };
  }
  fail(400, 'Unknown action');
}
