package app.musich;

import android.content.Context;
import android.content.Intent;
import androidx.core.content.ContextCompat;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

// Принимает только зашифрованные пакеты на адресе Wi-Fi, пока приложение на экране.
// Ключи пары, проверка пакетов и доступ к библиотеке остаются в общем клиенте.
@CapacitorPlugin(name = "Mesh")
public final class MeshPlugin extends Plugin {
    private static final int LIMIT = 1572864;
    private final Semaphore slots = new Semaphore(6);
    private final ConcurrentHashMap<String, ArrayBlockingQueue<String>> pending = new ConcurrentHashMap<>();
    private volatile ServerSocket listener;
    private NsdManager.RegistrationListener registration;
    private NsdManager nsd;

    private InetAddress wifiAddress() throws IOException {
        ConnectivityManager manager = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        Network net = manager.getActiveNetwork();
        NetworkCapabilities cap = manager.getNetworkCapabilities(net);
        LinkProperties links = manager.getLinkProperties(net);
        if (cap != null && cap.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) && links != null) {
            for (LinkAddress link : links.getLinkAddresses()) {
                InetAddress ip = link.getAddress();
                if (ip instanceof Inet4Address && ip.isSiteLocalAddress()) return ip;
            }
        }
        throw new IOException("Wi-Fi unavailable");
    }

    @PluginMethod
    public synchronized void listen(PluginCall call) {
        String node = call.getString("node", "");
        if (!node.matches("mesh-[a-f0-9-]{36}")) { call.reject("Invalid node"); return; }
        try {
            InetAddress ip = wifiAddress();
            if (listener == null || !ip.equals(listener.getInetAddress()) || listener.isClosed()) {
                close();
                ServerSocket server = new ServerSocket(2291, 8, ip);
                listener = server;
                new Thread(() -> accept(server), "musich-mesh").start();
                advertise(ip.getHostAddress(), node);
            }
            JSObject result = new JSObject();
            result.put("host", ip.getHostAddress());
            call.resolve(result);
        } catch (Exception e) {
            close();
            call.reject("Mesh unavailable", e);
        }
    }

    private void advertise(String ip, String node) {
        try {
            nsd = (NsdManager) getContext().getSystemService(Context.NSD_SERVICE);
            NsdServiceInfo info = new NsdServiceInfo();
            info.setServiceType("_musich._tcp.");
            info.setServiceName(node);
            info.setPort(2291);
            info.setAttribute("node", node);
            info.setAttribute("addr", ip);
            registration = new NsdManager.RegistrationListener() {
                public void onServiceRegistered(NsdServiceInfo s) {}
                public void onServiceUnregistered(NsdServiceInfo s) {}
                public void onRegistrationFailed(NsdServiceInfo s, int e) {}
                public void onUnregistrationFailed(NsdServiceInfo s, int e) {}
            };
            nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, registration);
        } catch (RuntimeException ignored) { registration = null; }
    }

    private void accept(ServerSocket server) {
        while (!server.isClosed()) {
            try {
                Socket client = server.accept();
                if (!client.getInetAddress().isSiteLocalAddress() || !slots.tryAcquire()) {
                    client.close();
                    continue;
                }
                new Thread(() -> serve(server, client), "mesh-packet").start();
            } catch (IOException e) { break; }
        }
        try { server.close(); } catch (IOException ignored) {}
    }

    private void serve(ServerSocket server, Socket client) {
        String id = UUID.randomUUID().toString();
        try (Socket socket = client) {
            socket.setSoTimeout(5000);
            BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
            long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
            StringBuilder headers = new StringBuilder();
            int tail = 0;
            while (tail != 0x0d0a0d0a) {
                int b = in.read();
                if (b < 0 || headers.length() >= 8192 || System.nanoTime() > until) return;
                headers.append((char) b);
                tail = (tail << 8) | b;
            }
            String[] lines = headers.toString().split("\r\n");
            if (!lines[0].equals("POST /mesh/v1 HTTP/1.1")) return;
            int length = 0;
            for (int i = 1; i < lines.length; i++) {
                String[] pair = lines[i].split(":", 2);
                if (pair.length != 2 || pair[0].equalsIgnoreCase("transfer-encoding")) return;
                if (pair[0].equalsIgnoreCase("content-length")) {
                    if (length != 0) return;
                    length = Integer.parseInt(pair[1].trim());
                    if (length < 32 || length > LIMIT) return;
                }
            }
            if (length == 0) return;
            byte[] data = new byte[length];
            for (int i = 0; i < length;) {
                int n = in.read(data, i, length - i);
                if (n <= 0 || System.nanoTime() > until) return;
                i += n;
            }
            if (listener != server) return;
            ArrayBlockingQueue<String> queue = new ArrayBlockingQueue<>(1);
            pending.put(id, queue);
            JSObject request = new JSObject();
            request.put("id", id);
            request.put("body", new String(data, StandardCharsets.US_ASCII));
            notifyListeners("request", request);
            String answer = queue.poll(5, TimeUnit.SECONDS);
            if (listener != server || answer == null || answer.length() > LIMIT) return;
            String status = answer.isEmpty() ? "403 Forbidden" : "200 OK";
            String response = "HTTP/1.1 " + status + "\r\nContent-Type: text/plain\r\nAccess-Control-Allow-Origin: *\r\n"
                + "Cache-Control: no-store\r\nConnection: close\r\nContent-Length: " + answer.length() + "\r\n\r\n" + answer;
            socket.getOutputStream().write(response.getBytes(StandardCharsets.US_ASCII));
        } catch (Exception ignored) {
            // Отправитель повторит обмен с последнего подтверждённого события.
        } finally {
            pending.remove(id);
            slots.release();
        }
    }

    @PluginMethod
    public void reply(PluginCall call) {
        ArrayBlockingQueue<String> queue = pending.get(call.getString("id", ""));
        if (queue != null) queue.offer(call.getString("body", ""));
        call.resolve();
    }

    private synchronized void close() {
        if (listener != null) try { listener.close(); } catch (IOException ignored) {}
        listener = null;
        if (registration != null) try { nsd.unregisterService(registration); } catch (RuntimeException ignored) {}
        registration = null;
        for (ArrayBlockingQueue<String> queue : pending.values()) queue.offer("");
    }

    @PluginMethod public void stop(PluginCall call) { close(); call.resolve(); }
    private volatile boolean background;
    @PluginMethod public void background(PluginCall call) {
        Intent service = new Intent(getContext(), MeshSyncService.class);
        if (!call.getBoolean("enabled", false)) {
            endBackground();
        } else if (!background) {
            MeshSyncService.wake = () -> getBridge().triggerWindowJSEvent("musich-mesh-tick");
            MeshSyncService.stopped = () -> {
                background = false;
                close();
                getBridge().triggerWindowJSEvent("musich-mesh-stopped");
            };
            service.putExtra("label", call.getString("label", "MUSICH Mesh"));
            try {
                ContextCompat.startForegroundService(getContext(), service);
                background = true;
            } catch (RuntimeException e) {
                endBackground();
                call.reject("Background unavailable", e);
                return;
            }
        }
        call.resolve();
    }
    private void endBackground() {
        background = false;
        MeshSyncService.wake = null;
        MeshSyncService.stopped = null;
        getContext().stopService(new Intent(getContext(), MeshSyncService.class));
    }
    @Override protected void handleOnPause() { if (!background) close(); }
    @Override protected void handleOnDestroy() { endBackground(); close(); }
}
