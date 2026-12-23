// Desktop app (Windows, macOS, Linux): runs the CineMoy server in-process and shows the UI in a window.
// By default the server only answers this PC. "Share with my network" (Settings) makes it listen
// on the LAN too, so a TV or phone on the same Wi-Fi can use this PC as its engine.
const { app, BrowserWindow, shell, ipcMain, dialog } = require('electron');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// Enable OS hardware HEVC decoding where available (e.g. Windows HEVC Video Extensions / macOS VideoToolbox).
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport,PlatformEncryptedDolbyVision');

let win, port, shutdownServer;

const configFile = () => path.join(app.getPath('userData'), 'desktop.json');
function readConfig() {
  try { return JSON.parse(fs.readFileSync(configFile(), 'utf8')); } catch { return {}; }
}
function writeConfig(cfg) {
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  fs.writeFileSync(configFile(), JSON.stringify(cfg, null, 2));
}

const lanAddresses = () => Object.values(os.networkInterfaces()).flat()
  .filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);

function findExternalPlayer() {
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const local = process.env.LOCALAPPDATA || '';
    const home = process.env.USERPROFILE || '';
    const candidates = [
      { name: 'VLC', cmd: path.join(pf, 'VideoLAN', 'VLC', 'vlc.exe') },
      { name: 'VLC', cmd: path.join(pf86, 'VideoLAN', 'VLC', 'vlc.exe') },
      { name: 'mpv', cmd: path.join(local, 'Programs', 'mpv', 'mpv.exe') },
      { name: 'mpv', cmd: path.join(home, 'scoop', 'shims', 'mpv.exe') },
      { name: 'mpv', cmd: 'C:\\mpv\\mpv.exe' },
      { name: 'PotPlayer', cmd: path.join(pf, 'DAUM', 'PotPlayer', 'PotPlayerMini64.exe') },
      { name: 'PotPlayer', cmd: path.join(pf86, 'DAUM', 'PotPlayer', 'PotPlayerMini.exe') },
      { name: 'MPC-HC', cmd: path.join(pf, 'MPC-HC', 'mpc-hc64.exe') },
      { name: 'MPC-HC', cmd: path.join(pf86, 'K-Lite Codec Pack', 'MPC-HC64', 'mpc-hc64.exe') },
      { name: 'MPC-BE', cmd: path.join(pf, 'MPC-BE x64', 'mpc-be64.exe') },
    ];
    const hit = candidates.find(c => fs.existsSync(c.cmd));
    if (hit) return hit;
    for (const name of ['vlc', 'mpv']) {
      if (spawnSync('where', [name], { windowsHide: true }).status === 0) return { name: name.toUpperCase(), cmd: name };
    }
    return null;
  }
  if (process.platform === 'darwin') {
    if (fs.existsSync('/Applications/IINA.app')) return { name: 'IINA', cmd: 'open', args: ['-a', 'IINA'] };
    if (fs.existsSync('/Applications/VLC.app')) return { name: 'VLC', cmd: 'open', args: ['-a', 'VLC'] };
    for (const p of ['/opt/homebrew/bin/mpv', '/usr/local/bin/mpv']) {
      if (fs.existsSync(p)) return { name: 'mpv', cmd: p };
    }
    return null;
  }
  for (const [name, bin] of [['mpv', 'mpv'], ['VLC', 'vlc'], ['Celluloid', 'celluloid'], ['SMPlayer', 'smplayer']]) {
    if (spawnSync('which', [bin]).status === 0) return { name, cmd: bin };
  }
  return null;
}

ipcMain.handle('cm:info', () => ({
  lanSharing: !!readConfig().lanSharing,
  addresses: lanAddresses().map(ip => `http://${ip}:${port}`),
  portable: !!process.env.PORTABLE_EXECUTABLE_FILE, // set by electron-builder's portable launcher
  platform: process.platform, // win32 | darwin | linux
  arch: process.arch,         // x64 | arm64
  appImage: !!process.env.APPIMAGE,
}));

// The listen address is fixed at startup, so changing it restarts the app.
ipcMain.handle('cm:setLanSharing', (e, on) => {
  writeConfig({ ...readConfig(), lanSharing: !!on });
  app.relaunch();
  app.exit(0);
});

ipcMain.handle('cm:chooseDownloadDir', async (e, defaultPath) => {
  const res = await dialog.showOpenDialog(win, {
    defaultPath: typeof defaultPath === 'string' && defaultPath ? defaultPath : undefined,
    properties: ['openDirectory', 'createDirectory'],
  });
  return res.canceled || !res.filePaths?.[0] ? null : res.filePaths[0];
});

ipcMain.handle('cm:openExternalPlayer', (e, url) => {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return { ok: false, reason: 'invalid-url' };
  const player = findExternalPlayer();
  if (!player) return { ok: false, reason: 'not-found' };
  try {
    const child = spawn(player.cmd, [...(player.args || []), url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
    return { ok: true, player: player.name };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
});

async function boot() {
  const srv = await import(pathToFileURL(path.join(__dirname, '..', 'server', 'index.js')).href);
  const { startServer } = srv;
  shutdownServer = srv.shutdownServer;
  const host = readConfig().lanSharing ? '0.0.0.0' : '127.0.0.1';
  try {
    ({ port } = await startServer({ port: Number(process.env.PORT) || 7070, host }));
  } catch {
    ({ port } = await startServer({ port: 0, host })); // 7070 busy → pick a free port
  }

  win = new BrowserWindow({
    width: 1400, height: 860, minWidth: 900, minHeight: 560,
    backgroundColor: '#0c0c0d', autoHideMenuBar: true, title: 'CineMoy',
    icon: path.join(__dirname, '..', 'web', 'icon-512.png'),
    webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'preload.cjs') },
  });
  win.loadURL(`http://localhost:${port}/`);
  // External links (Torrentio configure page, SubDL, update downloads) open in the real browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(boot);
app.on('before-quit', () => { try { shutdownServer?.(); } catch {} });
app.on('window-all-closed', () => app.quit());
