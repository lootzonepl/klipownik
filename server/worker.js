// Klipownik sign-in server (Cloudflare Worker).
// It only adds the TikTok client secret to token requests. It stores nothing and logs nothing.
// Settings: CLIENT_KEY (text), CLIENT_SECRET (secret).
const TIKTOK = 'https://open.tiktokapis.com/v2/oauth/';
const REDIRECT = /^http:\/\/127\.0\.0\.1:\d{2,5}\/callback\/$/;
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const text = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
    const raw = await request.text();
    if (raw.length > 8000) return reply(413, { error: 'too_large' });
    let d;
    try { d = JSON.parse(raw) || {}; } catch { return reply(400, { error: 'bad_json' }); }

    let form, target = 'token/';
    if (path === '/token') {
      if (!text(d.code, 2000) || !text(d.code_verifier, 128) || !REDIRECT.test(d.redirect_uri)) return reply(400, { error: 'bad_request' });
      form = { grant_type: 'authorization_code', code: d.code, code_verifier: d.code_verifier, redirect_uri: d.redirect_uri };
    } else if (path === '/refresh') {
      if (!text(d.refresh_token, 2000)) return reply(400, { error: 'bad_request' });
      form = { grant_type: 'refresh_token', refresh_token: d.refresh_token };
    } else if (path === '/revoke') {
      if (!text(d.token, 2000)) return reply(400, { error: 'bad_request' });
      form = { token: d.token }; target = 'revoke/';
    } else return reply(404, { error: 'not_found' });

    let r, j;
    try {
      // TikTok rejects this header when it also names a charset
      r = await fetch((env.TIKTOK_TEST || TIKTOK) + target, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_key: env.CLIENT_KEY, client_secret: env.CLIENT_SECRET, ...form }).toString() });
      j = await r.json().catch(() => ({}));
    } catch { return reply(502, { error: 'tiktok_unreachable' }); }
    if (!r.ok || j.error) return reply(r.ok ? 400 : r.status, { error: j.error || 'tiktok_error', error_description: j.error_description || '' });
    if (path === '/revoke') return reply(200, { ok: true });
    const { access_token, expires_in, refresh_token, refresh_expires_in, open_id, scope } = j;
    return reply(200, { access_token, expires_in, refresh_token, refresh_expires_in, open_id, scope });
  },
};
