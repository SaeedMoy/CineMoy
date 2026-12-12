// CCloud direct sources: the free Persian catalogue behind the open-source CCloud
// apps (github.com/code3-dev/CCloud-GUI). It returns plain HTTP video files
// (soft-subtitled or Persian-dubbed) instead of magnets, so a Cinemeta title is
// matched by name and year, and its files are listed next to the Torrentio streams.
//
// The catalogue is run by a third party, not by us: it can disappear, it expects
// its own app's client, and its file hosts only answer Iranian networks.
import * as addons from './addons.js';

const API_KEY = '4F5A9C3D9A86FA54EACEDDD635185';
// The project ships these as fallbacks for when the primary domain is blocked.
const API_HOSTS = [
  'https://server-hi-speed-iran.info',
  'https://hostinnegar.com',
  'https://windowsdiba.info',
];
const HEADERS = { 'User-Agent': 'okhttp/4.12.0' };
const QUALITY_ORDER = ['4K', '1080p', '720p', 'SD'];

const cache = new Map();
async function request(path) {
  // The mirrors are equivalent, so ask them all at once and take the first
  // parseable answer: a blocked host must not add its timeout to every call.
  const attempts = API_HOSTS.map(async host => {
    const res = await fetch(host + path, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`${res.status} from ${new URL(host).host}`);
    // The mirrors sometimes answer JSON with a text/html content type.
    return JSON.parse(await res.text());
  });
  try {
    return await Promise.any(attempts);
  } catch (e) {
    throw e.errors?.[0] || new Error('CCloud unreachable');
  }
}

async function getJson(path, ttlMs = 30 * 60 * 1000) {
  const key = path;
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) {
    if (hit.error) throw hit.error;
    return hit.data;
  }
  try {
    const data = await request(path);
    cache.set(key, { data, exp: Date.now() + ttlMs });
    if (cache.size > 300) cache.delete(cache.keys().next().value);
    return data;
  } catch (e) {
    if (hit?.data) return hit.data; // flaky mirror: an older answer beats an error
    cache.set(key, { error: e, exp: Date.now() + 2 * 60 * 1000 }); // don't hammer a dead host
    throw e;
  }
}

const search = q => getJson(`/api/search/${encodeURIComponent(q)}/${API_KEY}/`).then(j => j.posters || []);
const seasons = id => getJson(`/api/season/by/serie/${Number(id) || 0}/${API_KEY}/`);

// ---------------------------------------------------------------- matching
// CCloud titles are mostly the original Latin name; strip punctuation so
// "Fast & Furious" and "fast and furious" still meet.
// No \p{…} escapes here: nodejs-mobile's V8 ships without unicode-property
// data, and one such regex makes it fail to parse the whole server bundle
// (which is what crashed the Android builds of 0.3.5 at startup).
const norm = s => String(s || '')
  .toLowerCase()
  .replace(/[\u0640\u064b-\u065f\u200c]/g, '')
  .replace(/[^0-9A-Za-z\u00C0-\uFFFF]+/g, ' ')
  .trim();

const scoreTitle = (got, want) => {
  if (!got || !want) return 0;
  if (got === want) return 100;
  if (got.startsWith(want) || want.startsWith(got)) return 70;
  if (got.includes(want) || want.includes(got)) return 45;
  return 0;
};

function rank(posters, name, year, wantType) {
  const want = norm(name);
  return (posters || [])
    .map(p => {
      let score = (p.type === wantType ? 40 : 0) + scoreTitle(norm(p.title), want);
      const y = Number(p.year) || 0;
      if (year && y) score += y === year ? 25 : Math.abs(y - year) <= 1 ? 10 : -15;
      return { p, score };
    })
    .filter(x => x.score >= 40)
    .sort((a, b) => b.score - a.score)
    .map(x => x.p);
}

// ---------------------------------------------------------------- sources
const QUALITY = [[/2160|4k|uhd/i, '4K'], [/1080/, '1080p'], [/720/, '720p'], [/480|360/, 'SD']];
const qualityOf = text => (QUALITY.find(([re]) => re.test(text)) || [, 'SD'])[1];
const isTrailer = s => /تیزر|trailer|\/tizer/i.test(`${s.quality} ${s.url}`);
const kindOf = label => (/دوبله|dubbed|\bdub\b/i.test(label) ? 'dub' : /زیرنویس|soft-?sub|subbed|\bsub\b/i.test(label) ? 'sub' : '');

function fileName(url) {
  const tail = String(url || '').split('/').pop().split('?')[0];
  try { return decodeURIComponent(tail); } catch { return tail; }
}

function toStream(src) {
  const url = String(src?.url || '');
  if (!/^https?:\/\//i.test(url) || isTrailer(src)) return null;
  const label = String(src.quality || '')
    .replace(/\(\s*سرور\s*دوم\s*\)/g, ' · سرور دوم')
    .replace(/\s+/g, ' ')
    .trim();
  const file = fileName(url);
  return {
    name: 'CCloud',
    provider: 'ccloud',
    kind: kindOf(label) || kindOf(file),
    quality: qualityOf(`${label} ${file}`),
    release: label || file,
    filename: file,
    source: 'CCloud',
    url,
  };
}

// A series item carries every episode file in one flat list, named SxxExx.
function episodeFiles(poster, season, episode) {
  if (!season || !episode) return [];
  const re = new RegExp(`s0?${season}[ ._-]*e0?${episode}(?!\\d)`, 'i');
  return (poster.sources || []).filter(s => re.test(fileName(s.url)));
}

// Fallback when the flat list is empty: the season index groups files by
// "فصل اول 720 زیرنویس" (season one, 720, subtitled) and so on.
const SEASON_WORDS = Object.entries({
  اول: 1, دوم: 2, سوم: 3, چهارم: 4, پنجم: 5, ششم: 6, هفتم: 7,
  هشتم: 8, نهم: 9, دهم: 10, یازدهم: 11, دوازدهم: 12,
}).sort((a, b) => b[0].length - a[0].length); // یازدهم contains دهم

function seasonNumber(title) {
  const t = String(title || '');
  for (const [word, n] of SEASON_WORDS) if (t.includes(word)) return n;
  const m = t.match(/فصل\s*(\d+)/) || t.match(/season\s*(\d+)/i);
  return m ? Number(m[1]) : 0;
}

async function seasonFiles(seriesId, season, episode) {
  const list = await seasons(seriesId).catch(() => []);
  for (const pool of list.filter(s => seasonNumber(s.title) === season)) {
    const ep = (pool.episodes || []).find((e, i) => {
      const n = Number((String(e.title).match(/\d+/) || [])[0]) || i + 1;
      return n === episode;
    });
    if (ep?.sources?.length) {
      // The label lives on the season ("فصل پنجم 1080 زیرنویس"), not the episode.
      const label = String(pool.title).replace(/فصل\s+\S+\s*/, '');
      return ep.sources.map(s => ({ ...s, quality: s.quality || label }));
    }
  }
  return [];
}

// Returns CineMoy stream rows for one title/episode. `id` may carry a Cinemeta
// episode suffix (tt0903747:5:14); `name`/`year` save a Cinemeta round trip.
export async function sources({ type = 'movie', id = '', name = '', year = 0 } = {}) {
  const [base, s, e] = String(id).split(':');
  const season = Number(s) || 0;
  const episode = Number(e) || 0;

  let title = String(name || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120);
  let yr = Number(String(year).match(/\d{4}/)?.[0]) || 0;
  if (!title) {
    const m = await addons.meta(type, base);
    title = m.name || '';
    yr = Number(String(m.year || '').match(/\d{4}/)?.[0]) || 0;
  }
  if (!title) return [];

  const wantType = type === 'series' ? 'serie' : 'movie';
  const out = [];
  for (const poster of rank(await search(title), title, yr, wantType).slice(0, 5)) {
    let files = wantType === 'movie' ? (poster.sources || []) : episodeFiles(poster, season, episode);
    if (wantType === 'serie' && !files.length) files = await seasonFiles(poster.id, season, episode);
    for (const file of files) {
      const row = toStream(file);
      if (row) out.push(row);
    }
    if (out.length) break;
  }

  const seen = new Set();
  return out
    .filter(row => !seen.has(row.url) && seen.add(row.url))
    .sort((a, b) => QUALITY_ORDER.indexOf(a.quality) - QUALITY_ORDER.indexOf(b.quality)
      || (b.kind === 'dub') - (a.kind === 'dub'))
    .slice(0, 16);
}
