package com.routemanager.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private var geoCallback: GeolocationPermissions.Callback? = null
    private var geoOrigin: String? = null
    private lateinit var web: WebView
    private val executor = Executors.newSingleThreadExecutor()
    private val apiUrl = "https://script.google.com/macros/s/AKfycbxPa53W5xlK8KMClWFQOx4TrcKR3sercFrSYjBFjxGc4v4pmms3KE_VoppHlFcAoLNITw/exec"

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.setGeolocationEnabled(true)
        web.addJavascriptInterface(NativeBridge(), "AndroidBridge")
        web.webViewClient = WebViewClient()
        web.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(origin: String?, callback: GeolocationPermissions.Callback?) {
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
                    ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                    callback?.invoke(origin, true, false)
                } else {
                    geoOrigin = origin
                    geoCallback = callback
                    ActivityCompat.requestPermissions(this@MainActivity, arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), 410)
                }
            }
        }
        setContentView(web)
        web.loadUrl("file:///android_asset/index.html")
    }

    inner class NativeBridge {
        @JavascriptInterface
        fun post(payload: String, callbackId: String) {
            executor.execute {
                val response = try {
                    var target = URL(apiUrl)
                    var method = "POST"
                    var bodyText = ""
                    var redirects = 0
                    while (true) {
                        val connection = (target.openConnection() as HttpURLConnection).apply {
                            requestMethod = method
                            connectTimeout = 20000
                            readTimeout = 30000
                            instanceFollowRedirects = false
                            setRequestProperty("Accept", "application/json")
                            if (method == "POST") {
                                doOutput = true
                                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                            }
                        }
                        if (method == "POST") {
                            connection.outputStream.use { it.write(payload.toByteArray(StandardCharsets.UTF_8)) }
                        }
                        val code = connection.responseCode
                        if (code in 300..399) {
                            val location = connection.getHeaderField("Location")
                            connection.disconnect()
                            if (location.isNullOrBlank() || redirects++ >= 5) {
                                throw Exception("تغییر مسیر پاسخ گوگل نامعتبر است (HTTP $code)")
                            }
                            target = URL(target, location)
                            // Google Apps Script ContentService redirects the POST result
                            // to a temporary googleusercontent URL; fetch that result with GET.
                            method = "GET"
                            continue
                        }
                        val stream = if (code in 200..299) connection.inputStream else connection.errorStream
                        bodyText = stream?.bufferedReader()?.use { it.readText() } ?: ""
                        val contentType = connection.contentType ?: ""
                        connection.disconnect()
                        if (code !in 200..299) {
                            throw Exception("خطای سرور (HTTP $code): " + bodyText.take(300))
                        }
                        if (contentType.contains("text/html", ignoreCase = true) ||
                            bodyText.trimStart().startsWith("<!doctype", ignoreCase = true) ||
                            bodyText.trimStart().startsWith("<html", ignoreCase = true)) {
                            throw Exception("گوگل به‌جای پاسخ API یک صفحه HTML فرستاد. انتشار Web App یا دسترسی POST را بررسی کنید.")
                        }
                        break
                    }
                    bodyText
                } catch (e: Exception) {
                    JSONObject().put("success", false).put("message", e.message ?: "Network error").toString()
                }
                runOnUiThread {
                    val js = "window.onNativeResponse(" + JSONObject.quote(callbackId) + "," + JSONObject.quote(response) + ")"
                    web.evaluateJavascript(js, null)
                }
            }
        }

        @JavascriptInterface
        fun openUrl(url: String) {
            runOnUiThread {
                try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (_: Exception) { }
            }
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 410) {
            val granted = grantResults.any { it == PackageManager.PERMISSION_GRANTED }
            geoCallback?.invoke(geoOrigin, granted, false)
            geoCallback = null
            geoOrigin = null
        }
    }

    override fun onDestroy() {
        executor.shutdown()
        super.onDestroy()
    }
}
