package app.cinemoy;

import android.app.Activity;
import android.app.UiModeManager;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.tv.TvContract;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Publishes CineMoy Quick Access & Continue Watching rows to the Android TV Home Screen (API 26+).
 * Uses android.media.tv.TvContract directly so no extra library is needed.
 */
public final class TvChannels {
    private static final String TAG = "CineMoyTv";
    private static final String CHANNEL_INTERNAL_ID = "cinemoy-quick-access";
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();

    private TvChannels() {}

    public static boolean isAndroidTv(Context ctx) {
        if (ctx == null) return false;
        UiModeManager um = (UiModeManager) ctx.getSystemService(Context.UI_MODE_SERVICE);
        if (um != null && um.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION) return true;
        PackageManager pm = ctx.getPackageManager();
        return pm != null && pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK);
    }

    public static void syncAsync(Context ctx, String json) {
        if (Build.VERSION.SDK_INT < 26 || !isAndroidTv(ctx)) return;
        final Context app = ctx.getApplicationContext();
        IO.execute(() -> {
            try {
                JSONObject obj = new JSONObject(json);
                long channelId = ensureChannel(app);
                if (channelId <= 0) return;
                JSONArray ch = obj.optJSONArray("channel");
                if (ch != null) replaceChannelPrograms(app, channelId, ch);
                JSONArray wn = obj.optJSONArray("watchNext");
                if (wn != null) syncWatchNext(app, wn);
            } catch (Exception e) {
                Log.w(TAG, "TV channel sync skipped: " + e.getMessage());
            }
        });
    }

    public static void addAndPromptAsync(Activity activity, String itemJson) {
        if (Build.VERSION.SDK_INT < 26 || activity == null || !isAndroidTv(activity)) return;
        final Context app = activity.getApplicationContext();
        IO.execute(() -> {
            try {
                long channelId = ensureChannel(app);
                if (channelId <= 0) return;
                JSONObject m = new JSONObject(itemJson);
                upsertPreviewProgram(app.getContentResolver(), channelId, m, 1000);
                if (!isBrowsable(app.getContentResolver(), channelId)) {
                    activity.runOnUiThread(() -> {
                        try {
                            TvContract.requestChannelBrowsable(activity, channelId);
                        } catch (Exception ignored) {
                            // Some TV launchers ignore or auto-approve channel prompts
                        }
                    });
                }
            } catch (Exception e) {
                Log.w(TAG, "addAndPrompt failed: " + e.getMessage());
            }
        });
    }

    private static long ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return -1;
        ContentResolver cr = ctx.getContentResolver();
        try (Cursor c = cr.query(TvContract.Channels.CONTENT_URI,
                new String[]{TvContract.Channels._ID, TvContract.Channels.COLUMN_INTERNAL_PROVIDER_ID},
                null, null, null)) {
            if (c != null) {
                while (c.moveToNext()) {
                    if (CHANNEL_INTERNAL_ID.equals(c.getString(1))) return c.getLong(0);
                }
            }
        } catch (Exception e) {
            return -1;
        }
        ContentValues cv = new ContentValues();
        cv.put(TvContract.Channels.COLUMN_TYPE, TvContract.Channels.TYPE_PREVIEW);
        cv.put(TvContract.Channels.COLUMN_DISPLAY_NAME, "CineMoy Quick Access");
        cv.put(TvContract.Channels.COLUMN_DESCRIPTION, "Favorites & popular titles from CineMoy");
        cv.put(TvContract.Channels.COLUMN_INTERNAL_PROVIDER_ID, CHANNEL_INTERNAL_ID);
        cv.put(TvContract.Channels.COLUMN_APP_LINK_INTENT_URI, "cinemoy://title");
        cv.put(TvContract.Channels.COLUMN_APP_LINK_COLOR, 0xFFE59A32);
        cv.put(TvContract.Channels.COLUMN_APP_LINK_TEXT, "Open CineMoy");
        Uri uri = cr.insert(TvContract.Channels.CONTENT_URI, cv);
        if (uri == null) return -1;
        long id = ContentUris.parseId(uri);
        writeChannelLogo(ctx, id);
        return id;
    }

    private static boolean isBrowsable(ContentResolver cr, long channelId) {
        if (Build.VERSION.SDK_INT < 26) return false;
        try (Cursor c = cr.query(TvContract.buildChannelUri(channelId),
                new String[]{TvContract.Channels.COLUMN_BROWSABLE}, null, null, null)) {
            return c != null && c.moveToFirst() && c.getInt(0) == 1;
        } catch (Exception e) {
            return false;
        }
    }

    private static void writeChannelLogo(Context ctx, long channelId) {
        if (Build.VERSION.SDK_INT < 26) return;
        Bitmap bmp = BitmapFactory.decodeResource(ctx.getResources(), R.mipmap.ic_launcher);
        if (bmp == null) return;
        try (OutputStream out = ctx.getContentResolver().openOutputStream(TvContract.buildChannelLogoUri(channelId))) {
            if (out != null) bmp.compress(Bitmap.CompressFormat.PNG, 100, out);
        } catch (Exception ignored) {
        } finally {
            bmp.recycle();
        }
    }

    private static void replaceChannelPrograms(Context ctx, long channelId, JSONArray arr) {
        if (Build.VERSION.SDK_INT < 26) return;
        ContentResolver cr = ctx.getContentResolver();
        cr.delete(TvContract.buildPreviewProgramsUriForChannel(channelId), null, null);
        int n = Math.min(arr.length(), 20);
        for (int i = 0; i < n; i++) {
            JSONObject m = arr.optJSONObject(i);
            if (m != null) upsertPreviewProgram(cr, channelId, m, n - i);
        }
    }

    private static void upsertPreviewProgram(ContentResolver cr, long channelId, JSONObject m, int weight) {
        if (Build.VERSION.SDK_INT < 26) return;
        String id = m.optString("id");
        String type = m.optString("type", "movie");
        if (id.isEmpty()) return;
        String key = type + ":" + id;
        String poster = m.optString("poster");
        if (poster.isEmpty()) poster = m.optString("background");

        ContentValues cv = new ContentValues();
        cv.put(TvContract.PreviewPrograms.COLUMN_CHANNEL_ID, channelId);
        cv.put(TvContract.PreviewPrograms.COLUMN_TYPE, "series".equals(type)
                ? TvContract.PreviewPrograms.TYPE_TV_SERIES
                : TvContract.PreviewPrograms.TYPE_MOVIE);
        cv.put(TvContract.PreviewPrograms.COLUMN_TITLE, m.optString("name"));
        cv.put(TvContract.PreviewPrograms.COLUMN_SHORT_DESCRIPTION, m.optString("description"));
        cv.put(TvContract.PreviewPrograms.COLUMN_INTERNAL_PROVIDER_ID, key);
        cv.put(TvContract.PreviewPrograms.COLUMN_INTENT_URI, "cinemoy://title/" + type + "/" + Uri.encode(id));
        cv.put(TvContract.PreviewPrograms.COLUMN_POSTER_ART_ASPECT_RATIO, TvContract.PreviewPrograms.ASPECT_RATIO_2_3);
        if (!poster.isEmpty()) cv.put(TvContract.PreviewPrograms.COLUMN_POSTER_ART_URI, poster);
        String rating = m.optString("rating");
        if (!rating.isEmpty()) {
            cv.put(TvContract.PreviewPrograms.COLUMN_REVIEW_RATING_STYLE, TvContract.PreviewPrograms.REVIEW_RATING_STYLE_STARS);
            cv.put(TvContract.PreviewPrograms.COLUMN_REVIEW_RATING, rating);
        }
        cv.put(TvContract.PreviewPrograms.COLUMN_BROWSABLE, 1);
        cv.put(TvContract.PreviewPrograms.COLUMN_WEIGHT, weight);

        long existingId = findPreviewProgramId(cr, channelId, key);
        if (existingId > 0) cr.update(TvContract.buildPreviewProgramUri(existingId), cv, null, null);
        else cr.insert(TvContract.PreviewPrograms.CONTENT_URI, cv);
    }

    private static long findPreviewProgramId(ContentResolver cr, long channelId, String providerId) {
        if (Build.VERSION.SDK_INT < 26) return -1;
        try (Cursor c = cr.query(TvContract.buildPreviewProgramsUriForChannel(channelId),
                new String[]{TvContract.PreviewPrograms._ID, TvContract.PreviewPrograms.COLUMN_INTERNAL_PROVIDER_ID},
                null, null, null)) {
            if (c != null) {
                while (c.moveToNext()) {
                    if (providerId.equals(c.getString(1))) return c.getLong(0);
                }
            }
        } catch (Exception ignored) {}
        return -1;
    }

    private static void syncWatchNext(Context ctx, JSONArray arr) {
        if (Build.VERSION.SDK_INT < 26) return;
        ContentResolver cr = ctx.getContentResolver();
        cr.delete(TvContract.WatchNextPrograms.CONTENT_URI, null, null);
        int n = Math.min(arr.length(), 10);
        for (int i = 0; i < n; i++) {
            JSONObject m = arr.optJSONObject(i);
            if (m == null) continue;
            String id = m.optString("id");
            String type = m.optString("type", "movie");
            String videoId = m.optString("videoId");
            if (id.isEmpty()) continue;
            String poster = m.optString("poster");
            if (poster.isEmpty()) poster = m.optString("background");
            String deep = "cinemoy://title/" + type + "/" + Uri.encode(id) + (videoId.isEmpty() ? "" : "/" + Uri.encode(videoId));

            ContentValues cv = new ContentValues();
            cv.put(TvContract.WatchNextPrograms.COLUMN_TYPE, "series".equals(type)
                    ? TvContract.WatchNextPrograms.TYPE_TV_EPISODE
                    : TvContract.WatchNextPrograms.TYPE_MOVIE);
            cv.put(TvContract.WatchNextPrograms.COLUMN_WATCH_NEXT_TYPE, TvContract.WatchNextPrograms.WATCH_NEXT_TYPE_CONTINUE);
            cv.put(TvContract.WatchNextPrograms.COLUMN_TITLE, m.optString("name"));
            cv.put(TvContract.WatchNextPrograms.COLUMN_INTERNAL_PROVIDER_ID, type + ":" + id);
            cv.put(TvContract.WatchNextPrograms.COLUMN_INTENT_URI, deep);
            cv.put(TvContract.WatchNextPrograms.COLUMN_POSTER_ART_ASPECT_RATIO, TvContract.WatchNextPrograms.ASPECT_RATIO_2_3);
            if (!poster.isEmpty()) cv.put(TvContract.WatchNextPrograms.COLUMN_POSTER_ART_URI, poster);
            long posMs = Math.round(m.optDouble("pos", 0) * 1000);
            long durMs = Math.round(m.optDouble("dur", 0) * 1000);
            if (durMs > 0) {
                cv.put(TvContract.WatchNextPrograms.COLUMN_DURATION_MILLIS, (int) Math.min(Integer.MAX_VALUE, durMs));
                cv.put(TvContract.WatchNextPrograms.COLUMN_LAST_PLAYBACK_POSITION_MILLIS, (int) Math.min(Integer.MAX_VALUE, posMs));
            }
            cv.put(TvContract.WatchNextPrograms.COLUMN_LAST_ENGAGEMENT_TIME_UTC_MILLIS, m.optLong("updated", System.currentTimeMillis()));
            cv.put(TvContract.WatchNextPrograms.COLUMN_BROWSABLE, 1);
            cr.insert(TvContract.WatchNextPrograms.CONTENT_URI, cv);
        }
    }
}
