// Packages the CineMoy UI (web/) for LG webOS (.ipk) and Samsung Tizen (.wgt).
// Transpiles web/app.js to ES2017/Chrome 68 IIFE so it runs from file:// on 2019+ Smart TVs.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const webDir = path.join(root, 'web');
const outRoot = path.join(root, 'dist-tv');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

fs.rmSync(outRoot, { recursive: true, force: true });

// Compile web/app.js once to a classic script compatible with older TV Chromium engines.
const compiled = await build({
  entryPoints: [path.join(webDir, 'app.js')],
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  target: ['chrome68'],
  minify: true,
  legalComments: 'none',
});
const appJs = compiled.outputFiles[0].text;
const indexHtml = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8')
  .replace(/\s+type="module"/, '');

function preparePlatform(name, manifestRel) {
  const dir = path.join(outRoot, name);
  fs.cpSync(webDir, dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'app.js'), appJs);
  fs.writeFileSync(path.join(dir, 'index.html'), indexHtml);
  const manifestSrc = path.join(root, manifestRel);
  const manifestRaw = fs.readFileSync(manifestSrc, 'utf8')
    .replace(/"version":\s*"[^"]+"/, `"version": "${pkg.version}"`)
    .replace(/version="[^"]+"/, `version="${pkg.version}"`);
  fs.writeFileSync(path.join(dir, path.basename(manifestSrc)), manifestRaw);
  return dir;
}

const webosDir = preparePlatform('webos', 'tv/webos/appinfo.json');
const tizenDir = preparePlatform('tizen', 'tv/tizen/config.xml');

console.log(`Prepared TV app directories:\n  webOS: ${webosDir}\n  Tizen: ${tizenDir}`);

const hasCmd = cmd => spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [cmd], { stdio: 'ignore' }).status === 0;

if (hasCmd('ares-package')) {
  const r = spawnSync('ares-package', ['-o', outRoot, webosDir], { stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status === 0) console.log(`Built webOS package in ${outRoot}`);
} else {
  console.log('Tip: install @webos-tools/cli (`npm i -g @webos-tools/cli`) and run `ares-package -o dist-tv dist-tv/webos` to create the .ipk.');
}

if (hasCmd('tizen')) {
  const cert = process.env.TIZEN_CERT_PROFILE;
  if (cert) {
    const r = spawnSync('tizen', ['package', '-t', 'wgt', '-s', cert, '-o', outRoot, '--', tizenDir], { stdio: 'inherit', shell: process.platform === 'win32' });
    if (r.status === 0) console.log(`Built Tizen package in ${outRoot}`);
  } else {
    console.log('Tip: Tizen requires a signing certificate profile. Run `tizen package -t wgt -s <profile> -o dist-tv -- dist-tv/tizen`.');
  }
} else {
  console.log('Tip: install Tizen Studio CLI (`tizen`) with a Samsung TV certificate profile to sign and pack dist-tv/tizen into a .wgt.');
}
