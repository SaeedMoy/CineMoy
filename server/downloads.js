// Download manager: saves torrent or direct/debrid streams to local disk for offline playback.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { options } from './options.js';
import { getTorrent, pickFile, MIME, retainDownload, releaseDownload } from './torrent.js';

const BASE_DIR = options.downloadDir;
const INDEX_FILE = path.join(BASE_DIR, 'downloads.json');
const SETTINGS_FILE = path.join(BASE_DIR, 'download-settings.json');
let currentDir = BASE_DIR;

const items = new Map(); // id -> metadata record
const jobs = new Map();  // id -> { abort: () => void }

const safeName = name => path.basename(String(name || 'video.mp4')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 140) || 'video.mp4';

function loadSettings() {
  try {
    if (!fs.existsSync(SETTINGS_FILE)) return;
    const cfg = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    if (cfg?.dir && typeof cfg.dir === 'string' && cfg.dir.trim()) {
      currentDir = path.resolve(cfg.dir.trim());
    }
  } catch { /* ignore */ }
}

export function getDir() {
  return currentDir;
}

export function setDir(dirPath) {
  const raw = String(dirPath || '').trim();
  const next = raw ? path.resolve(raw) : BASE_DIR;
  fs.mkdirSync(next, { recursive: true });
  fs.accessSync(next, fs.constants.W_OK);
  currentDir = next;
  fs.mkdirSync(BASE_DIR, { recursive: true });
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ dir: currentDir }, null, 2));
  return currentDir;
}

function loadIndex() {
  try {
    if (!fs.existsSync(INDEX_FILE)) return;
    const list = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    if (!Array.isArray(list)) return;
    for (const rec of list) {
      if (!rec?.id) continue;
      if (rec.state === 'downloading' || rec.state === 'connecting') rec.state = 'paused';
      rec.speed = 0;
      items.set(rec.id, rec);
    }
  } catch { /* ignore corrupt index */ }
}

function saveIndex() {
  try {
    fs.mkdirSync(BASE_DIR, { recursive: true });
    const list = [...items.values()].map(({ ...r }) => r);
    fs.writeFileSync(INDEX_FILE, JSON.stringify(list, null, 2));
  } catch (e) {
    console.error('[downloads] saveIndex failed:', e.message);
  }
}

loadSettings();
loadIndex();

export function list() {
  return [...items.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export function get(id) {
  return items.get(id) || null;
}

export function start(payload, resolveUrl) {
  const {
    infoHash, fileIdx, season = 0, episode = 0, trackers = [], ref, url, dir = '',
    title = 'Untitled', subtitle = '', type = 'movie', imdbId = '', videoId = '',
    poster = '', background = '', year = '', rating = '', filename = '',
  } = payload || {};

  const directUrl = ref ? resolveUrl(ref) : url;
  if (!infoHash && !directUrl) throw new Error('Missing torrent infoHash or URL');

  const targetDir = dir && String(dir).trim() ? path.resolve(String(dir).trim()) : currentDir;

  const keySeed = infoHash ? `${infoHash}:${fileIdx ?? 'auto'}:${season}:${episode}` : directUrl;
  const id = crypto.createHash('sha1').update(keySeed).digest('hex').slice(0, 12);
  const existing = items.get(id);
  if (existing) {
    if (existing.state === 'completed' && existing.filePath && fs.existsSync(existing.filePath)) return existing;
    if (jobs.has(id)) return existing;
    return resume(id, resolveUrl);
  }

  fs.mkdirSync(targetDir, { recursive: true });
  const rec = {
    id,
    title,
    subtitle,
    type,
    imdbId,
    videoId: videoId || imdbId,
    season: Number(season) || 0,
    episode: Number(episode) || 0,
    poster,
    background,
    year,
    rating,
    infoHash: infoHash ? String(infoHash).toLowerCase() : '',
    fileIdx: fileIdx ?? null,
    trackers: Array.isArray(trackers) ? trackers.slice(0, 10) : [],
    directUrl: directUrl || '',
    targetDir,
    fileName: safeName(filename || `${title}.mp4`),
    filePath: '',
    totalBytes: 0,
    downloaded: 0,
    speed: 0,
    progress: 0,
    state: 'connecting',
    error: '',
    createdAt: Date.now(),
  };
  items.set(id, rec);
  saveIndex();
  runJob(rec);
  return rec;
}

async function runJob(rec) {
  if (jobs.has(rec.id)) return;
  let aborted = false;
  let retainedHash = '';
  let activeTorrentFile = null;
  let rStream = null;
  let wStream = null;
  const ac = new AbortController();

  const cleanup = () => {
    aborted = true;
    ac.abort();
    if (rStream) { try { rStream.destroy(); } catch {} rStream = null; }
    if (wStream) { try { wStream.destroy(); } catch {} wStream = null; }
    if (activeTorrentFile) { try { activeTorrentFile.deselect(); } catch {} activeTorrentFile = null; }
    if (retainedHash) { releaseDownload(retainedHash); retainedHash = ''; }
    jobs.delete(rec.id);
  };
  jobs.set(rec.id, { abort: cleanup });

  let ticker = null;
  try {
    rec.state = 'connecting';
    rec.error = '';
    rec.speed = 0;

    if (rec.infoHash) {
      const t = await getTorrent(rec.infoHash, rec.trackers);
      if (aborted) return;
      retainDownload(rec.infoHash);
      retainedHash = rec.infoHash;
      const file = pickFile(t, rec.fileIdx === '' ? null : rec.fileIdx, rec.season, rec.episode);
      activeTorrentFile = file;
      file.select();
      rec.fileName = safeName(file.name);
      rec.totalBytes = file.length;
      const outDir = rec.targetDir || currentDir;
      fs.mkdirSync(outDir, { recursive: true });
      if (!rec.filePath) rec.filePath = path.join(outDir, `${rec.id}-${rec.fileName}`);

      const existingBytes = fs.existsSync(rec.filePath) ? fs.statSync(rec.filePath).size : 0;
      if (existingBytes >= file.length && file.length > 0) {
        rec.downloaded = file.length;
        rec.progress = 1;
        rec.speed = 0;
        rec.state = 'completed';
        saveIndex();
        return;
      }
      rec.downloaded = existingBytes;
      rec.state = 'downloading';
      saveIndex();

      rStream = file.createReadStream({ start: existingBytes, end: file.length - 1 });
      wStream = fs.createWriteStream(rec.filePath, { flags: existingBytes > 0 ? 'a' : 'w' });
    } else {
      const outDir = rec.targetDir || currentDir;
      fs.mkdirSync(outDir, { recursive: true });
      if (!rec.filePath) rec.filePath = path.join(outDir, `${rec.id}-${rec.fileName}`);
      const existingBytes = fs.existsSync(rec.filePath) ? fs.statSync(rec.filePath).size : 0;
      const headers = existingBytes > 0 ? { Range: `bytes=${existingBytes}-` } : {};
      const res = await fetch(rec.directUrl, { headers, signal: ac.signal });
      if (!res.ok && res.status !== 206) throw new Error(`HTTP ${res.status}`);

      const append = res.status === 206 && existingBytes > 0;
      const lenHeader = Number(res.headers.get('content-length') || 0);
      rec.totalBytes = append ? existingBytes + lenHeader : lenHeader;
      rec.downloaded = append ? existingBytes : 0;
      rec.state = 'downloading';
      saveIndex();

      rStream = Readable.fromWeb(res.body);
      wStream = fs.createWriteStream(rec.filePath, { flags: append ? 'a' : 'w' });
    }

    let lastBytes = rec.downloaded;
    let lastAt = Date.now();
    let ticks = 0;
    ticker = setInterval(() => {
      const now = Date.now();
      const dt = Math.max(0.25, (now - lastAt) / 1000);
      rec.speed = Math.max(0, Math.round((rec.downloaded - lastBytes) / dt));
      lastBytes = rec.downloaded;
      lastAt = now;
      rec.progress = rec.totalBytes ? Math.min(1, rec.downloaded / rec.totalBytes) : 0;
      if (++ticks % 6 === 0) saveIndex();
    }, 500);

    await new Promise((resolve, reject) => {
      rStream.on('data', chunk => {
        rec.downloaded += chunk.length;
        if (!wStream.write(chunk)) rStream.pause();
      });
      wStream.on('drain', () => rStream?.resume());
      rStream.on('end', () => wStream.end(resolve));
      rStream.on('error', reject);
      wStream.on('error', reject);
    });

    if (aborted) return;
    rec.progress = 1;
    rec.speed = 0;
    rec.state = 'completed';
    if (!rec.totalBytes) rec.totalBytes = rec.downloaded;
    saveIndex();
  } catch (e) {
    if (!aborted) {
      rec.state = 'error';
      rec.speed = 0;
      rec.error = e?.message || 'Download failed';
      saveIndex();
    }
  } finally {
    if (ticker) clearInterval(ticker);
    if (!aborted) cleanup();
  }
}

export function pause(id) {
  const rec = items.get(id);
  if (!rec) throw new Error('Download not found');
  const job = jobs.get(id);
  if (job) job.abort();
  if (rec.state !== 'completed') {
    rec.state = 'paused';
    rec.speed = 0;
    saveIndex();
  }
  return rec;
}

export function resume(id, resolveUrl) {
  const rec = items.get(id);
  if (!rec) throw new Error('Download not found');
  if (rec.state === 'completed' && rec.filePath && fs.existsSync(rec.filePath)) return rec;
  if (resolveUrl && !rec.infoHash && !rec.directUrl) throw new Error('Download URL expired');
  runJob(rec);
  return rec;
}

export function remove(id) {
  const rec = items.get(id);
  if (!rec) return false;
  const job = jobs.get(id);
  if (job) job.abort();
  items.delete(id);
  if (rec.filePath) {
    try { fs.rmSync(rec.filePath, { force: true }); } catch {}
  }
  saveIndex();
  return true;
}

export function streamLocal(id, req, res, asAttachment = false) {
  const rec = items.get(id);
  if (!rec || !rec.filePath || !fs.existsSync(rec.filePath)) {
    return res.status(404).json({ error: 'Downloaded file not found' });
  }
  const stat = fs.statSync(rec.filePath);
  const total = stat.size;
  const ext = rec.fileName.split('.').pop().toLowerCase();
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
  if (asAttachment) res.setHeader('Content-Disposition', `attachment; filename="${rec.fileName.replace(/"/g, '')}"`);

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

  const stream = fs.createReadStream(rec.filePath, { start, end });
  stream.pipe(res);
  res.on('close', () => stream.destroy());
  stream.on('error', () => res.end());
}
