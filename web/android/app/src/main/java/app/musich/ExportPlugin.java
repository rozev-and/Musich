package app.musich;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

@CapacitorPlugin(name = "MusicExport")
public class ExportPlugin extends Plugin {
    private DownloadManager downloads() {
        return (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
    }

    // DownloadManager retains partial data and uses Range + ETag on reconnection.
    @PluginMethod
    public void start(PluginCall call) {
        try {
            String id = UUID.fromString(call.getString("id")).toString();
            String name = "MUSICH-" + id + ".zip";
            Uri url = Uri.parse(call.getString("url"));
            if (!("/api/exports/" + id + "/file").equals(url.getPath()) &&
                    !url.getPath().endsWith("/api/exports/" + id + "/file")) throw new IllegalArgumentException();
            if (Environment.getExternalStorageDirectory().getUsableSpace() < call.getData().optLong("size")) {
                call.reject("space");
                return;
            }
            DownloadManager.Request request = new DownloadManager.Request(url)
                    .setTitle(name).setMimeType("application/zip")
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            JSObject result = new JSObject();
            result.put("download", downloads().enqueue(request));
            call.resolve(result);
        } catch (Exception e) { call.reject("download"); }
    }

    @PluginMethod
    public void status(PluginCall call) {
        try (Cursor c = downloads().query(new DownloadManager.Query().setFilterById(call.getData().optLong("download", -1L)))) {
            if (c == null || !c.moveToFirst()) { call.reject("missing"); return; }
            JSObject result = new JSObject();
            result.put("sent", c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)));
            result.put("status", c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)));
            result.put("reason", c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)));
            call.resolve(result);
        } catch (Exception e) { call.reject("download"); }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        long id = call.getData().optLong("download", -1L);
        try (Cursor c = downloads().query(new DownloadManager.Query().setFilterById(id))) {
            if (c != null && c.moveToFirst() && c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)) != DownloadManager.STATUS_SUCCESSFUL) {
                downloads().remove(id);
            }
            call.resolve();
        } catch (Exception e) { call.reject("download"); }
    }

    @PluginMethod
    public void backup(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, call.getString("name"));
        startActivityForResult(call, intent, "saveBackup");
    }

    @ActivityCallback
    private void saveBackup(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) { call.resolve(); return; }
        Uri dest = result.getData().getData();
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(call.getString("url")).openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(120000);
                conn.setRequestMethod("POST");
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type","application/json");
                conn.setRequestProperty("Authorization","Bearer " + call.getString("token"));
                try (OutputStream out = conn.getOutputStream()) {
                    out.write(call.getString("body","{}").getBytes(StandardCharsets.UTF_8));
                }
                if (conn.getResponseCode() != 200) throw new java.io.IOException();
                try (InputStream in = conn.getInputStream(); OutputStream file = getContext().getContentResolver().openOutputStream(dest)) {
                    byte[] buffer = new byte[65536];
                    int n;
                    while ((n = in.read(buffer)) != -1) file.write(buffer,0,n);
                }
                call.resolve();
            } catch (Exception e) { call.reject("backup"); }
            finally { if (conn != null) conn.disconnect(); }
        }, "musich-backup").start();
    }
}
