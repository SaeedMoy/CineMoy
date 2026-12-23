// Startup options: command-line flags (--port=, --host=, --cache-dir=), then environment variables.
// The Android app passes flags, since environment changes made from Java don't reliably reach Node.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const flag = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const rawOpt = (name, envName) => {
  const f = flag(name);
  if (f !== undefined) return f;
  const e = process.env[envName];
  return e !== undefined && e !== '' ? e : undefined;
};
const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
const memMb = Number(flag('mem-mb')) || totalMemMb;
const lowMemFlag = flag('low-mem');
const isAlpine = process.platform === 'linux' && fs.existsSync('/etc/alpine-release');

const rawTorrentPort = rawOpt('torrent-port', 'CINEMOY_TORRENT_PORT');
const torrentPort = rawTorrentPort !== undefined ? (Number(rawTorrentPort) || 0) : 0;
const rawDhtPort = rawOpt('dht-port', 'CINEMOY_DHT_PORT');
// Keep DHT on a separate UDP port from torrentPort by default to avoid EADDRINUSE on Linux/Docker.
const dhtPort = rawDhtPort !== undefined ? (Number(rawDhtPort) || 0) : (torrentPort > 0 ? torrentPort + 1 : 0);
const rawUpload = rawOpt('upload-limit', 'CINEMOY_UPLOAD_LIMIT');
const rawUtp = rawOpt('utp', 'CINEMOY_UTP');
// utp-native can segfault on musl/Alpine Linux; default it off on Alpine unless explicitly enabled.
const utp = rawUtp !== undefined ? !['0', 'false', 'off', 'no'].includes(String(rawUtp).toLowerCase()) : !isAlpine;

export const options = {
  port: Number(flag('port') || process.env.PORT) || 7070,
  host: flag('host') || process.env.HOST || '0.0.0.0',
  cacheDir: flag('cache-dir') || process.env.CINEMOY_CACHE || path.join(os.tmpdir(), 'cinemoy-cache'),
  downloadDir: flag('download-dir') || process.env.CINEMOY_DOWNLOADS || path.join(os.homedir(), 'Downloads', 'CineMoy'),
  // Fixed peer port (TCP), so Docker/routers can forward it; 0 = random.
  torrentPort,
  // Fixed DHT UDP port; defaults to torrentPort + 1 when torrentPort is set, or 0 = random.
  dhtPort,
  // Enable uTP transport (set CINEMOY_UTP=0 to disable if native uTP crashes in your environment).
  utp,
  // Upload cap in KB/s (-1 = unlimited). A saturated upload starves the download on home links.
  uploadLimit: rawUpload !== undefined ? Number(rawUpload) : 200,
  memMb,
  lowMem: lowMemFlag != null ? lowMemFlag === '1' : (process.env.CINEMOY_LOW_MEM === '1' || (memMb > 0 && memMb <= 2560)),
  isAndroid: lowMemFlag != null || process.platform === 'android',
};
