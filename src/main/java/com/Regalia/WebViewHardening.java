package com.Regalia;

/*
 * Regalia - Shared WebView hardening
 * Copyright (C) 2026 Regalia
 *
 * AI-GEN: AI assisted
 * This code was AI-assisted and has been reviewed for GPL v3 compliance.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */

import android.annotation.SuppressLint;
import android.os.Build;
import android.util.Log;
import android.webkit.WebSettings;

/**
 * v1.2.4 round-186 (P3-1): single hardened WebSettings baseline shared by
 * MainActivity and StatsActivity. Before this helper the two Activities each
 * carried their own copy and had already drifted (Stats lacked LOAD_DEFAULT
 * and Safe Browsing). Stateless, package-private, fail-safe: any platform or
 * reflection error is logged and never aborts WebView setup.
 */
final class WebViewHardening {
    private WebViewHardening() {
    }

    @SuppressLint("SetJavaScriptEnabled")
    static void apply(WebSettings settings, float fontScale, String tag) {
        if (settings == null) return;
        final String logTag = (tag == null || tag.isEmpty()) ? "WebViewHardening" : tag;
        try {
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setBuiltInZoomControls(false);
            settings.setDisplayZoomControls(false);
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(true);
            settings.setSupportZoom(false);
            settings.setCacheMode(WebSettings.LOAD_DEFAULT);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            settings.setTextZoom(Math.round(100 * fontScale));
            settings.setAllowFileAccessFromFileURLs(false);
            settings.setAllowUniversalAccessFromFileURLs(false);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    settings.setSafeBrowsingEnabled(true);
                } catch (Throwable e) {
                    Log.w(logTag, "setSafeBrowsingEnabled failed", e); // mobsf-ignore: android_logging
                }
            }
            // Keep the app's dark theme colours intact on OEM force-dark builds.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                try {
                    settings.setForceDark(WebSettings.FORCE_DARK_OFF);
                } catch (Throwable e) {
                    Log.w(logTag, "setForceDark failed (may be deprecated)", e); // mobsf-ignore: android_logging
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    boolean strategySet = false;
                    try {
                        java.lang.reflect.Method method =
                                WebSettings.class.getMethod("setForceDarkStrategy", int.class);
                        method.invoke(settings, 0);
                        strategySet = true;
                        Log.d(logTag, "force-dark strategy reflection applied"); // mobsf-ignore: android_logging
                    } catch (NoSuchMethodException e) {
                        Log.d(logTag, "primary force-dark reflection missing, trying fallback"); // mobsf-ignore: android_logging
                    } catch (Throwable e) {
                        Log.w(logTag, "primary force-dark reflection failed", e); // mobsf-ignore: android_logging
                    }
                    if (!strategySet) {
                        try {
                            java.lang.reflect.Method method =
                                    WebSettings.class.getMethod("setForceDarkBehavior", int.class);
                            method.invoke(settings, 0);
                            Log.d(logTag, "force-dark fallback reflection applied"); // mobsf-ignore: android_logging
                        } catch (NoSuchMethodException e) {
                            Log.d(logTag, "no force-dark reflection method found"); // mobsf-ignore: android_logging
                        } catch (Throwable e) {
                            Log.w(logTag, "force-dark fallback reflection failed", e); // mobsf-ignore: android_logging
                        }
                    }
                }
            }
        } catch (Throwable e) {
            Log.w(logTag, "WebSettings configuration error", e); // mobsf-ignore: android_logging
        }
    }
}
