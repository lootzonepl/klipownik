// node test/test.js : the whole path on a pretend TikTok
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), http = require('http'), { spawn } = require('child_process');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'klipownik-')), DATA = path.join(root, 'd'), VID = path.join(root, 'v'), PORT = 47399, B = 'http://127.0.0.1:' + PORT;
const exe = process.argv[2], wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const tt = await require('./fake-tiktok.js')(), s = tt.state; fs.mkdirSync(DATA); fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({ clientKey: 'key', broker: tt.url + '/broker' }));
  let app, key, out = '';
  const start = async () => { app = spawn(exe || process.execPath, exe ? [] : [path.join(__dirname, '..', 'app', 'app.js')], { env: { ...process.env, KLIPOWNIK_TEST_URL: tt.url, KLIPOWNIK_DATA: DATA, KLIPOWNIK_VIDEOS: VID, KLIPOWNIK_PORT: PORT } }); for (const x of [app.stdout, app.stderr]) x.on('data', d => out += d); for (let i = 0; ; i++) { try { key = /KEY='(\w+)'/.exec(await (await fetch(B)).text())[1]; break; } catch (e) { if (i > 100) throw new Error(out); await wait(100); } } };
  const stop = () => new Promise(r => { app.on('close', r); app.kill(); });
  const api = async (m, p, b, k = key) => { const r = await fetch(B + p, { method: m, headers: { 'X-Klipownik': k }, body: Buffer.isBuffer(b) ? b : b && JSON.stringify(b) }); return { s: r.status, ...await r.json() }; };
  const until = async f => { for (let i = 0; i < 100; i++) { const st = await api('GET', '/api/state'); if (f(st.posts)) return st.posts; await wait(50); } throw new Error('timeout ' + JSON.stringify((await api('GET', '/api/state')).posts)); };
  await start();
  // protection: no key, wrong host
  assert.equal((await api('GET', '/api/state', null, 'x')).s, 403);
  assert.equal(await new Promise(r => http.get({ agent: false, port: PORT, host: '127.0.0.1', headers: { host: 'evil.example' } }, x => x.resume().on('end', () => r(x.statusCode)))), 403);
  assert.equal((await api('GET', '/api/creator')).error, 'not_connected');
  // forged callback, then a real sign-in
  await fetch(B + '/callback/?code=x&state=bad'); assert(!(await api('GET', '/api/state')).connected);
  await fetch((await api('POST', '/api/login')).url); assert((await api('GET', '/api/state')).connected); assert.equal(s.auth.scope, 'user.info.basic,video.publish,video.upload');
  // file, every rule of the posting screen
  const film = require('crypto').randomBytes(70e6); let r = await api('PUT', '/api/video?name=' + encodeURIComponent('../zażółć.mp4'), film); assert.equal(r.name, 'zażółć.mp4');
  assert.equal((await api('PUT', '/api/video?name=a.exe', Buffer.from('x'))).error, 'bad_file');
  const ok = { file: 'zażółć.mp4', caption: 'Cześć #test', privacy: 'PUBLIC_TO_EVERYONE', comment: true, stitch: true, duration: 40, consent: true }, no = async (x, e) => assert.equal((await api('POST', '/api/posts', { ...ok, ...x })).error, e);
  await no({ consent: false }, 'no_consent'); await no({ privacy: '' }, 'choose_privacy'); await no({ privacy: 'FOLLOWER_OF_CREATOR' }, 'choose_privacy'); await no({ disclose: true }, 'choose_disclosure');
  await no({ disclose: true, branded: true, privacy: 'SELF_ONLY' }, 'branded_private'); await no({ duration: 601 }, 'too_long'); await no({ duration: 0 }, 'bad_file'); await no({ when: '2020-01-01T00:00:00Z' }, 'bad_time'); await no({ file: '../d/account.json' }, 'bad_file');
  s.blocked = 'spam_risk_too_many_posts'; await no({}, 'spam_risk_too_many_posts'); s.blocked = ''; assert.equal(s.inits.length, 0);
  // now, in two parts, with one broken transfer
  s.flaky = 1; r = await api('POST', '/api/posts', { ...ok, disclose: true, yourBrand: true, ai: true }); assert.equal(r.s, 200, r.error);
  await until(p => p[0].status === 'published'); const i = s.inits[0];
  assert.deepEqual(i.post_info, { title: 'Cześć #test', privacy_level: 'PUBLIC_TO_EVERYONE', disable_comment: false, disable_duet: true, disable_stitch: true, video_cover_timestamp_ms: 0, brand_organic_toggle: true, brand_content_toggle: false, is_aigc: true });
  assert.equal(i.source_info.total_chunk_count, 2); assert(Buffer.concat(s.uploads.p1).equals(film));
  // planned: nothing leaves before the time, survives a restart, token refreshed exactly once
  r = await api('POST', '/api/posts', { ...ok, when: new Date(Date.now() + 3000).toISOString() }); await wait(300); assert.equal(s.inits.length, 1);
  await stop(); const a = JSON.parse(fs.readFileSync(path.join(DATA, 'account.json'))); a.until = 0; fs.writeFileSync(path.join(DATA, 'account.json'), JSON.stringify(a)); await start(); await until(p => p[0].status === 'published'); assert.equal(s.inits.length, 2); assert.equal(s.refreshes, 1);
  // cancelled and changed files do not go out; refused by TikTok is shown, retry works
  r = await api('POST', '/api/posts', { ...ok, when: new Date(Date.now() + 1500).toISOString() }); await api('POST', '/api/cancel', { id: r.id });
  r = await api('POST', '/api/posts', { ...ok, when: new Date(Date.now() + 1500).toISOString() }); fs.appendFileSync(path.join(VID, ok.file), 'x'); await until(p => p[0].error === 'file_changed'); assert.equal(s.inits.length, 2);
  s.status = 'FAILED'; r = await api('POST', '/api/posts', ok); await until(p => p[0].error === 'frame_rate_check_failed'); s.status = 'PUBLISH_COMPLETE'; await api('POST', '/api/retry', { id: r.id }); await until(p => p[0].status === 'published'); assert.equal(s.inits.length, 4);
  // draft: only the video goes, no settings
  await api('POST', '/api/posts', { draft: true, file: ok.file, duration: 40, consent: true }); await until(p => p[0].status === 'inbox'); assert.equal(s.drafts, 1); assert.equal(s.inits.length, 4); await no({ draft: true, consent: false }, 'no_consent');
  // disconnect removes access and cancels plans
  await api('POST', '/api/posts', { ...ok, when: new Date(Date.now() + 60000).toISOString() }); await api('POST', '/api/disconnect'); const z = await api('GET', '/api/state'); assert(!z.connected && z.posts[0].status === 'cancelled' && s.revoked === 1); assert(!fs.existsSync(path.join(DATA, 'account.json')));
  // without permission to post the account is not connected
  s.scope = 'user.info.basic'; await fetch((await api('POST', '/api/login')).url); assert(!(await api('GET', '/api/state')).connected);
  assert(!out.includes('SECRET')); await stop(); tt.close(); fs.rmSync(root, { recursive: true }); console.log('All tests passed');
})().catch(e => { console.error(e); process.exit(1); });
