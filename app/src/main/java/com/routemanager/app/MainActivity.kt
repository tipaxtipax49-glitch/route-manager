package com.routemanager.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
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
    private lateinit var web: WebView
    private lateinit var locationManager: LocationManager
    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val apiUrl = "https://script.google.com/macros/s/AKfycbxisgBVE63NevlKpfMEKQlYOrebvfQQ8IUJdy865dsYgSyXQu9B61KgcZFH6E6JqUI3rA/exec"
    private var pendingLocationCallback: String? = null
    private var locationListener: LocationListener? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        locationManager = getSystemService(LOCATION_SERVICE) as LocationManager
        web = WebView(this)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.setGeolocationEnabled(false)
        web.addJavascriptInterface(NativeBridge(), "AndroidBridge")
        web.webViewClient = WebViewClient()
        web.webChromeClient = WebChromeClient()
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
                        if (method == "POST") connection.outputStream.use { it.write(payload.toByteArray(StandardCharsets.UTF_8)) }
                        val code = connection.responseCode
                        if (code in 300..399) {
                            val location = connection.getHeaderField("Location")
                            connection.disconnect()
                            if (location.isNullOrBlank() || redirects++ >= 5) throw Exception("تغییر مسیر پاسخ گوگل نامعتبر است (HTTP $code)")
                            target = URL(target, location)
                            method = "GET"
                            continue
                        }
                        val stream = if (code in 200..299) connection.inputStream else connection.errorStream
                        bodyText = stream?.bufferedReader()?.use { it.readText() } ?: ""
                        val contentType = connection.contentType ?: ""
                        connection.disconnect()
                        if (code !in 200..299) throw Exception("خطای سرور (HTTP $code): " + bodyText.take(300))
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
                    web.evaluateJavascript("window.onNativeResponse(" + JSONObject.quote(callbackId) + "," + JSONObject.quote(response) + ")", null)
                }
            }
        }

        @JavascriptInterface
        fun getLocation(callbackId: String) {
            runOnUiThread {
                pendingLocationCallback = callbackId
                val fine = ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                val coarse = ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
                if (!fine && !coarse) {
                    ActivityCompat.requestPermissions(this@MainActivity,
                        arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), 410)
                } else {
                    requestOneLocation()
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

    @SuppressLint("MissingPermission")
    private fun requestOneLocation() {
        val callbackId = pendingLocationCallback ?: return
        try {
            val fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            val providers = if (fine) listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER) else listOf(LocationManager.NETWORK_PROVIDER)
            for (provider in providers) {
                if (!locationManager.isProviderEnabled(provider)) continue
                val last = locationManager.getLastKnownLocation(provider)
                if (last != null && System.currentTimeMillis() - last.time < 120000) {
                    sendLocation(callbackId, last)
                    return
                }
            }
            val listener = object : LocationListener {
                override fun onLocationChanged(location: Location) {
                    locationListener?.let { try { locationManager.removeUpdates(it) } catch (_: Exception) {} }
                    locationListener = null
                    sendLocation(callbackId, location)
                }
            }
            locationListener = listener
            var requested = false
            for (provider in providers) {
                if (!locationManager.isProviderEnabled(provider)) continue
                locationManager.requestLocationUpdates(provider, 0L, 0f, listener, Looper.getMainLooper())
                requested = true
            }
            if (!requested) {
                finishLocationError(callbackId, "موقعیت‌یاب گوشی خاموش است؛ GPS یا Location را روشن کنید.")
                return
            }
            mainHandler.postDelayed({
                if (pendingLocationCallback == callbackId) {
                    locationListener?.let { try { locationManager.removeUpdates(it) } catch (_: Exception) {} }
                    locationListener = null
                    finishLocationError(callbackId, "موقعیت GPS دریافت نشد؛ فضای باز، GPS و مجوز مکان را بررسی کنید.")
                }
            }, 20000)
        } catch (e: Exception) {
            finishLocationError(callbackId, e.message ?: "خطا در دریافت موقعیت گوشی")
        }
    }

    private fun sendLocation(callbackId: String, location: Location) {
        pendingLocationCallback = null
        val json = JSONObject().put("success", true)
            .put("latitude", location.latitude).put("longitude", location.longitude)
            .put("accuracy", location.accuracy).toString()
        web.evaluateJavascript("window.onNativeLocation(" + JSONObject.quote(callbackId) + "," + JSONObject.quote(json) + ")", null)
    }

    private fun finishLocationError(callbackId: String, message: String) {
        if (pendingLocationCallback != callbackId) return
        pendingLocationCallback = null
        val json = JSONObject().put("success", false).put("message", message).toString()
        web.evaluateJavascript("window.onNativeLocation(" + JSONObject.quote(callbackId) + "," + JSONObject.quote(json) + ")", null)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 410) {
            if (grantResults.any { it == PackageManager.PERMISSION_GRANTED }) requestOneLocation()
            else pendingLocationCallback?.let { finishLocationError(it, "مجوز موقعیت مکانی داده نشد؛ از تنظیمات گوشی مجوز مکان را فعال کنید.") }
        }
    }

    override fun onDestroy() {
        locationListener?.let { try { locationManager.removeUpdates(it) } catch (_: Exception) {} }
        executor.shutdown()
        super.onDestroy()
    }
}