<div align="center">
  <img src="assets/readme-banner.svg" alt="CineMoy — movies &amp; series with Farsi subtitles" width="100%">
  <p>
    <img alt="Windows" src="https://img.shields.io/badge/Windows-Electron-0078D4?style=flat-square&logo=windows&logoColor=white">
    <img alt="Android" src="https://img.shields.io/badge/Android-7.0%2B-3DDC84?style=flat-square&logo=android&logoColor=white">
    <img alt="Web and TV" src="https://img.shields.io/badge/Web%20%26%20TV-modern%20browsers-0EA5E9?style=flat-square">
    <img alt="Node.js" src="https://img.shields.io/badge/Node.js-18%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white">
  </p>
  <p>
    <a href="#english">English</a> ·
    <a href="#persian">فارسی</a>
  </p>
</div>

---

<a id="english"></a>

## English

CineMoy is a small, fast movie and series player. It uses the same catalog and addon ecosystem as Stremio, plays torrents while they download, and makes Farsi subtitles feel native instead of an afterthought.

### ❤️ Support the project

CineMoy is free and ad-free. If it makes your movie nights better, you can support its development with a donation — every contribution goes toward development time, servers and subtitle sources.

[![Rial donation](https://img.shields.io/badge/Donate%20in%20Rials-reymit.ir%2Fmoyplays-E59A32?style=for-the-badge)](https://reymit.ir/moyplays)
[![Crypto donation](https://img.shields.io/badge/Donate%20with%20crypto-donatr.ee%2Fmoy-F7931A?style=for-the-badge&logo=bitcoin&logoColor=white)](https://donatr.ee/moy)

| Method | Link | Best for |
|---|---|---|
| 🇮🇷 **Rial** (Reymit) | **[reymit.ir/moyplays](https://reymit.ir/moyplays)** | Viewers in Iran |
| 🌍 **Crypto** (Donatr) | **[donatr.ee/moy](https://donatr.ee/moy)** | Everyone, everywhere |

> Thank you for watching. Donations are always optional.

### ✨ What it does

| Feature | Details |
|---|---|
| **Catalog** | Cinemeta, the catalog Stremio uses: popular movies and series, genres, search and episodes. |
| **Streams** | Torrentio with any configuration: quality filters, sorting, Real-Debrid, AllDebrid or Premiumize. |
| **Direct sources** | CCloud, a free Persian catalogue of soft-subtitled and Persian-dubbed files, listed beside the torrents in their own tab. No peers, instant start. It is a third-party service and its file hosts only answer Iranian networks. |
| **Torrent engine** | Built in with WebTorrent. Plays while downloading, with seeking. |
| **Farsi subtitles** | Automatic search on OpenSubtitles (no key) and SubDL (free key; hosts the old Subscene archive), plus any Stremio subtitle addon. Encoding is fixed automatically (Windows-1256 → UTF-8), Arabic ي/ك become Persian ی/ک, and lines render right-to-left. Sync (±0.5s), size and color controls are in the player. |
| **One UI, every screen** | Mouse and touch on desktop and phone; arrow keys and D-pad on TVs. |
| **The little things** | Continue watching, auto-play next episode (same release group), audio-track switching, downloads and an optional ffmpeg compatibility mode. |

```
 ┌──────────── UI (web/) ────────────┐        ┌──────────── server/ (Node) ─────────────┐
 │ Windows · Android · browser · TV  │ ─HTTP→ │ Cinemeta · Torrentio · subtitles · torrent│
 └───────────────────────────────────┘        │ engine → HTTP video stream · ffmpeg (opt.)│
                                              └──────────────────────────────────────────┘
```

Torrents can't run inside a browser (they need raw TCP/UDP), so the **server** is the engine. The Windows and Android apps run it inside the app. For other TVs, run it on any PC or NAS in the house and open its address.

### 📱 Apps

| Platform | File | Engine | Player |
|---|---|---|---|
| **Windows** | `dist/CineMoy Setup <ver>.exe` or `dist/CineMoy-<ver>-portable.exe` | built in | Chromium (+ ffmpeg compatibility mode if installed) |
| **Android phone / tablet / TV** (one APK) | `android/app/build/outputs/apk/release/app-<abi>-release.apk` | built in (Node 18 via nodejs-mobile) | native ExoPlayer: HEVC, AV1, 4K/HDR, AC3/E-AC3, DTS, TrueHD (FFmpeg) |

Android APKs:

- `app-arm64-v8a-release.apk` — most phones and newer TVs
- `app-armeabi-v7a-release.apk` — many 32-bit Android TV boxes and sticks
- `app-universal-release.apk` — if unsure (larger)

Minimum Android 7.0. On Android, subtitles appear as tracks in the player (⚙ / CC); the best Farsi one is on by default.

### 🚀 Quick start

Requires **Node.js 18+**.

```bash
npm install
```

**Windows desktop app**

```bash
npm run desktop
```

Build an installer and a portable `.exe` (output in `dist/`):

```bash
npm run build:win
```

**Android (phone + TV)** — requires Android Studio for its Java and SDK. Downloads nodejs-mobile on first run.

```bash
npm run build:android
```

Release signing uses `android/keystore.properties` and `android/cinemoy-release.jks` (never committed). **Keep a backup of both:** Android only installs updates signed with the same key. Without them the debug key is used.

**Web / TV server**

```bash
npm start
```

It prints addresses like `http://192.168.1.20:7070`. Open that on a phone, a TV browser, or another PC on the same network. The Windows desktop app also listens on the network, so while it is open your TV can use it the same way.

**Docker (NAS / Raspberry Pi / always-on PC)**

```bash
docker compose up -d --build   # then open http://localhost:7070
```

The compose file publishes the UI (7070) and a fixed torrent port (6881 TCP+UDP) so peers can connect in; forward 6881 on your router for more peers. On Linux, `docker run -d --network host --restart unless-stopped cinemoy` after `docker build -t cinemoy .` works too.

Upload is capped at 200 KB/s by default (`CINEMOY_UPLOAD_LIMIT`, KB/s, `-1` = unlimited), because a saturated upload slows the download on most home links.

### 📺 TV platforms

The UI has no build step and is fully remote-controllable (arrows, OK, Back, Play/Pause, FF/RW).

| Platform | How |
|---|---|
| **Android TV / Google TV / Fire TV** | Easiest: open the server address in a TV browser. For an app icon, wrap `http://<server>:7070` in a WebView/TWA app (e.g. [Bubblewrap](https://github.com/GoogleChromeLabs/bubblewrap) or a minimal Capacitor app). |
| **LG webOS** | Package as a *hosted web app* whose `appinfo.json` `main` points to `http://<server>:7070`. Back key (461) is handled. |
| **Samsung Tizen** | Package as a hosted web app with Tizen Studio pointing to the server URL. Back (10009) and media keys are registered. |

Requires a modern TV web engine (roughly 2021+ models; Chromium 89+). If the UI is packaged *inside* a TV app instead of loaded from the server, set **Settings → Server address**.

### ⚙️ Settings

- **Torrentio addon URL**: paste your configured link from <https://torrentio.strem.fun/configure>. Both `stremio://torrentio.strem.fun/…/manifest.json` and `https://…` work. With a debrid service, streams are instant and need no torrenting.
- **CCloud direct sources**: on by default. Adds a *CCloud* tab to the sources list with soft-subtitled and Persian-dubbed files. Turn it off to see torrents only.
- **SubDL API key**: free at <https://subdl.com/panel/api>. Strongly recommended: it has by far the most Farsi subtitles.
- **Subtitle languages**, auto-enable best Farsi subtitle, subtitle size/color/background, extra subtitle addons, interface language (English / فارسی), server address.

### 🎞️ Video codecs

Browsers and TVs play H.264/VP9/AV1 video with AAC/MP3/Opus audio. Many torrents are **HEVC (x265)**, **10-bit**, or have **AC3/DTS** audio, which won't play (or will play without sound). Two options:

1. Pick x264 sources. Sources the device probably can't decode are marked *may not play*.
2. Install **ffmpeg** on the server (`winget install ffmpeg` on Windows; included in the Docker image). The app then detects unsupported files and converts them on the fly, and lets you switch audio tracks (e.g. a Farsi dub inside a dual-audio file).

### 🗂️ Project layout

```
server/index.js      HTTP API + static UI
server/addons.js     Cinemeta + Torrentio (Stremio addon protocol)
server/ccloud.js     CCloud direct sources (Persian soft-sub / dub catalogue)
server/subtitles.js  subtitle providers, download, unzip, encoding fix, SRT/VTT/ASS parsing
server/torrent.js    WebTorrent engine → ranged HTTP video streams
server/transcode.js  optional ffmpeg probe / transcode
web/                 single-page UI (no build step)
web/i18n.js          English + Persian interface strings
electron/main.cjs    Windows desktop wrapper
android/             Android app: NodeEngine, WebView UI, ExoPlayer
assets/              original logo + README banner; web/logo.svg and icons are generated from it
scripts/             bundle-server.mjs, fetch-libnode.mjs, build-android.mjs
```

**Adding a subtitle source:** write an async function in `server/subtitles.js` that returns `{ provider, lang, label, ref: register({ url, lang }) }` items, then add it to `search()`.

### 📝 Notes

- Subscene shut down in 2024; its Farsi archive lives on at SubDL, which is why SubDL is the main Farsi source.
- The server has no login. Run it only on your home network, not exposed to the internet.
- Torrent cache lives in the system temp folder and is cleared on start/exit; idle torrents are dropped after 5 minutes.
- What you stream is your responsibility: only watch content you have the right to access in your country.

---

<div dir="rtl">

<a id="persian"></a>

## فارسی

CineMoy یک پخش‌کنندهٔ جمع‌وجور و سریع فیلم و سریال است. از همان کتابخانه و افزونه‌های Stremio استفاده می‌کند، تورنت را هم‌زمان با دانلود پخش می‌کند و زیرنویس فارسی را به یک قابلیت اصلی تبدیل می‌کند، نه یک فکر بعدی.

### ❤️ حمایت از پروژه

CineMoy رایگان و بدون تبلیغات است. اگر شب‌های فیلم‌تان را بهتر می‌کند، می‌توانید با یک دونیت از توسعهٔ آن حمایت کنید — هر کمکی صرف زمان توسعه، سرورها و منابع زیرنویس می‌شود.

[![حمایت ریالی](https://img.shields.io/badge/Donate%20in%20Rials-reymit.ir%2Fmoyplays-E59A32?style=for-the-badge)](https://reymit.ir/moyplays)
[![حمایت کریپتویی](https://img.shields.io/badge/Donate%20with%20crypto-donatr.ee%2Fmoy-F7931A?style=for-the-badge&logo=bitcoin&logoColor=white)](https://donatr.ee/moy)

| روش | لینک | مناسب برای |
|---|---|---|
| 🇮🇷 **دونیت ریالی** (Reymit) | **[reymit.ir/moyplays](https://reymit.ir/moyplays)** | کاربران داخل ایران |
| 🌍 **دونیت کریپتویی** (Donatr) | **[donatr.ee/moy](https://donatr.ee/moy)** | همه‌جای دنیا |

> ممنون که CineMoy را تماشا می‌کنید. دونیت کاملاً اختیاری است.

### ✨ چه کارهایی می‌کند؟

| قابلیت | توضیح |
|---|---|
| **کتابخانه** | Cinemeta، همان کتابخانهٔ Stremio: فیلم و سریال محبوب، ژانرها، جستجو و قسمت‌ها. |
| **منابع پخش** | Torrentio با هر تنظیمی: فیلتر کیفیت، مرتب‌سازی، Real-Debrid، AllDebrid یا Premiumize. |
| **منابع مستقیم** | CCloud، فهرست رایگان فارسی از فایل‌های زیرنویس‌چسبیده و دوبله، کنار تورنت‌ها و در زبانهٔ خودش. بدون همتا و پخش فوری. سرویسی متعلق به شخص سوم است و سرورهای فایلش فقط از شبکه‌های ایران پاسخ می‌دهند. |
| **موتور تورنت** | داخلی با WebTorrent. هم‌زمان با دانلود پخش می‌شود و جلو/عقب بردن دارد. |
| **زیرنویس فارسی** | جستجوی خودکار در OpenSubtitles (بدون کلید) و SubDL (کلید رایگان؛ آرشیو قدیمی Subscene اینجاست)، به‌علاوه هر افزونهٔ زیرنویس Stremio. کدگذاری خودکار اصلاح می‌شود (Windows-1256 ← UTF-8)، ي/ك عربی به ی/ک فارسی تبدیل می‌شوند و خطوط راست‌به‌چپ نمایش داده می‌شوند. همگام‌سازی (±۰.۵ ثانیه)، اندازه و رنگ در پخش‌کننده قابل تنظیم است. |
| **یک رابط برای همه** | ماوس و لمس روی دسکتاپ و گوشی؛ کلیدهای جهت و D-pad روی تلویزیون. |
| **جزئیات مهم** | ادامهٔ تماشا، پخش خودکار قسمت بعد (همان گروه انتشار)، تغییر مسیر صدا، دانلود و حالت سازگاری اختیاری با ffmpeg. |

```
 ┌──────────── UI (web/) ────────────┐        ┌──────────── server/ (Node) ─────────────┐
 │ Windows · Android · browser · TV  │ ─HTTP→ │ Cinemeta · Torrentio · subtitles · torrent│
 └───────────────────────────────────┘        │ engine → HTTP video stream · ffmpeg (opt.)│
                                              └──────────────────────────────────────────┘
```

تورنت داخل مرورگر اجرا نمی‌شود (به TCP/UDP خام نیاز دارد)، پس **سرور** موتور اصلی است. اپ‌های ویندوز و اندروید سرور را داخل خودشان اجرا می‌کنند. برای بقیهٔ تلویزیون‌ها، آن را روی هر کامپیوتر یا NAS در خانه اجرا کنید و آدرسش را باز کنید.

### 📱 اپ‌ها

| پلتفرم | فایل | موتور | پخش‌کننده |
|---|---|---|---|
| **ویندوز** | `dist/CineMoy Setup <ver>.exe` یا `dist/CineMoy-<ver>-portable.exe` | داخلی | Chromium (+ حالت سازگاری ffmpeg در صورت نصب) |
| **اندروید گوشی / تبلت / تلویزیون** (یک APK) | `android/app/build/outputs/apk/release/app-<abi>-release.apk` | داخلی (Node 18 با nodejs-mobile) | ExoPlayer بومی: HEVC، AV1، 4K/HDR، AC3/E-AC3، DTS، TrueHD (FFmpeg) |

فایل‌های APK اندروید:

- `app-arm64-v8a-release.apk` — بیشتر گوشی‌ها و تلویزیون‌های جدید
- `app-armeabi-v7a-release.apk` — بسیاری از باکس‌ها و استیک‌های ۳۲ بیتی اندروید TV
- `app-universal-release.apk` — اگر مطمئن نیستید (حجم بیشتر)

حداقل اندروید ۷.۰. در اندروید، زیرنویس‌ها به‌صورت مسیر در پخش‌کننده (⚙ / CC) ظاهر می‌شوند و بهترین زیرنویس فارسی به‌صورت پیش‌فرض فعال است.

### 🚀 شروع سریع

به **Node.js 18+** نیاز دارید.

```bash
npm install
```

**اپ دسکتاپ ویندوز**

```bash
npm run desktop
```

ساخت نصب‌کننده و نسخهٔ پرتابل `.exe` (خروجی در `dist/`):

```bash
npm run build:win
```

**اندروید (گوشی + تلویزیون)** — به Android Studio برای Java و SDK نیاز دارد. اولین اجرا nodejs-mobile را دانلود می‌کند.

```bash
npm run build:android
```

امضای نسخهٔ انتشار از `android/keystore.properties` و `android/cinemoy-release.jks` استفاده می‌کند (هرگز کامیت نمی‌شوند). **از هر دو نسخهٔ پشتیبان نگه دارید:** اندروید فقط به‌روزرسانی‌هایی را نصب می‌کند که با همان کلید امضا شده باشند. بدون آن‌ها از کلید دیباگ استفاده می‌شود.

**وب / سرور تلویزیون**

```bash
npm start
```

آدرس‌هایی مثل `http://192.168.1.20:7070` چاپ می‌شود. آن را روی گوشی، مرورگر تلویزیون یا کامپیوتر دیگری در همان شبکه باز کنید. اپ دسکتاپ ویندوز هم روی شبکه گوش می‌دهد، پس تا وقتی باز است تلویزیون می‌تواند از آن استفاده کند.

**داکر (NAS / رزبری‌پای / کامپیوتر همیشه‌روشن)**

```bash
docker compose up -d --build   # سپس http://localhost:7070 را باز کنید
```

فایل compose رابط (7070) و پورت ثابت تورنت (6881 TCP+UDP) را منتشر می‌کند تا همتاها بتوانند وصل شوند؛ برای همتای بیشتر، 6881 را روی روتر فوروارد کنید. در لینوکس، پس از `docker build -t cinemoy .`، دستور `docker run -d --network host --restart unless-stopped cinemoy` هم کار می‌کند.

آپلود به‌صورت پیش‌فرض تا ۲۰۰ KB/s محدود است (`CINEMOY_UPLOAD_LIMIT`، KB/s، مقدار `-1` = نامحدود)، چون آپلود اشباع‌شده در بیشتر اینترنت‌های خانگی دانلود را کند می‌کند.

### 📺 پلتفرم‌های تلویزیون

رابط build ندارد و کاملاً با ریموت کنترل می‌شود (جهت‌ها، OK، Back، Play/Pause، FF/RW).

| پلتفرم | روش |
|---|---|
| **Android TV / Google TV / Fire TV** | ساده‌ترین راه: آدرس سرور را در مرورگر تلویزیون باز کنید. برای آیکون اپ، `http://<server>:7070` را در یک اپ WebView/TWA بپیچید (مثلاً [Bubblewrap](https://github.com/GoogleChromeLabs/bubblewrap) یا یک اپ مینیمال Capacitor). |
| **LG webOS** | به‌صورت *hosted web app* بسته‌بندی کنید و `main` در `appinfo.json` را به `http://<server>:7070` اشاره دهید. کلید Back (461) پشتیبانی می‌شود. |
| **Samsung Tizen** | با Tizen Studio به‌صورت hosted web app بسته‌بندی کنید و آدرس سرور را بدهید. Back (10009) و کلیدهای رسانه ثبت شده‌اند. |

به موتور وب تلویزیون مدرن نیاز دارد (تقریباً مدل‌های ۲۰۲۱ به بعد؛ Chromium 89+). اگر رابط *داخل* اپ تلویزیون بسته‌بندی شده و از سرور بارگذاری نمی‌شود، **تنظیمات ← نشانی سرور** را تنظیم کنید.

### ⚙️ تنظیمات

- **نشانی افزونه Torrentio**: لینک تنظیم‌شدهٔ خود را از <https://torrentio.strem.fun/configure> بچسبانید. هر دو شکل `stremio://torrentio.strem.fun/…/manifest.json` و `https://…` کار می‌کنند. با سرویس debrid، پخش فوری است و به تورنت نیاز ندارد.
- **منابع مستقیم CCloud**: به‌صورت پیش‌فرض روشن است. زبانهٔ *CCloud* را به فهرست منابع اضافه می‌کند: فایل‌های زیرنویس‌چسبیده و دوبلهٔ فارسی. برای دیدن فقط تورنت‌ها خاموشش کنید.
- **کلید API ساب‌دی‌ال (SubDL)**: رایگان از <https://subdl.com/panel/api>. قویاً پیشنهاد می‌شود: بیشترین زیرنویس فارسی را دارد.
- **زبان‌های زیرنویس**، فعال‌سازی خودکار بهترین زیرنویس فارسی، اندازه/رنگ/پس‌زمینهٔ زیرنویس، افزونه‌های زیرنویس اضافی، زبان رابط (English / فارسی)، نشانی سرور.

### 🎞️ کدک‌های ویدیو

مرورگرها و تلویزیون‌ها ویدیوی H.264/VP9/AV1 با صدای AAC/MP3/Opus را پخش می‌کنند. بسیاری از تورنت‌ها **HEVC (x265)**، **10-bit** یا دارای صدای **AC3/DTS** هستند و پخش نمی‌شوند (یا بدون صدا پخش می‌شوند). دو راه دارید:

1. منابع x264 را انتخاب کنید. منابعی که احتمالاً دستگاه نمی‌تواند رمزگشایی کند با *ممکن است پخش نشود* علامت می‌خورند.
2. **ffmpeg** را روی سرور نصب کنید (`winget install ffmpeg` در ویندوز؛ در ایمیج داکر موجود است). اپ فایل‌های پشتیبانی‌نشده را تشخیص می‌دهد، همان‌جا تبدیل می‌کند و اجازه می‌دهد مسیر صدا را عوض کنید (مثلاً دوبلهٔ فارسی داخل یک فایل دو‌زبانه).

### 🗂️ ساختار پروژه

```
server/index.js      HTTP API + رابط استاتیک
server/addons.js     Cinemeta + Torrentio (پروتکل افزونهٔ Stremio)
server/ccloud.js     منابع مستقیم CCloud (فهرست زیرنویس‌چسبیده و دوبلهٔ فارسی)
server/subtitles.js  منابع زیرنویس، دانلود، از حالت فشرده درآوردن، اصلاح کدگذاری، تجزیهٔ SRT/VTT/ASS
server/torrent.js    موتور WebTorrent ← استریم ویدیوی HTTP با پشتیبانی از بازه
server/transcode.js  بررسی/تبدیل اختیاری با ffmpeg
web/                 رابط تک‌صفحه‌ای (بدون build)
web/i18n.js          رشته‌های رابط انگلیسی و فارسی
electron/main.cjs    پوستهٔ دسکتاپ ویندوز
android/             اپ اندروید: NodeEngine، رابط WebView، ExoPlayer
assets/              لوگوی اصلی و بنر README؛ web/logo.svg و آیکون‌ها از آن ساخته می‌شوند
scripts/             bundle-server.mjs، fetch-libnode.mjs، build-android.mjs
```

**افزودن منبع زیرنویس:** یک تابع async در `server/subtitles.js` بنویسید که آیتم‌هایی به شکل `{ provider, lang, label, ref: register({ url, lang }) }` برگرداند، سپس آن را به `search()` اضافه کنید.

### 📝 نکته‌ها

- Subscene در ۲۰۲۴ تعطیل شد؛ آرشیو فارسی آن در SubDL ادامه دارد و به همین دلیل SubDL منبع اصلی زیرنویس فارسی است.
- سرور ورود (login) ندارد. آن را فقط در شبکهٔ خانه اجرا کنید و در اینترنت باز نگذارید.
- کش تورنت در پوشهٔ موقت سیستم است و در شروع/پایان پاک می‌شود؛ تورنت‌های بی‌استفاده بعد از ۵ دقیقه رها می‌شوند.
- آنچه تماشا می‌کنید مسئولیت خودتان است: فقط محتوایی را ببینید که حق دسترسی به آن را در کشورتان دارید.

</div>
