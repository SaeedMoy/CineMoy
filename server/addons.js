// Stremio addon protocol clients: Cinemeta (with free open fallbacks) + Torrentio & community addons.
const CINEMETA = 'https://v3-cinemeta.strem.io';
const CINEMETA_CATALOGS = 'https://cinemeta-catalogs.strem.io';
const CINEMETA_LIVE = 'https://cinemeta-live.strem.io';
export const DEFAULT_TORRENTIO = 'https://torrentio.strem.fun/sort=qualityseeders|qualityfilter=cam,scr,unknown';

export const BUILTIN_ADDONS = {
  threeEnvelopes: 'https://three-envelopes.pages.dev',
  hyper: 'https://hyper.stravo.site/local',
  comet: 'https://comet.elfhosted.com',
  balkanio: 'https://balkanio.cloud/c-pe4JpMTJHCnS',
  topStreaming: 'https://top-streaming.stream',
  fayaTv: 'https://fayatv.stravo.site/d',
  sportsHighfly: 'https://sports.highfly.to/f2593cad-8763-4c87-9a88-4c3db98abfc2.4dbddbd0fd704d56',
};

export const EXTRA_STREAM_ADDONS = [
  { key: 'hyper', name: 'Hyper', base: BUILTIN_ADDONS.hyper },
  { key: 'comet', name: 'Comet', base: BUILTIN_ADDONS.comet },
];

export const SPORTS_CATALOGS = [
  { key: 'live', addon: 'sportsHighfly', type: 'sport', id: 'sports_live', name: 'Live Now', live: true },
  { key: 'today', addon: 'sportsHighfly', type: 'sport', id: 'sports_today', name: 'Today' },
  { key: 'faya_live', addon: 'fayaTv', type: 'sports', id: 'live-and-upcoming', name: 'FayaTV Live', live: true },
  { key: 'football', addon: 'sportsHighfly', type: 'sport', id: 'sports_football', name: 'Football' },
  { key: 'basketball', addon: 'sportsHighfly', type: 'sport', id: 'sports_basketball', name: 'Basketball' },
  { key: 'fight', addon: 'sportsHighfly', type: 'sport', id: 'sports_fight', name: 'Fight (UFC, Boxing)' },
  { key: 'tennis', addon: 'sportsHighfly', type: 'sport', id: 'sports_tennis', name: 'Tennis' },
  { key: 'motor', addon: 'sportsHighfly', type: 'sport', id: 'sports_motor_sports', name: 'Motor Sports' },
  { key: 'american_football', addon: 'sportsHighfly', type: 'sport', id: 'sports_american_football', name: 'American Football' },
  { key: 'hockey', addon: 'sportsHighfly', type: 'sport', id: 'sports_hockey', name: 'Hockey' },
  { key: 'baseball', addon: 'sportsHighfly', type: 'sport', id: 'sports_baseball', name: 'Baseball' },
  { key: 'cricket', addon: 'sportsHighfly', type: 'sport', id: 'sports_cricket', name: 'Cricket' },
  { key: 'rugby', addon: 'sportsHighfly', type: 'sport', id: 'sports_rugby', name: 'Rugby' },
  { key: 'golf', addon: 'sportsHighfly', type: 'sport', id: 'sports_golf', name: 'Golf' },
  { key: 'darts', addon: 'sportsHighfly', type: 'sport', id: 'sports_darts', name: 'Darts' },
  { key: 'faya_tv', addon: 'fayaTv', type: 'tv', id: 'tv_Sports', name: 'Sports TV Channels', live: true },
  { key: 'other', addon: 'sportsHighfly', type: 'sport', id: 'sports_other', name: 'Other' },
];

const cache = new Map();
async function getJson(url, ttlMs = 10 * 60 * 1000, timeoutMs = 15000, attempts = 3) {
  const hit = cache.get(url);
  if (hit && hit.exp > Date.now()) return hit.data;
  let data;
  try {
    data = await fetchJson(url, attempts, timeoutMs);
  } catch (e) {
    if (hit) return hit.data; // flaky link: an older answer beats an error
    throw e;
  }
  cache.set(url, { data, exp: Date.now() + ttlMs });
  if (cache.size > 600) cache.delete(cache.keys().next().value);
  return data;
}

// Filtered/VPN links drop connections at random (ECONNRESET, TLS resets): retry a few times.
async function fetchJson(url, attempts = 3, timeoutMs = 15000) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'CineMoy/0.3.6' }, signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) return await res.json();
      const err = new Error(`${res.status} from ${new URL(url).host}`);
      if (res.status < 500 || i >= attempts) throw Object.assign(err, { final: true });
      throw err;
    } catch (e) {
      if (e.final || i >= attempts) throw e;
      await new Promise(r => setTimeout(r, 800 * i));
    }
  }
}

const enc = encodeURIComponent;

// list: 'top' (popular, optional genre), 'imdbRating' (top IMDb, optional genre), or 'year' (genre = a year, e.g. 2026).
const parseYear = y => {
  const m = String(y || '').match(/\d{4}/);
  return m ? Number(m[0]) : 0;
};

export function sortCatalog(items, sort) {
  if (!sort || sort === 'default') return items;
  const copy = [...items];
  const cmpName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
  if (sort === 'name-asc') return copy.sort(cmpName);
  if (sort === 'name-desc') return copy.sort((a, b) => cmpName(b, a));
  if (sort === 'rating-desc') return copy.sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0) || cmpName(a, b));
  if (sort === 'year-desc') return copy.sort((a, b) => (parseYear(b.year) || 0) - (parseYear(a.year) || 0) || cmpName(a, b));
  if (sort === 'year-asc') return copy.sort((a, b) => (parseYear(a.year) || 9999) - (parseYear(b.year) || 9999) || cmpName(a, b));
  return items;
}

function mapMeta(m, fallbackType, addonKey = '') {
  return {
    id: m.imdb_id || m.id,
    type: m.type || fallbackType,
    name: m.name || '',
    poster: m.poster || '',
    posterShape: m.posterShape || '',
    background: m.background || m.poster || '',
    logo: m.logo || '',
    year: m.releaseInfo || m.year || '',
    rating: m.imdbRating || '',
    runtime: m.runtime || '',
    genres: (m.genres || m.genre || []).slice(0, 3),
    description: m.description ? m.description.slice(0, 400) : '',
    isLive: !!(m.behaviorHints?.isLive || /\blive\b/i.test(String(m.releaseInfo || ''))),
    ...(addonKey ? { addon: addonKey } : {}),
  };
}

async function imdbSuggestFallback(type, q) {
  const clean = String(q || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!clean) return [];
  const first = /^[a-z0-9]/.test(clean) ? clean[0] : 'x';
  const data = await getJson(`https://v2.sg.media-imdb.com/suggestion/${first}/${enc(clean)}.json`, 15 * 60 * 1000, 8000, 1);
  const want = type === 'series' ? ['tvSeries', 'tvMiniSeries'] : ['movie', 'tvMovie'];
  return (data.d || [])
    .filter(x => x && /^tt\d+$/.test(x.id || '') && (!x.qid || want.includes(x.qid)))
    .map(x => ({
      id: x.id,
      type,
      name: x.l || '',
      poster: x.i?.imageUrl || '',
      posterShape: '',
      background: x.i?.imageUrl || '',
      logo: '',
      year: x.y ? String(x.y) : '',
      rating: '',
      runtime: '',
      genres: [],
      description: x.s || '',
      isLive: false,
    }));
}

export async function catalog({ type = 'movie', list = 'top', q, genre, skip, sort }) {
  if (!['top', 'year', 'imdbRating'].includes(list)) list = 'top';
  if (list === 'year' && !genre) genre = String(new Date().getFullYear());
  const extras = [];
  if (q) extras.push(`search=${enc(q)}`);
  if (genre) extras.push(`genre=${enc(genre)}`);
  if (skip) extras.push(`skip=${Number(skip) || 0}`);
  const tail = extras.length ? '/' + extras.join('&') : '';

  const candidates = [
    `${CINEMETA}/catalog/${type}/${list}${tail}.json`,
    // Alternative Cinemeta catalog host (non-search lists)
    ...(!q ? [`${CINEMETA_CATALOGS}/${list}/catalog/${type}/${list}${tail}.json`] : []),
    // Independent open Stremio catalog (Balkanio) as cross-domain fallback
    `${BUILTIN_ADDONS.balkanio}/catalog/${type}/${type === 'series' ? 'nf_series' : 'nf_movies_popular'}${tail}.json`,
  ];

  let lastErr = null;
  for (let i = 0; i < candidates.length; i++) {
    try {
      const { metas = [] } = await getJson(candidates[i], 10 * 60 * 1000, i === 0 ? 10000 : 8000, i === 0 ? 2 : 1);
      if (metas.length || (q && i === 0)) {
        const items = metas.map(m => mapMeta(m, type));
        if (items.length || !q) return sortCatalog(items, sort);
      }
    } catch (e) {
      lastErr = e;
    }
  }
  if (q) {
    try {
      const fallback = await imdbSuggestFallback(type, q);
      if (fallback.length) return sortCatalog(fallback, sort);
    } catch (e) {
      lastErr = lastErr || e;
    }
  }
  if (lastErr) throw lastErr;
  return [];
}

export async function meta(type, id) {
  const candidates = [
    `${CINEMETA}/meta/${type}/${enc(id)}.json`,
    `${CINEMETA_LIVE}/meta/${type}/${enc(id)}.json`,
    `${BUILTIN_ADDONS.threeEnvelopes}/meta/${type}/${enc(id)}.json`,
  ];
  let m = null, lastErr = null;
  for (let i = 0; i < candidates.length; i++) {
    try {
      const res = await getJson(candidates[i], 6 * 3600 * 1000, i === 0 ? 10000 : 8000, i === 0 ? 2 : 1);
      if (res?.meta) { m = res.meta; break; }
    } catch (e) {
      lastErr = e;
    }
  }
  if (!m) throw lastErr || new Error('Not found');
  return {
    id: m.imdb_id || m.id, type, name: m.name, description: m.description,
    poster: m.poster, background: m.background, logo: m.logo,
    year: m.releaseInfo || m.year, runtime: m.runtime, rating: m.imdbRating,
    genres: m.genres || m.genre || [], cast: m.cast || [],
    videos: (m.videos || [])
      .filter(v => v.season > 0)
      .map(v => ({ id: v.id, season: v.season, episode: v.episode || v.number, title: v.name || v.title, released: v.released, thumbnail: v.thumbnail }))
      .sort((a, b) => a.season - b.season || a.episode - b.episode),
  };
}

// Accepts "stremio://host/cfg/manifest.json", "https://host/cfg/manifest.json" or a bare base URL.
export function normalizeAddonBase(input) {
  let s = (input || '').trim();
  if (!s) return DEFAULT_TORRENTIO;
  if (BUILTIN_ADDONS[s]) return BUILTIN_ADDONS[s];
  s = s.replace(/^stremio:\/\//i, 'https://').replace(/\/manifest\.json$/i, '').replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  return s;
}

export async function addonCatalog({ addon, type = 'movie', id = '', q = '', genre = '', skip = 0 }) {
  const base = normalizeAddonBase(addon);
  const addonKey = BUILTIN_ADDONS[addon] ? addon : '';
  const extras = [];
  if (q) extras.push(`search=${enc(q)}`);
  if (genre) extras.push(`genre=${enc(genre)}`);
  if (skip) extras.push(`skip=${Number(skip) || 0}`);
  const isSport = type === 'sport' || type === 'sports' || type === 'tv';
  const ttl = isSport ? 60 * 1000 : 15 * 60 * 1000;
  const url = `${base}/catalog/${enc(type)}/${enc(id)}${extras.length ? '/' + extras.join('&') : ''}.json`;
  const { metas = [] } = await getJson(url, ttl, 12000, 2);
  return metas
    .filter(m => m && m.id && !/setup/i.test(String(m.id)))
    .map(m => mapMeta(m, type, addonKey));
}

export async function addonMeta(addon, type, id) {
  const base = normalizeAddonBase(addon);
  const addonKey = BUILTIN_ADDONS[addon] ? addon : '';
  const isSport = type === 'sport' || type === 'sports' || type === 'tv';
  const { meta: m } = await getJson(`${base}/meta/${enc(type)}/${enc(id)}.json`, isSport ? 2 * 60 * 1000 : 30 * 60 * 1000, 12000, 2);
  if (!m) throw new Error('Not found');
  return mapMeta(m, type, addonKey);
}

function parseTitle(title = '') {
  const seeders = Number((title.match(/👤\s*(\d+)/) || [])[1] || 0);
  const size = (title.match(/💾\s*([\d.]+\s*[KMGT]B)/i) || [])[1] || '';
  const source = (title.match(/⚙️\s*([^\n]+)/) || [])[1]?.trim() || '';
  const firstLine = title.split('\n')[0];
  return { seeders, size, source, release: firstLine };
}

function mapStream(s, fallbackSource = '') {
  const info = parseTitle(s.title || s.description || '');
  const url = s.url || '';
  // Ignore tip/health placeholder items returned by some sports addons.
  if (url && /\/health(\?|$)/i.test(url)) return null;
  const proxyHeaders = s.behaviorHints?.proxyHeaders?.request || null;
  const isHls = /\.m3u8(\?|$)/i.test(url) || /\/m3u\//i.test(url) || /\b(hls|m3u8)\b/i.test(s.name || '');
  const cleanName = (s.name || '').replace(/\n/g, ' ').trim();
  return {
    name: cleanName,
    quality: (s.name || '').split('\n').slice(1).join(' ').trim() || (/1080|fhd/i.test(`${cleanName} ${info.release}`) ? '1080p' : /720|hd/i.test(`${cleanName} ${info.release}`) ? '720p' : /4k|2160|uhd/i.test(`${cleanName} ${info.release}`) ? '4K' : ''),
    ...info,
    release: info.release || cleanName || 'Stream',
    source: info.source || fallbackSource,
    filename: s.behaviorHints?.filename,
    bingeGroup: s.behaviorHints?.bingeGroup,
    infoHash: s.infoHash,
    fileIdx: s.fileIdx,
    url,
    isHls,
    proxyHeaders,
    trackers: (s.sources || []).filter(x => x.startsWith('tracker:')).map(x => x.slice(8)),
  };
}

export async function addonStreams(addon, type, id) {
  const base = normalizeAddonBase(addon);
  const isSport = type === 'sport' || type === 'sports' || type === 'tv';
  const ttl = isSport ? 25 * 1000 : 15 * 60 * 1000;
  const { streams: list = [] } = await getJson(`${base}/stream/${enc(type)}/${enc(id)}.json`, ttl, 12000, 2);
  const label = addon === 'sportsHighfly' ? 'Sports' : addon === 'fayaTv' ? 'FayaTV' : '';
  return list.map(s => mapStream(s, label)).filter(s => s && (s.infoHash || s.url));
}

export async function streams(type, id, addon, extraAddons = []) {
  const primaryBase = normalizeAddonBase(addon);
  const secondary = [
    ...EXTRA_STREAM_ADDONS,
    ...extraAddons.filter(Boolean).map(u => ({ key: 'custom', name: '', base: normalizeAddonBase(u) })),
  ].filter(a => a.base !== primaryBase);

  const primaryP = getJson(`${primaryBase}/stream/${type}/${enc(id)}.json`, 30 * 60 * 1000)
    .then(({ streams: list = [] }) => list.map(s => mapStream(s)).filter(s => s && (s.infoHash || s.url)));

  const extraPs = secondary.map(a =>
    getJson(`${a.base}/stream/${type}/${enc(id)}.json`, 15 * 60 * 1000, 6000, 1)
      .then(({ streams: list = [] }) => list.map(s => mapStream(s, a.name)).filter(s => s && (s.infoHash || s.url)))
      .catch(() => []),
  );

  const [primaryRes, ...extraRes] = await Promise.allSettled([primaryP, ...extraPs]);
  const primaryList = primaryRes.status === 'fulfilled' ? primaryRes.value : [];
  const extraList = extraRes.flatMap(r => (r.status === 'fulfilled' ? r.value : []));
  if (!primaryList.length && !extraList.length && primaryRes.status === 'rejected') throw primaryRes.reason;

  const seen = new Set();
  const merged = [];
  for (const s of [...primaryList, ...extraList]) {
    const key = s.infoHash ? `h:${s.infoHash.toLowerCase()}:${s.fileIdx ?? 'auto'}` : `u:${s.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(s);
  }
  return merged;
}
