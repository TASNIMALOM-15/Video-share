package com.videoshare.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.Toast;

public class MainActivity extends Activity {
    private static final String HOST = "video-share.tasnimalomsammo1.workers.dev";
    private static final String HOME = "https://" + HOST + "/saved";
    private static final int PICK = 1;
    private FrameLayout root;
    private WebView web;
    private View full;
    private WebChromeClient.CustomViewCallback fullDone;
    private ValueCallback<Uri[]> files;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        root = new FrameLayout(this);
        root.setFitsSystemWindows(true);
        web = new WebView(this);
        root.addView(web);
        setContentView(root);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView v, String url) {
                if (HOME.equals(url)) v.evaluateJavascript("if(!document.getElementById('adm')){var a=document.createElement('a');"
                        + "a.id='adm';a.href='/admin';a.textContent='Admin panel';a.style.display='block';a.style.margin='16px 0';"
                        + "document.body.appendChild(a)}", null);
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if ("https".equals(u.getScheme()) && HOST.equals(u.getHost())) return false;
                external(u.toString());
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (files != null) files.onReceiveValue(null);
                files = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                try { startActivityForResult(i, PICK); } catch (Exception e) { files = null; return false; }
                return true;
            }
            @Override
            public void onShowCustomView(View view, CustomViewCallback cb) {
                full = view;
                fullDone = cb;
                view.setBackgroundColor(0xFF000000);
                root.addView(view);
                web.setVisibility(View.GONE);
                setRequestedOrientation(6); // landscape
                getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
            }
            @Override
            public void onHideCustomView() { exitFull(); }
        });
        // downloads are handed to the phone's browser or download manager app
        web.setDownloadListener((url, agent, disposition, mime, length) -> external(url));

        Uri link = getIntent().getData();
        web.loadUrl(link != null ? link.toString() : HOME);
    }

    private void external(String url) {
        try {
            Intent i = url.startsWith("intent:") ? Intent.parseUri(url, Intent.URI_INTENT_SCHEME)
                    : new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addCategory(Intent.CATEGORY_BROWSABLE);
            i.setComponent(null);
            i.setSelector(null);
            startActivity(i);
        } catch (Exception e) {
            Toast.makeText(this, "No app can open this", Toast.LENGTH_SHORT).show();
        }
    }

    private void exitFull() {
        if (full == null) return;
        root.removeView(full);
        full = null;
        web.setVisibility(View.VISIBLE);
        setRequestedOrientation(-1);
        getWindow().getDecorView().setSystemUiVisibility(0);
        fullDone.onCustomViewHidden();
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code != PICK || files == null) return;
        files.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
        files = null;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent.getData() != null) web.loadUrl(intent.getData().toString());
    }

    @Override
    public void onBackPressed() {
        if (full != null) exitFull();
        else if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
}
