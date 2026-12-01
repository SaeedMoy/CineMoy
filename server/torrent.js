// Torrent engine: turns an infoHash (+ file index) into a seekable HTTP stream.
import path from 'node:path';
import fs from 'node:fs';
import WebTorrent from 'webtorrent';
import { options } from './options.js';
import PieceStore from './piece-store.js';

const CACHE_DIR = options.cacheDir;
// 32-bit builds can't address file positions past 2 GiB (see piece-store.js).
const PIECE_FILES = ['arm', 'ia32'].includes(process.arch) || process.env.CINEMOY_PIECE_FILES === '1';
const LOW_MEM = options.lowMem;
const MAX_ACTIVE = LOW_MEM ? 1 : 2;          // torrents kept alive at once
const MAX_CONNS = LOW_MEM ? 40 : options.isAndroid ? 55 : 100;
const STORE_CACHE_SLOTS = LOW_MEM ? 2 : options.isAndroid ? 4 : 8; // WebTorrent defaults to 20 (up to ~320 MB RAM)
const IDLE_MS = (LOW_MEM ? 3 : 5) * 60 * 1000; // drop torrents nobody has read from for this long

const TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://explodie.org:6969/announce',
  'udp://tracker.dler.org:6969/announce',
  'udp://tracker.openbittorrent.com:6969/announce',
  'udp://open.tracker.cl:1337/announce',
  'udp://tracker.theoks.net:6969/announce',
  'udp://tracker.qu.ax:6969/announce',
  'udp://tracker-udp.gbitt.info:80/announce',
  'http://tracker.opentrackr.org:1337/announce', // reaches peers where UDP is filtered
  'https://tracker.tamersunion.org:443/announce',
  'wss://tracker.openwebtorrent.com',
];

// Pieces just ahead of the playback position are "critical": a fast peer may take them over
// from a slow one instead of the player waiting on the slowest peer. Scales dynamically with speed.
const BASE_READ_AHEAD = (LOW_MEM ? 10 : 20) * 1024 * 1024;
const MAX_READ_AHEAD = (LOW_MEM ? 24 : 40) * 1024 * 1024;
const MIN_CRITICAL_PIECES = 4;

fs.rmSync(CACHE_DIR, { recursive: true, force: true });
const { torrentPort, uploadLimit } = options;
const client = new WebTorrent({
  maxConns: MAX_CONNS,
  torrentPort,
  dhtPort: torrentPort,
  uploadLimit: uploadLimit >= 0 ? uploadLimit * 1024 : -1,
});
client.on('error', e => console.error('[torrent]', e.message));

const active = new Map(); // infoHash -> { torrent, lastUsed, ready: Promise }

const VIDEO = /\.(mkv|mp4|m4v|avi|webm|mov|ts|wmv)$/i;

export function getTorrent(infoHash, extraTrackers = []) {
  infoHash = infoHash.toLowerCase();
  let rec = active.get(infoHash);
  if (rec) { rec.lastUsed = Date.now(); return rec.ready; }

  // Evict least recently used torrents.
  while (active.size >= MAX_ACTIVE) {
    const [oldest] = [...active.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    drop(oldest[0]);
  }

  const magnet = `magnet:?xt=urn:btih:${infoHash}` +
    [...new Set([...extraTrackers, ...TRACKERS])].map(t => `&tr=${encodeURIComponent(t)}`).join('');
  rec = { lastUsed: Date.now() };
  rec.ready = new Promise((resolve, reject) => {
    const t = client.add(magnet, {
      path: path.join(CACHE_DIR, infoHash),
      deselect: true,
      storeCacheSlots: STORE_CACHE_SLOTS,
      maxWebConns: LOW_MEM ? 2 : 4,
      ...(PIECE_FILES ? { store: PieceStore } : {}),
    });
    rec.torrent = t;
    const timer = setTimeout(() => reject(new Error('No peers found for this torrent (timed out). Try another source.')), 60000);
    t.once('ready', () => { clearTimeout(timer); resolve(t); });
    t.once('error', e => { clearTimeout(timer); reject(e); });
  });
  rec.ready.catch(() => drop(infoHash));
  active.set(infoHash, rec);
  return rec.ready;
}

function drop(infoHash) {
  const rec = active.get(infoHash);
  active.delete(infoHash);
  if (rec?.torrent) rec.torrent.destroy({ destroyStore: true }, () => {});
}

setInterval(() => {
  for (const [h, rec] of active) if (Date.now() - rec.lastUsed > IDLE_MS) drop(h);
}, 60000).unref();

// Low-disk guard (TV boxes often have ~8 GB free). Below the limit, stop downloading whole
// files ahead of time; pieces the player is actually reading still download, so playback goes on.
const LOW_DISK = 1.5 * 1024 ** 3;
export function freeDisk() {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    const s = fs.statfsSync(CACHE_DIR);
    return s.bavail * s.bsize;
  } catch {
    return Infinity; // statfs unsupported: no guard
  }
}
let lowDisk = false;
setInterval(() => {
  lowDisk = freeDisk() < LOW_DISK;
  if (!lowDisk) return;
  for (const { torrent } of active.values()) torrent?.files?.forEach(f => f.deselect());
}, 20000).unref();

export function pickFile(torrent, fileIdx, season, episode) {
  const files = torrent.files;
  if (fileIdx != null && files[fileIdx]) return files[fileIdx];
  const videos = files.filter(f => VIDEO.test(f.name));
  if (season && episode) {
    const re = new RegExp(`s0*${season}[ ._-]*e0*${episode}(?!\\d)|(?<!\\d)0*${season}x0*${episode}(?!\\d)`, 'i');
    const m = videos.find(f => re.test(f.name));
    if (m) return m;
  }
  return (videos.length ? videos : files).reduce((a, b) => (b.length > a.length ? b : a));
}

export const MIME = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo', mov: 'video/quicktime', ts: 'video/mp2t' };

// Express handler: GET /stream/:hash/:idx?s=&e=&tr=
export async function streamHandler(req, res) {
  try {
    const { hash, idx } = req.params;
    const tr = [].concat(req.query.tr || []).filter(t => /^(udp|https?|wss?):\/\//.test(t));
    const torrent = await getTorrent(hash, tr);
    const fileIdx = idx === 'auto' ? null : Number(idx);
    const file = pickFile(torrent, fileIdx, Number(req.query.s) || 0, Number(req.query.e) || 0);
    const constrained = LOW_MEM || lowDisk;
    if (!constrained) {
      file.select(); // download the whole file in the background (faster seeking)
    } else if (file.length > 0) {
      // Low-memory / low-disk: only prioritize container header/footer metadata, not the entire file.
      const headEnd = Math.min(file._startPiece + 1, file._endPiece);
      const tailStart = Math.max(file._startPiece, file._endPiece - 1);
      torrent.select(file._startPiece, headEnd, 2);
      if (tailStart > headEnd) torrent.select(tailStart, file._endPiece, 2);
    }

    const total = file.length;
    const ext = file.name.split('.').pop().toLowerCase();
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
    res.setHeader('X-File-Name', encodeURIComponent(file.name));

    let start = 0, end = total - 1;
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (range) {
      start = range[1] ? Number(range[1]) : Math.max(0, total - Number(range[2]));
      end = range[1] && range[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
      if (start >= total) { res.status(416).setHeader('Content-Range', `bytes */${total}`); return res.end(); }
      res.status(206).setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    }
    res.setHeader('Content-Length', end - start + 1);
    if (req.method === 'HEAD') return res.end();

    const rec = active.get(torrent.infoHash);
    const stream = file.createReadStream({ start, end });
    const pieceLen = torrent.pieceLength;
    const lastPiece = Math.floor((file.offset + end) / pieceLen);
    let pos = start, criticalFrom = -1, winStart = -1, winEnd = -1;
    const dynamicAhead = () => {
      const targetBytes = Math.min(MAX_READ_AHEAD, Math.max(BASE_READ_AHEAD, Math.round((torrent.downloadSpeed || 0) * 8)));
      return Math.max(MIN_CRITICAL_PIECES, Math.ceil(targetBytes / pieceLen));
    };
    const markCritical = (force = false) => {
      if (torrent.destroyed) return;
      const piece = Math.min(lastPiece, Math.floor((file.offset + pos) / pieceLen));
      if (!force && piece === criticalFrom) return;
      criticalFrom = piece;
      const ahead = dynamicAhead();
      torrent.critical(piece, Math.min(piece + ahead, lastPiece));
      if (constrained && file.length > 0 && piece <= file._endPiece) {
        const nextEnd = Math.min(file._endPiece, Math.max(piece, piece + ahead * 2));
        if (winStart !== -1 && (piece - 2 > winStart || nextEnd !== winEnd)) {
          torrent.deselect(winStart, winEnd);
        }
        if (winStart !== piece || winEnd !== nextEnd) {
          winStart = piece;
          winEnd = nextEnd;
          torrent.select(winStart, winEnd, 1);
        }
      }
    };
    markCritical(true);
    const keepAlive = setInterval(() => {
      if (rec) rec.lastUsed = Date.now();
      markCritical(true);
    }, 5000);
    stream.on('data', chunk => { pos += chunk.length; markCritical(false); });
    stream.pipe(res);
    let cleaned = false;
    const done = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(keepAlive);
      if (winStart !== -1 && !torrent.destroyed) {
        try { torrent.deselect(winStart, winEnd); } catch {}
      }
      stream.destroy();
    };
    res.on('close', done);
    req.on('aborted', done);
    stream.on('error', done);
  } catch (e) {
    if (!res.headersSent) res.status(504).json({ error: e.message });
  }
}

export function status(infoHash) {
  const rec = active.get(String(infoHash).toLowerCase());
  const t = rec?.torrent;
  if (!t) return { state: 'idle' };
  return {
    state: t.ready ? 'ready' : 'connecting',
    peers: t.numPeers,
    downloadSpeed: Math.round(t.downloadSpeed),
    uploadSpeed: Math.round(t.uploadSpeed),
    progress: t.progress,
    name: t.name,
    lowDisk,
    lowMem: LOW_MEM,
  };
}

export function shutdown() {
  client.destroy();
  fs.rmSync(CACHE_DIR, { recursive: true, force: true });
}
