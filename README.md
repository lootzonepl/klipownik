# Klipownik

Free, open source Windows program for planning your own videos and posting them to your TikTok account. Videos go from your computer straight to TikTok.

- Everyone signs in with their own TikTok account, on tiktok.com. Klipownik never sees the password.
- You check every video and its settings before it is posted. Nothing is added to the video.
- No Klipownik account, no ads, no tracking, no dependencies.

Independent project, not affiliated with TikTok.

## How it works

| Part | What it does |
|---|---|
| `app/` | The program. A local page on `127.0.0.1`, available only on your computer. |
| `server/worker.js` | Small sign-in server. TikTok requires a secret when access is granted or renewed, and a secret cannot be put in a public program. The server adds it, and stores and logs nothing. Videos never pass through it. |
| `docs/` | Website: guide, privacy policy, terms. |

## Run from source

Node.js 22 or newer: `node app/app.js`. Tests on a pretend TikTok: `node test/test.js`. Windows file: `npm ci --prefix build && node build/build.js`.

To use your own TikTok app, deploy `server/` to Cloudflare Workers, set `CLIENT_KEY` and `CLIENT_SECRET`, and put this in `%APPDATA%\Klipownik\config.json`:

```json
{ "clientKey": "your client key", "broker": "https://your-worker.workers.dev" }
```

Register `http://127.0.0.1:47312/callback/` as the desktop redirect address in TikTok for Developers.

## Po polsku

Darmowy program na Windows do planowania własnych filmów i publikowania ich na swoim koncie TikTok. Filmy idą z komputera prosto do TikToka. Okno programu ma język polski i angielski.

License: MIT
