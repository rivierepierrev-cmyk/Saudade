package io.github.rivierepierrev.saudade;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/**
 * Updating the app from its releases (src/mobile/appUpdate.ts): downloads the new APK
 * and opens Android's installer on it. Android installs it only if it is signed with
 * the same key as the installed app, and asks once to allow installing from Saudade.
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {
    private final OkHttpClient client = new OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(300, TimeUnit.SECONDS)
        .build();

    /** Whether Android lets Saudade install apps; opens the settings page if not. */
    private boolean mayInstall() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        if (getContext().getPackageManager().canRequestPackageInstalls()) return true;
        Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
        settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(settings);
        return false;
    }

    @PluginMethod
    public void install(final PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) {
            call.reject("Adresse de mise à jour invalide");
            return;
        }
        if (!mayInstall()) {
            JSObject out = new JSObject();
            out.put("needsPermission", true);
            call.resolve(out);
            return;
        }
        client.newCall(new Request.Builder().url(url).build()).enqueue(new Callback() {
            @Override
            public void onFailure(Call c, IOException e) {
                call.reject("Téléchargement impossible : " + (e.getMessage() == null ? e.toString() : e.getMessage()));
            }

            @Override
            public void onResponse(Call c, Response response) {
                File dir = new File(getContext().getCacheDir(), "updates");
                File apk = new File(dir, "saudade.apk");
                try (ResponseBody body = response.body()) {
                    if (!response.isSuccessful() || body == null) throw new IOException("erreur " + response.code());
                    if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("dossier temporaire");
                    try (InputStream in = body.byteStream(); OutputStream out = new FileOutputStream(apk)) {
                        byte[] buf = new byte[65536];
                        int n;
                        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    }
                    Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                    Intent install = new Intent(Intent.ACTION_VIEW);
                    install.setDataAndType(uri, "application/vnd.android.package-archive");
                    install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(install);
                    JSObject out = new JSObject();
                    out.put("started", true);
                    call.resolve(out);
                } catch (Exception e) {
                    call.reject("Téléchargement impossible : " + (e.getMessage() == null ? e.toString() : e.getMessage()));
                }
            }
        });
    }
}
