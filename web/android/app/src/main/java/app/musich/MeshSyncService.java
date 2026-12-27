package app.musich;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

// Только для включённого пользователем обмена. При остановке процесса сеть не поднимаем заново.
public class MeshSyncService extends Service {
    private static final String CHANNEL = "musich-mesh";
    private final Handler timer = new Handler(Looper.getMainLooper());
    static volatile Runnable wake;
    static volatile Runnable stopped;
    private final Runnable tick = new Runnable() {
        public void run() {
            Runnable action = wake;
            if (action == null) { stopSelf(); return; }
            action.run();
            timer.postDelayed(this, 15000);
        }
    };
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(
            new NotificationChannel(CHANNEL, "MUSICH Mesh", NotificationManager.IMPORTANCE_LOW));
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        PendingIntent open = PendingIntent.getActivity(this, 0,
            new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notification = builder.setSmallIcon(R.drawable.ic_stat_musich)
            .setContentTitle("MUSICH Mesh").setContentText(intent.getStringExtra("label"))
            .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true).build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(23, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(23, notification);
        timer.removeCallbacks(tick);
        timer.postDelayed(tick, 15000);
        return START_NOT_STICKY;
    }
    @Override public void onTimeout(int startId, int fgsType) { stopSelf(); }
    @Override public void onDestroy() {
        timer.removeCallbacks(tick);
        Runnable callback = stopped;
        if (callback != null) callback.run();
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent intent) { return null; }
}
