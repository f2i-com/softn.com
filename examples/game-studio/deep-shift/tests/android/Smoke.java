package com.softn.deepshift.localtest;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.webkit.*;
import java.io.*;

// Test-only wrapper. No native bridge, provider, Chrome profile or storage
// permission. The Open file chooser can only return the bundled test archive.
public final class Smoke extends Activity {
    private final String origin = "http://localhost:1420/";
    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        FrameLayout root = new FrameLayout(this);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return insets;
        });
        WebView web = new WebView(this);
        WebView.setWebContentsDebuggingEnabled(true);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (url.toString().startsWith(origin) || !url.getScheme().startsWith("http")) return null;
                return new WebResourceResponse("text/plain", "UTF-8", 403, "Local only", null,
                    new ByteArrayInputStream(new byte[0]));
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result,
                FileChooserParams params) {
                if (!view.getUrl().startsWith(origin)) return false;
                File game = new File(getCacheDir(), "DeepShift.softn");
                try (InputStream in = getAssets().open(game.getName());
                     OutputStream out = new FileOutputStream(game)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                } catch (IOException e) {
                    throw new IllegalStateException(e);
                }
                result.onReceiveValue(new Uri[] {Uri.fromFile(game)});
                return true;
            }
        });
        root.addView(web);
        setContentView(root);
        web.loadUrl("about:blank");
    }
}
