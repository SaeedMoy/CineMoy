package app.cinemoy;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Hosts the CineMoy web UI (served by the in-app engine) and hands playback to PlayerActivity. */
public class MainActivity extends Activity {
    private static final int REQUEST_PLAYER = 1;
    private static final int REQUEST_SAVE_FILE = 2;
    private static final int REQUEST_PICK_DIR = 3;
    private static final String UPDATE_PREFIX = "https://github.com/SaeedMoy/CineMoy/releases/download/";

    private WebView web;
    private View splash;
    private String pendingHash = "";
    private volatile String pendingSaveUrl;
    private volatile String pendingSaveName;

    private static String extractDeepHash(Intent intent) {
        if (intent == null || intent.getData() == null) return "";
        Uri u = intent.getData();
        if (!"cinemoy".equals(u.getScheme()) || !"title".equals(u.getHost())) return "";
        String p = u.getPath();
        return (p != null && p.length() > 1) ? "#/title" + p : "";
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        web = findViewById(R.id.web);
        splash = findViewById(R.id.splash);
        goFullscreen();

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true); // settings, continue-watching
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUserAgentString(s.getUserAgentString() + " CineMoyAndroid/1");
        web.setBackgroundColor(0xFF0C0C0D);
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        // Prevent air-mouse/pointer drags on Android TV from entering text-selection mode.
        web.setLongClickable(false);
        web.setOnLongClickListener(v -> true);
        pendingHash = extractDeepHash(getIntent());
        web.addJavascriptInterface(new Bridge(), "CineMoyAndroid");
        web.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            String fileName = URLUtil.guessFileName(url, contentDisposition, mimetype);
            startSaveFile(url, fileName, mimetype);
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if ("127.0.0.1".equals(uri.getHost())) return false;
                // Settings links (SubDL, Torrentio configure…) open in the device browser.
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                    // no browser (some TVs)
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                splash.setVisibility(View.GONE);
                web.requestFocus();
                if (!pendingHash.isEmpty()) {
                    String h = pendingHash;
                    pendingHash = "";
                    web.evaluateJavascript("location.hash=" + JSONObject.quote(h), null);
                }
            }
        });

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }

        // If the engine stops, restart the app (Node can't be restarted inside the same process).
        NodeEngine.onExit = () -> runOnUiThread(this::recoverEngine);
        NodeEngine.start(this);
        new Thread(() -> {
            boolean ready = NodeEngine.waitUntilReady(45_000);
            runOnUiThread(() -> {
                if (ready) {
                    String target = NodeEngine.BASE_URL + "/" + pendingHash;
                    pendingHash = "";
                    web.loadUrl(target);
                } else recoverEngine();
            });
        }, "engine-wait").start();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String h = extractDeepHash(intent);
        if (!h.isEmpty()) {
            if (web != null && splash.getVisibility() == View.GONE) {
                web.evaluateJavascript("location.hash=" + JSONObject.quote(h), null);
            } else {
                pendingHash = h;
            }
        }
    }

    /** Restarts automatically once; if that didn't help, asks the user (avoids a restart loop). */
    private void recoverEngine() {
        if (isFinishing() || isDestroyed()) {
            android.os.Process.killProcess(android.os.Process.myPid()); // in the background: start fresh next time
            return;
        }
        SharedPreferences prefs = getSharedPreferences("engine", MODE_PRIVATE);
        long last = prefs.getLong("autoRestartAt", 0);
        if (System.currentTimeMillis() - last > 3 * 60_000) {
            prefs.edit().putLong("autoRestartAt", System.currentTimeMillis()).commit();
            RestartActivity.restart(this);
            return;
        }
        splash.setVisibility(View.GONE);
        web.loadDataWithBaseURL(null, "<body style='background:#110c1b;color:#fff;font-family:sans-serif;padding:2em'>"
                + "<h2>CineMoy engine stopped</h2><p>Restarting usually fixes this. If it keeps happening, free up some storage space.</p>"
                + "<button autofocus style='font-size:1.2em;padding:.6em 1.6em;border:0;border-radius:99px;background:#ff6f61;color:#fff'"
                + " onclick='CineMoyAndroid.restart()'>Restart CineMoy</button></body>", "text/html", "utf-8", null);
        web.requestFocus();
    }

    /** Lets the web UI handle Back first (close dialogs, go to the previous page). */
    private void handleBack() {
        web.evaluateJavascript("window.__cmBack ? window.__cmBack() : false", result -> {
            if (!"true".equals(result)) finish();
        });
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() { // Android 12 and older
        handleBack();
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (web != null) web.onResume();
    }

    @Override
    protected void onStop() {
        if (web != null) web.onPause();
        super.onStop();
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (web != null && level >= TRIM_MEMORY_RUNNING_LOW) {
            web.freeMemory();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST_PICK_DIR) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                Uri tree = data.getData();
                int flags = data.getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                try {
                    getContentResolver().takePersistableUriPermission(tree, flags);
                } catch (Exception ignored) {
                }
                String label = formatTreeLabel(tree);
                getSharedPreferences("downloads", MODE_PRIVATE)
                        .edit()
                        .putString("tree_uri", tree.toString())
                        .putString("tree_label", label)
                        .apply();
                callJs("__cmDownloadDirPicked", label);
            }
            return;
        }
        if (requestCode == REQUEST_SAVE_FILE) {
            String url = pendingSaveUrl;
            String name = pendingSaveName;
            pendingSaveUrl = null;
            pendingSaveName = null;
            if (resultCode == RESULT_OK && data != null && data.getData() != null && url != null) {
                Uri dest = data.getData();
                new Thread(() -> copyUrlToUri(url, dest, name, false), "save-file").start();
            }
            return;
        }
        if (requestCode != REQUEST_PLAYER) return;
        long pos = data != null ? data.getLongExtra(PlayerActivity.EXTRA_POSITION, 0) : 0;
        long dur = data != null ? data.getLongExtra(PlayerActivity.EXTRA_DURATION, 0) : 0;
        boolean ended = data != null && data.getBooleanExtra(PlayerActivity.EXTRA_ENDED, false);
        web.evaluateJavascript("window.__cmNativeClosed && window.__cmNativeClosed(" + pos + "," + dur + "," + ended + ")", null);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        // Do not re-assert immersive fullscreen while the TV/mobile soft keyboard (IME) is visible,
        // as hiding system bars while typing can dismiss Android TV's default keyboard.
        if (hasFocus && !isImeVisible()) goFullscreen();
    }

    private boolean isImeVisible() {
        View decor = getWindow().getDecorView();
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsets insets = decor.getRootWindowInsets();
            return insets != null && insets.isVisible(WindowInsets.Type.ime());
        }
        return false;
    }

    private void goFullscreen() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    private void callJs(String fn, String arg) {
        String js = "window." + fn + " && window." + fn + "(" + JSONObject.quote(arg) + ")";
        runOnUiThread(() -> web.evaluateJavascript(js, null));
    }

    private static String formatTreeLabel(Uri treeUri) {
        try {
            String docId = DocumentsContract.getTreeDocumentId(treeUri);
            if (docId != null && !docId.isEmpty()) {
                return docId.replaceFirst("^primary:", "Internal Storage/");
            }
        } catch (Exception ignored) {
        }
        return treeUri.getLastPathSegment() != null ? treeUri.getLastPathSegment() : "Selected folder";
    }

    private void pickDownloadDir() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        try {
            startActivityForResult(intent, REQUEST_PICK_DIR);
        } catch (ActivityNotFoundException e) {
            callJs("__cmSaveError", "no folder picker available on this device");
        }
    }

    private void saveToChosenDir(String url, String fileName, String mimeType) {
        if (url == null || (!url.startsWith(NodeEngine.BASE_URL + "/") && !url.startsWith("http://127.0.0.1:"))) {
            callJs("__cmSaveError", "invalid download address");
            return;
        }
        String cleanName = (fileName != null && !fileName.trim().isEmpty()) ? fileName.trim() : "video.mp4";
        String cleanMime = (mimeType != null && !mimeType.trim().isEmpty()) ? mimeType.trim() : "application/octet-stream";
        String savedTree = getSharedPreferences("downloads", MODE_PRIVATE).getString("tree_uri", "");
        if (savedTree == null || savedTree.isEmpty()) {
            startSaveFile(url, cleanName, cleanMime);
            return;
        }
        new Thread(() -> {
            try {
                Uri treeUri = Uri.parse(savedTree);
                Uri parentDoc = DocumentsContract.buildDocumentUriUsingTree(
                        treeUri, DocumentsContract.getTreeDocumentId(treeUri));
                Uri created = DocumentsContract.createDocument(getContentResolver(), parentDoc, cleanMime, cleanName);
                if (created == null) throw new IOException("could not create file in chosen folder");
                copyUrlToUri(url, created, cleanName, false);
            } catch (Exception e) {
                runOnUiThread(() -> startSaveFile(url, cleanName, cleanMime));
            }
        }, "save-to-dir").start();
    }

    /** Lets the user choose where to save a downloaded video (SAF picker, or public Downloads on TV). */
    private void startSaveFile(String url, String fileName, String mimeType) {
        if (url == null || (!url.startsWith(NodeEngine.BASE_URL + "/") && !url.startsWith("http://127.0.0.1:"))) {
            callJs("__cmSaveError", "invalid download address");
            return;
        }
        String cleanName = (fileName != null && !fileName.trim().isEmpty()) ? fileName.trim() : "video.mp4";
        String cleanMime = (mimeType != null && !mimeType.trim().isEmpty()) ? mimeType.trim() : "video/*";
        pendingSaveUrl = url;
        pendingSaveName = cleanName;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        // Use */* so Android's document picker never appends a duplicate extension to .mkv/.mp4 files.
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_TITLE, cleanName);
        try {
            startActivityForResult(intent, REQUEST_SAVE_FILE);
        } catch (ActivityNotFoundException e) {
            pendingSaveUrl = null;
            pendingSaveName = null;
            saveToPublicDownloads(url, cleanName, cleanMime);
        }
    }

    private void saveToPublicDownloads(String url, String fileName, String mimeType) {
        if (Build.VERSION.SDK_INT < 29) {
            callJs("__cmSaveError", "no file picker available on this device");
            return;
        }
        new Thread(() -> {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
            values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/CineMoy");
            values.put(MediaStore.Downloads.IS_PENDING, 1);
            Uri dest = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (dest == null) {
                callJs("__cmSaveError", "could not create file in Downloads");
                return;
            }
            copyUrlToUri(url, dest, fileName, true);
        }, "save-file-downloads").start();
    }

    private String queryDisplayName(Uri uri, String fallback) {
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String n = c.getString(0);
                if (n != null && !n.isEmpty()) return n;
            }
        } catch (Exception ignored) {
        }
        return fallback;
    }

    private void copyUrlToUri(String url, Uri dest, String fallbackName, boolean mediaStorePending) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(15_000);
            conn.setReadTimeout(60_000);
            if (conn.getResponseCode() != 200) throw new IOException("HTTP " + conn.getResponseCode());
            long total = conn.getContentLengthLong();
            try (InputStream in = conn.getInputStream();
                 OutputStream out = getContentResolver().openOutputStream(dest, "w")) {
                if (out == null) throw new IOException("cannot open destination");
                byte[] buf = new byte[256 * 1024];
                long done = 0;
                int n, lastPct = -5;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    done += n;
                    if (total > 0) {
                        int pct = (int) (done * 100L / total);
                        if (pct >= lastPct + 2 || pct == 100) {
                            lastPct = pct;
                            callJs("__cmSaveProgress", String.valueOf(pct));
                        }
                    }
                }
                out.flush();
            }
            if (mediaStorePending && Build.VERSION.SDK_INT >= 29) {
                ContentValues doneVals = new ContentValues();
                doneVals.put(MediaStore.Downloads.IS_PENDING, 0);
                getContentResolver().update(dest, doneVals, null, null);
            }
            callJs("__cmSaveDone", queryDisplayName(dest, fallbackName));
        } catch (Exception e) {
            if (mediaStorePending) {
                try { getContentResolver().delete(dest, null, null); } catch (Exception ignored) {}
            }
            callJs("__cmSaveError", e.getMessage() != null ? e.getMessage() : "save failed");
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** Downloads the update APK (GitHub release asset), then opens Android's installer. */
    private void downloadUpdate(String url) {
        File out = ApkProvider.file(this);
        try {
            out.getParentFile().mkdirs();
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(15_000);
            c.setReadTimeout(30_000);
            c.setInstanceFollowRedirects(true); // github.com → objects.githubusercontent.com
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            long total = c.getContentLengthLong();
            try (InputStream in = c.getInputStream(); OutputStream o = new FileOutputStream(out)) {
                byte[] buf = new byte[64 * 1024];
                long done = 0;
                int n, lastPct = -1;
                while ((n = in.read(buf)) > 0) {
                    o.write(buf, 0, n);
                    done += n;
                    int pct = total > 0 ? (int) (done * 100 / total) : 0;
                    if (pct != lastPct) {
                        lastPct = pct;
                        callJs("__cmUpdateProgress", String.valueOf(pct));
                    }
                }
            } finally {
                c.disconnect();
            }
            runOnUiThread(this::installUpdate);
        } catch (Exception e) {
            //noinspection ResultOfMethodCallIgnored
            out.delete();
            callJs("__cmUpdateError", "download failed (" + e.getMessage() + ")");
        }
    }

    private void installUpdate() {
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            // Android 8+: the user must allow CineMoy to install apps once.
            callJs("__cmUpdateError", "allow CineMoy to install apps, then press Try again");
            try {
                startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
            } catch (Exception ignored) {
                // some TVs don't have this screen; the system asks during install instead
            }
            return;
        }
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(ApkProvider.uri(), ApkProvider.MIME);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(i);
            callJs("__cmUpdateDone", "");
        } catch (Exception e) {
            callJs("__cmUpdateError", "this device has no package installer");
        }
    }

    /** Exposed to the web UI as window.CineMoyAndroid. */
    private class Bridge {
        @JavascriptInterface
        public void play(String json) {
            runOnUiThread(() -> {
                Intent i = new Intent(MainActivity.this, PlayerActivity.class);
                i.putExtra(PlayerActivity.EXTRA_REQUEST, json);
                startActivityForResult(i, REQUEST_PLAYER);
            });
        }

        /** The CPU type of this installation, to pick the matching APK from a release. */
        @JavascriptInterface
        public String abi() {
            String dir = new File(getApplicationInfo().nativeLibraryDir).getName();
            switch (dir) {
                case "arm64": return "arm64-v8a";
                case "arm": return "armeabi-v7a";
                case "x86_64": return "x86_64";
                default: return Build.SUPPORTED_ABIS[0];
            }
        }

        @JavascriptInterface
        public void installUpdate(String url) {
            // Only release files from the CineMoy repository.
            if (url == null || !url.startsWith(UPDATE_PREFIX) || !url.endsWith(".apk")) {
                callJs("__cmUpdateError", "invalid update address");
                return;
            }
            new Thread(() -> downloadUpdate(url), "update-download").start();
        }

        @JavascriptInterface
        public void restart() {
            runOnUiThread(() -> RestartActivity.restart(MainActivity.this));
        }

        @JavascriptInterface
        public boolean isAndroidTv() {
            return TvChannels.isAndroidTv(MainActivity.this);
        }

        @JavascriptInterface
        public void syncTvChannel(String json) {
            TvChannels.syncAsync(MainActivity.this, json);
        }

        @JavascriptInterface
        public void addToTvHome(String itemJson) {
            TvChannels.addAndPromptAsync(MainActivity.this, itemJson);
        }

        /** Exports a completed offline download to a user-chosen location via Android SAF. */
        @JavascriptInterface
        public void saveFile(String url, String fileName, String mimeType) {
            runOnUiThread(() -> startSaveFile(url, fileName, mimeType));
        }

        /** Saves directly into the user's chosen download folder (or opens Save As if none chosen). */
        @JavascriptInterface
        public void saveToDownloadDir(String url, String fileName, String mimeType) {
            runOnUiThread(() -> saveToChosenDir(url, fileName, mimeType));
        }

        /** Opens Android's folder picker so the user can choose a persistent download folder. */
        @JavascriptInterface
        public void pickDownloadDir() {
            runOnUiThread(MainActivity.this::pickDownloadDir);
        }

        @JavascriptInterface
        public String getDownloadDirLabel() {
            return getSharedPreferences("downloads", MODE_PRIVATE).getString("tree_label", "");
        }

        @JavascriptInterface
        public void clearDownloadDir() {
            getSharedPreferences("downloads", MODE_PRIVATE).edit().clear().apply();
        }
    }
}
