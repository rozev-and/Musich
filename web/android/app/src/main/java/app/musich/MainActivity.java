package app.musich;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    // Наушники отключили (провод выдернули, Bluetooth отвалился) — система шлёт «звук сейчас пойдёт в динамик».
    // Передаём в приложение событием musich-noisy: там ставим на паузу, как делают все плееры
    private final BroadcastReceiver noisy = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction()) && getBridge() != null) {
                getBridge().triggerWindowJSEvent("musich-noisy");
            }
        }
    };

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // свой плагин: поиск сервера MUSICH в домашней сети
        registerPlugin(ExportPlugin.class);
        registerPlugin(DiscoveryPlugin.class);
        registerPlugin(MeshPlugin.class);
        // своя шторка «что играет» (NowPlayingService)
        registerPlugin(NowPlayingPlugin.class);
        // где хранить музыку: папка приложения, общая «Музыка/MUSICH» или своя папка
        registerPlugin(MusicStorePlugin.class);
        registerPlugin(CoverGalleryPlugin.class);
        super.onCreate(savedInstanceState);
        // крупный шрифт системы WebView применяет только к тексту — вёрстка разъезжается; масштаб — в настройках MUSICH
        getBridge().getWebView().getSettings().setTextZoom(100);
        ContextCompat.registerReceiver(this, noisy, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_EXPORTED);
        // раз в сутки — не вышла ли новая версия (уведомление, даже когда приложение закрыто)
        UpdateWorker.schedule(this);
        askNotificationsOnce();
    }

    /** Android 13+: уведомления — только с разрешения. Спрашиваем один раз; отказал — больше не пристаём */
    private void askNotificationsOnce() {
        if (Build.VERSION.SDK_INT < 33) return;
        if (ContextCompat.checkSelfPermission(this, android.Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return;
        SharedPreferences p = getSharedPreferences("musich-updates", MODE_PRIVATE);
        if (p.getBoolean("asked", false)) return;
        p.edit().putBoolean("asked", true).apply();
        ActivityCompat.requestPermissions(this, new String[] { android.Manifest.permission.POST_NOTIFICATIONS }, 2201);
    }

    @Override
    public void onDestroy() {
        try {
            unregisterReceiver(noisy);
        } catch (IllegalArgumentException ignored) {
            // не был зарегистрирован
        }
        super.onDestroy();
    }
}
