# VideoShare

## Architecture
Browser -> Cloudflare Worker (public/ assets + worker.js) -> D1
Video bytes: DeepStorage -> Browser (direct, no proxy)

## Database (schema.sql)
videos 1—N links. attempts = login/password rate limit.

## API (JSON)
| Method | Path | Use |
|---|---|---|
| POST | /api/admin/login {password} | 12h HttpOnly cookie |
| POST | /api/admin/logout | |
| GET, POST | /api/admin/videos | title, video_url, thumbnail_url, subtitle_vtt |
| PUT, DELETE | /api/admin/videos/:id | delete removes its links |
| GET, POST | /api/admin/links | video_id, default_speed, allowed_speeds, allow_download, allow_share, password, expires_at (unix sec) |
| PATCH, DELETE | /api/admin/links/:id | {disabled} |
| POST | /api/public/:token {password?} | viewer config; 401/404/410/429 |

## সীমাবদ্ধতা
- Proxy নেই, তাই Viewer DevTools-এ Video URL দেখতে পারবে; Download button লুকানো download আটকায় না।
- Disable/Expiry নতুন করে link খোলা আটকায়; আগে পাওয়া Video URL আটকায় না।
- DeepStorage-এর Terms (hotlinking) যাচাই করা যায়নি।

## Setup
    npx wrangler d1 create video-share        # id -> wrangler.toml
    npx wrangler d1 execute video-share --local --file=schema.sql
    printf 'ADMIN_PASSWORD=change-me-long\nSECRET=%s\n' "$(openssl rand -hex 32)" > .dev.vars
    npx wrangler dev
Production: নিচের Deploy অংশ দেখুন।

## Deploy (Cloudflare Worker + static assets)
D1 `video-share` বানিয়ে `schema.sql` চালান, `wrangler.toml`-এ Database ID বসান। Git repository import করুন; Build command খালি, Deploy command `npx wrangler deploy`। Secret: `ADMIN_PASSWORD`, `SECRET`।

## Phases
1. Design, schema, backend API (done)
2. Viewer page, player, subtitle, URL test page /test (done)
3. Admin dashboard at /admin (done)
4. Deploy & testing

## Viewer test (অথবা /admin ব্যবহার করুন)
`npx wrangler dev` চালিয়ে:

    B=http://localhost:8787/api/admin
    curl -c c.txt $B/login -H 'content-type: application/json' -d '{"password":"change-me-long"}'
    curl -b c.txt $B/videos -H 'content-type: application/json' -d '{"title":"Test","video_url":"https://YOUR_URL"}'
    curl -b c.txt $B/links -H 'content-type: application/json' -d '{"video_id":1}'

তারপর browser-এ `http://localhost:8787` + পাওয়া `path` খুলুন। URL যাচাই: `/test`
Cookie `Secure`, তাই local curl/browser-এ login cookie না গেলে deploy করা HTTPS সাইটে টেস্ট করুন।
