// node build/build.js : makes dist/Klipownik.exe (Windows, one file) from the official node.exe of the Node version you run
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execFileSync } = require('child_process');
const root = path.join(__dirname, '..'), app = n => path.join(root, 'app', n), dist = n => path.join(root, 'dist', n), base = `https://nodejs.org/dist/${process.version}/`;
(async () => {
  fs.mkdirSync(dist(''), { recursive: true });
  const get = async n => { const r = await fetch(base + n); if (!r.ok) throw new Error(n + ' ' + r.status); return Buffer.from(await r.arrayBuffer()); };
  const node = await get('win-x64/node.exe'), sum = crypto.createHash('sha256').update(node).digest('hex');
  if (!(await get('SHASUMS256.txt')).toString().split('\n').includes(`${sum}  win-x64/node.exe`)) throw new Error('node.exe checksum does not match');
  fs.writeFileSync(dist('sea.json'), JSON.stringify({ main: app('app.js'), output: dist('app.blob'), disableExperimentalSEAWarning: true, assets: { 'ui.html': app('ui.html'), 'config.json': app('config.json') } }));
  execFileSync(process.execPath, ['--experimental-sea-config', dist('sea.json')]);
  fs.writeFileSync(dist('Klipownik.exe'), node);
  await require('postject').inject(dist('Klipownik.exe'), 'NODE_SEA_BLOB', fs.readFileSync(dist('app.blob')), { sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2' });
  // own icon and name; the signature of node.exe is dropped, because the file is changed
  const R = await import('resedit'), exe = R.NtExecutable.from(fs.readFileSync(dist('Klipownik.exe')), { ignoreCert: true }), res = R.NtExecutableResource.from(exe), { version } = require('./package.json');
  const icon = R.Data.IconFile.from(fs.readFileSync(path.join(__dirname, 'icon.ico'))), group = R.Resource.IconGroupEntry.fromEntries(res.entries)[0];
  R.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group?.id ?? 1, group?.lang ?? 1033, icon.icons.map(i => i.data));
  const v = R.Resource.VersionInfo.fromEntries(res.entries)[0]; v.setFileVersion(version); v.setProductVersion(version);
  for (const lang of v.getAllLanguagesForStringValues()) v.setStringValues(lang, { ProductName: 'Klipownik', FileDescription: 'Klipownik', InternalName: 'Klipownik', OriginalFilename: 'Klipownik.exe', CompanyName: '', LegalCopyright: 'MIT License. Contains Node.js, see nodejs.org' });
  v.outputToResourceEntries(res.entries); res.outputResource(exe); fs.writeFileSync(dist('Klipownik.exe'), Buffer.from(exe.generate()));
  const h = crypto.createHash('sha256').update(fs.readFileSync(dist('Klipownik.exe'))).digest('hex'); fs.writeFileSync(dist('Klipownik.exe.sha256'), h + '  Klipownik.exe\n'); fs.rmSync(dist('sea.json')); fs.rmSync(dist('app.blob')); console.log(h);
})().catch(e => { console.error(e); process.exit(1); });
