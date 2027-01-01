// A pretend TikTok plus the real sign-in server code, for tests and for trying the window without an account.
const http = require('http'), crypto = require('crypto'), { pathToFileURL } = require('url'), path = require('path');
module.exports = async (port = 0) => {
  const worker = (await import(pathToFileURL(path.join(__dirname, '..', 'server', 'worker.js')))).default;
  const s = { inits: [], uploads: {}, challenge: null, n: 0, options: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'], stitchOff: true, blocked: '', flaky: 0, expires: 86400, revoked: 0, status: 'PUBLISH_COMPLETE', scope: 'user.info.basic,video.publish,video.upload', drafts: 0, refreshes: 0 };
  let base;
  const srv = http.createServer(async (q, r) => {
    const cz = []; for await (const c of q) cz.push(c); const b = Buffer.concat(cz), u = new URL(q.url, base), J = (o, k = 200) => { r.writeHead(k, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
    const ok = data => J({ data, error: { code: 'ok' } }), bad = (code, k = 403) => J({ data: {}, error: { code, message: code } }, k);
    if (u.pathname.startsWith('/broker/')) { const x = await worker.fetch(new Request(base + u.pathname.slice(7), { method: q.method, body: b.length ? b : undefined }), { CLIENT_KEY: 'key', CLIENT_SECRET: 'SECRET', TIKTOK_TEST: base + '/v2/oauth/' }); r.writeHead(x.status); return r.end(await x.text()); }
    if (u.pathname === '/v2/auth/authorize/') { s.challenge = u.searchParams.get('code_challenge'); s.auth = Object.fromEntries(u.searchParams); r.writeHead(302, { Location: u.searchParams.get('redirect_uri') + '?code=CODE&scopes=' + s.scope + '&state=' + u.searchParams.get('state') }); return r.end(); }
    if (u.pathname === '/v2/oauth/token/') { const d = Object.fromEntries(new URLSearchParams(b.toString())); if (q.headers['content-type'] !== 'application/x-www-form-urlencoded') return J({ error: 'invalid_request' }, 400); if (d.client_secret !== 'SECRET') return J({ error: 'invalid_client' }, 401);
      if (d.grant_type === 'authorization_code' ? crypto.createHash('sha256').update(d.code_verifier).digest('hex') !== s.challenge : d.refresh_token !== 'R' + s.n) return J({ error: 'invalid_grant' }, 400);
      if (d.grant_type === 'refresh_token') s.refreshes++; s.n++; return J({ access_token: 'A' + s.n, expires_in: s.expires, refresh_token: 'R' + s.n, refresh_expires_in: 31536000, open_id: 'me', scope: s.scope, token_type: 'Bearer' }); }
    if (u.pathname === '/v2/oauth/revoke/') { s.revoked++; return J({}); }
    if (u.pathname === '/avatar') { r.writeHead(200, { 'Content-Type': 'image/svg+xml' }); return r.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#4a7"/></svg>'); }
    if (u.pathname === '/up') { const id = u.searchParams.get('id'); if (s.flaky-- > 0) { r.writeHead(503); return r.end(); } const m = /bytes (\d+)-(\d+)\/(\d+)/.exec(q.headers['content-range']); (s.uploads[id] ||= []).push(b); r.writeHead(+m[2] + 1 === +m[3] ? 201 : 206); return r.end(); }
    if (q.headers.authorization !== 'Bearer A' + s.n) return bad('access_token_invalid', 401);
    if (u.pathname === '/v2/post/publish/creator_info/query/') return s.blocked ? bad(s.blocked, 200) : ok({ creator_avatar_url: base + '/avatar', creator_username: 'demo_creator', creator_nickname: 'Demo Creator', privacy_level_options: s.options, comment_disabled: false, duet_disabled: false, stitch_disabled: s.stitchOff, max_video_post_duration_sec: 600 });
    if (u.pathname === '/v2/post/publish/video/init/') { const d = JSON.parse(b), id = 'p' + (s.inits.length + 1); s.inits.push(d); return ok({ publish_id: id, upload_url: base + '/up?id=' + id }); }
    if (u.pathname === '/v2/post/publish/inbox/video/init/') { const d = JSON.parse(b); if (d.post_info) return bad('invalid_param', 400); s.drafts++; return ok({ publish_id: 'd' + s.drafts, upload_url: base + '/up?id=d' + s.drafts }); }
    if (u.pathname === '/v2/post/publish/status/fetch/' && JSON.parse(b).publish_id[0] === 'd') return ok({ status: 'SEND_TO_USER_INBOX' });
    if (u.pathname === '/v2/post/publish/status/fetch/') return ok(s.status === 'FAILED' ? { status: 'FAILED', fail_reason: 'frame_rate_check_failed' } : { status: s.status, publicaly_available_post_id: [7] });
    bad('not_found', 404);
  });
  await new Promise(r => srv.listen(port, '127.0.0.1', r)); base = 'http://127.0.0.1:' + srv.address().port;
  return { state: s, url: base, close: () => { srv.close(); srv.closeAllConnections(); } };
};
