package jp.pipocorp.tims

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast

/**
 * 全画面の WebView で TIMS画面 (http://127.0.0.1:8765/) を表示する。
 * 画面は常時点灯・横向き固定。戻るボタンは2回押しで終了。
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private var lastBack = 0L
    private val prefs by lazy { getSharedPreferences("tims", MODE_PRIVATE) }

    /** TIMS画面 (JavaScript) から呼ぶ: window.TimsNative.setBrightness(0.1〜1.0 / -1=端末設定) */
    inner class NativeBridge {
        @JavascriptInterface
        fun getBrightness(): Float = prefs.getFloat(KEY_BRIGHTNESS, -1f)

        @JavascriptInterface
        fun setBrightness(value: Float) {
            val v = if (value < 0f) -1f else value.coerceIn(0.05f, 1f)
            prefs.edit().putFloat(KEY_BRIGHTNESS, v).apply()
            runOnUiThread { applyBrightness(v) }
        }
    }

    private fun applyBrightness(v: Float) {
        val lp = window.attributes
        lp.screenBrightness = if (v < 0f) WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE else v
        window.attributes = lp
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }

        WebView.setWebContentsDebuggingEnabled(true) // PCの chrome://inspect でデバッグ可能
        web = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.textZoom = 100
            settings.setSupportZoom(false)
            settings.builtInZoomControls = false
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                // 外部へのページ遷移はさせない
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val host = request.url.host
                    return host != "127.0.0.1" && host != "localhost"
                }

                @Deprecated("API 21-23")
                override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean {
                    return !(url.startsWith("http://127.0.0.1") || url.startsWith("http://localhost"))
                }
            }
        }
        // 自分のページ (127.0.0.1) 以外へは遷移しないので、ネイティブ機能を公開しても安全
        web.addJavascriptInterface(NativeBridge(), "TimsNative")
        setContentView(web)
        hideSystemUi()
        applyBrightness(prefs.getFloat(KEY_BRIGHTNESS, -1f))

        // APK を更新したら古い画面 (キャッシュ) を消す
        @Suppress("DEPRECATION")
        val ver = packageManager.getPackageInfo(packageName, 0).versionCode
        if (prefs.getInt(KEY_WEB_VERSION, -1) != ver) {
            web.clearCache(true)
            prefs.edit().putInt(KEY_WEB_VERSION, ver).apply()
        }

        val app = application as TimsApp
        if (app.server != null) {
            web.loadUrl("http://127.0.0.1:${TimsApp.PORT}/")
        } else {
            val msg = "サーバーを起動できませんでした (ポート ${TimsApp.PORT})<br>${app.startError ?: ""}<br><br>アプリを完全に終了してから開き直してください。"
            web.loadDataWithBaseURL(null, "<body style='background:#000;color:#ff4040;font-size:22px;padding:24px'>$msg</body>", "text/html", "utf-8", null)
        }
    }

    @Suppress("DEPRECATION")
    private fun hideSystemUi() {
        window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            or View.SYSTEM_UI_FLAG_FULLSCREEN
            or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_LAYOUT_STABLE)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemUi()
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
    }

    override fun onPause() {
        web.onPause()
        super.onPause()
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            val now = System.currentTimeMillis()
            if (now - lastBack < 2000) {
                finish()
            } else {
                lastBack = now
                Toast.makeText(this, "もう一度押すと終了します", Toast.LENGTH_SHORT).show()
            }
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onDestroy() {
        web.destroy()
        super.onDestroy()
    }

    companion object {
        private const val KEY_BRIGHTNESS = "brightness"
        private const val KEY_WEB_VERSION = "webVersion"
    }
}
