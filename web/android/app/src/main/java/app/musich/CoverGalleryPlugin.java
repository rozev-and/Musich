package app.musich;

import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.PickVisualMediaRequest;
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "CoverGallery")
public class CoverGalleryPlugin extends Plugin {
    @PluginMethod
    public void choose(PluginCall call) {
        PickVisualMediaRequest request = new PickVisualMediaRequest.Builder()
            .setMediaType(PickVisualMedia.ImageOnly.INSTANCE).build();
        Intent intent = new PickVisualMedia().createIntent(getContext(), request);
        startActivityForResult(call, intent, "onPhoto");
    }

    @ActivityCallback
    private void onPhoto(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject response = new JSObject();
        Uri image = new PickVisualMedia().parseResult(result.getResultCode(), result.getData());
        if (image != null && "content".equals(image.getScheme())) response.put("uri", image.toString());
        call.resolve(response);
    }
}
