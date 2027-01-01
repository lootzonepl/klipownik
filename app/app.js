// Klipownik: plan and post your own videos to TikTok from your own computer.
// No dependencies. The window is a local page, available only on this computer.
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os'), crypto = require('crypto');
const { spawn } = require('child_process');
const asset = (() => { // files packed into the .exe, or read from disk when started from source
  let sea; try { sea = require('node:sea'); } catch {}
  return n => sea?.isSea() ? Buffer.from(sea.getAsset(n)) : fs.readFileSync(path.join(__dirname, n));
})();
const E = process.env, VERSION = '1.0.1';
const DATA = E.KLIPOWNIK_DATA || path.join(E.APPDATA || path.join(os.homedir(), '.config'), 'Klipownik');
const VIDEOS = E.KLIPOWNIK_VIDEOS || path.join(os.homedir(), 'Videos', 'Klipownik');
const PORT = +(E.KLIPOWNIK_PORT || 47312), BASE = `http://127.0.0.1:${PORT}`, REDIRECT = BASE + '/callback/';
const TEST = E.KLIPOWNIK_TEST_URL, API = TEST || 'https://open.tiktokapis.com', AUTH = (TEST || 'https://www.tiktok.com') + '/v2/auth/authorize/';
const SCOPES = ['user.info.basic', 'video.publish', 'video.upload'];
const TYPES = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' };
const LATE = 12 * 3600e3, MB = 1e6;
fs.mkdirSync(DATA, { recursive: true }); fs.mkdirSync(VIDEOS, { recursive: true });

const at = n => path.join(DATA, n);
const read = (n, d) => { try { return JSON.parse(fs.readFileSync(at(n), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return d; throw e; } };
const write = (n, o) => { fs.writeFileSync(at(n + '.tmp'), JSON.stringify(o, null, 2), { mode: 0o600 }); fs.renameSync(at(n + '.tmp'), at(n)); };
// config.json in the data folder overrides the packed one (own TikTok app, sandbox)
const config = { ...JSON.parse(asset('config.json').toString()), ...read('config.json', {}) };
class Problem extends Error { constructor(code, detail) { super(code + (detail ? ': ' + detail : '')); this.code = code; this.detail = detail || ''; } }
const fail = (code, detail) => { throw new Problem(code, detail); };

// ---------- TikTok ----------
async function broker(what, body) {
  if (!config.broker || !config.clientKey) fail('not_configured');
  const r = await fetch(config.broker + what, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => fail('offline'));
  const j = await r.json().catch(() => ({}));
  if (!r.ok) fail(r.status >= 500 ? 'offline' : 'signin_failed', [j.error, j.error_description].filter(Boolean).join(': '));
  return j;
}
const keep = j => write('account.json', { access: j.access_token, until: Date.now() + (j.expires_in - 300) * 1000, refresh: j.refresh_token, openId: j.open_id });
let refreshing = null;
async function access() {
  const a = read('account.json') || fail('not_connected');
  if (a.until > Date.now()) return a.access;
  // TikTok replaces the refresh token on every use, so only one refresh may run at a time
  refreshing ||= broker('/refresh', { refresh_token: a.refresh }).then(j => { keep(j); return j.access_token; }).finally(() => { refreshing = null; });
  return refreshing;
}
async function tiktok(where, body) {
  const r = await fetch(API + where, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + await access(), 'Content-Type': 'application/json; charset=UTF-8' }, ...(body ? { body: JSON.stringify(body) } : {}) }).catch(e => e instanceof Problem ? Promise.reject(e) : fail('offline'));
  const j = await r.json().catch(() => ({}));
  if (!r.ok || (j.error && j.error.code !== 'ok')) fail(j.error?.code || 'tiktok_' + r.status, j.error?.message);
  return j.data;
}
const creator = () => tiktok('/v2/post/publish/creator_info/query/', null);

let login = null;
function startLogin() {
  if (!config.clientKey || !config.broker) fail('not_configured');
  const verifier = crypto.randomBytes(48).toString('base64url'), state = crypto.randomBytes(20).toString('hex');
  login = { verifier, state, until: Date.now() + 600000 };
  return AUTH + '?' + new URLSearchParams({ client_key: config.clientKey, response_type: 'code', scope: SCOPES.join(','), redirect_uri: REDIRECT, state,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('hex'), code_challenge_method: 'S256' });
}
async function finishLogin(q) {
  const l = login; login = null;
  if (!l || l.until < Date.now() || q.get('state') !== l.state) fail('signin_failed', 'state');
  if (!q.get('code')) fail('signin_cancelled', q.get('error'));
  const j = await broker('/token', { code: q.get('code'), code_verifier: l.verifier, redirect_uri: REDIRECT });
  if (!String(j.scope).split(',').includes('video.publish')) fail('scope_missing');
  const old = read('account.json');
  if (old && old.openId !== j.open_id) cancelAll(); // posts planned for another account must not land here
  keep(j);
}
async function disconnect() {
  const a = read('account.json'); if (!a) return;
  const t = await access().catch(() => null);
  if (t) await broker('/revoke', { token: t }).catch(() => {});
  fs.rmSync(at('account.json'), { force: true }); cancelAll();
}

// ---------- Posts ----------
let posts = read('posts.json', []);
const save = () => write('posts.json', posts);
const cancelAll = () => { for (const p of posts) if (p.status === 'planned') p.status = 'cancelled'; save(); };
const videoPath = n => {
  if (typeof n !== 'string' || path.basename(n) !== n || !TYPES[path.extname(n).toLowerCase()]) fail('bad_file');
  const f = path.join(VIDEOS, n); if (!fs.existsSync(f)) fail('file_missing'); return f;
};
// The same checks run when the user confirms and again right before sending, on fresh data from TikTok
function check(p, c) {
  if (!(p.duration > 0)) fail('bad_file');
  if (p.draft) return; // everything else is chosen in the TikTok app
  if (typeof p.caption !== 'string' || p.caption.length > 2200) fail('bad_caption');
  if (!p.privacy || !c.privacy_level_options.includes(p.privacy)) fail('choose_privacy');
  if (p.disclose && !p.yourBrand && !p.branded) fail('choose_disclosure');
  if (p.disclose && p.branded && p.privacy === 'SELF_ONLY') fail('branded_private');
  if (p.duration > c.max_video_post_duration_sec) fail('too_long', c.max_video_post_duration_sec + ' s');
}
async function addPost(b) {
  const size = fs.statSync(videoPath(b.file)).size; if (!size) fail('bad_file');
  if (b.consent !== true) fail('no_consent');
  const p = { id: crypto.randomUUID(), file: b.file, size, caption: b.caption, privacy: b.privacy, comment: !!b.comment, duet: !!b.duet, stitch: !!b.stitch,
    disclose: !!b.disclose, yourBrand: !!(b.disclose && b.yourBrand), branded: !!(b.disclose && b.branded), ai: !!b.ai, cover: Math.max(0, Math.round(+b.cover || 0)), duration: +b.duration,
    draft: !!b.draft, when: b.when && !b.draft ? Date.parse(b.when) : Date.now(), consentAt: new Date().toISOString(), status: 'planned' };
  if (!Number.isFinite(p.when) || (b.when && p.when < Date.now() - 60000)) fail('bad_time');
  const c = await creator(); check(p, c); p.account = c.creator_nickname;
  posts.push(p); save(); work(); return p;
}
async function send(p) {
  p.status = 'sending'; delete p.error; delete p.detail; save();
  const f = videoPath(p.file), size = fs.statSync(f).size;
  if (size !== p.size) fail('file_changed'); // the user agreed to a different file
  const c = await creator(); check(p, c);
  const chunk = size <= 64 * MB ? size : 32 * MB, count = Math.max(1, Math.floor(size / chunk));
  const d = await tiktok(`/v2/post/publish/${p.draft ? 'inbox/' : ''}video/init/`, {
    ...(p.draft ? {} : { post_info: { title: p.caption, privacy_level: p.privacy, disable_comment: !p.comment || c.comment_disabled, disable_duet: !p.duet || c.duet_disabled, disable_stitch: !p.stitch || c.stitch_disabled,
      video_cover_timestamp_ms: p.cover, brand_organic_toggle: p.yourBrand, brand_content_toggle: p.branded, is_aigc: p.ai } }),
    source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunk, total_chunk_count: count },
  });
  p.publishId = d.publish_id; save();
  for (let i = 0; i < count; i++) {
    const from = i * chunk, to = i === count - 1 ? size - 1 : from + chunk - 1;
    const put = () => fetch(d.upload_url, { method: 'PUT', duplex: 'half', body: fs.createReadStream(f, { start: from, end: to }), headers: { 'Content-Type': TYPES[path.extname(f).toLowerCase()], 'Content-Length': String(to - from + 1), 'Content-Range': `bytes ${from}-${to}/${size}` } }).catch(() => ({ status: 503 }));
    let r = await put();
    for (let n = 0; r.status >= 500 && n < 3; n++) { await new Promise(x => setTimeout(x, TEST ? 10 : 5000)); r = await put(); } // same address, so no duplicate
    if (r.status !== 201 && r.status !== 206) fail('upload_failed', String(r.status));
  }
  p.status = 'processing'; p.sentAt = new Date().toISOString(); save();
}
async function follow(p) {
  const s = await tiktok('/v2/post/publish/status/fetch/', { publish_id: p.publishId });
  if (s.status === 'PUBLISH_COMPLETE') { p.status = 'published'; p.publishedAt = new Date().toISOString(); const id = s.publicaly_available_post_id?.[0]; if (id) p.postId = String(id); save(); }
  else if (p.draft && s.status === 'SEND_TO_USER_INBOX') { p.status = 'inbox'; save(); }
  else if (s.status === 'FAILED') { p.status = 'failed'; p.error = s.fail_reason || 'failed'; p.detail = ''; save(); }
}
let busy = false;
async function work() {
  if (busy) return; busy = true;
  try {
    for (const p of posts) try {
      if (p.status === 'planned' && p.when <= Date.now()) {
        if (Date.now() - p.when > LATE) fail('missed');
        await send(p);
      } else if (p.status === 'processing') await follow(p);
    } catch (e) {
      if (p.status === 'processing') continue; // the video is already at TikTok, so a failed check changes nothing
      // no connection: a planned post waits
      if (e.code === 'offline' && !p.publishId) { p.status = 'planned'; save(); continue; }
      p.status = 'failed'; p.error = e.code && e instanceof Problem ? e.code : 'internal'; p.detail = e.detail || (e instanceof Problem ? '' : e.message); save();
    }
  } finally { busy = false; }
}
for (const p of posts) if (p.status === 'sending') { p.status = 'failed'; p.error = 'interrupted'; } // closed in the middle of sending

// ---------- Start with Windows ----------
const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const reg = args => new Promise(ok => { if (process.platform !== 'win32') return ok(false); spawn('reg', args, { stdio: 'ignore', windowsHide: true }).on('error', () => ok(false)).on('close', c => ok(c === 0)); });
const autostart = on => on ? reg(['add', RUN, '/v', 'Klipownik', '/d', `"${process.execPath}"${__filename.endsWith('app.js') && !process.execPath.toLowerCase().includes('klipownik') ? ` "${__filename}"` : ''} --background`, '/f']) : reg(['delete', RUN, '/v', 'Klipownik', '/f']);

// ---------- Local page ----------
const KEY = crypto.randomBytes(24).toString('hex');
const body = q => new Promise((ok, no) => { let s = ''; q.setEncoding('utf8').on('data', d => { s += d; if (s.length > 1e5) { no(new Problem('too_large')); q.destroy(); } }).on('end', () => { try { ok(JSON.parse(s || '{}')); } catch { no(new Problem('bad_json')); } }).on('error', no); });
const listVideos = () => fs.readdirSync(VIDEOS).filter(n => TYPES[path.extname(n).toLowerCase()]).map(n => { const s = fs.statSync(path.join(VIDEOS, n)); return { name: n, size: s.size, time: s.mtimeMs }; }).sort((a, b) => b.time - a.time);
const routes = {
  'GET /api/state': async () => ({ connected: !!read('account.json'), configured: !!(config.clientKey && config.broker), site: config.site, folder: VIDEOS, version: VERSION, windows: process.platform === 'win32', autostart: await reg(['query', RUN, '/v', 'Klipownik']), videos: listVideos(), posts: posts.slice(-100).reverse() }),
  'GET /api/creator': creator,
  'POST /api/login': async () => ({ url: startLogin() }),
  'POST /api/disconnect': disconnect,
  'POST /api/posts': async q => addPost(await body(q)),
  'POST /api/cancel': async q => { const { id } = await body(q), p = posts.find(x => x.id === id); if (p?.status !== 'planned') fail('too_late'); p.status = 'cancelled'; save(); },
  'POST /api/retry': async q => { const { id } = await body(q), p = posts.find(x => x.id === id); if (p?.status !== 'failed') fail('too_late'); delete p.publishId; p.status = 'planned'; p.when = Date.now(); save(); work(); },
  'POST /api/autostart': async q => { await autostart((await body(q)).on === true); },
  'PUT /api/video': async (q, u) => {
    let n = path.basename(u.searchParams.get('name') || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    const ext = path.extname(n); if (!TYPES[ext.toLowerCase()]) fail('bad_file');
    for (let i = 2, b = n.slice(0, -ext.length); fs.existsSync(path.join(VIDEOS, n)); i++) n = `${b} (${i})${ext}`;
    const t = path.join(VIDEOS, n + '.part');
    try { await require('stream/promises').pipeline(q, fs.createWriteStream(t)); fs.renameSync(t, path.join(VIDEOS, n)); } catch (e) { fs.rmSync(t, { force: true }); throw e; }
    return { name: n };
  },
};
function sendVideo(q, r, u) {
  const f = videoPath(u.searchParams.get('name')), size = fs.statSync(f).size, m = /^bytes=(\d+)-(\d*)$/.exec(q.headers.range || '');
  const from = m ? +m[1] : 0, to = m && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  if (from > to) { r.writeHead(416); return r.end(); }
  r.writeHead(m ? 206 : 200, { 'Content-Type': TYPES[path.extname(f).toLowerCase()], 'Accept-Ranges': 'bytes', 'Content-Length': to - from + 1, ...(m ? { 'Content-Range': `bytes ${from}-${to}/${size}` } : {}) });
  const s = fs.createReadStream(f, { start: from, end: to }); s.on('error', () => r.destroy()); r.on('close', () => s.destroy()); s.pipe(r);
}
const server = http.createServer(async (q, r) => {
  const json = (k, o) => { r.writeHead(k, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); r.end(JSON.stringify(o ?? { ok: true })); };
  try {
    if (q.headers.host !== `127.0.0.1:${PORT}`) { r.writeHead(403); return r.end(); } // other websites must not reach this page
    const u = new URL(q.url, BASE);
    if (u.pathname === '/callback/') {
      const e = await finishLogin(u.searchParams).then(() => null, e => ({ error: e.code || 'signin_failed', detail: String(e.detail || '').slice(0, 300) }));
      r.writeHead(302, { Location: '/' + (e ? '?' + new URLSearchParams(e) : '') }); return r.end();
    }
    if (u.pathname === '/') {
      r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
      return r.end(asset('ui.html').toString().replace('{{KEY}}', KEY));
    }
    if (u.pathname === '/video' && u.searchParams.get('key') === KEY) return sendVideo(q, r, u);
    const h = routes[q.method + ' ' + u.pathname]; if (!h) { r.writeHead(404); return r.end(); }
    if (q.headers['x-klipownik'] !== KEY) return json(403, { error: 'reload' });
    json(200, await h(q, u));
  } catch (e) { if (r.headersSent) return r.destroy(); json(e instanceof Problem ? 400 : 500, { error: e instanceof Problem ? e.code : 'internal', detail: e.detail || (e instanceof Problem ? '' : e.message) }); }
});
const openPage = () => { if (TEST || process.argv.includes('--background')) return; const [c, a] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', BASE]] : process.platform === 'darwin' ? ['open', [BASE]] : ['xdg-open', [BASE]]; spawn(c, a, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); };
server.on('error', e => { if (e.code === 'EADDRINUSE') { openPage(); setTimeout(() => process.exit(0), 500); } else { console.error(e.message); process.exit(1); } });
server.listen(PORT, '127.0.0.1', () => { console.log(`Klipownik ${VERSION}\n${BASE}\n\nKeep this window open: planned posts are sent while Klipownik is running.\nNie zamykaj tego okna: zaplanowane filmy wychodzą, gdy Klipownik działa.`); save(); openPage(); work(); setInterval(work, TEST ? 100 : 20000); });
