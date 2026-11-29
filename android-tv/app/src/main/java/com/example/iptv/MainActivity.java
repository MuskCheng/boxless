package com.example.iptv;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.KeyEvent;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;

/**
 * IPTV 电视端壳（WebView + 原生解码双引擎）。
 *
 * 复用路由器上已有的网页播放器（默认 http://192.168.1.1:8080），
 * 额外补上遥控器操作能力：上下选台、OK 播放、左右切台、返回退出。
 */
public class MainActivity extends Activity {

    private static final String DEFAULT_HOME = "http://192.168.1.1:8080/";
    private static final String TAG = "IPTVApp";

    private WebView web;
    private FrameLayout root;
    private SurfaceView svNative;
    private MediaPlayer nativePlayer;
    private AudioManager audio;
    private String home = DEFAULT_HOME;
    private boolean offline = false;

    /** 双击返回退出：两次按返回键的间隔上限 */
    private static final long BACK_EXIT_WINDOW = 2000L;
    private long lastBackAt = 0;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // 屏幕方向：手机 / 平板交给系统按重力感应（加速度计 + 陀螺仪）自动判定，
        // 页面里两套布局（竖屏 / 横屏）跟着 orientation 走；
        // 电视盒子没有触屏、也不该竖过来，固定横屏。
        boolean touchDevice = getPackageManager()
                .hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN);
        setRequestedOrientation(touchDevice
                ? ActivityInfo.SCREEN_ORIENTATION_SENSOR
                : ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);

        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,
                WindowManager.LayoutParams.FLAG_FULLSCREEN);
        applyImmersive();

        audio = (AudioManager) getSystemService(Context.AUDIO_SERVICE);

        String extra = getIntent() == null ? null : getIntent().getStringExtra("home");
        if (extra != null && extra.trim().length() > 0) {
            home = extra.trim();
        }

        web = new WebView(this);
        // 打开 WebView 调试口（只在本机 adb forward 后可见，方便排查页面交互问题）
        WebView.setWebContentsDebuggingEnabled(true);
        // 背景透明：4K/H.265 频道由下层的原生视频层出画，WebView 只负责画界面
        web.setBackgroundColor(Color.TRANSPARENT);
        web.setKeepScreenOn(true);
        // 页面是全屏不滚动的，但 WebView 自己的覆盖式滚动条会在竖屏左边缘留一条灰线，
        // 必须在这一层关掉（CSS 拦不住它在页面外面画的那一层）
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        web.setScrollbarFadingEnabled(true);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        // 允许无手势自动播放，开机即出画面
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " IPTVApp/1.0");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                if (url != null && url.startsWith("http")) {
                    offline = false;
                    injectNav();
                    // 电视端不需要软键盘：清掉 WebView 默认给输入框的焦点，
                    // 避免搜索框自动聚焦弹出键盘盖住画面（用户主动点搜索时仍可输入）
                    view.clearFocus();
                    view.requestFocus();
                    view.evaluateJavascript(
                        "(function(){try{var a=document.activeElement;" +
                        "if(a&&a!==document.body&&a.blur){a.blur();}}catch(e){}})()", null);
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && req.isForMainFrame()) {
                    showOffline();
                }
            }

            @SuppressWarnings("deprecation")
            @Override
            public void onReceivedError(WebView view, int code, String desc, String failingUrl) {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                    showOffline();
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient());

        // —— 双层结构 ——
        // 下层 SurfaceView：WebView 的 MSE 解不了 H.265，4K 频道改由系统解码器硬解出画
        // 上层 WebView：背景透明，只画列表/节目单/提示，两层的界面和遥控器操作完全统一
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        svNative = new SurfaceView(this);
        root.addView(svNative, new FrameLayout.LayoutParams(-1, -1));
        // 旋转屏幕时 SurfaceView 会重建 surface（尺寸变了），MediaPlayer 的画面输出要重绑，
        // 否则横竖切换后 4K/H.265 原生硬解频道会只剩黑屏
        svNative.getHolder().addCallback(new SurfaceHolder.Callback() {
            @Override public void surfaceCreated(SurfaceHolder holder) { rebindDisplay(holder); }

            @Override public void surfaceChanged(SurfaceHolder holder, int format, int w, int h) { rebindDisplay(holder); }

            @Override public void surfaceDestroyed(SurfaceHolder holder) { }
        });
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));

        web.addJavascriptInterface(new TvBridge(), "TVNative");

        setContentView(root);
        web.loadUrl(home);
    }

    /** 供页面调用的原生能力 */
    private class TvBridge {

        /** 用原生解码器播放（H.265 / 4K），url 为 udpxy 的 HTTP-TS 绝对地址 */
        @JavascriptInterface
        public void playNative(final String url) {
            runOnUiThread(new Runnable() {
                @Override public void run() { startNative(url); }
            });
        }

        /** 停止原生播放，回到 WebView 自己的播放器 */
        @JavascriptInterface
        public void stopNative() {
            runOnUiThread(new Runnable() {
                @Override public void run() { stopNativeNow(); }
            });
        }

        @JavascriptInterface
        public boolean hasNative() {
            return true;
        }

        /** 当前系统媒体音量（0-100），页面用它初始化滑动条 */
        @JavascriptInterface
        public int getVolume() {
            if (audio == null) return -1;
            try {
                int max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                if (max <= 0) return -1;
                return Math.round(audio.getStreamVolume(AudioManager.STREAM_MUSIC) * 100f / max);
            } catch (Exception e) {
                return -1;
            }
        }

        /** 设置媒体音量（0-100）：手机上右侧上下滑动调音量 */
        @JavascriptInterface
        public void setVolume(double pct) {
            if (audio == null) return;
            final int p = (int) Math.max(0, Math.min(100, Math.round(pct)));
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    try {
                        int max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                        int v = Math.round(p * max / 100f);
                        audio.setStreamVolume(AudioManager.STREAM_MUSIC, v, 0);
                    } catch (Exception ignored) { }
                }
            });
        }

        /** 设置窗口亮度（0-100，下限 5）：左侧上下滑动调亮度 */
        @JavascriptInterface
        public void setBrightness(double pct) {
            final float b = (float) Math.max(5, Math.min(100, Math.round(pct))) / 100f;
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    try {
                        WindowManager.LayoutParams lp = getWindow().getAttributes();
                        lp.screenBrightness = b;
                        getWindow().setAttributes(lp);
                    } catch (Exception ignored) { }
                }
            });
        }
    }

    /** 把原生解码器的画面重新绑到当前的 Surface 上（旋转屏幕、surface 重建时用） */
    private void rebindDisplay(SurfaceHolder holder) {
        if (nativePlayer == null || holder == null) return;
        try {
            nativePlayer.setDisplay(holder);
            nativePlayer.setVideoScalingMode(MediaPlayer.VIDEO_SCALING_MODE_SCALE_TO_FIT);
        } catch (Exception ignored) {
            // 播放器可能正在释放，等下一次 surface 回调再绑
        }
    }

    private void startNative(String url) {
        stopNativeNow();
        if (url == null || url.length() == 0) return;
        try {
            nativePlayer = new MediaPlayer();
            nativePlayer.setDataSource(url);
            nativePlayer.setDisplay(svNative.getHolder());
            nativePlayer.setOnPreparedListener(new MediaPlayer.OnPreparedListener() {
                @Override public void onPrepared(MediaPlayer mp) {
                    Log.i(TAG, "native prepared " + mp.getVideoWidth() + "x" + mp.getVideoHeight());
                    try { mp.start(); } catch (Exception ignored) { }
                    // 竖屏时画面区是 9:19 的竖条，16:9 的节目要按比例缩放留黑边，
                    // 不能默认拉满（会变形）。API 16 上得在 start 之后再设才生效。
                    try {
                        mp.setVideoScalingMode(MediaPlayer.VIDEO_SCALING_MODE_SCALE_TO_FIT);
                    } catch (Exception ignored) { }
                }
            });
            nativePlayer.setOnErrorListener(new MediaPlayer.OnErrorListener() {
                @Override public boolean onError(MediaPlayer mp, int what, int extra) {
                    Log.e(TAG, "native error " + what + "/" + extra);
                    js("window.tvNativeFailed && window.tvNativeFailed(" + what + ")");
                    return true;
                }
            });
            nativePlayer.prepareAsync();
            Log.i(TAG, "native prepare " + url);
        } catch (Exception e) {
            Log.e(TAG, "native exception " + e);
            stopNativeNow();
        }
    }

    private void stopNativeNow() {
        if (nativePlayer != null) {
            try { nativePlayer.stop(); } catch (Exception ignored) { }
            try { nativePlayer.release(); } catch (Exception ignored) { }
            nativePlayer = null;
            Log.i(TAG, "native stopped");
        }
    }

    private void applyImmersive() {
        View decor = getWindow().getDecorView();
        int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
            flags |= View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
        }
        decor.setSystemUiVisibility(flags);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyImmersive();
    }

    /** 横竖屏切换（Activity 不重建，只走这里）：重新铺满并让两层视图按新尺寸排版 */
    @Override
    public void onConfigurationChanged(android.content.res.Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyImmersive();
        if (root != null) root.requestLayout();
        if (svNative != null) svNative.requestLayout();
        if (web != null) web.requestLayout();
    }

    private void injectNav() {
        String js = readAsset("tvnav.js");
        if (js != null) {
            web.evaluateJavascript(js, null);
        }
    }

    private String readAsset(String name) {
        InputStream is = null;
        try {
            is = getAssets().open(name);
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) > 0) {
                bos.write(buf, 0, n);
            }
            return new String(bos.toByteArray(), "UTF-8");
        } catch (Exception e) {
            return null;
        } finally {
            if (is != null) {
                try { is.close(); } catch (Exception ignored) { }
            }
        }
    }

    private boolean js(String expr) {
        if (web == null) return false;
        web.evaluateJavascript(expr, null);
        return true;
    }

    private void showOffline() {
        if (offline) return;
        offline = true;
        String html = "<!DOCTYPE html><html><head><meta charset='utf-8'>"
                + "<style>html,body{margin:0;height:100%;background:#0f1115;color:#e8eaed;"
                + "font-family:sans-serif;display:flex;align-items:center;justify-content:center}"
                + ".box{text-align:center;line-height:2;padding:0 40px}"
                + ".t{font-size:28px;font-weight:600}"
                + ".d{font-size:17px;color:#9aa0aa;margin-top:14px}"
                + ".k{display:inline-block;margin-top:26px;padding:9px 22px;"
                + "border:1px solid #4f9cf9;border-radius:8px;color:#4f9cf9;font-size:17px}"
                + "</style></head><body><div class='box'>"
                + "<div class='t'>连接不上 IPTV 服务</div>"
                + "<div class='d'>请确认盒子已连到主路由器的 WiFi 或网线<br>"
                + "（网段应与服务地址同网段）<br><br>服务地址：" + home + "</div>"
                + "<div class='k'>按 OK 键重试</div></div></body></html>";
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    /** 所有由本应用接管的遥控器按键 */
    private boolean isTvKey(int keyCode) {
        switch (keyCode) {
            case KeyEvent.KEYCODE_DPAD_UP:
            case KeyEvent.KEYCODE_DPAD_DOWN:
            case KeyEvent.KEYCODE_DPAD_LEFT:
            case KeyEvent.KEYCODE_DPAD_RIGHT:
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_NUMPAD_ENTER:
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_MEDIA_PLAY:
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
            case KeyEvent.KEYCODE_MENU:
            case KeyEvent.KEYCODE_INFO:
            case KeyEvent.KEYCODE_BACK:
                return true;
            default:
                return false;
        }
    }

    /**
     * 在 Activity 最外层截获遥控器按键。
     * 不能只在 onKeyDown 里处理：那时按键已先被 WebView 交给页面，
     * 焦点会落到搜索框上并弹出软键盘。这里直接吞掉，键盘就不会出现。
     */
    /** 确认键长按多久算「长按」（呼出统计信息） */
    private static final long OK_LONG_MS = 620;
    private boolean okHeld = false;
    private final Handler uiHandler = new Handler(Looper.getMainLooper());
    private final Runnable okLongPress = new Runnable() {
        @Override public void run() {
            okHeld = true;
            js("window.tvStatsToggle && window.tvStatsToggle()");
        }
    };

    private boolean isOkKey(int kc) {
        return kc == KeyEvent.KEYCODE_DPAD_CENTER || kc == KeyEvent.KEYCODE_ENTER
                || kc == KeyEvent.KEYCODE_NUMPAD_ENTER;
    }

    /** 确认键的正常动作（短按）：离线时重载页面，否则交给页面 */
    private void doOk() {
        if (offline) {
            offline = false;
            web.loadUrl(home);
            return;
        }
        js("tvNav('ok')");
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int kc = event.getKeyCode();
        /* 确认键要区分短按和长按：按下只开始计时，抬手才决定动作——
           短按 = 原来的确认（呼出/收起列表），按住 620ms = 呼出统计信息。
           以前是按下即确认，长按就没法用，所以这里改成抬手判定。 */
        if (isOkKey(kc)) {
            if (event.getAction() == KeyEvent.ACTION_DOWN) {
                if (event.getRepeatCount() == 0) {
                    okHeld = false;
                    uiHandler.removeCallbacks(okLongPress);
                    uiHandler.postDelayed(okLongPress, OK_LONG_MS);
                }
            } else if (event.getAction() == KeyEvent.ACTION_UP) {
                uiHandler.removeCallbacks(okLongPress);
                if (!okHeld) doOk();
                okHeld = false;
            }
            return true;
        }
        if (isTvKey(kc)) {
            if (event.getAction() == KeyEvent.ACTION_DOWN) {
                handleTvKey(event);
            }
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    private void handleTvKey(KeyEvent event) {
        switch (event.getKeyCode()) {
            case KeyEvent.KEYCODE_DPAD_UP:
                js("tvNav('up')");
                return;
            case KeyEvent.KEYCODE_DPAD_DOWN:
                js("tvNav('down')");
                return;
            case KeyEvent.KEYCODE_DPAD_LEFT:
                js("tvNav('left')");
                return;
            case KeyEvent.KEYCODE_DPAD_RIGHT:
                js("tvNav('right')");
                return;

            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_NUMPAD_ENTER:
                // 正常都走 dispatchKeyEvent（那里要区分长按），这里只是兜底
                doOk();
                return;

            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_MEDIA_PLAY:
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
                js("tvNav('playpause')");
                return;

            case KeyEvent.KEYCODE_MENU:
            case KeyEvent.KEYCODE_INFO:
                js("tvNav('epg')");
                return;

            case KeyEvent.KEYCODE_BACK:
                if (event.getRepeatCount() > 0) return;   // 长按不连发，避免一键到底
                if (offline) {
                    confirmExit(SystemClock.elapsedRealtime(), false);
                    return;
                }
                // 记下按键时刻：JS 回调可能延迟，判断要以按下时间为准
                final long pressAt = SystemClock.elapsedRealtime();
                web.evaluateJavascript("tvNav('back')", new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String value) {
                        if ("true".equals(value)) {
                            // 页面自己收掉了列表 / 节目单，本次不算退出
                            lastBackAt = 0;
                            return;
                        }
                        confirmExit(pressAt, true);
                    }
                });
                return;
        }
    }

    /**
     * 连按两次返回才退出，防止误触。
     * 第一次按只弹提示，两秒内再按一次才真的退出。
     */
    private void confirmExit(long pressAt, boolean usePageToast) {
        if (lastBackAt > 0 && pressAt - lastBackAt <= BACK_EXIT_WINDOW) {
            lastBackAt = 0;
            finish();
            return;
        }
        lastBackAt = pressAt;
        String tip = "再按一次返回键退出";
        if (usePageToast) {
            js("window.tvToast && tvToast('" + tip + "')");
        } else {
            Toast.makeText(this, tip, Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (isTvKey(keyCode)) {
            handleTvKey(event);
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        stopNativeNow();
        if (web != null) {
            web.stopLoading();
            web.loadUrl("about:blank");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
