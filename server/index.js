// CineMoy server: serves the web UI + API + torrent streaming engine.
// Run standalone (`npm start`) for web/TV use, or embedded by Electron on Windows.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import express from 'express';
import * as addons from './addons.js';
import * as ccloud from './ccloud.js';
import * as subs from './subtitles.js';
import * as torrent from './torrent.js';
import * as ffmpeg from './transcode.js';
import * as downloads from './downloads.js';
import { options } from './options.js';

const WEB_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
// package.json sits next to web/ both in the repo and in the Android bundle (dist-node).
const VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(WEB_DIR, '..', 'package.json'), 'utf8')).version || '0.0.0'; }
  catch { return '0.0.0'; }
})();

// Direct/HLS/debrid links keyed by an opaque id so ffmpeg and the HLS proxy are never
// pointed at arbitrary client-supplied URLs.
const directLinks = new Map();
const refFor = (url, headers = null) => {
  const sig = headers ? `${url}|${JSON.stringify(headers)}` : url;
  const id = crypto.createHash('sha1').update(sig).digest('hex').slice(0, 16);
  directLinks.set(id, { url, headers });
  if (directLinks.size > 4000) directLinks.delete(directLinks.keys().next().value);
  return id;
};
const resolveRefUrl = ref => directLinks.get(ref)?.url || '';

const wrap = fn => (req, res) => Promise.resolve(fn(req, res)).catch(e => {
  console.error(req.path, e.message);
  if (!res.headersSent) res.status(502).json({ error: e.message });
});

export function createApp(ctx) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  const sourceUrl = q => {
    if (q.ref) {
      const entry = directLinks.get(q.ref);
      if (!entry?.url) throw new Error('Unknown source');
      return entry.url;
    }
    if (!/^[a-f0-9]{40}$/i.test(q.hash || '')) throw new Error('Bad hash');
    const idx = q.idx === undefined || q.idx === '' ? 'auto' : Number(q.idx);
    const p = new URLSearchParams({ s: Number(q.s) || 0, e: Number(q.e) || 0 });
    [].concat(q.tr || []).forEach(t => p.append('tr', t));
    return `http://127.0.0.1:${ctx.port}/stream/${q.hash}/${idx}?${p}`;
  };

  app.get('/api/config', (req, res) => res.json({
    version: VERSION,
    ffmpeg: ffmpeg.available,
    torrent: torrent.health(),
    downloadDir: downloads.getDir(),
    addons: addons.BUILTIN_ADDONS,
    defaults: { torrentio: addons.DEFAULT_TORRENTIO, subtitleAddons: subs.DEFAULT_SUB_ADDONS },
  }));

  app.get('/api/health', (req, res) => {
    const t = torrent.health();
    res.status(t.ok ? 200 : 503).json({
      ok: t.ok,
      version: VERSION,
      ffmpeg: ffmpeg.available,
      torrent: t,
    });
  });

  app.get('/api/catalog', wrap(async (req, res) => {
    const { type, list, q, genre, skip, sort } = req.query;
    res.json(await addons.catalog({ type, list, q, genre, skip, sort }));
  }));

  app.get('/api/meta/:type/:id', wrap(async (req, res) => {
    res.json(await addons.meta(req.params.type, req.params.id));
  }));

  const attachStreamRefs = list => list.map(s => {
    if (!s.url) return s;
    const ref = refFor(s.url, s.proxyHeaders || null);
    const needsProxy = !!(s.isHls || s.proxyHeaders);
    const suffix = s.isHls ? '/index.m3u8' : '';
    return { ...s, ref, ...(needsProxy ? { proxyUrl: `/api/hls/${ref}${suffix}` } : {}) };
  });

  app.get('/api/streams/:type/:id', wrap(async (req, res) => {
    const extra = String(req.query.extra || '').split(',').map(s => s.trim()).filter(Boolean);
    const list = await addons.streams(req.params.type, req.params.id, req.query.addon, extra);
    res.json(attachStreamRefs(list));
  }));

  app.get('/api/sports/catalogs', (req, res) => res.json(addons.SPORTS_CATALOGS));

  app.get('/api/addon/catalog', wrap(async (req, res) => {
    const { addon, type, id, q, genre, skip } = req.query;
    res.json(await addons.addonCatalog({ addon, type, id, q, genre, skip }));
  }));

  app.get('/api/addon/meta/:addon/:type/:id', wrap(async (req, res) => {
    res.json(await addons.addonMeta(req.params.addon, req.params.type, req.params.id));
  }));

  app.get('/api/addon/streams/:addon/:type/:id', wrap(async (req, res) => {
    const list = await addons.addonStreams(req.params.addon, req.params.type, req.params.id);
    res.json(attachStreamRefs(list));
  }));

  // HLS & header-forwarding proxy for live sports / external Stremio stream addons.
  const hlsProxy = wrap(async (req, res) => {
    const entry = directLinks.get(req.params.ref);
    if (!entry?.url) return res.status(404).json({ error: 'Unknown stream' });
    const reqHeaders = { ...(entry.headers || {}) };
    if (!reqHeaders['User-Agent'] && !reqHeaders['user-agent']) reqHeaders['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
    if (req.headers.range) reqHeaders.Range = req.headers.range;
    const up = await fetch(entry.url, { headers: reqHeaders, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    if (!up.ok && up.status !== 206) return res.status(up.status).send(`Upstream HTTP ${up.status}`);
    const ct = up.headers.get('content-type') || '';
    const finalUrl = up.url || entry.url;
    const isPlaylist = /mpegurl|m3u8/i.test(ct) || /\.m3u8(\?|$)/i.test(finalUrl);
    if (isPlaylist) {
      const text = await up.text();
      if (text.trimStart().startsWith('#EXTM3U')) {
        const rewrite = uri => {
          try {
            const abs = new URL(uri, finalUrl).href;
            const extMatch = abs.split('?')[0].match(/\.(m3u8|ts|m4s|mp4|aac|key|vtt)$/i);
            const suffix = extMatch ? `/part.${extMatch[1].toLowerCase()}` : '';
            return `/api/hls/${refFor(abs, entry.headers || null)}${suffix}`;
          } catch { return uri; }
        };
        const out = text.split(/\r?\n/).map(line => {
          const trimmed = line.trim();
          if (!trimmed) return line;
          if (trimmed.startsWith('#')) {
            return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${rewrite(u)}"`);
          }
          return rewrite(trimmed);
        }).join('\n');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        return res.send(out);
      }
      res.setHeader('Content-Type', ct || 'application/octet-stream');
      return res.send(text);
    }
    res.status(up.status);
    if (ct) res.setHeader('Content-Type', ct);
    const cl = up.headers.get('content-length');
    if (cl) res.setHeader('Content-Length', cl);
    const cr = up.headers.get('content-range');
    if (cr) res.setHeader('Content-Range', cr);
    const ar = up.headers.get('accept-ranges');
    if (ar) res.setHeader('Accept-Ranges', ar);
    if (req.method === 'HEAD' || !up.body) return res.end();
    const rs = Readable.fromWeb(up.body);
    rs.pipe(res);
    res.on('close', () => rs.destroy());
    rs.on('error', () => { if (!res.writableEnded) res.end(); });
  });
  app.get(['/api/hls/:ref', '/api/hls/:ref/:name'], hlsProxy);
  app.head(['/api/hls/:ref', '/api/hls/:ref/:name'], hlsProxy);

  // Direct (non-torrent) sources from the CCloud catalogue, listed beside the torrents.
  app.get('/api/ccloud/:type/:id', wrap(async (req, res) => {
    const list = await ccloud.sources({
      type: req.params.type,
      id: req.params.id,
      name: String(req.query.title || ''),
      year: req.query.year,
    });
    res.json(list.map(s => ({ ...s, ref: refFor(s.url) })));
  }));

  app.get('/api/subtitles/:type/:id', wrap(async (req, res) => {
    const langs = String(req.query.langs || 'fa').split(',').filter(Boolean);
    const extra = String(req.query.addons || '').split(',').map(s => s.trim()).filter(Boolean);
    res.json(await subs.search({
      type: req.params.type, id: req.params.id, langs,
      subdlKey: req.query.subdl,
      addons: [...new Set([...subs.DEFAULT_SUB_ADDONS, ...extra])],
      release: String(req.query.release || ''),
    }));
  }));

  app.get('/api/subtitle/:ref', wrap(async (req, res) => {
    res.json({ cues: await subs.fetchCues(req.params.ref) });
  }));

  app.get('/api/subtitle/:ref/vtt', wrap(async (req, res) => {
    const cues = await subs.fetchCues(req.params.ref);
    res.type('text/vtt; charset=utf-8').send(subs.toVtt(cues, Number(req.query.offset) || 0));
  }));

  // Local subtitle file uploaded from the player ("Load from file…").
  app.post('/api/parse', express.raw({ type: '*/*', limit: '8mb' }), wrap(async (req, res) => {
    res.json({ cues: subs.parseBuffer(req.body, String(req.query.lang || 'fa')) });
  }));

  app.get('/api/status/:hash', (req, res) => res.json(torrent.status(req.params.hash)));

  app.get('/api/probe', wrap(async (req, res) => {
    if (!ffmpeg.available) return res.json({ available: false });
    res.json({ available: true, ...(await ffmpeg.probe(sourceUrl(req.query))) });
  }));

  app.get('/transcode', wrap(async (req, res) => {
    if (!ffmpeg.available) return res.status(501).json({ error: 'ffmpeg not installed' });
    await ffmpeg.transcode(sourceUrl(req.query), req.query, res);
  }));

  app.get('/stream/:hash/:idx', torrent.streamHandler);
  app.head('/stream/:hash/:idx', torrent.streamHandler);
  app.post('/api/stream/:hash/stop', (req, res) => res.json({ ok: torrent.stopStream(req.params.hash) }));

  app.get('/api/downloads', (req, res) => res.json(downloads.list()));
  app.get('/api/downloads/dir', (req, res) => res.json({ dir: downloads.getDir() }));
  app.post('/api/downloads/dir', express.json({ limit: '16kb' }), wrap(async (req, res) => {
    res.json({ dir: downloads.setDir(req.body?.dir || '') });
  }));
  app.post('/api/downloads', express.json({ limit: '64kb' }), wrap(async (req, res) => {
    res.json(downloads.start(req.body, resolveRefUrl));
  }));
  app.post('/api/downloads/:id/pause', wrap(async (req, res) => res.json(downloads.pause(req.params.id))));
  app.post('/api/downloads/:id/resume', wrap(async (req, res) => res.json(downloads.resume(req.params.id, resolveRefUrl))));
  app.delete('/api/downloads/:id', (req, res) => res.json({ ok: downloads.remove(req.params.id) }));
  app.get('/api/downloads/:id/stream', (req, res) => downloads.streamLocal(req.params.id, req, res, false));
  app.head('/api/downloads/:id/stream', (req, res) => downloads.streamLocal(req.params.id, req, res, false));
  app.get('/api/downloads/:id/file', (req, res) => downloads.streamLocal(req.params.id, req, res, true));

  app.use(express.static(WEB_DIR)); // ETag revalidation, so app updates show up immediately
  return app;
}

export function shutdownServer() {
  torrent.shutdown();
}

export function startServer({ port = options.port, host = options.host } = {}) {
  // The app needs its real port (port 0 = random) for internal ffmpeg → stream URLs.
  const ctx = { port };
  const app = createApp(ctx);
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, () => {
      ctx.port = server.address().port;
      resolve({ server, port: ctx.port });
    });
    server.once('error', reject);
  });
}

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
}

// Compare real paths: on Android the app's files dir is reached through a symlink
// (/data/user/0/… → /data/data/…), so the URL and argv spellings differ.
const realOrSelf = p => { try { return fs.realpathSync(p); } catch { return p; } };
const isMain = !!process.argv[1] && realOrSelf(fileURLToPath(import.meta.url)) === realOrSelf(path.resolve(process.argv[1]));
if (isMain) {
  const { port } = await startServer();
  console.log(`CineMoy running:\n  http://localhost:${port}`);
  if (options.host === '0.0.0.0') for (const ip of lanAddresses()) console.log(`  http://${ip}:${port}   (open this on your TV / phone)`);
  console.log(ffmpeg.available ? 'ffmpeg found: compatibility mode enabled.' : 'ffmpeg not found: HEVC/AC3/DTS files may not play. Install ffmpeg to enable compatibility mode.');
  const stop = () => { torrent.shutdown(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

// A stray error from one torrent or peer must not take down the whole engine (on Android a
// Node crash closes the app). Log it and keep serving.
process.on('uncaughtException', e => console.error('[uncaught]', e?.stack || e));
process.on('unhandledRejection', e => console.error('[unhandled]', e?.stack || e));
