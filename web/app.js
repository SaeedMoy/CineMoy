// CineMoy web client — no build step, so it runs as-is in Electron, browsers and TV web runtimes.
import { t as T, pick, setLang, isFa } from './i18n.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = s => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
const fmtSpeed = b => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB/s' : Math.round(b / 1024) + ' KB/s');
const fmtBytes = b => (!b ? '0 MB' : b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : (b / 1048576).toFixed(0) + ' MB');

// ---------------------------------------------------------------- storage
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('pp.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('pp.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const DEFAULTS = { apiBase: '', torrentio: '', streamAddons: '', subdlKey: '', subLangs: 'fa,en', subAddons: '', subSize: 34, subColor: '#ffffff', subBg: 'rgba(0,0,0,0.52)', autoSub: true, quality: '1080p', ccloud: true, theme: 'dark' };
let settings = { ...DEFAULTS, ...store.get('settings', {}) };
let serverConfig = { ffmpeg: false, defaults: {} };

// ---------------------------------------------------------------- theme
const lightQuery = matchMedia('(prefers-color-scheme: light)');
const resolveTheme = mode => (mode === 'light' ? 'light' : mode === 'system' ? (lightQuery.matches ? 'light' : 'dark') : 'dark');
const SUN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"/></svg>';
const MOON_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';

function applyTheme() {
  const resolved = resolveTheme(settings.theme);
  document.documentElement.dataset.theme = resolved;
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.content = resolved === 'light' ? '#f7f6f2' : '#0c0c0d';
  const label = T(resolved === 'light' ? 'Switch to dark theme' : 'Switch to light theme');
  const icon = resolved === 'light' ? MOON_ICON : SUN_ICON;
  const el = $('#themeBtn');
  if (el) {
    el.innerHTML = icon;
    el.title = label;
    el.setAttribute('aria-label', label);
  }
}

function toggleTheme() {
  const next = resolveTheme(settings.theme) === 'light' ? 'dark' : 'light';
  settings.theme = next;
  store.set('settings', settings);
  applyTheme();
  toast(T(next === 'light' ? 'Light theme' : 'Dark theme'), 1600);
}
lightQuery.addEventListener?.('change', () => { if (settings.theme === 'system') applyTheme(); });

// ---------------------------------------------------------------- language
const savedLang = store.get('lang', null);
let lang = savedLang === 'fa' || savedLang === 'en'
  ? savedLang
  : (navigator.language || '').toLowerCase().startsWith('fa') ? 'fa' : 'en';
setLang(lang);

// Static shell labels live in index.html as data-i18n* attributes; dynamic
// views call T() when they render, so switching language just re-renders.
function applyShell() {
  const root = document.documentElement;
  root.lang = lang;
  root.dir = lang === 'fa' ? 'rtl' : 'ltr';
  document.body.classList.toggle('fa', lang === 'fa');
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = T(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = T(el.dataset.i18nTitle); });
  document.querySelectorAll('[data-i18n-aria]').forEach(el => el.setAttribute('aria-label', T(el.dataset.i18nAria)));
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = T(el.dataset.i18nPlaceholder); });
  const el = $('#langBtn');
  if (el) {
    el.textContent = lang === 'fa' ? 'EN' : 'فا';
    el.title = lang === 'fa' ? 'تغییر به انگلیسی' : 'تغییر به فارسی';
    el.setAttribute('aria-label', lang === 'fa' ? 'Switch to English' : 'Switch to Farsi');
  }
  applyTheme();
}

function switchLang(next) {
  const value = next === 'fa' ? 'fa' : 'en';
  if (value === lang) return;
  lang = value;
  setLang(lang);
  store.set('lang', lang);
  applyShell();
  const overlay = $('#player');
  if (overlay && !overlay.hidden) {
    const panel = $('#panel');
    if (panel) panel.hidden = true;
    toast(lang === 'fa' ? 'زبان فارسی فعال شد' : 'English is on', 1800);
  } else {
    router();
    toast(lang === 'fa' ? 'زبان فارسی فعال شد' : 'English is on', 1800);
  }
}


const api = p => (settings.apiBase || '').replace(/\/+$/, '') + p;
async function getJSON(p) {
  const r = await fetch(api(p));
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}

// Catalog/meta/stream answers are kept for a while, so going Back or reopening a title is instant.
const jsonCache = new Map();
function cachedJSON(p, ttlMs = 10 * 60 * 1000) {
  const hit = jsonCache.get(p);
  if (hit && hit.exp > Date.now()) return hit.promise;
  const promise = getJSON(p);
  jsonCache.set(p, { promise, exp: Date.now() + ttlMs });
  promise.catch(() => jsonCache.delete(p));
  if (jsonCache.size > 300) jsonCache.delete(jsonCache.keys().next().value);
  return promise;
}
const streamsPath = (type, videoId) => `/api/streams/${type}/${encodeURIComponent(videoId)}?addon=${encodeURIComponent(settings.torrentio)}&extra=${encodeURIComponent(settings.streamAddons || '')}`;
const ccloudPath = (meta, videoId) => `/api/ccloud/${meta.type}/${encodeURIComponent(videoId)}?title=${encodeURIComponent(meta.name || '')}&year=${encodeURIComponent(meta.year || '')}`;

// A third-party catalogue must never hold up the source list: after `ms` the
// request is dropped from this view (it keeps running and fills the cache).
const capped = (p, ms = 5000) => Promise.race([p, new Promise(r => setTimeout(() => r([]), ms))]);

// Torrents and CCloud direct files, loaded side by side: one failing must not
// hide the other. `error` is set only when the torrent list itself failed.
async function loadSourceGroups(meta, videoId) {
  const cc = settings.ccloud === false ? Promise.resolve([]) : cachedJSON(ccloudPath(meta, videoId), 15 * 60 * 1000);
  const [torrents, ccloudRows] = await Promise.allSettled([
    cachedJSON(streamsPath(meta.type, videoId), 5 * 60 * 1000),
    capped(cc),
  ]);
  const take = r => (r.status === 'fulfilled' && Array.isArray(r.value) ? r.value : []);
  return {
    torrents: take(torrents),
    ccloud: take(ccloudRows),
    error: torrents.status === 'rejected' ? torrents.reason : null,
  };
}

// Inline icons: symbol characters (♥, ✕…) are missing from many TV fonts.
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const ICON = {
  heart: svg('M12 20.3s-7.3-4.5-9.4-8.9C1.1 8.2 3.1 4.6 6.7 4.6c2.2 0 3.9 1.2 5.3 3.1 1.4-1.9 3.1-3.1 5.3-3.1 3.6 0 5.6 3.6 4.1 6.8-2.1 4.4-9.4 8.9-9.4 8.9z'),
  bookmark: svg('M6.5 3.5h11v17l-5.5-3.8-5.5 3.8z'),
  check: svg('m5 12.5 4.5 4.5L19 7.5'),
  x: svg('M6 6l12 12M18 6 6 18'),
  plus: svg('M12 5v14M5 12h14'),
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" stroke="none" d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" stroke="none" d="M7 5h3.5v14H7zm6.5 0H17v14h-3.5z"/></svg>',
  download: svg('M12 4v11m0 0-4-4m4 4 4-4M4 18.5h16'),
  copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  tv: svg('M3 6h18v11H3zM8 21h8M12 17v4'),
  chevLeft: svg('m15 6-6 6 6 6'),
  chevRight: svg('m9 6 6 6-6 6'),
  kb: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 12.5h.01M10 12.5h.01M14 12.5h.01M18 12.5h.01M8 16h8"/></svg>',
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" stroke="none" d="M12 2.5 14.9 8.4l6.5.9-4.7 4.6 1.1 6.5L12 17.3l-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9z"/></svg>',
  users: svg('M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8m13 10v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75'),
  bolt: svg('M13 2 4 14h7l-1 8 9-12h-7z'),
  arrowUpRight: svg('M7 17 17 7M9 7h8v8'),
};

const kbRowHtml = (inputHtml, targetId, label) =>
  `<div class="input-row">${inputHtml}<button type="button" class="kb-trigger focusable" data-kb="${esc(targetId)}" data-kb-label="${esc(label)}" aria-label="${esc(T('TV Keyboard'))}" title="${esc(T('TV Keyboard'))}">${ICON.kb}</button></div>`;

function toast(msg, ms = 3500) {
  const el = $('#toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.hidden = true), ms);
}

async function copyText(text) {
  if (!text) return toast(T('No link available to copy'));
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return toast(T('Copied link to clipboard'), 2200);
    }
  } catch { /* fallback for HTTP LAN origins */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;opacity:0';
    document.body.append(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    toast(ok ? T('Copied link to clipboard') : T('Could not copy link'), 2200);
  } catch {
    toast(T('Could not copy link'), 2400);
  }
}

function streamCopyUrl(s, meta, video) {
  if (!s) return '';
  if (s.url) return s.url;
  if (!s.infoHash) return '';
  const name = video ? `${meta.name} S${video.season}E${video.episode}` : (meta.name || s.release || s.infoHash);
  const tr = (s.trackers || []).slice(0, 8).map(t => `&tr=${encodeURIComponent(t)}`).join('');
  return `magnet:?xt=urn:btih:${s.infoHash}&dn=${encodeURIComponent(name)}${tr}`;
}

// ---------------------------------------------------------------- progress (continue watching)
const progress = {
  all: () => store.get('progress', {}),
  get: id => progress.all()[id],
  save(entry) {
    const all = progress.all();
    if (entry.dur && entry.pos / entry.dur > 0.93) delete all[entry.id];
    else all[entry.id] = { ...entry, updated: Date.now() };
    store.set('progress', all);
  },
};

// What a list or Continue watching keeps of a title: enough to draw tiles and the hero banner.
const brief = m => ({
  id: m.id, type: m.type, name: m.name, poster: m.poster, background: m.background, logo: m.logo,
  year: m.year, rating: m.rating, runtime: m.runtime, genres: (m.genres || []).slice(0, 3), description: (m.description || '').slice(0, 400),
});

// ---------------------------------------------------------------- library (Favorites + watchlists)
// Stored on this device, like Continue watching. "fav" is the built-in Favorites list; the rest
// are the user's own lists (a "Watchlist" is there to start with, and can be renamed or deleted).
const library = (() => {
  const keyOf = m => `${m.type}:${m.id}`;
  let data = store.get('library', null);
  if (!data?.lists?.some(l => l.id === 'fav')) {
    data = { lists: [{ id: 'fav', name: 'Favorites', items: [] }, { id: 'watch', name: 'Watchlist', items: [] }] };
  }
  const save = () => store.set('library', data);
  const get = id => data.lists.find(l => l.id === id);
  const has = (id, m) => !!get(id)?.items.some(i => keyOf(i) === keyOf(m));
  return {
    lists: () => data.lists,
    get, has,
    isFav: m => has('fav', m),
    listsWith: m => data.lists.filter(l => l.id !== 'fav' && has(l.id, m)),
    // Returns true when the title is now in the list.
    toggle(id, m) {
      const l = get(id);
      if (!l) return false;
      const i = l.items.findIndex(x => keyOf(x) === keyOf(m));
      if (i >= 0) l.items.splice(i, 1); else l.items.unshift({ ...brief(m), added: Date.now() });
      save();
      return i < 0;
    },
    create(name) {
      const l = { id: 'l' + Date.now().toString(36), name, items: [] };
      data.lists.push(l);
      save();
      return l;
    },
    rename(id, name) { const l = get(id); if (l) { l.name = name; save(); } },
    remove(id) { if (id !== 'fav') { data.lists = data.lists.filter(l => l.id !== id); save(); } },
  };
})();

// Stored list names stay English for portability; the two defaults are shown localized.
const listLabel = l => (l.id === 'fav' ? T('Favorites') : (l.id === 'watch' && l.name === 'Watchlist' ? T('Watchlist') : l.name));

// ---------------------------------------------------------------- navigation memory
// Going Back puts focus and scroll positions where they were (the hash is the key).
const navMemory = new Map();
const hashKey = () => location.hash || '#/';
const memoId = el => el && (el.getAttribute('href') || el.dataset.key || el.id) || null;
function rememberView(hash) {
  const a = document.activeElement;
  const rowX = {};
  view.querySelectorAll('.shelf[data-s]').forEach(s => { const r = s.querySelector('.row'); if (r?.scrollLeft) rowX[s.dataset.s] = r.scrollLeft; });
  navMemory.set(hash, {
    focus: a && view.contains(a) ? memoId(a) : null,
    shelf: a && view.contains(a) ? a.closest('.shelf')?.dataset.s : null, // a title can be on several shelves
    y: scrollY, rowsY: $('#rows')?.scrollTop || 0, rowX,
    count: view.querySelectorAll('.grid > .poster-card').length,
  });
  if (navMemory.size > 40) navMemory.delete(navMemory.keys().next().value);
}
// Scroll without the CSS smooth animation.
function jump(el, top, left) {
  el.style.scrollBehavior = 'auto';
  if (top != null) el.scrollTop = top;
  if (left != null) el.scrollLeft = left;
  el.style.scrollBehavior = '';
}
function restoreIn(root, memo) {
  if (!memo) return;
  root.querySelectorAll('.shelf[data-s]').forEach(s => { const x = memo.rowX[s.dataset.s]; if (x) jump(s.querySelector('.row'), null, x); });
  if (!memo.focus || memo.focused) return;
  let scope = root;
  if (memo.shelf) {
    const sel = `.shelf[data-s="${CSS.escape(memo.shelf)}"]`;
    scope = root.matches(sel) ? root : root.querySelector(sel);
  }
  const el = scope && [...scope.querySelectorAll(FOCUSABLE)].find(e => memoId(e) === memo.focus);
  if (!el) return;
  memo.focused = true;
  el.focus({ preventScroll: true });
  // Shelves above it may have changed (a new list, a removed title): bring it into view.
  const rows = $('#rows'), shelf = el.closest('.shelf');
  if (rows && shelf && getComputedStyle(rows).overflowY === 'auto') jump(rows, shelf.offsetTop);
  else el.scrollIntoView({ block: 'nearest' });
  const row = el.closest('.row');
  if (row) {
    const r = row.getBoundingClientRect(), b = el.getBoundingClientRect();
    if (b.left < r.left || b.right > r.right) jump(row, null, row.scrollLeft + b.left - r.left - 40);
  }
}
function syncTopbar() {
  const heroPage = view.dataset.page === 'shelves' || view.dataset.page === 'detail';
  $('#topbar').classList.toggle('solid', !heroPage || scrollY > 24);
}
function setPage(name, html) {
  view.dataset.page = name;
  view.innerHTML = html;
  syncTopbar();
}

// ---------------------------------------------------------------- views
const view = $('#view');
const YEAR = new Date().getFullYear();

const stars = r => (r ? `<span class="stars" aria-label="${esc(T('Rated {rating} of 10', { rating: r }))}">${ICON.star}${esc(r)}</span>` : '');
const runtimeText = r => (r && /^\d+$/.test(String(r)) ? `${r} ${T('min')}` : r || '');
const metaLine = m => [
  stars(m.rating),
  m.year && esc(m.year),
  runtimeText(m.runtime) && esc(runtimeText(m.runtime)),
  (m.genres || []).slice(0, 3).map(g => esc(T(g))).join(', '),
].filter(Boolean).map(x => `<span>${x}</span>`).join('');
const titleHref = (m, videoId) => `#/title/${m.type}/${encodeURIComponent(m.id)}${videoId ? '/' + encodeURIComponent(videoId) : ''}`;

// A shelf is { title, load() → items, href }. list: 'top' (popular), 'imdbRating' (top IMDb), or 'year'.
const cinemeta = (title, type, { list = 'top', genre = '' } = {}) => ({
  title,
  load: () => getJSON(`/api/catalog?type=${type}&list=${list}&genre=${encodeURIComponent(genre)}`),
  href: `#/browse/${type}/${list}/${encodeURIComponent(genre)}`,
});

const addonShelf = (title, addon, type, id) => ({
  title,
  load: () => getJSON(`/api/addon/catalog?addon=${encodeURIComponent(addon)}&type=${encodeURIComponent(type)}&id=${encodeURIComponent(id)}`),
  href: `#/addon/${encodeURIComponent(addon)}/${encodeURIComponent(type)}/${encodeURIComponent(id)}/${encodeURIComponent(title)}`,
});

const genreShelves = (type, genres) => genres.map(g => cinemeta(T(g), type, { genre: g }));
const SHELVES = {
  home: () => [
    cinemeta(T('Popular movies'), 'movie'),
    cinemeta(T('Popular series'), 'series'),
    addonShelf(T('Three Envelopes: today'), 'threeEnvelopes', 'movie', 'envelopes'),
    addonShelf(T('Netflix Popular'), 'balkanio', 'movie', 'nf_movies_popular'),
    addonShelf(T('Apple TV+'), 'balkanio', 'series', 'atv_series'),
    cinemeta(T('Top rated movies (IMDb)'), 'movie', { list: 'imdbRating' }),
    cinemeta(T('Top rated series (IMDb)'), 'series', { list: 'imdbRating' }),
    addonShelf(T('European Hits'), 'balkanio', 'movie', 'eu_hits'),
    addonShelf(T('Turkish Dizi'), 'balkanio', 'series', 'tr_dizi'),
    cinemeta(T('New movies of {year}', { year: YEAR }), 'movie', { list: 'year' }),
    cinemeta(T('New series of {year}', { year: YEAR }), 'series', { list: 'year' }),
    cinemeta(T('Action'), 'movie', { genre: 'Action' }),
    cinemeta(T('Crime series'), 'series', { genre: 'Crime' }),
    cinemeta(T('Comedy'), 'movie', { genre: 'Comedy' }),
    cinemeta(T('Sci-Fi'), 'movie', { genre: 'Sci-Fi' }),
    cinemeta(T('Animation'), 'movie', { genre: 'Animation' }),
  ],
  movie: () => [
    cinemeta(T('Popular'), 'movie'),
    addonShelf(T('Three Envelopes: today'), 'threeEnvelopes', 'movie', 'envelopes'),
    addonShelf(T('Netflix Popular'), 'balkanio', 'movie', 'nf_movies_popular'),
    addonShelf(T('Apple TV+'), 'balkanio', 'movie', 'atv_movies_popular'),
    addonShelf(T('European Hits'), 'balkanio', 'movie', 'eu_hits'),
    addonShelf(T('Turkish Movies'), 'balkanio', 'movie', 'tr_movies'),
    cinemeta(T('Top rated (IMDb)'), 'movie', { list: 'imdbRating' }),
    cinemeta(T('New in {year}', { year: YEAR }), 'movie', { list: 'year' }),
    ...genreShelves('movie', ['Action', 'Comedy', 'Drama', 'Thriller', 'Sci-Fi', 'Horror', 'Romance', 'Animation', 'Documentary']),
  ],
  series: () => [
    cinemeta(T('Popular'), 'series'),
    addonShelf(T('Three Envelopes: this week'), 'threeEnvelopes', 'series', 'envelopes'),
    addonShelf(T('Netflix Popular'), 'balkanio', 'series', 'nf_series'),
    addonShelf(T('Apple TV+'), 'balkanio', 'series', 'atv_series'),
    addonShelf(T('Turkish Dizi'), 'balkanio', 'series', 'tr_dizi'),
    cinemeta(T('Top rated (IMDb)'), 'series', { list: 'imdbRating' }),
    cinemeta(T('New in {year}', { year: YEAR }), 'series', { list: 'year' }),
    ...genreShelves('series', ['Drama', 'Crime', 'Comedy', 'Sci-Fi', 'Thriller', 'Mystery', 'Animation', 'Documentary']),
  ],
};

function setTab(tab) {
  document.querySelectorAll('.tab, .mob-tab[data-tab], #donateBtn').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
}

// Portrait shelf card. `key` lets focus/hover update the hero banner.
const heroItems = new Map();
function rememberHeroItem(key, m) {
  heroItems.set(key, m);
  if (heroItems.size > 400) heroItems.delete(heroItems.keys().next().value);
}
function tile(m, prog) {
  const key = `${m.type}:${m.id}`;
  rememberHeroItem(key, m);
  const pct = prog?.dur ? Math.min(100, (prog.pos / prog.dur) * 100) : 0;
  const img = m.poster || m.background;
  const sub = prog?.season ? `S${prog.season} · E${prog.episode}` : (m.year || '');
  return `<a class="tile focusable" tabindex="0" href="${titleHref(m, prog?.videoId)}" data-key="${esc(key)}">
    <div class="tile-art">${img ? lazyImg(img) : ''}${favMark(m)}${pct ? `<div class="tile-prog"><i style="width:${pct}%"></i></div>` : ''}</div>
    <div class="tile-cap">
      <span>${esc(m.name)}</span>
      <div class="tile-sub">${sub ? `<span>${esc(sub)}</span>` : ''}${m.rating ? `<span class="tile-rating">★ ${esc(m.rating)}</span>` : ''}</div>
    </div>
  </a>`;
}
// Images fade in when they arrive instead of popping in.
const lazyImg = src => `<img class="fade" src="${esc(src)}" alt="" loading="lazy" decoding="async" onload="this.classList.add('in')" onerror="this.remove()">`;
const favMark = m => (library.isFav(m) ? `<span class="fav-mark" title="${esc(T('Favorite'))}">${ICON.heart}</span>` : '');

// Portrait poster (grids).
function poster(m) {
  const key = `${m.type}:${m.id}`;
  rememberHeroItem(key, m);
  return `<a class="poster-card focusable" tabindex="0" href="${titleHref(m)}" data-key="${esc(key)}">
    <div class="poster-art">${m.poster ? lazyImg(m.poster) : ''}${favMark(m)}</div>
    <div class="poster-name">${esc(m.name)}</div>
    <div class="poster-sub">${m.year ? `<span>${esc(m.year)}</span>` : ''}${m.rating ? `<span class="tile-rating">★ ${esc(m.rating)}</span>` : ''}</div>
  </a>`;
}
const skeletonRow = n => Array.from({ length: n }, () => '<div class="tile skeleton"></div>').join('');
const skeletonGrid = n => `<div class="grid skeleton-grid">${Array.from({ length: n }, () => '<div class="poster-art skeleton"></div>').join('')}</div>`;

// ---- shared sorting helpers (Browse, Search, My List)
const parseYear = y => {
  const m = String(y || '').match(/\d{4}/);
  return m ? Number(m[0]) : 0;
};
const SORT_LABELS = {
  default: 'Popular',
  added: 'Recently added',
  'rating-desc': 'IMDb ★',
  'year-desc': 'Year ↓',
  'year-asc': 'Year ↑',
  'name-asc': 'A–Z',
  'name-desc': 'Z–A',
};
const sortLabel = m => T(SORT_LABELS[m] || m);
function sortItems(items, mode, defaultOrderMap) {
  const list = [...items];
  const cmpName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
  if (mode === 'added') return list.sort((a, b) => (b.added || 0) - (a.added || 0));
  if (mode === 'rating-desc') return list.sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0) || cmpName(a, b));
  if (mode === 'year-desc') return list.sort((a, b) => (parseYear(b.year) || 0) - (parseYear(a.year) || 0) || cmpName(a, b));
  if (mode === 'year-asc') return list.sort((a, b) => (parseYear(a.year) || 9999) - (parseYear(b.year) || 9999) || cmpName(a, b));
  if (mode === 'name-asc') return list.sort(cmpName);
  if (mode === 'name-desc') return list.sort((a, b) => cmpName(b, a));
  if (defaultOrderMap) return list.sort((a, b) => (defaultOrderMap.get(`${a.type}:${a.id}`) ?? 0) - (defaultOrderMap.get(`${b.type}:${b.id}`) ?? 0));
  return list;
}
function sortBarHtml(modes, active, label = 'Sort') {
  return `<div class="sort-bar" role="group" aria-label="${esc(T(label))}">
    <span class="sort-label">${esc(T(label))}:</span>
    ${modes.map(m => `<button type="button" class="sort-chip focusable ${m === active ? 'active' : ''}" data-sort="${m}" aria-pressed="${m === active}">${esc(T(SORT_LABELS[m] || m))}</button>`).join('')}
  </div>`;
}
const REDUCED_MOTION = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function reorderDomNodes(container, orderedKeys, modeLabel) {
  if (!container) return;
  const byKey = new Map();
  for (const el of container.children) {
    if (el.dataset?.key) byKey.set(el.dataset.key, el);
  }
  const orderedNodes = orderedKeys.map(k => byKey.get(k)).filter(Boolean);
  if (!orderedNodes.length) return;
  const move = Object.hasOwn(Element.prototype, 'moveBefore')
    ? n => container.moveBefore(n, null)
    : n => container.append(n);
  const apply = () => { for (const n of orderedNodes) move(n); };
  const canAnimate = !REDUCED_MOTION() && orderedNodes.length <= 240;
  if (canAnimate && container.startViewTransition) {
    container.classList.add('vt-active');
    const vt = container.startViewTransition(apply);
    vt.finished.finally(() => container.classList.remove('vt-active'));
  } else if (canAnimate && document.startViewTransition) {
    container.classList.add('vt-active');
    const vt = document.startViewTransition(apply);
    vt.finished.finally(() => container.classList.remove('vt-active'));
  } else {
    apply();
  }
  const status = $('#sortStatus');
  if (status && modeLabel) status.textContent = T('Sorted by {label}, {count} items', { label: modeLabel, count: orderedNodes.length });
}

// ---- hero banner (crossfades between two layers)
let heroLayer = 0, heroTimer, heroKey, heroList = [], heroIdx = 0;
function updateHeroCount() {
  const el = $('#heroCount');
  if (!el) return;
  el.textContent = heroList.length > 1
    ? `${String(heroIdx + 1).padStart(2, '0')} / ${String(heroList.length).padStart(2, '0')}`
    : '';
}
function setHero(m, immediate) {
  const hero = $('#hero');
  if (!hero || !m) return;
  const key = `${m.type}:${m.id}`;
  const idx = heroList.findIndex(x => `${x.type}:${x.id}` === key);
  if (idx >= 0) heroIdx = idx;
  updateHeroCount();
  if (key === heroKey) return;
  clearTimeout(heroTimer);
  heroTimer = setTimeout(() => {
    heroKey = key;
    const layers = hero.querySelectorAll('.hero-bg');
    heroLayer ^= 1;
    const next = layers[heroLayer], prev = layers[heroLayer ^ 1];
    const src = m.background || m.poster || '';
    const show = () => { next.classList.add('on'); prev.classList.remove('on'); };
    next.fetchPriority = 'high';
    if (src) { next.onload = show; next.onerror = show; next.src = src; } else { next.removeAttribute('src'); show(); }
    const info = hero.querySelector('.hero-info');
    info.classList.remove('in');
    void info.offsetWidth;
    const fav = library.isFav(m);
    const eyebrow = m.pos ? T('Continue Watching') : (m.type === 'series' ? T('Featured Series') : T('Featured Movie'));
    info.innerHTML = `
      <div class="hero-meta-top">${esc(eyebrow)}</div>
      ${m.logo ? `<img class="hero-logo" src="${esc(m.logo)}" alt="${esc(m.name)}" onerror="this.outerHTML='<h1>'+this.alt.replace(/</g,'&lt;')+'</h1>'">` : `<h1>${esc(m.name)}</h1>`}
      <div class="meta-line">${metaLine(m)}</div>
      <p class="hero-desc">${esc(m.description || '')}</p>
      <div class="hero-cta">
        <a class="watch-btn focusable" href="${titleHref(m, m.videoId)}">${ICON.play}<span>${m.pos ? T('Resume') : T('Watch Now')}</span></a>
        <button type="button" class="hero-square focusable ${fav ? 'on' : ''}" id="heroFav" aria-label="${fav ? T('Remove from Favorites') : T('Add to Favorites')}" title="${fav ? T('Favorited') : T('Add to Favorites')}">${fav ? ICON.check : ICON.plus}</button>
      </div>`;
    info.classList.add('in');
    const favBtn = $('#heroFav');
    if (favBtn) favBtn.onclick = () => {
      const on = library.toggle('fav', m);
      favBtn.classList.toggle('on', on);
      favBtn.innerHTML = on ? ICON.check : ICON.plus;
      toast(on ? T('Added to Favorites') : T('Removed from Favorites'), 1800);
      syncTvHomeChannels();
    };
  }, immediate ? 0 : 120);
}
const heroMarkup = () => `<section class="hero" id="hero" aria-live="polite">
    <img class="hero-bg" alt=""><img class="hero-bg" alt="">
    <div class="hero-info"></div>
    <div class="hero-pager">
      <span class="hero-count" id="heroCount"></span>
      <button type="button" class="focusable" id="heroPrev" aria-label="${esc(T('Previous featured title'))}">${ICON.chevLeft}</button>
      <button type="button" class="focusable" id="heroNext" aria-label="${esc(T('Next featured title'))}">${ICON.chevRight}</button>
    </div>
  </section>`;

// Resting on a title for a moment fetches its page (and a movie's sources) ahead of the click.
let prefetchTimer;
function prefetch(m) {
  clearTimeout(prefetchTimer);
  if (!m) return;
  prefetchTimer = setTimeout(() => {
    cachedJSON(`/api/meta/${m.type}/${encodeURIComponent(m.id)}`).catch(() => {});
    if (m.type === 'movie') {
      cachedJSON(streamsPath('movie', m.id), 5 * 60 * 1000).catch(() => {});
      if (settings.ccloud !== false) cachedJSON(ccloudPath(m, m.id), 15 * 60 * 1000).catch(() => {});
    }
  }, 700);
}

function bindHero(root) {
  const pick = e => {
    const t = e.target.closest?.('[data-key]');
    if (!t) return;
    const m = heroItems.get(t.dataset.key);
    setHero(m);
    prefetch(m);
  };
  root.addEventListener('focusin', pick);
  root.addEventListener('mouseover', pick);
}

const seeAllTile = (href, title) => `<a class="tile more-tile focusable" tabindex="0" href="${href}"><div class="tile-art"><span>${T('See all')}<br>${esc(title)}</span></div></a>`;

// ---- shelves page: hero banner + rows (Home / Movies / Series)
async function shelves(tab) {
  setTab(tab);
  heroKey = null;
  const memo = navMemory.get(hashKey());
  if (memo) memo.focused = false;
  const cont = tab === 'home' ? Object.values(progress.all()).sort((a, b) => b.updated - a.updated).slice(0, 20) : [];
  const mine = tab === 'home' ? library.lists().filter(l => l.items.length) : [];
  const list = SHELVES[tab]();
  setPage('shelves', `<div class="browse">${heroMarkup()}
    <div class="rows" id="rows">
      ${cont.length ? `<section class="shelf" data-s="cont"><h2>${T('Continue watching')}</h2><div class="row">${cont.map(p => tile(p, p)).join('')}</div></section>` : ''}
      ${mine.map(l => `<section class="shelf" data-s="lib:${esc(l.id)}"><h2>${esc(listLabel(l))} <a class="see-all" href="#/library/${esc(l.id)}" tabindex="-1">${T('See all')} ›</a></h2>
        <div class="row">${l.items.slice(0, 24).map(m => tile(m)).join('')}${l.items.length > 24 ? seeAllTile(`#/library/${esc(l.id)}`, listLabel(l)) : ''}</div></section>`).join('')}
      ${list.map((s, i) => `<section class="shelf" data-s="cat:${i}" data-i="${i}"><h2>${esc(s.title)} <a class="see-all" href="${s.href}" tabindex="-1">${T('See all')} ›</a></h2>
        <div class="row">${skeletonRow(8)}</div></section>`).join('')}
    </div></div>`);
  const rows = $('#rows');
  bindHero(rows);
  heroList = [...cont, ...(mine[0]?.items || [])].slice(0, 16);
  const first = cont[0] || mine[0]?.items[0];
  if (first) setHero(first, true);
  if (memo) { jump(rows, memo.rowsY); scrollTo(0, memo.y); restoreIn(rows, memo); }
  const stepHero = delta => {
    if (!heroList.length) return;
    heroIdx = (heroIdx + delta + heroList.length) % heroList.length;
    setHero(heroList[heroIdx], true);
  };
  if ($('#heroPrev')) $('#heroPrev').onclick = () => stepHero(-1);
  if ($('#heroNext')) $('#heroNext').onclick = () => stepHero(1);

  // Shelves load as they come near the screen: the first rows are not slowed down by the rest.
  let heroSet = !!first;
  const load = async i => {
    const row = view.querySelector(`.shelf[data-i="${i}"] .row`);
    try {
      const items = (await list[i].load()).slice(0, 24);
      if (!row.isConnected) return;
      if (!items.length) return row.closest('.shelf').remove();
      row.innerHTML = items.map(m => tile(m)).join('') + seeAllTile(list[i].href, list[i].title);
      if (i === 0) {
        if (!heroList.length) { heroList = items.slice(0, 12); updateHeroCount(); }
        if (tab === 'home') syncTvHomeChannels(items);
      }
      if (!heroSet) { heroSet = true; setHero(items[0], true); }
      if (memo) restoreIn(row.closest('.shelf'), memo);
      else if (i === 0 && document.activeElement === document.body) row.querySelector('.tile')?.focus({ preventScroll: true });
    } catch {
      if (row.isConnected) row.closest('.shelf').remove();
    }
  };
  // On phones the page itself scrolls; elsewhere the rows area does.
  const scroller = getComputedStyle(rows).overflowY === 'auto' ? rows : null;
  if (!window.IntersectionObserver) return list.forEach((_, i) => load(i));
  const io = new IntersectionObserver(entries => entries.forEach(en => {
    if (!en.isIntersecting) return;
    io.unobserve(en.target);
    load(Number(en.target.dataset.i));
  }), { root: scroller, rootMargin: '0px 0px 700px 0px' });
  rows.querySelectorAll('.shelf[data-i]').forEach(s => io.observe(s));
}

// ---- Donate: the two official ways to support the project
function donatePage() {
  setTab('donate');
  const rial = { href: 'https://reymit.ir/moyplays', label: 'reymit.ir/moyplays' };
  const crypto = { href: 'https://donatr.ee/moy', label: 'donatr.ee/moy' };

  setPage('donate', `<div class="page donate-page">
    <header class="donate-head">
      <h1>${pick('Support CineMoy', 'از CineMoy حمایت کنید')}</h1>
      <p>${pick(
        'CineMoy is free and open-source, with no ads and no subscriptions. If you enjoy using it, you can help cover development time and infrastructure through either option below.',
        'CineMoy رایگان و متن‌باز است؛ بدون تبلیغ و بدون اشتراک. اگر از آن لذت می‌برید، می‌توانید از طریق یکی از دو روش زیر به توسعه و نگهداری پروژه کمک کنید.',
      )}</p>
    </header>

    <div class="donate-grid">
      <article class="donate-card">
        <span class="donate-meta">${pick('Iran · Rial', 'ایران · ریالی')}</span>
        <h2>${pick('Rial donation', 'دونیت ریالی')}</h2>
        <a class="donate-url" href="${rial.href}" target="_blank" rel="noopener"><span>${rial.label}</span>${ICON.arrowUpRight}</a>
        <p>${pick('For viewers in Iran — direct payment in Rials.', 'برای کاربران داخل ایران — پرداخت مستقیم با ریال.')}</p>
        <div class="donate-actions">
          <a class="pill primary focusable" href="${rial.href}" target="_blank" rel="noopener">${pick('Donate in Rials', 'حمایت با ریال')}</a>
          <button type="button" class="pill focusable" data-copy="${rial.href}">${ICON.copy}<span>${pick('Copy link', 'کپی لینک')}</span></button>
        </div>
      </article>

      <article class="donate-card">
        <span class="donate-meta">${pick('Worldwide · Crypto', 'جهانی · کریپتو')}</span>
        <h2>${pick('Crypto donation', 'دونیت کریپتویی')}</h2>
        <a class="donate-url" href="${crypto.href}" target="_blank" rel="noopener"><span>${crypto.label}</span>${ICON.arrowUpRight}</a>
        <p>${pick('For everyone, everywhere — Bitcoin and other cryptocurrencies.', 'برای همه‌جای دنیا — بیت‌کوین و ارزهای دیجیتال دیگر.')}</p>
        <div class="donate-actions">
          <a class="pill primary focusable" href="${crypto.href}" target="_blank" rel="noopener">${pick('Donate with crypto', 'حمایت با کریپتو')}</a>
          <button type="button" class="pill focusable" data-copy="${crypto.href}">${ICON.copy}<span>${pick('Copy link', 'کپی لینک')}</span></button>
        </div>
      </article>
    </div>

    <footer class="donate-foot">
      <strong>${pick('Thank you for supporting CineMoy', 'ممنون که از CineMoy حمایت می‌کنید')}</strong>
      ${pick('Every contribution goes toward development time, servers and subtitle sources.', 'هر حمایتی صرف زمان توسعه، سرورها و منابع زیرنویس می‌شود.')}
    </footer>
  </div>`);
  view.querySelectorAll('[data-copy]').forEach(btn => btn.onclick = () => copyText(btn.dataset.copy));
}

// ---- grid page ("See all")
const GRID_SORT_MODES = ['default', 'rating-desc', 'year-desc', 'year-asc', 'name-asc', 'name-desc'];
async function browse(type, list, genre) {
  setTab(type);
  const kind = type === 'movie' ? T('Movies') : T('Series');
  const year = genre || YEAR;
  let title;
  if (list === 'year') title = T(type === 'movie' ? 'New movies of {year}' : 'New series of {year}', { year });
  else if (list === 'imdbRating') title = (genre ? `${T(genre)} — ` : '') + T(type === 'movie' ? 'Top rated movies (IMDb)' : 'Top rated series (IMDb)');
  else if (isFa()) title = `${genre ? T(genre) : T('Popular')} — ${kind}`;
  else title = `${genre || 'Popular'} ${type === 'movie' ? 'movies' : 'series'}`;
  const memo = navMemory.get(hashKey());
  if (memo) memo.focused = false;
  let sort = GRID_SORT_MODES.includes(store.get('gridSort', 'default')) ? store.get('gridSort', 'default') : 'default';
  setPage('browse', `<div class="page">
    <div class="page-head"><h1 class="page-title">${esc(title)}</h1>${sortBarHtml(GRID_SORT_MODES, sort)}</div>
    <p id="sortStatus" role="status" class="visually-hidden"></p>
    <div id="grid">${skeletonGrid(18)}</div></div>`);
  let items = [];
  let fetchedCount = 0;
  let loadToken = 0;
  const defaultOrder = new Map();

  const currentList = () => (sort === 'rating-desc' && list === 'top' ? 'imdbRating' : list);

  const load = async (token = loadToken) => {
    const more = await cachedJSON(`/api/catalog?type=${type}&list=${currentList()}&genre=${encodeURIComponent(genre)}&skip=${fetchedCount}`);
    if (token !== loadToken) return 0;
    fetchedCount += more.length;
    const fresh = more.filter(m => !items.some(i => i.id === m.id));
    fresh.forEach(m => defaultOrder.set(`${m.type}:${m.id}`, defaultOrder.size));
    items = items.concat(fresh);
    const gridWrap = $('#grid');
    if (!gridWrap) return 0;
    let gridEl = gridWrap.querySelector('.grid:not(.skeleton-grid)');
    if (!gridEl) {
      const sorted = sortItems(items, sort, defaultOrder);
      gridWrap.innerHTML = `<div class="grid">${sorted.map(poster).join('')}</div>
        ${more.length ? `<button class="pill more focusable" id="moreBtn">${T('Load more')}</button>` : ''}`;
    } else {
      const sorted = sortItems(items, sort, defaultOrder);
      const existing = new Set([...gridEl.children].map(c => c.dataset.key));
      const frag = document.createRange().createContextualFragment(fresh.filter(m => !existing.has(`${m.type}:${m.id}`)).map(poster).join(''));
      gridEl.append(frag);
      reorderDomNodes(gridEl, sorted.map(m => `${m.type}:${m.id}`), sortLabel(sort));
      let btn = $('#moreBtn');
      if (more.length && !btn) gridWrap.insertAdjacentHTML('beforeend', `<button class="pill more focusable" id="moreBtn">${T('Load more')}</button>`);
      else if (!more.length && btn) btn.remove();
    }
    const btn = $('#moreBtn');
    if (btn) btn.onclick = () => { const firstNew = fresh[0]; load(loadToken).then(() => (firstNew && gridWrap.querySelector(`[data-key="${CSS.escape(`${firstNew.type}:${firstNew.id}`)}"]`) || gridWrap.querySelector('.poster-card'))?.focus()); };
    return more.length;
  };

  const reloadSorted = async (targetCount = 0) => {
    const token = ++loadToken;
    items = [];
    fetchedCount = 0;
    defaultOrder.clear();
    const gridWrap = $('#grid');
    if (gridWrap) gridWrap.innerHTML = skeletonGrid(18);
    // Non-default sorts fetch a second page upfront so Year/A-Z reflect the deep catalog from scratch.
    const want = targetCount || (sort === 'default' ? 1 : 90);
    for (let n = await load(token); token === loadToken && n && items.length < want;) {
      n = await load(token);
    }
  };

  view.querySelectorAll('.sort-chip').forEach(btn => btn.onclick = () => {
    sort = btn.dataset.sort;
    store.set('gridSort', sort);
    view.querySelectorAll('.sort-chip').forEach(b => {
      const on = b === btn;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on);
    });
    btn.focus();
    reloadSorted().catch(e => {
      if ($('#grid')) $('#grid').innerHTML = `<div class="error">${esc(T('Could not load: {error}', { error: e.message }))}</div>`;
    });
  });

  try {
    // Coming back: reload as many pages as were open, then return to the same spot.
    await reloadSorted(memo ? memo.count : 0);
    if (memo && $('#grid')?.isConnected) { scrollTo(0, memo.y); restoreIn(view, memo); }
  } catch (e) {
    if ($('#grid')) $('#grid').innerHTML = `<div class="error">${esc(T('Could not load: {error}', { error: e.message }))}</div>`;
  }
}

// ---- Addon catalog grid page ("See all" for Balkanio / Three Envelopes / etc.)
async function addonBrowse(addon, type, id, title) {
  setTab(type === 'series' ? 'series' : 'movie');
  setPage('browse', `<div class="page">
    <div class="page-head"><h1 class="page-title">${esc(title || id)}</h1></div>
    <div id="grid">${skeletonGrid(18)}</div></div>`);
  let skip = 0;
  const items = [];
  const load = async () => {
    const more = await cachedJSON(`/api/addon/catalog?addon=${encodeURIComponent(addon)}&type=${encodeURIComponent(type)}&id=${encodeURIComponent(id)}&skip=${skip}`, 10 * 60 * 1000);
    skip += more.length;
    for (const m of more) if (!items.some(x => x.id === m.id)) items.push(m);
    const wrap = $('#grid');
    if (!wrap) return;
    if (!items.length) { wrap.innerHTML = `<div class="empty">${T('No sources found for this title.')}</div>`; return; }
    wrap.innerHTML = `<div class="grid">${items.map(poster).join('')}</div>${more.length >= 15 ? `<button class="pill more focusable" id="moreBtn">${T('Load more')}</button>` : ''}`;
    if ($('#moreBtn')) $('#moreBtn').onclick = () => load().catch(e => toast(T('Could not load more: {error}', { error: e.message })));
  };
  try { await load(); } catch (e) {
    if ($('#grid')) $('#grid').innerHTML = `<div class="error">${esc(T('Could not load: {error}', { error: e.message }))}</div>`;
  }
}

// ---- Live Sports tab (powered by Sports Streams & FayaTV Stremio addons)
let sportsCatalogsCache = null;
async function sportsPage(catKey) {
  setTab('sports');
  if (!sportsCatalogsCache) {
    sportsCatalogsCache = await getJSON('/api/sports/catalogs').catch(() => []);
  }
  const cats = sportsCatalogsCache || [];
  let active = cats.find(c => c.key === catKey) || cats[0];
  setPage('sports', `<div class="page">
    <div class="page-head">
      <h1 class="page-title">${T('Live Sports')}</h1>
      <button type="button" class="pill focusable" id="sportsRefresh">${T('Refresh')}</button>
    </div>
    <div class="chips" id="sportsCats">${cats.map(c => `<button type="button" class="chip focusable ${c.key === active?.key ? 'active' : ''}" data-key="${esc(c.key)}">${esc(T(c.name))}</button>`).join('')}</div>
    <div id="sportsGrid">${skeletonGrid(8)}</div>
  </div>`);

  let loadToken = 0;
  const loadCat = async (cat, bypassCache = false) => {
    if (!cat) return;
    const token = ++loadToken;
    active = cat;
    const box = $('#sportsGrid');
    if (box) box.innerHTML = `<div class="sports-grid">${Array.from({ length: 8 }, () => '<div class="sport-art skeleton"></div>').join('')}</div>`;
    try {
      const path = `/api/addon/catalog?addon=${encodeURIComponent(cat.addon)}&type=${encodeURIComponent(cat.type)}&id=${encodeURIComponent(cat.id)}`;
      const items = bypassCache ? await getJSON(path) : await cachedJSON(path, 45 * 1000);
      if (token !== loadToken || view.dataset.page !== 'sports') return;
      if (!items.length) {
        box.innerHTML = `<div class="empty">${T('No live events right now.')}</div>`;
        return;
      }
      box.innerHTML = `<div class="sports-grid">${items.map((m, i) => `
        <button type="button" class="sport-card focusable" data-si="${i}">
          <div class="sport-art">
            ${m.poster ? lazyImg(m.poster) : ''}
            ${m.isLive || cat.live ? `<span class="live-pill"><i></i>${T('LIVE')}</span>` : ''}
          </div>
          <div class="sport-body">
            <div class="sport-title">${esc(m.name)}</div>
            <div class="sport-meta">${esc(m.year || (m.genres || []).join(' · ') || T(cat.name))}</div>
          </div>
        </button>`).join('')}</div>`;
      box.querySelectorAll('.sport-card').forEach(btn => btn.onclick = () => openSportMatch(items[Number(btn.dataset.si)], cat));
    } catch (e) {
      if (token === loadToken && box) box.innerHTML = `<div class="error">${esc(T('Could not load: {error}', { error: e.message }))}</div>`;
    }
  };

  $('#sportsCats').querySelectorAll('[data-key]').forEach(btn => btn.onclick = () => {
    const next = cats.find(c => c.key === btn.dataset.key);
    if (!next) return;
    history.replaceState(history.state, '', `#/sports/${encodeURIComponent(next.key)}`);
    $('#sportsCats').querySelectorAll('[data-key]').forEach(x => x.classList.toggle('active', x === btn));
    loadCat(next);
  });
  $('#sportsRefresh').onclick = () => { jsonCache.clear(); loadCat(active, true); };
  loadCat(active);
}

async function openSportMatch(item, cat) {
  const addon = item.addon || cat?.addon || 'sportsHighfly';
  const type = item.type || cat?.type || 'sport';
  const d = $('#ask');
  d.innerHTML = `<h1 id="askTitle" style="margin-top:0;font-size:1.2rem">${esc(item.name)}</h1>
    <p class="muted" style="margin-top:-.35rem">${esc(item.year || T('Live stream'))}</p>
    <div id="sportStreams"><div class="empty"><div class="spinner" style="margin:0 auto .8rem"></div>${T('Loading streams…')}</div></div>
    <div class="actions"><button type="button" class="pill focusable" id="sportClose">${T('Cancel')}</button></div>`;
  d.showModal();
  $('#sportClose').onclick = () => d.close();
  try {
    const streams = await getJSON(`/api/addon/streams/${encodeURIComponent(addon)}/${encodeURIComponent(type)}/${encodeURIComponent(item.id)}`);
    const box = $('#sportStreams');
    if (!d.open || !box) return;
    if (!streams.length) {
      box.innerHTML = `<div class="empty">${T('No streams available for this event.')}</div>`;
      return;
    }
    const playSport = s => {
      d.close();
      player.open({
        meta: { id: item.id, type, name: item.name, poster: item.poster, background: item.background, year: item.year || T('LIVE'), videos: [] },
        video: null,
        stream: { ...s, isLive: true },
        resumeAt: 0,
      });
    };
    if (streams.length === 1) return playSport(streams[0]);
    box.innerHTML = `<div class="pick">${streams.map((s, i) => `
      <button type="button" class="opt focusable" data-ss="${i}">
        <div class="t">${esc(s.name || s.release)}</div>
        <div class="p">${esc([s.quality, s.release !== s.name ? s.release : '', s.source].filter(Boolean).join(' · '))}</div>
      </button>`).join('')}</div>`;
    box.querySelectorAll('[data-ss]').forEach(b => b.onclick = () => playSport(streams[Number(b.dataset.ss)]));
    box.querySelector('[data-ss]')?.focus();
  } catch (e) {
    if ($('#sportStreams')) $('#sportStreams').innerHTML = `<div class="error">${esc(T('Could not load: {error}', { error: e.message }))}</div>`;
  }
}

const DISCOVER_GENRES = ['Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family', 'Fantasy', 'History', 'Horror', 'Music', 'Mystery', 'Romance', 'Sci-Fi', 'Thriller', 'War', 'Western'];
async function discoverPage() {
  setTab('discover');
  const memo = navMemory.get(hashKey());
  if (memo) memo.focused = false;
  const saved = store.get('discover', {});
  const state = {
    type: saved.type === 'series' ? 'series' : 'movie',
    genre: typeof saved.genre === 'string' ? saved.genre : '',
    year: /^\d{4}$/.test(String(saved.year || '')) ? String(saved.year) : '',
    sort: GRID_SORT_MODES.includes(saved.sort) ? saved.sort : 'default',
  };
  const saveState = () => store.set('discover', state);

  const quickYears = ['', String(YEAR), String(YEAR - 1), String(YEAR - 2), String(YEAR - 3), String(YEAR - 4), '2020', '2015', '2010', '2000'];
  const allYears = Array.from({ length: YEAR - 1919 }, (_, i) => String(YEAR - i));

  setPage('discover', `<div class="page">
    <div class="page-head">
      <h1 class="page-title">${T('Discover')}</h1>
      ${sortBarHtml(GRID_SORT_MODES, state.sort)}
    </div>
    <p id="sortStatus" role="status" class="visually-hidden"></p>
    <div class="discover-panel" id="discPanel">
      <div class="filter-row">
        <span class="sort-label">${T('Type')}</span>
        <div class="filter-chips" id="discType">
          <button type="button" class="chip focusable ${state.type === 'movie' ? 'active' : ''}" data-type="movie">${T('Movies')}</button>
          <button type="button" class="chip focusable ${state.type === 'series' ? 'active' : ''}" data-type="series">${T('Series')}</button>
        </div>
      </div>
      <div class="filter-row">
        <span class="sort-label">${T('Genre')}</span>
        <div class="filter-chips" id="discGenre">
          <button type="button" class="chip focusable ${state.genre === '' ? 'active' : ''}" data-genre="">${T('All')}</button>
          ${DISCOVER_GENRES.map(g => `<button type="button" class="chip focusable ${state.genre === g ? 'active' : ''}" data-genre="${esc(g)}">${esc(T(g))}</button>`).join('')}
        </div>
      </div>
      <div class="filter-row">
        <span class="sort-label">${T('Year')}</span>
        <div class="filter-chips" id="discYear">
          ${quickYears.map(y => `<button type="button" class="chip focusable ${state.year === y ? 'active' : ''}" data-year="${y}">${y || T('Any')}</button>`).join('')}
          <select id="discYearSel" class="filter-select focusable" aria-label="${esc(T('Specific year'))}">
            <option value="">${T('All years…')}</option>
            ${allYears.map(y => `<option value="${y}" ${state.year === y ? 'selected' : ''}>${y}</option>`).join('')}
          </select>
        </div>
      </div>
    </div>
    <div id="discMeta" class="muted" style="font-size:.86rem;margin:-.4rem 0 1rem"></div>
    <div id="grid">${skeletonGrid(18)}</div></div>`);

  let items = [];
  let fetchedCount = 0;
  let hasMore = false;
  let discToken = 0;
  const defaultOrder = new Map();

  const matchesGenre = (m, g) => !g || (Array.isArray(m.genres) && m.genres.some(x => String(x).toLowerCase() === g.toLowerCase()));

  const fetchBatch = async (token, targetItems) => {
    const startCount = items.length;
    let pages = 0;
    const maxPages = state.year && state.genre ? 4 : 1;
    do {
      const list = state.year ? 'year' : (state.sort === 'rating-desc' ? 'imdbRating' : 'top');
      const catalogGenre = state.year ? state.year : state.genre;
      const more = await cachedJSON(`/api/catalog?type=${state.type}&list=${list}&genre=${encodeURIComponent(catalogGenre)}&skip=${fetchedCount}`);
      if (token !== discToken) return null;
      fetchedCount += more.length;
      hasMore = more.length > 0;
      const filtered = state.year && state.genre ? more.filter(m => matchesGenre(m, state.genre)) : more;
      for (const m of filtered) {
        if (!items.some(i => i.id === m.id)) {
          defaultOrder.set(`${m.type}:${m.id}`, defaultOrder.size);
          items.push(m);
        }
      }
      pages++;
    } while (token === discToken && hasMore && items.length < targetItems && pages < maxPages);
    return items.slice(startCount);
  };

  const renderGrid = (fresh = []) => {
    const gridWrap = $('#grid');
    if (!gridWrap) return;
    const metaEl = $('#discMeta');
    if (metaEl) {
      const parts = [state.type === 'series' ? T('Series') : T('Movies'), state.genre ? T(state.genre) : T('All genres'), state.year || T('All years')];
      metaEl.textContent = `${parts.join(' · ')} — ${T('{count} titles', { count: items.length })}${hasMore ? '+' : ''}`;
    }
    if (!items.length) {
      gridWrap.innerHTML = `<div class="empty">${esc(T('No {type} found matching these filters.', { type: state.type === 'series' ? T('Series') : T('Movies') }))}${hasMore ? ' ' + esc(T('Try loading more or clearing a filter.')) : ''}</div>
        ${hasMore ? `<button class="pill more focusable" id="moreBtn">${T('Search deeper')}</button>` : ''}`;
    } else {
      const sorted = sortItems(items, state.sort, defaultOrder);
      let gridEl = gridWrap.querySelector('.grid:not(.skeleton-grid)');
      if (!gridEl) {
        gridWrap.innerHTML = `<div class="grid">${sorted.map(poster).join('')}</div>
          ${hasMore ? `<button class="pill more focusable" id="moreBtn">${T('Load more')}</button>` : ''}`;
      } else {
        const existing = new Set([...gridEl.children].map(c => c.dataset.key));
        const frag = document.createRange().createContextualFragment(fresh.filter(m => !existing.has(`${m.type}:${m.id}`)).map(poster).join(''));
        gridEl.append(frag);
        reorderDomNodes(gridEl, sorted.map(m => `${m.type}:${m.id}`), sortLabel(state.sort));
        let btn = $('#moreBtn');
        if (hasMore && !btn) gridWrap.insertAdjacentHTML('beforeend', `<button class="pill more focusable" id="moreBtn">${T('Load more')}</button>`);
        else if (!hasMore && btn) btn.remove();
      }
    }
    const btn = $('#moreBtn');
    if (btn) btn.onclick = async () => {
      btn.disabled = true;
      btn.textContent = T('Loading…');
      try {
        const added = await fetchBatch(discToken, items.length + 24);
        if (added === null) return;
        renderGrid(added);
        const firstNew = added[0];
        (firstNew && gridWrap.querySelector(`[data-key="${CSS.escape(`${firstNew.type}:${firstNew.id}`)}"]`) || gridWrap.querySelector('.poster-card'))?.focus();
      } catch (e) {
        toast(T('Could not load more: {error}', { error: e.message }));
      }
    };
  };

  const reloadFromScratch = async (minItems = 0) => {
    const token = ++discToken;
    items = [];
    fetchedCount = 0;
    hasMore = false;
    defaultOrder.clear();
    const gridWrap = $('#grid');
    if (gridWrap) gridWrap.innerHTML = skeletonGrid(18);
    if ($('#discMeta')) $('#discMeta').textContent = T('Loading…');
    const want = minItems || (state.sort === 'default' ? 1 : 90);
    try {
      const added = await fetchBatch(token, want);
      if (added === null) return;
      renderGrid(added);
    } catch (e) {
      if (token === discToken && $('#grid')) $('#grid').innerHTML = `<div class="error">${esc(T('Could not load: {error}', { error: e.message }))}</div>`;
    }
  };

  const syncYearControls = () => {
    $('#discYear').querySelectorAll('[data-year]').forEach(b => b.classList.toggle('active', b.dataset.year === state.year));
    const sel = $('#discYearSel');
    if (sel) sel.value = state.year;
  };

  $('#discType').querySelectorAll('[data-type]').forEach(b => b.onclick = () => {
    state.type = b.dataset.type;
    saveState();
    $('#discType').querySelectorAll('[data-type]').forEach(x => x.classList.toggle('active', x === b));
    reloadFromScratch();
  });
  $('#discGenre').querySelectorAll('[data-genre]').forEach(b => b.onclick = () => {
    state.genre = b.dataset.genre;
    saveState();
    $('#discGenre').querySelectorAll('[data-genre]').forEach(x => x.classList.toggle('active', x === b));
    reloadFromScratch();
  });
  $('#discYear').querySelectorAll('[data-year]').forEach(b => b.onclick = () => {
    state.year = b.dataset.year;
    saveState();
    syncYearControls();
    reloadFromScratch();
  });
  $('#discYearSel').onchange = e => {
    state.year = e.target.value;
    saveState();
    syncYearControls();
    reloadFromScratch();
  };
  view.querySelectorAll('.sort-chip').forEach(btn => btn.onclick = () => {
    state.sort = btn.dataset.sort;
    saveState();
    view.querySelectorAll('.sort-chip').forEach(b => {
      const on = b === btn;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on);
    });
    btn.focus();
    reloadFromScratch();
  });

  await reloadFromScratch(memo ? memo.count : 0);
  if (memo && $('#grid')?.isConnected) { scrollTo(0, memo.y); restoreIn(view, memo); }
}

let searchToken = 0, focusResults = false;
async function search(q) {
  setTab('');
  const token = ++searchToken;
  const input = $('#searchInput');
  if (document.activeElement !== input) input.value = q; // don't fight the user's typing
  updateSearchClear();
  const memo = navMemory.get(hashKey());
  if (memo) memo.focused = false;
  let sort = GRID_SORT_MODES.includes(store.get('gridSort', 'default')) ? store.get('gridSort', 'default') : 'default';
  // While typing, the previous results stay up until the new ones arrive.
  if (view.dataset.page !== 'search') setPage('search', `<div class="page"><div class="page-head"><h1 class="page-title">“${esc(q)}”</h1></div>${skeletonGrid(12)}</div>`);
  try {
    const [movies, series] = await Promise.all(['movie', 'series'].map(t => cachedJSON(`/api/catalog?type=${t}&q=${encodeURIComponent(q)}`)));
    if (token !== searchToken || view.dataset.page !== 'search') return;
    const movieOrder = new Map(movies.map((m, i) => [`${m.type}:${m.id}`, i]));
    const seriesOrder = new Map(series.map((m, i) => [`${m.type}:${m.id}`, i]));
    const sortedMovies = sortItems(movies, sort, movieOrder);
    const sortedSeries = sortItems(series, sort, seriesOrder);
    $('.page').innerHTML = `
      <div class="page-head">
        <h1 class="page-title">“${esc(q)}”</h1>
        ${(movies.length || series.length) ? sortBarHtml(GRID_SORT_MODES, sort) : ''}
      </div>
      <p id="sortStatus" role="status" class="visually-hidden"></p>
      <h2>${T('Movies')}</h2>${sortedMovies.length ? `<div class="grid" id="searchMovies">${sortedMovies.map(poster).join('')}</div>` : `<div class="empty">${T('No movies found')}</div>`}
      <h2>${T('Series')}</h2>${sortedSeries.length ? `<div class="grid" id="searchSeries">${sortedSeries.map(poster).join('')}</div>` : `<div class="empty">${T('No series found')}</div>`}`;
    $('.page').querySelectorAll('.sort-chip').forEach(btn => btn.onclick = () => {
      sort = btn.dataset.sort;
      store.set('gridSort', sort);
      $('.page').querySelectorAll('.sort-chip').forEach(b => {
        const on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on);
      });
      if ($('#searchMovies')) reorderDomNodes($('#searchMovies'), sortItems(movies, sort, movieOrder).map(m => `${m.type}:${m.id}`), sortLabel(sort));
      if ($('#searchSeries')) reorderDomNodes($('#searchSeries'), sortItems(series, sort, seriesOrder).map(m => `${m.type}:${m.id}`));
      btn.focus();
    });
    if (focusResults) { focusResults = false; ($('.page .poster-card') || $('.page .sort-chip'))?.focus(); }
    else if (memo) { scrollTo(0, memo.y); restoreIn(view, memo); }
  } catch (e) {
    if (token === searchToken && view.dataset.page === 'search') $('.page').innerHTML = `<div class="error">${esc(T('Search failed: {error}', { error: e.message }))}</div>`;
  }
}

// ---- My List: Favorites + the user's watchlists
const LIB_SORT_MODES = ['added', 'rating-desc', 'year-desc', 'year-asc', 'name-asc', 'name-desc'];

function libraryPage(id) {
  setTab('library');
  const memo = navMemory.get(hashKey());
  if (memo) memo.focused = false;
  let cur = library.get(id) || library.lists()[0];
  let editing = false;
  setPage('library', `<div class="page library">
    <h1 class="page-title">${T('My List')}</h1>
    <div class="chips lib-tabs" id="libTabs" role="tablist"></div>
    <div class="lib-bar" id="libBar"></div>
    <p id="sortStatus" role="status" class="visually-hidden"></p>
    <div id="libGrid"></div></div>`);

  const show = list => {
    cur = list;
    editing = false;
    history.replaceState(history.state, '', `#/library/${encodeURIComponent(list.id)}`);
    render();
  };
  const render = (focus) => {
    let sort = store.get('libSort', 'added');
    if (!LIB_SORT_MODES.includes(sort)) sort = 'added';
    $('#libTabs').innerHTML = library.lists().map(l => `<button class="chip focusable ${l.id === cur.id ? 'active' : ''}" role="tab" aria-selected="${l.id === cur.id}" data-list="${esc(l.id)}">
        ${l.id === 'fav' ? ICON.heart : ''}${esc(listLabel(l))}<span class="n">${l.items.length}</span></button>`).join('')
      + `<button class="chip focusable add" id="libNew">${ICON.plus}${T('New list')}</button>`;
    $('#libBar').innerHTML = `
      ${cur.items.length ? sortBarHtml(LIB_SORT_MODES, sort) : ''}
      <span class="spacer"></span>
      ${cur.items.length ? `<button class="pill focusable ${editing ? 'primary' : ''}" id="libEdit">${editing ? T('Done') : T('Remove titles')}</button>` : ''}
      ${cur.id !== 'fav' ? `<button class="pill focusable" id="libRename">${T('Rename')}</button><button class="pill focusable danger" id="libDelete">${T('Delete list')}</button>` : ''}`;
    const items = sortItems(cur.items, sort);
    $('#libGrid').innerHTML = items.length
      ? `<div class="grid ${editing ? 'editing' : ''}" id="libCards">${items.map(m => (editing ? removable(m) : poster(m))).join('')}</div>`
      : `<div class="lib-empty">${cur.id === 'fav' ? ICON.heart : ICON.bookmark}
          <h2>${cur.id === 'fav' ? T('No favorites yet') : T('“{name}” is empty', { name: listLabel(cur) })}</h2>
          <p>${cur.id === 'fav' ? T('Open any movie or series and press <b>Favorite</b> to keep it here.') : T('Open any movie or series and press <b>Add to list</b>.')}</p>
          <a class="pill primary focusable" href="#/">${T('Find something to watch')}</a></div>`;

    $('#libTabs').querySelectorAll('[data-list]').forEach(b => b.onclick = () => { show(library.get(b.dataset.list)); $(`#libTabs [data-list="${CSS.escape(cur.id)}"]`)?.focus(); });
    $('#libNew').onclick = async () => {
      const name = await ask({ title: T('New list'), value: '', ok: T('Create'), placeholder: T('e.g. Weekend movies') });
      if (name) { show(library.create(name)); $(`#libTabs [data-list="${CSS.escape(cur.id)}"]`)?.focus(); } else $('#libNew')?.focus();
    };
    $('#libBar').querySelectorAll('.sort-chip').forEach(btn => btn.onclick = () => {
      sort = btn.dataset.sort;
      store.set('libSort', sort);
      $('#libBar').querySelectorAll('.sort-chip').forEach(b => {
        const on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on);
      });
      reorderDomNodes($('#libCards'), sortItems(cur.items, sort).map(m => `${m.type}:${m.id}`), sortLabel(sort));
      btn.focus();
    });
    if ($('#libEdit')) $('#libEdit').onclick = () => { editing = !editing; render('#libEdit'); };
    if ($('#libRename')) $('#libRename').onclick = async () => {
      const name = await ask({ title: T('Rename list'), value: cur.name, ok: T('Save') });
      if (name) library.rename(cur.id, name);
      render('#libRename');
    };
    if ($('#libDelete')) $('#libDelete').onclick = async () => {
      const ok = await ask({
        title: T('Delete “{name}”?', { name: listLabel(cur) }),
        text: cur.items.length ? T('Its {count} titles stay in your other lists.', { count: cur.items.length }) : T('The list is empty.'),
        ok: T('Delete'), danger: true,
      });
      if (!ok) return $('#libDelete')?.focus();
      const name = listLabel(cur);
      library.remove(cur.id);
      show(library.get('fav'));
      $('#libTabs .chip.active')?.focus();
      toast(T('Deleted “{name}”', { name }));
    };
    $('#libGrid').querySelectorAll('.removable').forEach((b, i) => b.onclick = () => {
      const m = cur.items.find(x => `${x.type}:${x.id}` === b.dataset.key);
      if (!m) return;
      library.toggle(cur.id, m);
      toast(T('Removed “{name}”', { name: m.name }), 2200);
      if (!cur.items.length) editing = false;
      render();
      const cards = $('#libGrid').querySelectorAll('.removable');
      (cards[Math.min(i, cards.length - 1)] || $('#libTabs .chip.active')).focus();
    });
    if (typeof focus === 'string') $(focus)?.focus();
  };
  render();
  if (memo) { scrollTo(0, memo.y); restoreIn(view, memo); }
}
const removable = m => `<button class="poster-card removable focusable" data-key="${esc(`${m.type}:${m.id}`)}" aria-label="${esc(T('Remove {name}', { name: m.name }))}">
    <div class="poster-art">${m.poster ? lazyImg(m.poster) : ''}<span class="remove-x">${ICON.x}</span></div>
    <div class="poster-name">${esc(m.name)}</div>
    <div class="poster-sub">${esc(m.year || '')}</div>
  </button>`;

// Small modal for a name or a yes/no question. Resolves to the text, true, or null (cancelled).
function ask({ title, text = '', value, ok = T('OK'), danger = false, placeholder = '' }) {
  const d = $('#ask');
  const withInput = value !== undefined;
  d.innerHTML = `<form id="askForm">
    <h1 id="askTitle" style="margin-top:0;font-size:1.3rem">${esc(title)}</h1>
    ${text ? `<p class="muted">${esc(text)}</p>` : ''}
    ${withInput ? kbRowHtml(`<input id="askInput" class="focusable" maxlength="120" autocomplete="off" value="${esc(value)}" placeholder="${esc(placeholder)}">`, 'askInput', title) : ''}
    <div class="actions"><button type="button" class="pill focusable" id="askCancel">${T('Cancel')}</button>
      <button class="pill primary focusable ${danger ? 'danger' : ''}" id="askOk">${esc(ok)}</button></div></form>`;
  return new Promise(resolve => {
    let result = null;
    d.onclose = () => { d.onclose = null; resolve(result); };
    bindKbTriggers(d);
  if ($('#sPickDlDir')) $('#sPickDlDir').onclick = () => chooseDownloadFolder(next => {
    if ($('#sDlDir')) $('#sDlDir').value = next || currentDownloadDirLabel();
  });
    $('#askCancel').onclick = () => d.close();
    $('#askForm').onsubmit = e => {
      e.preventDefault();
      if (withInput) {
        const v = $('#askInput').value.trim();
        if (!v) return $('#askInput').focus();
        result = v;
      } else result = true;
      d.close();
    };
    d.showModal();
    (withInput ? $('#askInput') : $('#askCancel')).focus();
  });
}

// "Add to list" on a title page: tick the lists this title belongs to, or make a new one.
function openListPicker(meta, onChange) {
  const d = $('#ask');
  d.onclose = () => { d.onclose = null; $('#listBtn')?.focus(); };
  const render = focusId => {
    const lists = library.lists().filter(l => l.id !== 'fav');
    d.innerHTML = `<h1 id="askTitle" style="margin-top:0;font-size:1.3rem">${T('Add to list')}</h1>
      <p class="muted" style="margin-top:-.4rem">${esc(meta.name)}</p>
      <div class="pick">${lists.map(l => {
        const on = library.has(l.id, meta);
        return `<button class="opt focusable ${on ? 'active' : ''}" data-list="${esc(l.id)}" role="checkbox" aria-checked="${on}">
          <span class="box">${on ? ICON.check : ''}</span><span class="t">${esc(listLabel(l))}</span><span class="p">${l.items.length}</span></button>`;
      }).join('')}</div>
      <form class="pick-new" id="pickNew">${kbRowHtml(`<input id="pickName" class="focusable" maxlength="40" autocomplete="off" placeholder="${esc(T('New list name'))}">`, 'pickName', T('New list name'))}
        <button class="pill focusable">${ICON.plus}${T('Create')}</button></form>
      <div class="actions"><button class="pill primary focusable" id="pickDone">${T('Done')}</button></div>`;
    bindKbTriggers(d);
  if ($('#sPickDlDir')) $('#sPickDlDir').onclick = () => chooseDownloadFolder(next => {
    if ($('#sDlDir')) $('#sDlDir').value = next || currentDownloadDirLabel();
  });
    d.querySelectorAll('[data-list]').forEach(b => b.onclick = () => {
      const on = library.toggle(b.dataset.list, meta);
      toast(T(on ? 'Added to {name}' : 'Removed from {name}', { name: listLabel(library.get(b.dataset.list)) }), 1800);
      onChange();
      render(b.dataset.list);
    });
    $('#pickNew').onsubmit = e => {
      e.preventDefault();
      const name = $('#pickName').value.trim();
      if (!name) return $('#pickName').focus();
      const l = library.create(name);
      library.toggle(l.id, meta);
      toast(T('Added to {name}', { name }), 1800);
      onChange();
      render(l.id);
    };
    $('#pickDone').onclick = () => d.close();
    (focusId ? d.querySelector(`[data-list="${CSS.escape(focusId)}"]`) : d.querySelector('.opt') || $('#pickName')).focus();
  };
  render();
  d.showModal();
  (d.querySelector('.opt') || $('#pickName')).focus();
}

// ---------------------------------------------------------------- Android TV Quick Access Channels & Downloads
function syncTvHomeChannels(popularItems = []) {
  try {
    if (!window.CineMoyAndroid?.syncTvChannel) return;
    const pinned = store.get('tvPinned', []);
    const favs = library.get('fav')?.items || [];
    const seen = new Set();
    const channelItems = [];
    for (const m of [...pinned, ...favs, ...popularItems]) {
      if (!m?.id) continue;
      const k = `${m.type}:${m.id}`;
      if (seen.has(k)) continue;
      seen.add(k);
      channelItems.push(brief(m));
      if (channelItems.length >= 20) break;
    }
    const watchNext = Object.values(progress.all()).sort((a, b) => b.updated - a.updated).slice(0, 12);
    window.CineMoyAndroid.syncTvChannel(JSON.stringify({ channel: channelItems, watchNext }));
  } catch { /* non-TV or older Android */ }
}

const isTvPinned = m => store.get('tvPinned', []).some(x => x.type === m.type && x.id === m.id);
function toggleTvPin(meta) {
  const list = store.get('tvPinned', []);
  const idx = list.findIndex(x => x.type === meta.type && x.id === meta.id);
  let added = false;
  if (idx >= 0) list.splice(idx, 1);
  else { list.unshift(brief(meta)); added = true; }
  store.set('tvPinned', list.slice(0, 20));
  if (added && window.CineMoyAndroid?.addToTvHome) {
    window.CineMoyAndroid.addToTvHome(JSON.stringify(brief(meta)));
  } else {
    syncTvHomeChannels();
  }
  toast(added ? T('Added to TV Home quick access') : T('Removed from TV Home quick access'), 2200);
}

function setDlDots(active) {
  for (const dot of [$('#dlDot'), $('#dlDotMob')]) if (dot) dot.hidden = !active;
}
async function refreshDlBadge() {
  try {
    const list = await getJSON('/api/downloads');
    setDlDots(list.some(d => d.state === 'downloading' || d.state === 'connecting'));
  } catch { setDlDots(false); }
}

async function startDownload(meta, video, stream) {
  try {
    const body = {
      infoHash: stream.infoHash || '',
      fileIdx: stream.fileIdx ?? null,
      season: video?.season || 0,
      episode: video?.episode || 0,
      trackers: (stream.trackers || []).slice(0, 8),
      ref: stream.ref || '',
      url: stream.url || '',
      title: meta.name,
      subtitle: video ? `S${video.season} · E${video.episode}${video.title ? ' · ' + video.title : ''}` : String(meta.year || ''),
      type: meta.type,
      imdbId: meta.id,
      videoId: video ? video.id : meta.id,
      poster: meta.poster || '',
      background: meta.background || '',
      year: meta.year || '',
      rating: meta.rating || '',
      filename: stream.filename || stream.release || '',
    };
    const r = await fetch(api('/api/downloads'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    toast(T('Downloading “{name}”', { name: meta.name }), 2600);
    refreshDlBadge();
  } catch (e) {
    toast(T('Download failed: {error}', { error: e.message }), 4500);
  }
}

function currentDownloadDirLabel() {
  if (window.CineMoyAndroid?.getDownloadDirLabel) {
    return window.CineMoyAndroid.getDownloadDirLabel() || T('Default folder');
  }
  return serverConfig.downloadDir || T('Default folder');
}

async function chooseDownloadFolder(onUpdated) {
  if (window.CineMoyAndroid?.pickDownloadDir) {
    window.__cmDownloadDirPicked = label => {
      toast(T('Download folder updated'), 2400);
      if (onUpdated) onUpdated(label);
    };
    window.__cmSaveError = msg => toast(T('Could not change folder: {error}', { error: msg }), 4500);
    window.CineMoyAndroid.pickDownloadDir();
    return;
  }
  let chosen = null;
  if (window.CineMoyDesktop?.chooseDownloadDir) {
    chosen = await window.CineMoyDesktop.chooseDownloadDir(serverConfig.downloadDir || '').catch(() => null);
  } else {
    chosen = await ask({
      title: T('Download folder'),
      text: T('Enter full folder path on this device or server'),
      value: serverConfig.downloadDir || '',
      ok: T('Save'),
    });
  }
  if (!chosen) return;
  try {
    const r = await fetch(api('/api/downloads/dir'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dir: chosen }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    serverConfig.downloadDir = j.dir;
    toast(T('Download folder updated'), 2400);
    if (onUpdated) onUpdated(j.dir);
  } catch (e) {
    toast(T('Could not change folder: {error}', { error: e.message }), 4500);
  }
}

let dlTimer = null;
async function downloadsPage() {
  setTab('downloads');
  clearInterval(dlTimer);
  setPage('downloads', `<div class="page">
    <div class="page-head"><h1 class="page-title">${T('Downloads')}</h1></div>
    <div class="dl-route-bar">
      <div class="dl-route-info">
        <div class="dl-route-label">${T('Download folder')}</div>
        <div class="dl-route-path" id="dlDirPath">${esc(currentDownloadDirLabel())}</div>
      </div>
      <div class="dl-route-acts">
        <button type="button" class="pill focusable" id="dlPickDir">${T('Choose folder…')}</button>
      </div>
    </div>
    <div id="dlList"><div class="skeleton" style="height:5.5rem"></div></div></div>`);

  $('#dlPickDir').onclick = () => chooseDownloadFolder(next => {
    if ($('#dlDirPath')) $('#dlDirPath').textContent = next || currentDownloadDirLabel();
  });

  const render = async () => {
    if (view.dataset.page !== 'downloads') { clearInterval(dlTimer); return; }
    try {
      const list = await getJSON('/api/downloads');
      const box = $('#dlList');
      if (!box) return;
      setDlDots(list.some(d => d.state === 'downloading' || d.state === 'connecting'));
      if (!list.length) {
        box.innerHTML = `<div class="lib-empty">${ICON.download}
          <h2>${T('No downloads yet')}</h2>
          <p>${T('Open any movie or series and click the download icon next to a source to save it for offline playback.')}</p>
          <a class="pill primary focusable" href="#/">${T('Browse titles')}</a></div>`;
        return;
      }
      const focusedKey = document.activeElement?.dataset?.dlAct && `${document.activeElement.dataset.dlAct}:${document.activeElement.dataset.id}`;
      box.innerHTML = `<div class="dl-list">${list.map(d => {
        const pct = Math.round((d.progress || 0) * 100);
        const stateLabel = d.state === 'completed' ? T('Ready offline · {size}', { size: fmtBytes(d.totalBytes || d.downloaded) })
          : d.state === 'downloading' ? T('{pct}% · {speed} · {downloaded} / {total}', { pct, speed: fmtSpeed(d.speed), downloaded: fmtBytes(d.downloaded), total: fmtBytes(d.totalBytes) })
          : d.state === 'connecting' ? T('Connecting to peers…')
          : d.state === 'error' ? T('Error: {error}', { error: d.error || T('Failed') })
          : T('Paused · {pct}% · {downloaded} / {total}', { pct, downloaded: fmtBytes(d.downloaded), total: fmtBytes(d.totalBytes) });
        return `<div class="dl-card" data-dl="${esc(d.id)}">
          <div class="dl-art">${d.poster ? lazyImg(d.poster) : ''}</div>
          <div class="dl-info">
            <div class="dl-title">${esc(d.title)}${d.subtitle ? ` <span class="muted" style="font-weight:400">· ${esc(d.subtitle)}</span>` : ''}</div>
            <div class="dl-sub">${esc(stateLabel)}</div>
            ${d.state !== 'completed' ? `<div class="dl-bar"><i style="width:${pct}%"></i></div>` : ''}
          </div>
          <div class="dl-acts">
            ${d.state === 'completed' ? `<button class="pill primary focusable" data-dl-act="play" data-id="${esc(d.id)}">${ICON.play}<span>${T('Play')}</span></button>
              ${window.CineMoyAndroid?.saveFile
                ? `<button class="pill focusable" data-dl-act="save" data-id="${esc(d.id)}">${T('Save file')}</button>`
                : `<a class="pill focusable" href="${esc(api(`/api/downloads/${d.id}/file`))}" download>${T('Save file')}</a>`}`
              : (d.state === 'downloading' || d.state === 'connecting')
                ? `<button class="pill focusable" data-dl-act="pause" data-id="${esc(d.id)}">${T('Pause')}</button>`
                : `<button class="pill primary focusable" data-dl-act="resume" data-id="${esc(d.id)}">${T('Resume')}</button>`}
            <button class="pill danger focusable" data-dl-act="del" data-id="${esc(d.id)}">${T('Delete')}</button>
          </div>
        </div>`;
      }).join('')}</div>`;

      box.querySelectorAll('[data-dl-act]').forEach(b => b.onclick = async () => {
        const id = b.dataset.id, act = b.dataset.dlAct;
        const item = list.find(x => x.id === id);
        if (act === 'play' && item) {
          return player.open({
            meta: { id: item.imdbId || item.id, type: item.type || 'movie', name: item.title, poster: item.poster, background: item.background, year: item.year, rating: item.rating, videos: [] },
            video: item.season ? { id: item.videoId, season: item.season, episode: item.episode, title: '' } : null,
            stream: { url: api(`/api/downloads/${item.id}/stream`), release: item.fileName, filename: item.fileName, localDownload: true },
            resumeAt: 0,
          });
        }
        if (act === 'save' && item && window.CineMoyAndroid?.saveFile) {
          const ext = (item.fileName || '').split('.').pop().toLowerCase();
          const mime = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo', mov: 'video/quicktime', ts: 'video/mp2t' }[ext] || 'video/*';
          const fileUrl = new URL(api(`/api/downloads/${item.id}/file`), location.href).href;
          window.__cmSaveProgress = pct => toast(T('Saving file… {pct}%', { pct }), 4000);
          window.__cmSaveDone = name => toast(T('Saved “{name}”', { name: name || item.fileName || item.title }), 3500);
          window.__cmSaveError = msg => toast(T('Could not save file: {error}', { error: msg }), 5000);
          const hasChosenDir = !!window.CineMoyAndroid.getDownloadDirLabel?.();
          if (hasChosenDir && window.CineMoyAndroid.saveToDownloadDir) {
            window.CineMoyAndroid.saveToDownloadDir(fileUrl, item.fileName || `${item.title}.mp4`, mime);
          } else {
            window.CineMoyAndroid.saveFile(fileUrl, item.fileName || `${item.title}.mp4`, mime);
          }
          return;
        }
        if (act === 'pause') await fetch(api(`/api/downloads/${id}/pause`), { method: 'POST' });
        else if (act === 'resume') await fetch(api(`/api/downloads/${id}/resume`), { method: 'POST' });
        else if (act === 'del') { await fetch(api(`/api/downloads/${id}`), { method: 'DELETE' }); toast(T('Download removed'), 2000); }
        render();
      });
      if (focusedKey) {
        const [a, i] = focusedKey.split(':');
        box.querySelector(`[data-dl-act="${CSS.escape(a)}"][data-id="${CSS.escape(i)}"]`)?.focus();
      }
    } catch (e) {
      if ($('#dlList')) $('#dlList').innerHTML = `<div class="error">${esc(T('Could not load downloads: {error}', { error: e.message }))}</div>`;
    }
  };
  await render();
  dlTimer = setInterval(render, 1500);
}

function renderLibActions(meta) {
  const box = $('#libActions');
  if (!box) return;
  const fav = library.isFav(meta), lists = library.listsWith(meta);
  const showTvPin = !!window.CineMoyAndroid?.isAndroidTv?.();
  const pinned = showTvPin && isTvPinned(meta);
  box.innerHTML = `
    <button class="pill ghost lib-btn focusable ${fav ? 'on' : ''}" id="favBtn" aria-pressed="${fav}">${ICON.heart}<span>${fav ? T('Favorited') : T('Favorite')}</span></button>
    <button class="pill ghost lib-btn focusable ${lists.length ? 'on' : ''}" id="listBtn">${ICON.bookmark}<span>${lists.length === 1 ? esc(listLabel(lists[0])) : lists.length ? T('In {count} lists', { count: lists.length }) : T('Add to list')}</span></button>
    ${showTvPin ? `<button class="pill ghost lib-btn focusable ${pinned ? 'on' : ''}" id="tvHomeBtn" aria-pressed="${pinned}">${ICON.tv}<span>${pinned ? T('On TV Home') : T('Add to TV Home')}</span></button>` : ''}`;
  $('#favBtn').onclick = () => {
    const on = library.toggle('fav', meta);
    toast(on ? T('Added to Favorites') : T('Removed from Favorites'), 1800);
    renderLibActions(meta);
    $('#favBtn').classList.add('just');
    $('#favBtn').focus();
    syncTvHomeChannels();
  };
  $('#listBtn').onclick = () => openListPicker(meta, () => renderLibActions(meta));
  if ($('#tvHomeBtn')) $('#tvHomeBtn').onclick = () => {
    toggleTvPin(meta);
    renderLibActions(meta);
    $('#tvHomeBtn').focus();
  };
}

const FARSI_AUDIO = /🇮🇷|farsi|persian|dubbed[ ._-]?fa|دوبله/i;
const HARD_CODEC = /x265|hevc|h\.?265|10[ .-]?bit|\bdts(?:[ .-]?hd|ma|x)?\b|truehd|atmos|\be?-?ac-?3\b|\bddp?(?:[ .+]*(?:5\.1|2\.0|7\.1))?\b|\bdd\+|dolby[ ._-]?digital/i;
const SAFE_AUDIO = /\b(aac|mp3|opus|flac)\b|\.mp4\b/i;
const DV_RE = /\b(dolby[ ._-]?vision|dovi|dv)\b/i;
const HDR_RE = /\b(hdr10\+|hdr10plus|hdr10|hdr|hlg)\b/i;
function hdrLabel(s) {
  const text = `${s.release || ''} ${s.filename || ''} ${s.quality || ''}`;
  const dv = DV_RE.test(text);
  const h = text.match(HDR_RE)?.[1]?.toUpperCase().replace('HDR10PLUS', 'HDR10+');
  if (dv && h) return `DV · ${h}`;
  if (dv) return T('Dolby Vision');
  return h || '';
}

const FOREIGN_DUB = /[Ѐ-ӿ]|\b(dub|mvo|avo|rus|ukr|ita|esp|spa|lat|latino|castellano|french|vff|truefrench|hindi|tamil|telugu|multi|dual)\b/i;
const qOf = s => (/4k|2160/i.test(s.quality + s.name) ? '4K' : /1080/.test(s.quality + s.name) ? '1080p' : /720/.test(s.quality + s.name) ? '720p' : 'SD');
const sizeGB = s => {
  const m = /([\d.]+)\s*([KMGT])B/i.exec(s.size || '');
  return m ? Number(m[1]) * { K: 1e-6, M: 1e-3, G: 1, T: 1000 }[m[2].toUpperCase()] : 0;
};
const isHardCodec = s => HARD_CODEC.test(`${s.release} ${s.filename || ''} ${s.quality}`);
// The Android player and ffmpeg compatibility mode decode everything; plain browsers don't.
const canPlayHardCodecs = () => !!window.CineMoyAndroid || serverConfig.ffmpeg;
const QUALITY_ORDER = {
  '1080p': ['1080p', '720p', '4K', 'SD'],
  '4K': ['4K', '1080p', '720p', 'SD'],
  '720p': ['720p', '1080p', 'SD', '4K'],
};

// The source the "Play" button uses: preferred quality, well seeded, playable on this device,
// not needlessly huge. `same` (last used source) and `bingeGroup` (same release as the previous
// episode) win when present.
function pickBest(list, { same, bingeGroup } = {}) {
  if (!list.length) return null;
  const again = same && list.find(s => (same.infoHash ? s.infoHash === same.infoHash && (s.fileIdx ?? null) === (same.fileIdx ?? null) : same.url && s.url === same.url));
  if (again) return again;
  const order = QUALITY_ORDER[settings.quality] || QUALITY_ORDER['1080p'];
  const score = s => {
    let x = order.indexOf(qOf(s)) * 100;
    if (s.infoHash) x += s.seeders < 3 ? 400 : -Math.min(60, Math.log2(s.seeders + 1) * 10);
    else x -= 60; // debrid link: instant
    if (s.provider) x += 90; // torrents stay the default: the direct file hosts can be network-bound or Iran-only
    if (isHardCodec(s) && !canPlayHardCodecs()) x += 350;
    else if (!canPlayHardCodecs() && SAFE_AUDIO.test(`${s.release} ${s.filename || ''}`)) x -= 35;
    if (FARSI_AUDIO.test(s.release + s.filename)) x -= 20;
    else if (FOREIGN_DUB.test(s.release)) x += 120; // likely starts with Russian/Italian/… audio
    if (/remux/i.test(s.release)) x += 40;
    const gb = sizeGB(s);
    if (gb > 20) x += 30;
    if (gb > 40) x += 40;
    if (bingeGroup && s.bingeGroup === bingeGroup) x -= 150;
    return x;
  };
  return list.map(s => [score(s), s]).reduce((a, b) => (b[0] < a[0] ? b : a))[1];
}

async function detail(type, id, videoId) {
  setTab(type);
  scrollTo(0, 0);
  const metaP = cachedJSON(`/api/meta/${type}/${encodeURIComponent(id)}`);
  // Prefetched titles render straight away; others show a placeholder first.
  const ready = await Promise.race([metaP.then(() => true, () => true), new Promise(r => setTimeout(r, 30, false))]);
  if (!ready) setPage('detail', `<div class="detail"><section class="hero detail-hero"><div class="hero-info in"><div class="skeleton" style="height:3.5rem;width:22rem;max-width:80%"></div></div></section></div>`);
  let meta;
  try { meta = await metaP; }
  catch (e) { setPage('detail', `<div class="page"><div class="error">${esc(T('Could not load title: {error}', { error: e.message }))}</div></div>`); return; }
  if (location.hash.indexOf(`#/title/${type}/${encodeURIComponent(id)}`) !== 0) return; // navigated away meanwhile

  const saved = progress.get(meta.id);
  setPage('detail', `<div class="detail">
    <section class="hero detail-hero">
      ${meta.background || meta.poster ? `<img class="hero-bg on" src="${esc(meta.background || meta.poster)}" alt="">` : ''}
      <div class="hero-info in">
        ${meta.logo ? `<img class="hero-logo" src="${esc(meta.logo)}" alt="${esc(meta.name)}" onerror="this.outerHTML='<h1>'+this.alt.replace(/</g,'&lt;')+'</h1>'">` : `<h1>${esc(meta.name)}</h1>`}
        <div class="meta-line">${metaLine(meta)}</div>
        <p class="hero-desc full">${esc(meta.description || '')}</p>
        ${meta.cast.length ? `<p class="cast">${esc(meta.cast.slice(0, 5).join(', '))}</p>` : ''}
        <div class="hero-actions"><div class="play-slot" id="heroActions"></div><div class="lib-actions" id="libActions"></div></div>
      </div>
    </section>
    <div class="detail-body ${type === 'series' ? 'split' : ''}">
      ${type === 'series' ? `<div><h2>${T('Episodes')}</h2><select class="season focusable" id="seasonSel"></select><div class="episodes" id="eps"></div></div>` : ''}
      <div><h2 id="srcTitle">${T('Sources')}</h2><div class="chips" id="pChips"></div><div class="chips" id="qChips"></div><div class="sources" id="sources"></div></div>
    </div></div>`);
  renderLibActions(meta);

  if (type === 'movie') return loadSources(meta, null);

  if (!meta.videos.length) { $('#sources').innerHTML = `<div class="empty">${T('No episodes listed.')}</div>`; return; }
  const seasons = [...new Set(meta.videos.map(v => v.season))];
  let current = meta.videos.find(v => v.id === videoId) || meta.videos.find(v => v.id === saved?.videoId) || meta.videos[0];
  const sel = $('#seasonSel');
  sel.innerHTML = seasons.map(s => `<option value="${s}">${T('Season {season}', { season: s })}</option>`).join('');
  sel.value = current.season;

  const renderEps = () => {
    const eps = meta.videos.filter(v => v.season === Number(sel.value));
    $('#eps').innerHTML = eps.map(v => `
      <button class="ep focusable ${v.id === current.id ? 'active' : ''}" data-id="${esc(v.id)}">
        <span class="ep-art">${v.thumbnail ? lazyImg(v.thumbnail) : ''}</span>
        <div style="text-align:left"><div class="n">${T('Episode {episode}', { episode: v.episode })}${v.released ? ' · ' + new Date(v.released).toLocaleDateString(isFa() ? 'fa-IR' : undefined) : ''}</div><div>${esc(v.title || '')}</div></div>
      </button>`).join('');
    $('#eps').querySelectorAll('.ep').forEach(b => b.onclick = () => {
      current = meta.videos.find(v => v.id === b.dataset.id);
      history.replaceState(null, '', `#/title/series/${encodeURIComponent(meta.id)}/${encodeURIComponent(current.id)}`);
      $('#eps').querySelectorAll('.ep').forEach(x => x.classList.toggle('active', x === b));
      loadSources(meta, current);
    });
  };
  sel.onchange = renderEps;
  renderEps();
  $('#eps .ep.active')?.scrollIntoView({ block: 'nearest' });
  loadSources(meta, current);
}

let sourcesToken = 0;
async function loadSources(meta, video) {
  const token = ++sourcesToken;
  const box = $('#sources');
  const actions = $('#heroActions');
  const videoId = video ? video.id : meta.id;
  const epLabel = video ? ` S${video.season} E${video.episode}` : '';
  $('#srcTitle').textContent = video ? T('Sources · S{season} E{episode}', { season: video.season, episode: video.episode }) : T('Sources');
  $('#pChips').innerHTML = '';
  $('#qChips').innerHTML = '';
  box.innerHTML = Array.from({ length: 5 }, () => '<div class="skeleton" style="height:4.2rem"></div>').join('');
  actions.innerHTML = `<button class="pill primary play-btn" disabled>${T('Finding the best source…')}</button>`;
  const { torrents, ccloud: ccloudRows, error } = await loadSourceGroups(meta, videoId);
  if (token !== sourcesToken) return;
  const list = [...torrents, ...ccloudRows];
  if (!list.length) {
    box.innerHTML = error
      ? `<div class="error">${esc(T('Torrentio error: {error}', { error: error.message }))}</div>`
      : `<div class="empty">${T('No sources found for this title.')}</div>`;
    actions.innerHTML = '';
    return;
  }

  // One-click play: resume with the same source if there is saved progress for this video.
  const saved = progress.get(meta.id);
  const resume = saved?.videoId === videoId && saved.pos > 30 ? saved : null;
  const best = pickBest(list, { same: resume?.src });
  const bestTag = best.provider ? T('Direct') : best.infoHash ? `${best.seeders} ${T('peers')}` : 'Debrid';
  const facts = [qOf(best), best.size, bestTag].filter(Boolean).map(esc).join(' · ');
  actions.innerHTML = `<button class="pill primary play-btn focusable" id="playBest">${ICON.play}<span>${resume ? T('Resume{episode} · {time}', { episode: epLabel, time: fmtTime(resume.pos) }) : T('Play{episode}', { episode: epLabel })}</span></button>
    <button class="pill ghost lib-btn focusable" id="dlBest">${ICON.download}<span>${T('Download')}</span></button>
    <span class="play-src">${facts}</span>`;
  $('#playBest').onclick = () => player.open({ meta, video, stream: best });
  $('#dlBest').onclick = () => startDownload(meta, video, best);
  // On a TV nothing is focused after navigation: start on the Play button.
  if (!view.contains(document.activeElement) || document.activeElement === document.body) $('#playBest').focus();

  // "All / Torrents / CCloud" stays out of the way until both kinds are present.
  let provider = 'all';
  let filter = 'All';
  const providerRows = () => (provider === 'all' ? list : list.filter(s => (provider === 'torrent' ? !s.provider : s.provider === provider)));

  const renderChips = () => {
    const rows = providerRows();
    const hasHdr = rows.some(s => !!hdrLabel(s));
    const qualities = ['All', ...['4K', '1080p', '720p', 'SD'].filter(q => rows.some(s => qOf(s) === q)), ...(hasHdr ? ['HDR'] : [])];
    if (!qualities.includes(filter)) filter = 'All';
    $('#qChips').innerHTML = qualities.map(q => `<button class="chip focusable ${q === filter ? 'active' : ''}" data-q="${q}">${esc(T(q))}</button>`).join('');
    $('#qChips').querySelectorAll('.chip').forEach(c => c.onclick = () => {
      filter = c.dataset.q;
      $('#qChips').querySelectorAll('.chip').forEach(x => x.classList.toggle('active', x === c));
      render();
    });
  };

  const render = () => {
    const shown = providerRows().filter(s => filter === 'All' || (filter === 'HDR' ? !!hdrLabel(s) : qOf(s) === filter));
    box.innerHTML = (error && !torrents.length ? `<div class="hint">${esc(T('Torrents unavailable: {error}', { error: error.message }))}</div>` : '')
      + (shown.map(s => {
        const q = qOf(s);
        const hdr = hdrLabel(s);
        const idx = list.indexOf(s);
        const farsi = s.provider === 'ccloud'
          ? (s.kind === 'dub'
            ? `<span class="badge fa">${T('Farsi audio')}</span>`
            : s.kind === 'sub' ? `<span class="badge">${T('Farsi subtitles')}</span>` : '')
          : FARSI_AUDIO.test(s.release + s.filename) ? `<span class="badge fa">${T('Farsi audio')}</span>` : '';
        return `<div class="src-row">
          <button class="src focusable" data-i="${idx}">
            <div class="q ${q === '4K' ? 'k4' : q === '1080p' ? 'p1080' : ''}">${q}</div>
            <div><div class="rel">${esc(s.release)}</div>
              <div class="facts">${s === best ? `<span class="badge best">${T('Best pick')}</span>` : ''}${hdr ? `<span class="badge hdr">${esc(hdr)}</span>` : ''}${s.size ? `<span>${esc(s.size)}</span>` : ''}${s.infoHash ? `<span class="fact-item seed">${ICON.users}${s.seeders}</span>` : `<span class="fact-item seed">${ICON.bolt}${s.provider ? T('Direct') : 'Debrid'}</span>`}
                ${s.source ? `<span>${esc(s.source)}</span>` : ''}
                ${farsi}
                ${isHardCodec(s) && !canPlayHardCodecs() ? `<span class="badge warn" title="${esc(T('Browsers usually cannot decode this codec. Install ffmpeg on the server.'))}">${T('may not play')}</span>` : ''}
              </div></div>
            <div class="src-play-ico">${ICON.play}</div>
          </button>
          <button class="src-dl focusable" data-dl-i="${idx}" title="${esc(T('Download'))}" aria-label="${esc(T('Download {name}', { name: s.release }))}">${ICON.download}</button>
          <button class="src-copy focusable" data-copy-i="${idx}" title="${esc(T('Copy link'))}" aria-label="${esc(T('Copy link for {name}', { name: s.release }))}">${ICON.copy}</button>
        </div>`;
      }).join('') || `<div class="empty">${T('No sources in this quality.')}</div>`);
    box.querySelectorAll('.src').forEach(b => b.onclick = () => player.open({ meta, video, stream: list[b.dataset.i] }));
    box.querySelectorAll('.src-dl').forEach(b => b.onclick = () => startDownload(meta, video, list[b.dataset.dlI]));
    box.querySelectorAll('.src-copy').forEach(b => b.onclick = () => copyText(streamCopyUrl(list[b.dataset.copyI], meta, video)));
  };

  const providerTabs = [
    ['all', T('All sources')],
    ...(torrents.length ? [['torrent', T('Torrents')]] : []),
    ...(ccloudRows.length ? [['ccloud', T('Direct')]] : []),
  ];
  if (providerTabs.length > 1) {
    $('#pChips').innerHTML = providerTabs.map(([v, l]) => `<button class="chip focusable ${v === provider ? 'active' : ''}" data-p="${v}">${esc(l)}</button>`).join('');
    $('#pChips').querySelectorAll('.chip').forEach(c => c.onclick = () => {
      provider = c.dataset.p;
      filter = 'All';
      $('#pChips').querySelectorAll('.chip').forEach(x => x.classList.toggle('active', x === c));
      renderChips();
      render();
    });
  }
  renderChips();
  render();
}

// ---------------------------------------------------------------- player
function applySubStyle() {
  const s = document.documentElement.style;
  s.setProperty('--sub-size', Math.round((settings.subSize || 34) * (innerWidth < 800 ? 0.6 : innerWidth / 1600)) + 'px');
  s.setProperty('--sub-color', settings.subColor || '#ffffff');
  s.setProperty('--sub-bg', settings.subBg ?? 'rgba(0, 0, 0, .52)');
}
addEventListener('resize', applySubStyle);
applySubStyle();

const player = (() => {
  const root = $('#player'), video = $('#video'), overlay = $('#subOverlay'), panel = $('#panel');
  const loading = $('#loading'), audioNotice = $('#audioNotice');
  let st = null;          // current session state
  let idleTimer, statusTimer, rafId, saveTimer, lastSubHtml = '';

  const isCompat = () => st?.mode === 'compat';
  const now = () => (isCompat() ? st.offset + video.currentTime : video.currentTime);
  const total = () => (isCompat() || !isFinite(video.duration) ? st?.probe?.duration || 0 : video.duration);

  function hideAudioNotice() {
    if (!audioNotice) return;
    audioNotice.hidden = true;
    audioNotice.innerHTML = '';
  }

  async function openInExternalPlayer() {
    if (!st) return;
    const absUrl = new URL(st.directUrl, location.href).href;
    if (window.CineMoyDesktop?.openExternalPlayer) {
      const res = await window.CineMoyDesktop.openExternalPlayer(absUrl).catch(() => ({ ok: false }));
      if (res?.ok) {
        st.handedToExternal = true;
        video.pause();
        hideAudioNotice();
        toast(T('Opened in {player}', { player: res.player }), 3500);
        return;
      }
      await copyText(absUrl);
      toast(T('No external player (VLC / mpv) found. Stream link copied — paste it in your player.'), 5500);
      return;
    }
    await copyText(absUrl);
  }

  function showAudioNotice() {
    if (!audioNotice || !st) return;
    const hasDesktop = !!window.CineMoyDesktop?.openExternalPlayer;
    audioNotice.innerHTML = `
      <span class="notice-msg">${esc(T('No audio detected for this file (likely Dolby/AC3/DTS).'))}</span>
      <div class="notice-acts">
        ${hasDesktop
          ? `<button type="button" class="pill primary focusable" id="anExt">${esc(T('Open in external player'))}</button>`
          : `<button type="button" class="pill primary focusable" id="anCopy">${esc(T('Copy link'))}</button>`}
        <button type="button" class="pill focusable" id="anBack">${esc(T('Choose another source'))}</button>
        <button type="button" class="pill focusable" id="anClose" aria-label="${esc(T('Cancel'))}">✕</button>
      </div>`;
    audioNotice.hidden = false;
    if ($('#anExt')) $('#anExt').onclick = openInExternalPlayer;
    if ($('#anCopy')) $('#anCopy').onclick = openInExternalPlayer;
    $('#anBack').onclick = close;
    $('#anClose').onclick = hideAudioNotice;
  }

  function showLoading(text) {
    if (!$('#loadingText')) resetLoading(); // an error message replaced the spinner
    loading.hidden = false;
    $('#loadingText').textContent = text;
  }
  function hideLoading() { loading.hidden = true; }
  function showError(msg) {
    loading.hidden = false;
    loading.style.pointerEvents = 'auto';
    loading.innerHTML = `<div class="error" style="font-size:1.1rem">${esc(msg)}</div>
      <button class="pill primary focusable" id="errBack">${T('Choose another source')}</button>`;
    $('#errBack').onclick = close;
    $('#errBack').focus();
  }
  function resetLoading() {
    loading.style.pointerEvents = 'none';
    loading.innerHTML = '<div class="spinner"></div><div id="loadingText"></div>';
  }

  function wake() {
    root.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (!video.paused && panel.hidden) root.classList.add('idle'); }, 3500);
  }

  function transcodeUrl(start) {
    return api(`/transcode?${st.srcQuery}&start=${Math.floor(start)}&audio=${st.audio}`);
  }

  let hlsLoader = null;
  function ensureHls() {
    if (window.Hls) return Promise.resolve(window.Hls);
    if (hlsLoader) return hlsLoader;
    hlsLoader = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';
      s.onload = () => (window.Hls ? resolve(window.Hls) : reject(new Error('hls.js missing')));
      s.onerror = () => { hlsLoader = null; reject(new Error('Could not load HLS player')); };
      document.head.append(s);
    });
    return hlsLoader;
  }

  function destroyHls() {
    if (st?.hls) { try { st.hls.destroy(); } catch {} st.hls = null; }
  }

  async function setSource(start = 0) {
    destroyHls();
    if (isCompat()) {
      st.offset = start;
      video.src = transcodeUrl(start);
    } else if (st.isHls && !video.canPlayType('application/vnd.apple.mpegurl')) {
      const session = st;
      try {
        const Hls = await ensureHls();
        if (st !== session) return;
        if (Hls.isSupported()) {
          const hls = new Hls({ enableWorker: true, lowLatencyMode: true });
          st.hls = hls;
          hls.loadSource(st.directUrl);
          hls.attachMedia(video);
          hls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
          hls.on(Hls.Events.ERROR, (_, data) => {
            if (!data.fatal || st !== session) return;
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
            else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
            else {
              destroyHls();
              if (!switchToCompat(T('Format not supported directly, converting with ffmpeg…'))) {
                showError(T('Playback failed. The torrent may have too few peers. Try another source.'));
              }
            }
          });
          return;
        }
      } catch { /* fall through to direct/compat */ }
      video.src = st.directUrl;
    } else {
      video.src = st.directUrl;
      if (start) video.addEventListener('loadedmetadata', () => (video.currentTime = start), { once: true });
    }
    video.play().catch(() => {});
  }

  function switchToCompat(reason) {
    if (isCompat() || !serverConfig.ffmpeg) return false;
    const at = now();
    st.mode = 'compat';
    toast(reason || T('Using compatibility mode (ffmpeg)'));
    showLoading(T('Converting video for this device…'));
    setSource(at);
    return true;
  }

  function seekTo(t) {
    t = Math.max(0, Math.min(t, (total() || Infinity) - 1));
    if (isCompat()) {
      const rel = t - st.offset;
      const buffered = [...Array(video.buffered.length).keys()].some(i => rel >= video.buffered.start(i) && rel <= video.buffered.end(i));
      if (buffered) video.currentTime = rel; else { showLoading(T('Seeking…')); setSource(t); }
    } else video.currentTime = t;
    wake();
  }

  async function open({ meta, video: ep, stream, resumeAt }) {
    if (st) teardown();
    const sid = ep ? { s: ep.season, e: ep.episode } : { s: 0, e: 0 };
    let directUrl, srcQuery;
    const isHls = !!(stream.isHls || /\.m3u8(\?|$)/i.test(stream.url || ''));
    if (stream.proxyUrl) {
      directUrl = api(stream.proxyUrl);
      srcQuery = `ref=${stream.ref}`;
    } else if (stream.url) {
      directUrl = stream.url;
      srcQuery = `ref=${stream.ref}`;
    } else {
      const q = new URLSearchParams(sid);
      (stream.trackers || []).slice(0, 6).forEach(t => q.append('tr', t));
      directUrl = api(`/stream/${stream.infoHash}/${stream.fileIdx ?? 'auto'}?${q}`);
      srcQuery = `hash=${stream.infoHash}&idx=${stream.fileIdx ?? ''}&${q}`;
    }
    const videoId = ep ? ep.id : meta.id;
    const saved = stream.isLive ? null : progress.get(meta.id);
    if (resumeAt == null && saved?.videoId === videoId && saved.pos > 30) resumeAt = saved.pos;

    st = { meta, ep, stream, directUrl, srcQuery, videoId, isHls, hls: null, mode: 'direct', offset: 0, audio: 0, delay: 0, probe: null, subs: null, subRef: null, cues: [], engineError: null, audioChecked: false, handedToExternal: false };
    st.returnFocus = document.activeElement;
    if (window.CineMoyAndroid) return openNative(resumeAt);

    $('#pTitle').textContent = meta.name;
    $('#pSubTitle').textContent = ep ? `S${ep.season} · E${ep.episode}${ep.title ? ' · ' + ep.title : ''}` : (stream.isLive ? T('Live stream') : stream.localDownload ? T('Offline download') : String(meta.year || ''));
    $('#pNext').hidden = !nextEpisode();
    $('#pAudio').hidden = true;
    $('#pSubs').hidden = !!stream.isLive;
    if ($('#pExt')) $('#pExt').hidden = !window.CineMoyDesktop?.openExternalPlayer;
    hideAudioNotice();
    panel.hidden = true;
    root.hidden = false;
    document.body.style.overflow = 'hidden';
    history.pushState({ player: true }, '', location.hash);
    resetLoading();
    showLoading(stream.infoHash ? T('Connecting to peers…') : T('Loading…'));
    wake();
    $('#pPlay').focus();
    // Fire-and-forget: on some platforms this promise never settles without a user gesture.
    try { root.requestFullscreen?.()?.catch(() => {}); } catch { /* not supported (e.g. TV) */ }

    if (stream.infoHash && serverConfig.torrent && !serverConfig.torrent.ok) {
      const msg = serverConfig.torrent.error || 'WebTorrent engine stopped';
      st.engineError = msg;
      showError(T('Torrent engine error: {error}', { error: msg }));
      return;
    }

    if (stream.infoHash) pollStatus(stream.infoHash);
    if (!stream.isLive) loadSubtitleList();
    rafId = requestAnimationFrame(tick);
    if (!stream.isLive) saveTimer = setInterval(saveProgress, 5000);

    const session = st;
    if (serverConfig.ffmpeg && !isHls && !stream.isLive) {
      showLoading(stream.infoHash ? T('Connecting to peers & reading file info…') : T('Reading file info…'));
      try {
        st.probe = await getJSON(`/api/probe?${srcQuery}`);
      } catch { /* fall back to direct play */ }
      if (st !== session) return;
      if (st.probe && !st.probe.browserSafe) st.mode = 'compat';
      renderAudioButton();
    }
    if (resumeAt) toast(T('Resuming from {time}', { time: fmtTime(resumeAt) }));
    setSource(resumeAt || 0);
  }

  function pollStatus(hash) {
    const tick = async () => {
      try {
        const s = await getJSON(`/api/status/${hash}`);
        if (s.engineError && st) {
          st.engineError = s.engineError;
          showError(T('Torrent engine error: {error}', { error: s.engineError }));
          clearInterval(statusTimer);
          return;
        }
        if (s.state === 'idle') return;
        const txt = T('{peers} peers · ⬇ {speed}', { peers: s.peers, speed: fmtSpeed(s.downloadSpeed) });
        $('#pStats').textContent = txt;
        if (!loading.hidden && $('#loadingText')) $('#loadingText').textContent = (s.state === 'ready' ? T('Buffering…') : T('Connecting to peers…')) + '\n' + txt;
      } catch { /* server busy */ }
    };
    tick();
    statusTimer = setInterval(tick, 1500);
  }

  function renderAudioButton() {
    const tracks = st.probe?.audio || [];
    $('#pAudio').hidden = tracks.length < 2;
  }

  // -------- subtitles
  // Sorted by the server: language, then how closely the subtitle's release matches this file.
  function searchSubtitles() {
    const p = new URLSearchParams({
      langs: settings.subLangs || 'fa', subdl: settings.subdlKey || '', addons: settings.subAddons || '',
      release: st.stream.filename || st.stream.release || '',
    });
    return getJSON(`/api/subtitles/${st.meta.type}/${encodeURIComponent(st.videoId)}?${p}`);
  }
  const MATCH = 6; // same release group + similar name (see matchScore on the server)

  async function loadSubtitleList() {
    const session = st;
    try {
      const res = await searchSubtitles();
      if (st !== session) return;
      st.subs = res.subtitles;
      st.subErrors = res.errors;
      const first = st.subs.find(s => s.lang === 'fa');
      if (settings.autoSub && first) selectSub(first.ref, true);
      else if (!first && settings.subLangs.includes('fa')) toast(T('No Farsi subtitles found for this title'));
    } catch (e) {
      if (st === session) { st.subs = []; st.subErrors = [e.message]; }
    }
    if (st === session && !panel.hidden && panel.dataset.kind === 'subs') openSubsPanel();
  }

  async function selectSub(ref, auto = false) {
    const session = st;
    st.subRef = ref;
    st.cues = [];
    if (!ref) return refreshPanel();
    refreshPanel();
    try {
      const { cues } = await getJSON(`/api/subtitle/${ref}`);
      if (st !== session || st.subRef !== ref) return;
      st.cues = cues;
      const s = st.subs?.find(x => x.ref === ref);
      if (s) toast(`${auto ? T('Subtitle:') + ' ' : ''}${s.provider} · ${s.label}`.slice(0, 120));
    } catch (e) {
      toast(T('Subtitle failed: {error}', { error: e.message }));
      if (st === session) st.subRef = null;
    }
    refreshPanel();
  }

  async function loadLocalSub(file) {
    const buf = await file.arrayBuffer();
    const r = await fetch(api(`/api/parse?lang=${(settings.subLangs || 'fa').split(',')[0]}`), { method: 'POST', body: buf, headers: { 'Content-Type': 'application/octet-stream' } });
    const j = await r.json();
    if (!r.ok) return toast(j.error || T('Could not read file'));
    st.subRef = 'local';
    st.cues = j.cues;
    toast(T('Loaded {name}', { name: file.name }));
    refreshPanel();
  }

  function cuesAt(t) {
    const c = st.cues;
    let lo = 0, hi = c.length - 1, idx = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (c[mid].s <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
    const out = [];
    for (let i = idx; i >= 0 && i > idx - 8; i--) if (c[i].e > t) out.unshift(c[i]);
    return out;
  }
  const fmtLine = l => esc(l).replace(/&lt;(\/?)(i|b|u)&gt;/g, '<$1$2>');

  function tick() {
    if (!st) return;
    const t = now();
    const html = st.cues.length ? cuesAt(t - st.delay).map(c => c.t.split('\n').map(l => `<span class="line" dir="auto">${fmtLine(l)}</span>`).join('')).join('') : '';
    if (html !== lastSubHtml) { overlay.innerHTML = html; lastSubHtml = html; }
    const d = total();
    const pct = d ? (t / d) * 100 : 0;
    $('#seekFill').style.width = pct + '%';
    $('#seekThumb').style.left = pct + '%';
    if (video.buffered.length && d) {
      const end = (isCompat() ? st.offset : 0) + video.buffered.end(video.buffered.length - 1);
      $('#seekBuf').style.width = Math.min(100, (end / d) * 100) + '%';
    }
    $('#pTime').textContent = `${fmtTime(t)} / ${fmtTime(d)}`;
    rafId = requestAnimationFrame(tick);
  }

  // -------- side panel (subtitles / audio)
  function refreshPanel() {
    if (panel.hidden) return;
    if (panel.dataset.kind === 'subs') openSubsPanel(true); else openAudioPanel(true);
  }

  function openSubsPanel(keepFocus) {
    const focusedRef = keepFocus && document.activeElement?.dataset?.ref;
    panel.dataset.kind = 'subs';
    const list = st.subs;
    const LANG = { fa: 'فارسی', en: 'English', ar: 'العربية', tr: 'Türkçe' };
    panel.innerHTML = `
      <h3>${T('Subtitles')}</h3>
      <div class="opt-row"><span class="muted">${T('Sync')}</span>
        <button class="pill focusable" data-act="d-">−0.5s</button><span class="val">${st.delay > 0 ? '+' : ''}${st.delay.toFixed(1)}s</span><button class="pill focusable" data-act="d+">+0.5s</button>
        <span class="muted" style="margin-left:.6rem">${T('Size')}</span>
        <button class="pill focusable" data-act="s-">A−</button><button class="pill focusable" data-act="s+">A+</button>
      </div>
      <button class="opt focusable ${!st.subRef ? 'active' : ''}" data-ref="">${T('Off')}</button>
      ${st.subRef === 'local' ? `<button class="opt focusable active" data-ref="local"><div class="t">${T('Local file')}</div></button>` : ''}
      ${list == null ? `<div class="empty"><div class="spinner" style="margin:auto"></div>${T('Searching subtitles…')}</div>`
        : list.length ? list.map(s => `<button class="opt focusable ${s.ref === st.subRef ? 'active' : ''}" data-ref="${s.ref}">
            <div class="t" dir="auto">${esc(s.label)}</div><div class="p">${s.match >= MATCH ? `<b class="match">✓ ${T('Matches this video')}</b> · ` : ''}${esc(LANG[s.lang] || s.lang)} · ${esc(s.provider)}${s.downloads ? ' · ⬇ ' + s.downloads : ''}${s.author ? ' · ' + esc(s.author) : ''}</div></button>`).join('')
        : `<div class="empty">${T('No subtitles found.')}</div>`}
      ${st.subErrors?.length ? `<p class="muted" style="font-size:.75rem">${st.subErrors.map(esc).join('<br>')}</p>` : ''}
      ${!settings.subdlKey ? `<p class="muted" style="font-size:.8rem">${T('Tip: add a free SubDL API key in Settings for many more Farsi subtitles.')}</p>` : ''}
      <label class="pill focusable" style="display:inline-block;margin-top:.6rem" tabindex="0">${T('Load from file…')}<input type="file" accept=".srt,.vtt,.ass,.ssa,.zip" hidden id="subFile"></label>`;
    panel.hidden = false;
    panel.querySelectorAll('.opt').forEach(b => b.onclick = () => selectSub(b.dataset.ref || null));
    panel.querySelectorAll('[data-act]').forEach(b => b.onclick = () => {
      const a = b.dataset.act;
      if (a === 'd-' || a === 'd+') st.delay = Math.round((st.delay + (a === 'd+' ? 0.5 : -0.5)) * 10) / 10;
      else {
        settings.subSize = Math.max(16, Math.min(72, settings.subSize + (a === 's+' ? 4 : -4)));
        store.set('settings', settings); applySubStyle();
      }
      openSubsPanel(true);
      panel.querySelector(`[data-act="${a}"]`).focus();
    });
    $('#subFile').onchange = e => e.target.files[0] && loadLocalSub(e.target.files[0]);
    if (!keepFocus) (panel.querySelector('.opt.active') || panel.querySelector('.focusable')).focus();
    else if (focusedRef != null) panel.querySelector(`[data-ref="${focusedRef}"]`)?.focus();
  }

  function openAudioPanel(keepFocus) {
    panel.dataset.kind = 'audio';
    const tracks = st.probe?.audio || [];
    panel.innerHTML = `<h3>${T('Audio')}</h3>` + tracks.map(a => `
      <button class="opt focusable ${a.index === st.audio ? 'active' : ''}" data-a="${a.index}">
        <div class="t">${esc(a.title || a.lang || T('Track {number}', { number: a.index + 1 }))}</div>
        <div class="p">${esc([a.lang, a.codec, a.channels && a.channels + 'ch'].filter(Boolean).join(' · '))}</div></button>`).join('') +
      (!serverConfig.ffmpeg ? `<p class="muted">${T('Switching audio tracks needs ffmpeg on the server.')}</p>` : '');
    panel.hidden = false;
    panel.querySelectorAll('.opt').forEach(b => b.onclick = () => {
      const idx = Number(b.dataset.a);
      if (idx === st.audio) return;
      const at = now();
      st.audio = idx;
      st.mode = 'compat';
      showLoading(T('Switching audio…'));
      setSource(at);
      openAudioPanel();
    });
    if (!keepFocus) (panel.querySelector('.opt.active') || panel.querySelector('.focusable'))?.focus();
  }

  function closePanel() { panel.hidden = true; $('#pSubs').focus(); wake(); }

  // -------- progress / next episode
  function saveProgress(pos = now(), dur = total()) {
    if (!st || !dur || pos < 5) return;
    const { meta, ep, stream } = st;
    progress.save({
      ...brief(meta),
      videoId: st.videoId, season: ep?.season, episode: ep?.episode, pos, dur,
      // Resume uses the same source (same file, so the position and the subtitle sync still fit).
      src: stream.infoHash ? { infoHash: stream.infoHash, fileIdx: stream.fileIdx ?? null } : { url: stream.url },
    });
  }

  // -------- Android: playback goes to the native ExoPlayer, which decodes every common
  // codec (HEVC, AC3/E-AC3, DTS, TrueHD…) and shows the Farsi subtitles as selectable tracks.
  async function openNative(resumeAt) {
    const session = st;
    const abs = u => new URL(u, location.href).href;
    toast(T('Opening player…'));
    let list = [];
    if (!st.stream?.isLive) {
      try {
        const res = await Promise.race([
          searchSubtitles(),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 12000)),
        ]);
        list = res.subtitles.slice(0, 25);
      } catch { /* play without subtitles */ }
    }
    if (st !== session) return;
    const { meta, ep, stream } = st;
    // The native player draws these subtitles itself (so it can shift them for sync).
    window.CineMoyAndroid.play(JSON.stringify({
      url: abs(st.directUrl),
      isHls: !!st.isHls,
      isLive: !!stream.isLive,
      title: meta.name,
      subtitle: ep ? `S${ep.season} · E${ep.episode}${ep.title ? ' · ' + ep.title : ''}` : (stream.isLive ? T('Live stream') : String(meta.year || '')),
      startMs: stream.isLive ? 0 : Math.round((resumeAt || 0) * 1000),
      statusUrl: stream.infoHash ? abs(api(`/api/status/${stream.infoHash}`)) : '',
      preferredSubLang: settings.autoSub ? 'fa' : '',
      subSize: Number(settings.subSize) || 34,
      subColor: settings.subColor || '#ffffff',
      subBg: settings.subBg ?? 'rgba(0,0,0,0.52)',
      subtitles: list.map(s => ({
        cuesUrl: abs(api(`/api/subtitle/${s.ref}`)),
        label: `${s.match >= MATCH ? '✓ ' : ''}${s.provider} · ${s.label}`.slice(0, 90),
        lang: s.lang,
      })),
    }));
  }
  // Called by the Android player when it closes.
  window.__cmNativeClosed = (posMs, durMs, ended) => {
    if (!st) return;
    if (!st.stream?.isLive) saveProgress(posMs / 1000, durMs / 1000);
    const hash = st.stream?.infoHash;
    if (ended && nextEpisode()) { toast(T('Playing next episode…')); playNext(); }
    else {
      if (hash) fetch(api(`/api/stream/${hash}/stop`), { method: 'POST', keepalive: true }).catch(() => {});
      st = null;
    }
  };

  function nextEpisode() {
    if (!st?.ep) return null;
    const vids = st.meta.videos;
    return vids[vids.findIndex(v => v.id === st.ep.id) + 1] || null;
  }

  async function playNext() {
    const next = nextEpisode();
    if (!next) return;
    const { meta, stream } = st;
    showLoading(T('Finding S{season}E{episode}…', { season: next.season, episode: next.episode }));
    try {
      const { torrents, ccloud: ccRows } = await loadSourceGroups(meta, next.id);
      const pick = pickBest([...torrents, ...ccRows], { bingeGroup: stream.bingeGroup });
      if (!pick) throw new Error(T('No sources for next episode'));
      open({ meta, video: next, stream: pick, resumeAt: 0 });
    } catch (e) {
      close();
      location.hash = `#/title/series/${encodeURIComponent(meta.id)}/${encodeURIComponent(next.id)}`;
      toast(e.message);
    }
  }

  // -------- lifecycle
  function teardown() {
    if (!st?.stream?.isLive) saveProgress();
    const stopHash = st?.stream?.infoHash && !st.handedToExternal ? st.stream.infoHash : '';
    clearInterval(statusTimer); clearInterval(saveTimer); cancelAnimationFrame(rafId);
    destroyHls();
    video.pause(); video.removeAttribute('src'); video.load();
    overlay.innerHTML = ''; lastSubHtml = ''; $('#pStats').textContent = '';
    hideAudioNotice();
    st = null;
    if (stopHash) fetch(api(`/api/stream/${stopHash}/stop`), { method: 'POST', keepalive: true }).catch(() => {});
  }

  function close() {
    if (!st) return;
    const back = st.returnFocus;
    teardown();
    root.hidden = true;
    document.body.style.overflow = '';
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (history.state?.player) history.back();
    back?.focus?.();
  }
  // Browser / Android back button while the player is open closes the player.
  addEventListener('popstate', () => { if (st && !history.state?.player) close(); });

  // Torrent data arrives in bursts. The browser resumes as soon as it has a fraction of a second,
  // which turns a slow torrent into constant stop/start; after a stall, hold until there is a cushion.
  const REBUFFER_S = 8, REBUFFER_MAX_MS = 30000;
  let stalled = true, holdTimer = null;
  function bufferedAhead() {
    const t = video.currentTime;
    for (let i = 0; i < video.buffered.length; i++) {
      if (t >= video.buffered.start(i) - 0.5 && t <= video.buffered.end(i)) return video.buffered.end(i) - t;
    }
    return 0;
  }
  function holdForBuffer() {
    const left = (isFinite(video.duration) ? video.duration : Infinity) - video.currentTime;
    if (holdTimer || bufferedAhead() >= Math.min(REBUFFER_S, left - 1)) return false;
    const since = Date.now();
    video.pause();
    showLoading(T('Buffering…'));
    holdTimer = setInterval(() => {
      if (!st || video.ended) return releaseHold(false);
      if (bufferedAhead() >= Math.min(REBUFFER_S, left - 1) || Date.now() - since > REBUFFER_MAX_MS) releaseHold(true);
    }, 500);
    return true;
  }
  function releaseHold(resume) {
    clearInterval(holdTimer);
    holdTimer = null;
    if (resume) video.play().catch(() => {});
  }

  // -------- video events
  video.addEventListener('waiting', () => { stalled = true; showLoading(T('Buffering…')); });
  video.addEventListener('emptied', () => { stalled = true; releaseHold(false); });
  video.addEventListener('playing', () => {
    if (holdTimer) releaseHold(false); // the viewer pressed play during the hold
    else if (stalled) { stalled = false; if (holdForBuffer()) return; }
    hideLoading(); wake();
  });
  video.addEventListener('canplay', () => { if (!holdTimer) hideLoading(); });
  video.addEventListener('play', () => ($('#pPlay').innerHTML = ICON.pause));
  video.addEventListener('pause', () => { $('#pPlay').innerHTML = ICON.play; wake(); });
  video.addEventListener('loadedmetadata', () => {
    // Audio plays but the video track can't be decoded (typically HEVC) → convert.
    if (st && !isCompat() && video.videoWidth === 0 && !switchToCompat(T('Video codec not supported here, converting with ffmpeg…')) && !serverConfig.ffmpeg) {
      toast(T('This video codec is not supported by this device. Try an x264 source or install ffmpeg on the server.'), 7000);
    }
  });
  video.addEventListener('timeupdate', () => {
    if (!st || st.audioChecked || isCompat() || video.paused || video.muted || video.volume === 0) return;
    if (video.videoWidth === 0 || video.currentTime < 2.5) return;
    if (st.probe && Array.isArray(st.probe.audio) && st.probe.audio.length === 0) { st.audioChecked = true; return; }
    if (!('webkitAudioDecodedByteCount' in video)) return;
    st.audioChecked = true;
    if (video.webkitAudioDecodedByteCount === 0) {
      if (!switchToCompat(T('Audio codec not supported here, converting with ffmpeg…'))) {
        showAudioNotice();
      }
    }
  });
  video.addEventListener('error', async () => {
    if (!st || !video.getAttribute('src')) return;
    const session = st;
    if (session.engineError) {
      showError(T('Torrent engine error: {error}', { error: session.engineError }));
      return;
    }
    if (session.stream?.infoHash) {
      const h = await fetch(api('/api/health')).then(r => r.json()).catch(() => null);
      if (st !== session) return;
      if (h && h.torrent && !h.torrent.ok) {
        session.engineError = h.torrent.error || 'WebTorrent engine stopped';
        showError(T('Torrent engine error: {error}', { error: session.engineError }));
        return;
      }
    }
    if (switchToCompat(T('Format not supported directly, converting with ffmpeg…'))) return;
    showError(isCompat()
      ? T('Playback failed. The torrent may have too few peers. Try another source.')
      : T('This device cannot play this file format. Pick an MP4/x264 source, or install ffmpeg on the server to enable compatibility mode.'));
  });
  video.addEventListener('ended', () => { if (nextEpisode()) { toast(T('Playing next episode…')); playNext(); } else close(); });

  // -------- controls
  const togglePlay = () => (video.paused ? video.play() : video.pause());
  $('#pPlay').onclick = togglePlay;
  $('#pRew').onclick = () => seekTo(now() - 10);
  $('#pFwd').onclick = () => seekTo(now() + 10);
  $('#pBack').onclick = close;
  $('#pNext').onclick = playNext;
  if ($('#pExt')) $('#pExt').onclick = openInExternalPlayer;
  $('#pSubs').onclick = () => (panel.hidden || panel.dataset.kind !== 'subs' ? openSubsPanel() : closePanel());
  $('#pAudio').onclick = () => (panel.hidden || panel.dataset.kind !== 'audio' ? openAudioPanel() : closePanel());
  $('#pFull').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen?.());
  video.onclick = () => { if (!panel.hidden) return closePanel(); togglePlay(); };
  video.ondblclick = () => $('#pFull').onclick();
  root.addEventListener('mousemove', wake);
  const seekBar = $('#seek');
  seekBar.onclick = e => { const r = seekBar.getBoundingClientRect(); seekTo(((e.clientX - r.left) / r.width) * total()); };

  // Returns true when the key was consumed.
  function handleKey(e, isBack) {
    if (!st) return false;
    const k = e.key, code = e.keyCode;
    wake();
    if (isBack) { if (!panel.hidden) closePanel(); else close(); return true; }
    if (!panel.hidden) return false; // let spatial nav move inside the panel
    const focused = document.activeElement;
    const hidden = root.classList.contains('idle');
    if (k === 'MediaPlayPause' || (k === ' ' && focused?.tagName !== 'BUTTON')) { togglePlay(); return true; }
    if (k === 'MediaPlay' || code === 415) { video.play(); return true; }
    if (k === 'MediaPause' || code === 19) { video.pause(); return true; }
    if (k === 'MediaStop' || code === 413) { close(); return true; }
    if (k === 'MediaFastForward' || code === 417 || (k === 'ArrowRight' && (hidden || focused === seekBar))) { seekTo(now() + (e.shiftKey ? 60 : 10)); return true; }
    if (k === 'MediaRewind' || code === 412 || (k === 'ArrowLeft' && (hidden || focused === seekBar))) { seekTo(now() - (e.shiftKey ? 60 : 10)); return true; }
    if (hidden && (k === 'ArrowUp' || k === 'ArrowDown')) { $('#pPlay').focus(); return true; }
    if (hidden && (k === 'Enter' || code === 23)) { togglePlay(); return true; }
    if (k === 'f') { $('#pFull').onclick(); return true; }
    if (k === 's' || k === 'c') { $('#pSubs').onclick(); return true; }
    return false;
  }

  return { open, close, handleKey, isOpen: () => !!st, panel, root };
})();

// ---------------------------------------------------------------- TV on-screen keyboard
const TV_KB_LAYOUTS = {
  lower: [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
    ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', '-'],
    ['⇧', 'z', 'x', 'c', 'v', 'b', 'n', 'm', '.', '⌫'],
  ],
  upper: [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
    ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
    ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', '_'],
    ['⇧', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', '/', '⌫'],
  ],
  sym: [
    ['http://', 'https://', ':7070', '.com', '.json'],
    [':', '/', '.', '-', '_', '?', '=', '&', '@', '#'],
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
    ['+', '*', '~', '(', ')', '[', ']', ',', ';', '⌫'],
  ],
  fa: [
    ['ض', 'ص', 'ث', 'ق', 'ف', 'غ', 'ع', 'ه', 'خ', 'ح', 'ج'],
    ['ش', 'س', 'ی', 'ب', 'ل', 'ا', 'ت', 'ن', 'م', 'ک', 'گ'],
    ['ظ', 'ط', 'ز', 'ر', 'ذ', 'د', 'پ', 'و', 'چ', 'ژ', '⌫'],
  ],
};

function openTvKeyboard(input, { label = T('Type text'), onDone } = {}) {
  const d = $('#tvkb');
  if (!input) return;
  let val = input.value || '';
  let mode = 'lower';
  let confirmed = false;
  const prevFocus = document.activeElement;

  const syncInput = () => {
    input.value = val;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const render = focusSelector => {
    const rows = TV_KB_LAYOUTS[mode];
    d.innerHTML = `
      <div class="tvkb-head">
        <h1 id="tvkbTitle" style="font-size:1.1rem;margin:0">${esc(label)}</h1>
        <div class="sort-bar">
          <button type="button" class="sort-chip focusable ${mode === 'lower' || mode === 'upper' ? 'active' : ''}" data-mode="lower">EN</button>
          <button type="button" class="sort-chip focusable ${mode === 'sym' ? 'active' : ''}" data-mode="sym">123 / URL</button>
          <button type="button" class="sort-chip focusable ${mode === 'fa' ? 'active' : ''}" data-mode="fa">فارسی</button>
        </div>
      </div>
      <div class="tvkb-preview" dir="auto">${val ? `${esc(val)}<span class="cursor"></span>` : `<span class="placeholder">${esc(input.placeholder || T('Empty'))}</span><span class="cursor"></span>`}</div>
      <div class="tvkb-rows">
        ${rows.map(r => `<div class="tvkb-row">${r.map(k => `<button type="button" class="tvkb-key focusable ${k === '⇧' && mode === 'upper' ? 'active' : ''}" data-k="${esc(k)}">${esc(k)}</button>`).join('')}</div>`).join('')}
        <div class="tvkb-row">
          <button type="button" class="tvkb-key wide focusable" data-act="clear">${T('Clear')}</button>
          <button type="button" class="tvkb-key space focusable" data-act="space">${T('Space')}</button>
          <button type="button" class="tvkb-key wide focusable" data-act="cancel">${T('Cancel')}</button>
          <button type="button" class="tvkb-key wide active focusable" data-act="done">${T('Done')}</button>
        </div>
      </div>`;

    d.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { mode = b.dataset.mode; render(`[data-mode="${mode}"]`); });
    d.querySelectorAll('[data-k]').forEach(b => b.onclick = () => {
      const k = b.dataset.k;
      if (k === '⇧') { mode = mode === 'upper' ? 'lower' : 'upper'; return render('[data-k="⇧"]'); }
      if (k === '⌫') val = val.slice(0, -1);
      else val += k;
      syncInput();
      render(`[data-k="${CSS.escape(k)}"]`);
    });
    d.querySelector('[data-act="clear"]').onclick = () => { val = ''; syncInput(); render('[data-act="clear"]'); };
    d.querySelector('[data-act="space"]').onclick = () => { val += ' '; syncInput(); render('[data-act="space"]'); };
    d.querySelector('[data-act="cancel"]').onclick = () => d.close();
    d.querySelector('[data-act="done"]').onclick = () => {
      confirmed = true;
      syncInput();
      d.close();
      if (onDone) onDone(val);
    };
    (focusSelector ? d.querySelector(focusSelector) : d.querySelector('.tvkb-rows .tvkb-key'))?.focus();
  };

  d.onclose = () => {
    d.onclose = null;
    if (!confirmed || !onDone) (input.isConnected ? input : prevFocus)?.focus?.();
  };
  d.showModal();
  render();
}

function bindKbTriggers(scope) {
  scope.querySelectorAll('[data-kb]').forEach(btn => {
    btn.onclick = () => {
      const target = scope.querySelector('#' + CSS.escape(btn.dataset.kb)) || document.getElementById(btn.dataset.kb);
      if (target) openTvKeyboard(target, { label: btn.dataset.kbLabel || T('Type text') });
    };
  });
}

// ---------------------------------------------------------------- settings
async function openSettings(opts = {}) {
  const d = $('#settings');
  const langOpts = [['fa', 'Farsi only'], ['fa,en', 'Farsi + English'], ['en', 'English only'], ['fa,en,ar,tr', 'Farsi, English, Arabic, Turkish']];
  const qualityOpts = [['1080p', '1080p (recommended)'], ['4K', '4K when available'], ['720p', '720p (slow connections)']];
  const curSize = Number(settings.subSize) || 34;
  const sizePresets = [[24, 'Small (24px)'], [30, 'Compact (30px)'], [34, 'Medium (34px · default)'], [42, 'Large (42px)'], [52, 'Extra large (52px)']];
  const sizeOpts = sizePresets.some(([v]) => v === curSize) ? sizePresets : [...sizePresets, [curSize, 'Custom ({size}px)']].sort((a, b) => a[0] - b[0]);
  const colorOpts = [['#ffffff', 'White'], ['#fde047', 'Yellow'], ['#f4b85a', 'Amber'], ['#67e8f9', 'Cyan'], ['#6ee7b7', 'Mint']];
  let chosenColor = colorOpts.some(([v]) => v === settings.subColor) ? settings.subColor : '#ffffff';
  const bgOpts = [['rgba(0,0,0,0.52)', 'Translucent dark box'], ['rgba(0,0,0,0.88)', 'Solid dark box'], ['transparent', 'Transparent (outline only)']];
  const curBg = bgOpts.some(([v]) => v === settings.subBg) ? settings.subBg : 'rgba(0,0,0,0.52)';
  const desktop = window.CineMoyDesktop ? await window.CineMoyDesktop.info().catch(() => null) : null;
  d.innerHTML = `
    <h1 id="settingsTitle" style="margin-top:0;font-size:1.35rem">${T('Settings')}</h1>

    <label for="sLang">${T('Interface language')}</label>
    <select id="sLang" class="focusable">
      <option value="en" ${lang === 'en' ? 'selected' : ''}>English</option>
      <option value="fa" ${lang === 'fa' ? 'selected' : ''}>فارسی</option>
    </select>

    <label for="sTheme">${T('Appearance')}</label>
    <select id="sTheme" class="focusable">
      <option value="dark" ${(settings.theme || 'dark') === 'dark' ? 'selected' : ''}>${T('Dark')}</option>
      <option value="light" ${settings.theme === 'light' ? 'selected' : ''}>${T('Light')}</option>
      <option value="system" ${settings.theme === 'system' ? 'selected' : ''}>${T('System')}</option>
    </select>

    <label for="sQuality">${T('Quality for the Play button')}</label>
    <select id="sQuality" class="focusable">${qualityOpts.map(([v, l]) => `<option value="${v}" ${v === settings.quality ? 'selected' : ''}>${esc(T(l))}</option>`).join('')}</select>
    <div class="hint">${T('Play picks a well-seeded source in this quality that plays on this device. You can still choose any source from the list.')}</div>

    <label for="sTorrentio">${T('Torrentio addon URL')}</label>
    ${kbRowHtml(`<input id="sTorrentio" class="focusable" placeholder="${esc(serverConfig.defaults.torrentio || 'https://torrentio.strem.fun')}" value="${esc(settings.torrentio)}">`, 'sTorrentio', T('Torrentio addon URL'))}
    <div class="hint">${T('Leave empty for the default. To filter qualities or use Real-Debrid / AllDebrid / Premiumize, open {link}, then copy the install link (stremio://… or https://…/manifest.json) here.', { link: '<a href="https://torrentio.strem.fun/configure" target="_blank" rel="noopener">torrentio.strem.fun/configure</a>' })}</div>

    <label for="sStreamAddons">${T('Extra Stremio stream addons')}</label>
    ${kbRowHtml(`<input id="sStreamAddons" class="focusable" value="${esc(settings.streamAddons || '')}" placeholder="https://example-addon/manifest.json, …">`, 'sStreamAddons', T('Extra Stremio stream addons'))}
    <div class="hint">${T('Comma-separated manifest URLs. Hyper & Comet are already included by default.')}</div>

    <label style="display:flex;gap:.6rem;align-items:center"><input type="checkbox" id="sCcloud" class="focusable" style="width:auto" ${settings.ccloud !== false ? 'checked' : ''}> ${T('Add direct sources beside the torrents')}</label>
    <div class="hint">${T('Soft-subtitled and Persian-dubbed files that start instantly, with no peers to wait for. The catalogue and its file servers are third-party and only answer Iranian networks, so try one before relying on it.')}</div>

    <label>${T('Download folder')}</label>
    <div class="input-row">
      <input id="sDlDir" class="focusable" value="${esc(currentDownloadDirLabel())}" readonly>
      <button type="button" class="pill focusable" id="sPickDlDir">${T('Choose folder…')}</button>
    </div>

    <label for="sSubdl">${T('SubDL API key')}</label>
    ${kbRowHtml(`<input id="sSubdl" class="focusable" value="${esc(settings.subdlKey)}" placeholder="${esc(T('Optional, but strongly recommended for Farsi'))}">`, 'sSubdl', T('SubDL API key'))}
    <div class="hint">${T('Free at {link}. SubDL has the largest collection of Farsi subtitles (it hosts the old Subscene archive). OpenSubtitles is always searched without a key.', { link: '<a href="https://subdl.com/panel/api" target="_blank" rel="noopener">subdl.com/panel/api</a>' })}</div>

    <label for="sLangs">${T('Subtitle languages')}</label>
    <select id="sLangs" class="focusable">${langOpts.map(([v, l]) => `<option value="${v}" ${v === settings.subLangs ? 'selected' : ''}>${esc(T(l))}</option>`).join('')}</select>

    <label style="display:flex;gap:.6rem;align-items:center"><input type="checkbox" id="sAuto" class="focusable" style="width:auto" ${settings.autoSub ? 'checked' : ''}> ${T('Automatically turn on the best Farsi subtitle')}</label>

    <label for="sSubSize">${T('Subtitle size')}</label>
    <select id="sSubSize" class="focusable">${sizeOpts.map(([v, l]) => `<option value="${v}" ${v === curSize ? 'selected' : ''}>${esc(T(l, { size: v }))}</option>`).join('')}</select>

    <label>${T('Subtitle color')}</label>
    <div class="swatch-row" id="sSubColors">
      ${colorOpts.map(([v, l]) => `<button type="button" class="swatch focusable ${v === chosenColor ? 'active' : ''}" data-sub-color="${v}"><i style="background:${v}"></i><span>${T(l)}</span></button>`).join('')}
    </div>

    <label for="sSubBg">${T('Subtitle background')}</label>
    <select id="sSubBg" class="focusable">${bgOpts.map(([v, l]) => `<option value="${v}" ${v === curBg ? 'selected' : ''}>${esc(T(l))}</option>`).join('')}</select>

    <div class="sub-preview"><span class="line" id="sSubSample" dir="auto">Sample subtitle · نمونه زیرنویس فارسی</span></div>

    <label for="sAddons">${T('Extra Stremio subtitle addons')}</label>
    ${kbRowHtml(`<input id="sAddons" class="focusable" value="${esc(settings.subAddons)}" placeholder="https://example-addon/manifest.json, …">`, 'sAddons', T('Extra subtitle addons'))}
    <div class="hint">${T('Comma-separated. Any Stremio subtitles addon works here.')}</div>

    ${desktop ? `
    <label style="display:flex;gap:.6rem;align-items:center"><input type="checkbox" id="sLan" class="focusable" style="width:auto" ${desktop.lanSharing ? 'checked' : ''}> ${T('Share with TVs and phones on my network')}</label>
    <div class="hint">${T('Lets devices on your Wi-Fi use this PC to stream. Off by default, so nobody else on your network can use it. Changing this restarts CineMoy.')}
      ${desktop.lanSharing && desktop.addresses.length ? `<br>${T('Open on your TV:')} <b>${desktop.addresses.map(esc).join('</b> or <b>')}</b>` : ''}</div>` : ''}

    <label for="sApi">${T('Server address (advanced)')}</label>
    ${kbRowHtml(`<input id="sApi" class="focusable" value="${esc(settings.apiBase)}" placeholder="${esc(T('Same as this page'))}">`, 'sApi', T('Server address'))}
    <div class="hint">${T('Only needed when this UI is installed as a separate TV app. Example: http://192.168.1.20:7070.')}
      ${T('Server ffmpeg: {state}', { state: `<b>${serverConfig.ffmpeg ? T('found ✓') : T('not installed')}</b>` })}.${!serverConfig.ffmpeg && desktop?.platform === 'win32' ? '<br>' + esc(T('Install FFmpeg (e.g. winget install Gyan.FFmpeg) and restart CineMoy to play Dolby/AC3/DTS audio.')) : ''}</div>

    <div class="about">CineMoy ${esc(serverConfig.version || '')}
      ${updatePlatform() ? `<button class="pill focusable" id="sUpdate">${T('Check for updates')}</button>` : ''}</div>

    <div class="actions"><button class="pill focusable" id="sCancel">${T('Cancel')}</button><button class="pill primary focusable" id="sSave">${T('Save')}</button></div>`;
  bindKbTriggers(d);
  if ($('#sPickDlDir')) $('#sPickDlDir').onclick = () => chooseDownloadFolder(next => {
    if ($('#sDlDir')) $('#sDlDir').value = next || currentDownloadDirLabel();
  });
  const updatePreview = () => {
    const sample = $('#sSubSample');
    if (!sample) return;
    const sz = Number($('#sSubSize').value) || 34;
    sample.style.fontSize = Math.round(sz * 0.62) + 'px';
    sample.style.color = chosenColor;
    sample.style.background = $('#sSubBg').value;
  };
  updatePreview();
  $('#sSubSize').onchange = updatePreview;
  $('#sSubBg').onchange = updatePreview;
  d.querySelectorAll('[data-sub-color]').forEach(btn => btn.onclick = () => {
    chosenColor = btn.dataset.subColor;
    d.querySelectorAll('[data-sub-color]').forEach(b => b.classList.toggle('active', b === btn));
    updatePreview();
  });
  d.showModal();
  $(opts.focusApi ? '#sApi' : '#sQuality').focus();
  $('#sCancel').onclick = () => d.close();
  if ($('#sUpdate')) $('#sUpdate').onclick = () => { d.close(); checkForUpdate(true); };
  $('#sSave').onclick = async () => {
    const nextLang = $('#sLang').value === 'fa' ? 'fa' : 'en';
    const nextTheme = ['dark', 'light', 'system'].includes($('#sTheme').value) ? $('#sTheme').value : 'dark';
    settings = {
      ...settings,
      theme: nextTheme,
      quality: $('#sQuality').value,
      torrentio: $('#sTorrentio').value.trim(),
      streamAddons: $('#sStreamAddons').value.trim(),
      ccloud: $('#sCcloud').checked,
      subdlKey: $('#sSubdl').value.trim(),
      subLangs: $('#sLangs').value,
      autoSub: $('#sAuto').checked,
      subSize: Number($('#sSubSize').value) || 34,
      subColor: chosenColor,
      subBg: $('#sSubBg').value,
      subAddons: $('#sAddons').value.trim(),
      apiBase: $('#sApi').value.trim(),
    };
    store.set('settings', settings);
    if (nextLang !== lang) {
      lang = nextLang;
      setLang(lang);
      store.set('lang', lang);
      applyShell();
    }
    applyTheme();
    applySubStyle();
    jsonCache.clear(); // the server or Torrentio address may have changed
    d.close();
    if (desktop && $('#sLan').checked !== desktop.lanSharing) {
      toast(T('Restarting CineMoy…'));
      return window.CineMoyDesktop.setLanSharing($('#sLan').checked);
    }
    await loadServerConfig();
    toast(T('Settings saved'));
    router();
  };
}

// ---------------------------------------------------------------- updates (Windows + Android apps)
// New versions are published as GitHub releases; the app offers the right file for this device.
const REPO = 'SaeedMoy/CineMoy';
const updatePlatform = () => (window.CineMoyAndroid ? 'android' : window.CineMoyDesktop ? 'windows' : '');
const isNewer = (a, b) => {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};

async function checkForUpdate(manual = false) {
  const platform = updatePlatform();
  if (!platform || !serverConfig.version) return;
  if (!manual && Date.now() - store.get('updateChecked', 0) < 30 * 60 * 1000) return;
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok) throw new Error(r.status === 404 ? T('no release published yet') : `HTTP ${r.status}`);
    const rel = await r.json();
    store.set('updateChecked', Date.now());
    const latest = String(rel.tag_name || '').replace(/^v/i, '');
    if (!isNewer(latest, serverConfig.version)) { if (manual) toast(T('You have the latest version ({version}).', { version: serverConfig.version })); return; }
    if (!manual && store.get('updateSkipped') === latest) return;
    const asset = await pickAsset(platform, rel.assets || []);
    showUpdate(rel, latest, asset);
  } catch (e) {
    if (manual) toast(T('Could not check for updates: {error}', { error: e.message }));
  }
}

async function pickAsset(platform, assets) {
  const find = re => assets.find(a => re.test(a.name));
  if (platform === 'android') {
    const abi = window.CineMoyAndroid.abi?.() || '';
    return (abi && assets.find(a => a.name.endsWith('.apk') && a.name.includes(abi))) || find(/universal.*\.apk$/i) || find(/\.apk$/i);
  }
  const info = await window.CineMoyDesktop.info().catch(() => ({}));
  if (info.platform === 'darwin') {
    const arch = info.arch === 'arm64' ? 'arm64' : 'x64';
    return assets.find(a => a.name.endsWith('.dmg') && a.name.includes(`mac-${arch}`)) || find(/\.dmg$/i);
  }
  if (info.platform === 'linux') return info.appImage ? find(/\.AppImage$/i) : find(/\.deb$/i) || find(/\.AppImage$/i);
  return (info.portable ? find(/portable.*\.exe$/i) : find(/setup.*\.exe$/i)) || find(/\.exe$/i);
}

function showUpdate(rel, latest, asset) {
  const d = $('#update');
  const android = updatePlatform() === 'android';
  d.innerHTML = `
    <h2 style="margin-top:0">${esc(T('CineMoy {version} is available', { version: latest }))}</h2>
    <p class="muted">${esc(T('You have version {version}.', { version: serverConfig.version }))}</p>
    ${rel.body ? `<div class="notes">${esc(rel.body.slice(0, 4000))}</div>` : ''}
    <div class="actions">
      <button class="pill focusable" id="uSkip">${T('Skip this version')}</button>
      <button class="pill focusable" id="uLater">${T('Later')}</button>
      <button class="pill primary focusable" id="uGo">${asset ? (android ? T('Download & install') : T('Download')) : T('Open release page')}</button>
    </div>`;
  d.showModal();
  $('#uGo').focus();
  $('#uLater').onclick = () => d.close();
  $('#uSkip').onclick = () => { store.set('updateSkipped', latest); d.close(); };
  $('#uGo').onclick = () => {
    if (!asset) { window.open(rel.html_url, '_blank'); return d.close(); }
    if (!android) {
      window.open(asset.browser_download_url, '_blank'); // opens in the default browser
      toast(T('Downloading in your browser. Run the file to update CineMoy.'), 8000);
      return d.close();
    }
    const btn = $('#uGo');
    btn.disabled = true;
    btn.textContent = T('Downloading…');
    window.__cmUpdateProgress = pct => { btn.textContent = T('Downloading… {pct}%', { pct }); };
    window.__cmUpdateDone = () => d.close(); // Android's installer takes over
    window.__cmUpdateError = msg => { btn.disabled = false; btn.textContent = T('Try again'); toast(T('Update failed: {error}', { error: msg }), 6000); };
    window.CineMoyAndroid.installUpdate(asset.browser_download_url);
  };
}
$('#settingsBtn').onclick = () => openSettings();
$('#langBtn').onclick = () => switchLang(lang === 'fa' ? 'en' : 'fa');
if ($('#themeBtn')) $('#themeBtn').onclick = toggleTheme;

// ---------------------------------------------------------------- spatial navigation (TV remotes)
const openDialog = () => document.activeElement?.closest?.('dialog[open]') || [...document.querySelectorAll('dialog[open]')].pop() || null;
const FOCUSABLE = '.focusable, button, input, select, a[href]';
const isVisibleEl = el => (el.checkVisibility ? el.checkVisibility() : el.getClientRects().length > 0);
function candidates(scope) {
  // tabindex="-1" (logo, "See all" headings) is mouse-only; the row's own "See all" tile covers remotes.
  return [...scope.querySelectorAll(FOCUSABLE)].filter(el => !el.disabled && el.getAttribute('tabindex') !== '-1' && !el.closest('[hidden]') && isVisibleEl(el));
}
// Held arrow keys: jump instead of animating, so the view keeps up with the focus.
const INSTANT = (() => { try { document.createElement('div').scrollTo({ top: 0, behavior: 'instant' }); return 'instant'; } catch { return 'auto'; } })();
function moveFocus(dir, fast) {
  const behavior = fast ? INSTANT : 'smooth';
  let scope = document;
  const dialog = openDialog();
  if (dialog) scope = dialog;
  else if (player.isOpen()) scope = player.panel.hidden ? player.root : player.panel;
  const list = candidates(scope);
  const cur = document.activeElement;
  if (!list.includes(cur)) { list[0]?.focus(); return; }
  const a = cur.getBoundingClientRect();
  const aCx = (a.left + a.right) / 2, aCy = (a.top + a.bottom) / 2;
  let bestAligned = null, bestAlignedScore = Infinity;
  let bestFallback = null, bestFallbackScore = Infinity;
  for (const el of list) {
    if (el === cur) continue;
    const b = el.getBoundingClientRect();
    let gap, overlap, crossOffset;
    if (dir === 'left') {
      if (b.right > a.left + 4) continue;
      gap = Math.max(0, a.left - b.right);
      overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      crossOffset = Math.abs(aCy - (b.top + b.bottom) / 2);
    } else if (dir === 'right') {
      if (b.left < a.right - 4) continue;
      gap = Math.max(0, b.left - a.right);
      overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      crossOffset = Math.abs(aCy - (b.top + b.bottom) / 2);
    } else if (dir === 'up') {
      if (b.bottom > a.top + 4) continue;
      gap = Math.max(0, a.top - b.bottom);
      overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      crossOffset = Math.abs(aCx - (b.left + b.right) / 2);
    } else {
      if (b.top < a.bottom - 4) continue;
      gap = Math.max(0, b.top - a.bottom);
      overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      crossOffset = Math.abs(aCx - (b.left + b.right) / 2);
    }
    if (overlap > 0) {
      const score = gap + crossOffset * 0.5;
      if (score < bestAlignedScore) { bestAlignedScore = score; bestAligned = el; }
    } else {
      const score = gap + crossOffset * 2;
      if (score < bestFallbackScore) { bestFallbackScore = score; bestFallback = el; }
    }
  }
  const best = bestAligned || bestFallback;
  if (best) {
    best.focus({ preventScroll: true });
    const vertical = dir === 'up' || dir === 'down';
    const rows = $('#rows');
    const shelf = best.closest('.shelf');
    if (rows && shelf && rows.contains(shelf)) {
      // Fire TV style: the focused shelf snaps to the top of the rows area (absolute target, so
      // fast key repeats don't drift), and the row scrolls sideways only when the tile is cut off.
      if (vertical) rows.scrollTo({ top: shelf.offsetTop, behavior });
      const row = best.closest('.row'), r = row?.getBoundingClientRect(), b = best.getBoundingClientRect();
      if (row && (b.left < r.left || b.right > r.right)) row.scrollBy({ left: b.left < r.left ? b.left - r.left - 40 : b.right - r.right + 40, behavior });
    } else if (vertical && rows && !rows.contains(best)) {
      rows.scrollTo({ top: 0, behavior });
    } else {
      best.scrollIntoView({ block: vertical ? 'center' : 'nearest', inline: 'nearest', behavior });
    }
  }
}

const isTyping = () => {
  const el = document.activeElement;
  return el && (el.tagName === 'INPUT' && !['checkbox', 'file', 'button', 'submit', 'reset'].includes(el.type) || el.tagName === 'TEXTAREA');
};
function canEscapeInput(el, dir) {
  if (dir === 'up' || dir === 'down') return true;
  const v = el.value || '';
  if (!v.length) return true;
  try {
    const s = el.selectionStart, end = el.selectionEnd;
    if (s == null || end == null) return true;
    return dir === 'left' ? (s === 0 && end === 0) : (s === v.length && end === v.length);
  } catch {
    return true;
  }
}
function exitTvApp() {
  try { window.webOSSystem?.platformBack?.(); return; } catch {}
  try { window.PalmSystem?.platformBack?.(); return; } catch {}
  try { window.tizen?.application?.getCurrentApplication?.()?.exit?.(); } catch {}
}

document.addEventListener('keydown', e => {
  const k = e.key, code = e.keyCode;
  const active = document.activeElement;
  const typing = isTyping();
  // Tizen IME keys: 65376 = Done, 65385 = Cancel
  if (typing && code === 65385) { active.blur(); e.preventDefault(); return; }
  if (typing && code === 65376) {
    e.preventDefault();
    if (active === $('#searchInput')) $('#searchForm').requestSubmit?.() || $('#searchForm').dispatchEvent(new Event('submit', { cancelable: true }));
    else active.blur();
    return;
  }
  const isBack = k === 'Escape' || k === 'GoBack' || k === 'BrowserBack' || code === 461 || code === 10009 || (k === 'Backspace' && !typing);
  if (player.isOpen() && !openDialog() && player.handleKey(e, isBack)) { e.preventDefault(); return; }
  if (isBack) {
    if (typing) { active.blur(); e.preventDefault(); return; }
    const dlg = openDialog();
    if (dlg) {
      if (k !== 'Escape') { e.preventDefault(); dlg.close(); } // native dialog handles Escape; TV Back (461/10009) needs close()
      return;
    }
    if (location.hash && location.hash !== '#/') { e.preventDefault(); history.back(); }
    else if (code === 461 || code === 10009 || k === 'GoBack') { e.preventDefault(); exitTvApp(); }
    return;
  }
  // Toggle checkboxes or activate label file inputs with Enter (TV remotes lack Space).
  if (k === 'Enter' || code === 23) {
    if (e.isComposing || code === 229) return;
    if (active?.tagName === 'INPUT' && active.type === 'checkbox') { e.preventDefault(); active.click(); return; }
    if (active?.tagName === 'LABEL') { e.preventDefault(); active.querySelector('input')?.click(); return; }
  }
  if (k === '/' && !typing && !player.isOpen() && !openDialog()) {
    e.preventDefault();
    $('#searchInput')?.focus();
    return;
  }
  const dir = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[k];
  if (!dir) return;
  // On Android / Android TV, never steal focus from an active text box on Arrow keys so the
  // TV's default on-screen keyboard stays open while the user navigates keys with the remote.
  if (typing && (window.CineMoyAndroid || !canEscapeInput(active, dir))) return;
  if (active?.tagName === 'SELECT' && (dir === 'up' || dir === 'down') && !matchMedia('(pointer: none)').matches) return;
  e.preventDefault();
  // Remotes repeat a held key ~30 times a second; a few steps a second is enough and stays smooth.
  const t = performance.now();
  if (e.repeat && t - lastMove < 85) return;
  lastMove = t;
  moveFocus(dir, e.repeat);
});
let lastMove = 0;

// Android's Back button calls this; returning false lets the app exit from the home screen.
window.__cmBack = () => {
  if (isTyping()) { document.activeElement.blur(); return true; }
  if (openDialog()) { openDialog().close(); return true; }
  if (player.isOpen() && !player.root.hidden) { player.close(); return true; }
  if (location.hash && location.hash !== '#/') { history.back(); return true; }
  return false;
};

// Samsung Tizen needs media keys registered explicitly.
try { ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaFastForward', 'MediaRewind', 'MediaStop'].forEach(k => window.tizen?.tvinputdevice?.registerKey(k)); } catch { /* not Tizen */ }

// ---------------------------------------------------------------- router + boot
// Results update while typing; Enter (or the TV keyboard's Search key) moves to the results.
const searchHash = q => `#/search/${encodeURIComponent(q)}`;
function updateSearchClear() {
  const btn = $('#searchClear');
  if (btn) btn.hidden = !$('#searchInput').value;
}
function runSearch(q) {
  if (location.hash === searchHash(q)) return false;
  if (location.hash.startsWith('#/search/')) { history.replaceState(history.state, '', searchHash(q)); router(); }
  else location.hash = searchHash(q);
  return true;
}
let searchTimer;
const searchInputEl = $('#searchInput');
searchInputEl.addEventListener('input', () => {
  updateSearchClear();
  clearTimeout(searchTimer);
  // On Android TV, navigating the hash mid-typing dismisses the TV's default soft keyboard.
  if (window.CineMoyAndroid?.isAndroidTv?.()) return;
  const q = searchInputEl.value.trim();
  if (q.length >= 2) searchTimer = setTimeout(() => runSearch(q), 450);
});
searchInputEl.addEventListener('keydown', e => {
  if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) return;
  if (e.key === 'Enter' && !searchInputEl.value.trim()) {
    e.preventDefault();
    searchInputEl.focus();
  }
});
$('#searchClear').onclick = () => {
  clearTimeout(searchTimer);
  searchInputEl.value = '';
  updateSearchClear();
  searchInputEl.focus();
};
$('#searchKbBtn').onclick = () => {
  openTvKeyboard(searchInputEl, {
    label: T('Search movies & series'),
    onDone: val => {
      const q = val.trim();
      if (!q) { searchInputEl.focus(); return; }
      focusResults = true;
      if (!runSearch(q) && view.dataset.page === 'search') { focusResults = false; ($('.page .poster-card') || $('.page .sort-chip'))?.focus(); }
    },
  });
};
$('#searchForm').onsubmit = e => {
  e.preventDefault();
  clearTimeout(searchTimer);
  const q = searchInputEl.value.trim();
  if (!q) return;
  focusResults = true;
  if (!runSearch(q) && view.dataset.page === 'search' && ($('.page .poster-card') || $('.page .sort-chip'))) {
    focusResults = false;
    ($('.page .poster-card') || $('.page .sort-chip')).focus();
  }
};

// The top bar gets a solid background once the page scrolls under it (or on non-hero pages).
addEventListener('scroll', syncTopbar, { passive: true });
// A nav tab always opens its page fresh (Back still restores where you were).
document.querySelectorAll('.tab, .mob-tab').forEach(t => t.addEventListener('click', () => navMemory.delete(t.getAttribute('href'))));

function router() {
  clearInterval(dlTimer);
  const h = hashKey();
  let m;
  if ((m = h.match(/^#\/title\/(movie|series)\/([^/]+)(?:\/([^/]+))?$/))) return detail(m[1], decodeURIComponent(m[2]), m[3] && decodeURIComponent(m[3]));
  if ((m = h.match(/^#\/search\/(.+)$/))) return search(decodeURIComponent(m[1]));
  if (document.activeElement !== $('#searchInput')) { $('#searchInput').value = ''; updateSearchClear(); }
  if (h === '#/downloads') return downloadsPage();
  if (h === '#/donate') return donatePage();
  if (h === '#/discover') return discoverPage();
  if ((m = h.match(/^#\/sports(?:\/([^/]+))?$/))) return sportsPage(m[1] && decodeURIComponent(m[1]));
  if ((m = h.match(/^#\/addon\/([^/]+)\/([^/]+)\/([^/]+)(?:\/(.+))?$/))) return addonBrowse(decodeURIComponent(m[1]), decodeURIComponent(m[2]), decodeURIComponent(m[3]), m[4] && decodeURIComponent(m[4]));
  if ((m = h.match(/^#\/browse\/(movie|series)\/(top|year|imdbRating)\/([^/]*)$/))) return browse(m[1], m[2], decodeURIComponent(m[3]));
  if ((m = h.match(/^#\/library(?:\/([^/]+))?$/))) return libraryPage(m[1] && decodeURIComponent(m[1]));
  if (h === '#/movies') return shelves('movie');
  if (h === '#/series') return shelves('series');
  return shelves('home');
}
addEventListener('hashchange', e => {
  if (player.isOpen()) return;
  rememberView(new URL(e.oldURL).hash || '#/');
  if (document.activeElement !== $('#searchInput')) scrollTo(0, 0);
  router();
});

// Click-and-drag scrolling for Android TV air-mice / pointer remotes and desktop mouse users.
// Scrolls both horizontal shelf rows/chips and vertical containers without triggering text selection.
function initDragScroll() {
  let drag = null;
  let suppressClick = false;

  const findScrollable = (el, axis) => {
    for (let cur = el; cur && cur !== document.body && cur !== document.documentElement; cur = cur.parentElement) {
      const cs = getComputedStyle(cur);
      if (axis === 'x' && /(auto|scroll)/.test(cs.overflowX) && cur.scrollWidth > cur.clientWidth + 2) return cur;
      if (axis === 'y' && /(auto|scroll)/.test(cs.overflowY) && cur.scrollHeight > cur.clientHeight + 2) return cur;
    }
    return axis === 'y' ? (document.scrollingElement || document.documentElement) : null;
  };

  document.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.pointerType === 'touch') return;
    if (e.target.closest('input, textarea, select, option, #seek, #player')) return;
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      moved: false,
      scX: findScrollable(e.target, 'x'),
      scY: findScrollable(e.target, 'y'),
    };
  }, { passive: true });

  document.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 6) return;
      drag.moved = true;
      document.body.classList.add('dragging');
      window.getSelection?.()?.removeAllRanges?.();
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (drag.scX && Math.abs(dx) >= Math.abs(dy) * 0.65) {
      drag.scX.scrollLeft -= dx;
    }
    if (drag.scY && Math.abs(dy) >= Math.abs(dx) * 0.5) {
      if (drag.scY === document.scrollingElement || drag.scY === document.documentElement) {
        window.scrollBy({ top: -dy, behavior: 'instant' });
      } else {
        drag.scY.scrollTop -= dy;
      }
    }
  }, { passive: true });

  const endDrag = e => {
    if (!drag || (e && e.pointerId != null && e.pointerId !== drag.id)) return;
    if (drag.moved) {
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 120);
    }
    document.body.classList.remove('dragging');
    drag = null;
  };
  document.addEventListener('pointerup', endDrag, { passive: true });
  document.addEventListener('pointercancel', endDrag, { passive: true });
  document.addEventListener('click', e => {
    if (!suppressClick) return;
    suppressClick = false;
    e.preventDefault();
    e.stopPropagation();
  }, true);
}
initDragScroll();

async function loadServerConfig() {
  try {
    serverConfig = await getJSON('/api/config');
    return true;
  } catch {
    const packagedTv = location.protocol === 'file:' || (!!(window.tizen || window.webOSSystem || window.PalmSystem) && !settings.apiBase);
    if (packagedTv && !settings.apiBase) openSettings({ focusApi: true });
    toast(T('Cannot reach the CineMoy server. Check "Server address" in Settings.'), 8000);
    return false;
  }
}

async function boot() {
  applyShell();
  updateSearchClear();
  await loadServerConfig();
  router();
  refreshDlBadge();
  setInterval(refreshDlBadge, 8000);
  setTimeout(checkForUpdate, 4000);
}
boot();
