/*
 * Regalia - Stats Activity (fullscreen WebView host for stats.html)
 * Copyright (C) 2026 Regalia
 *
 * The hosted stats.html asset contains PGN parsing logic derived from
 * DroidFish (GameTree/PgnToken/PgnScanner, Copyright (C) Peter Österlund,
 * GPL v3); this file is original Regalia code but is classified GPL v3
 * (not AGPL v3) to match stats.html — the two form a single inseparable
 * unit (v1.0.8 PHASE 37/49).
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

package com.Regalia;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.IOException;
import java.io.OutputStream;
import java.io.OutputStreamWriter;

/**
 * v1.0.2 NEW FEATURE: Fullscreen WebView activity that displays the 📊统计
 * (statistics) page. The page is loaded from assets/stats.html and receives
 * the game PGN + eval data via an Intent extra.
 *
 * The activity handles:
 *   - Android back button: finish() (return to main game)
 *   - 💾HTML export: SAF picker → write HTML to user-chosen file
 *   - 🗃️导入 (Paste PGN / Select PGN file): handled entirely inside stats.html
 *       and StatsActivity — the SAF picker opens directly from this activity
 *       and the file content is passed back via onStatsPGNFileRead(content).
 *       No round-trip through MainActivity.
 *   - 🗂️复盘: finish() and notify main WebView to enter review mode
 *   - 返回对局: finish()
 *
 * License: GPL v3 (classified to match the stats.html asset it hosts, which
 * contains DroidFish-derived PGN parsing logic).
 */
public class StatsActivity extends Activity {

    private static final String TAG = "Regalia/StatsActivity";
    private static final int REQUEST_CODE_EXPORT_HTML = 2001;
    private static final int REQUEST_CODE_IMPORT_PGN = 2002;
    // v1.2.4 round-103 (T-23): the export-failure receipt was repeated verbatim
    //   at three call sites (S1192). In-place constant — no new file.
    private static final String JS_EXPORT_FAILED_RECEIPT =
            "if(typeof onStatsHTMLExported==='function')onStatsHTMLExported(false,'','io_error')";
    // v1.2.4 round-112 (O-08): the size cap for loadAssetAsBase64(). The
    //   bridge read an asset of ANY size into a ByteArrayOutputStream and
    //   then base64-encoded it (1.33x the size) — a single large asset could
    //   pin tens of MB in the JS bridge thread and take the app down with an
    //   OOM. The only assets served this way are the two license logos
    //   (AGPLv3_Logo.svg ~26 KB, GPLv3_Logo.svg ~30 KB), so 1 MiB is a
    //   conservative cap: it is ~30x the largest real asset and bounds the
    //   base64 payload to ~1.4 MB.
    private static final int MAX_ASSET_BASE64_BYTES = 1024 * 1024; // 1 MiB
    private WebView webView;
    // v1.2.1 round-10 (review-E P2): volatile — written in onCreate (main thread)
    //   and read from @JavascriptInterface getStatsPayload() (JS binder thread).
    //   Previously relied on the implicit happens-before from webView.loadUrl,
    //   which is correct but fragile. volatile makes the visibility guarantee
    //   explicit and tooling-friendly.
    private volatile String statsPayload;
    // v1.0.8 PHASE 49: volatile — written by the WebView's JS thread (via
    //   @JavascriptInterface) inside evaluate() and cleared inside
    //   exportStats(), and read on the main thread (exportStats via
    //   runOnUiThread). Without volatile the main thread could see a stale
    //   null and skip the export, or see a stale non-null and export twice.
    private volatile String pendingExportHTML;
    // v1.2.4 round-100 (T-52): the HTML export had a SINGLE pending slot, so
    //   a second export while the first was still in flight OVERWROTE it —
    //   the first picker result then wrote the SECOND export's HTML into the
    //   file the user picked for the FIRST export (same defect class as
    //   T-50 in the main app's SAF export). The claim is now atomic under
    //   this lock and a second export is REFUSED.
    private final Object _statsExportLock = new Object();
    /** v1.2.4 round-100 (T-52): true between the moment an HTML export is
     *  requested and the moment its SAF picker result is consumed. A
     *  dedicated flag (instead of pendingExportHTML != null) keeps the
     *  "in flight" state correct even when the exported HTML is null. */
    private volatile boolean _statsExportInFlight = false;
    /** v1.2.4 round-161 (N30): true while the background SAF WRITE thread is running.
     *  onActivityResult used to clear _statsExportInFlight before the write started,
     *  so a second export was accepted while the first file was still being written —
     *  and both receipts are indistinguishable, so a late failure could overwrite the
     *  other export's success toast. exportStatsHTML refuses while either flag is set. */
    private volatile boolean _statsExportWriting = false;
    /** v1.2.4 round-162 (N18/N19/N22): the write-ownership token. The flag above may only be
     *  released by the worker that OWNS it, and the handoff happens inside _statsExportLock. */
    private long _statsExportWriteSeq = 0;
    private volatile long _statsExportWriteOwner = 0;

    /** v1.2.4 round-162 (N18): release only our own write claim (a late reply from an older
     *  worker must not clear a newer export's in-flight flag). */
    private void releaseStatsExportWriting(long token) {
        synchronized (_statsExportLock) {
            if (_statsExportWriteOwner == token && _statsExportWriting) {
                _statsExportWriting = false;
                _statsExportWriteOwner = 0;
            }
        }
    }
    // v1.2.3 round-30 (redundant): lazily-initialized HapticManager for the
    //   stats page's performHaptic @JavascriptInterface. Volatile for the
    //   same cross-thread reason as pendingExportHTML.
    private volatile HapticManager _statsHapticManager = null;
    // v1.0.4 Rev28: The PGN text imported on the stats page (via 🗃️ Paste PGN or
    // 📂 Select PGN File). When the user returns to the main activity, if this is
    // non-null, MainActivity prompts "🗃️ Import PGN to game?" Yes/No/Cancel.
    // Cleared to null when MainActivity reads it (one-shot consumption).
    // Static so MainActivity can access it without holding a StatsActivity ref.
    public static volatile String importedPGNOnStats = null;
    // v1.2.4 round-122 (R122-13): identity of the pending stats-page PGN.
    //   The payload TEXT cannot identify a request: importing the SAME PGN
    //   twice produces byte-identical payloads, so MainActivity could not tell
    //   a new import from the one it had already handed over. Every
    //   setImportedPGN() call now takes a fresh request number.
    private static final java.util.concurrent.atomic.AtomicLong _importedPgnRequestNo =
            new java.util.concurrent.atomic.AtomicLong(0L);
    /** v1.2.4 round-122 (R122-13): the request number of the payload currently
     *  held in {@link #importedPGNOnStats}. Published AFTER the payload, so a
     *  reader that snapshots payload-then-number sees the number that belongs
     *  to that payload — a torn pair can only carry an OLDER number, which
     *  delays a dispatch instead of clearing a newer payload. */
    public static volatile long importedPgnRequestNo = 0L;

    /**
     * v1.2.4 round-123 (R123-36): publish the stats-page PGN handoff record.
     * Static on purpose — every write here is to a static field, and keeping
     * them in ONE static helper keeps the instance method free of static
     * writes (SonarCloud java:S2696). Same shape as MainActivity's
     * _beginStatsImportHandoff() / _clearStatsImportHandoffIfOwned()
     * (round-120b).
     *
     * The payload is published BEFORE the request number, as before: a reader
     * that snapshots payload-then-number sees the number that belongs to that
     * payload (see importedPgnRequestNo). Every import takes a FRESH request
     * number (round-122 R122-13) — the payload text alone cannot tell two
     * imports of the same PGN apart.
     */
    private static void _publishStatsImportHandoff(String pgnText) {
        importedPGNOnStats = pgnText;
        importedPgnRequestNo = _importedPgnRequestNo.incrementAndGet();
    }
    // v1.2.4 round-85 (PR #64 review): stats PGN import generation. PGN file
    //   reads run on a background thread ("regalia-stats-pgn-read") — a slow
    //   provider (cloud drive) can keep read A in flight long after the user
    //   pasted/imported PGN B; A's late onStatsPGNFileRead used to overwrite
    //   B's payload and _statsImportedPGN. Every import START bumps the
    //   generation (file-picker result here, paste path via the
    //   statsCancelPendingImports bridge method); a dispatch is dropped unless
    //   it still matches the CURRENT generation on the UI thread at evaluate
    //   time. Single-import flow is unaffected (generation matches itself).
    //   v1.2.4 round-85 review-2 (SonarCloud S116): field renamed from
    //   _statsImportGeneration to match ^[a-z][a-zA-Z0-9]*$ (private field,
    //   no underscore prefix).
    private final java.util.concurrent.atomic.AtomicInteger statsImportGeneration =
            new java.util.concurrent.atomic.AtomicInteger(0);
    // v1.2.4 round-89 (CodeRabbit PR#68 review 10:59, Minor): an opaque
    //   per-FILE-import token. The Java-side generation check runs on the UI
    //   thread, but a paste dialog is a synchronous prompt() that BLOCKS that
    //   thread -- a read dispatched during the dialog could pass the check
    //   before the paste handler bumped the generation. The token is mirrored
    //   into stats.html and verified by the CONSUMER as well.
    private volatile String statsImportToken = "";
    // v1.2.4 round-87 (T-20): the single in-flight background PGN read.
    private volatile Thread _pgnReadThread = null;
    /** v1.2.4 round-96 (ROB-03): set in onDestroy() so a slow provider read
     *  or a slow HTML export cannot dispatch into a torn-down Activity. */
    private volatile boolean _statsDestroyed = false;
    // v1.2.3 round-44 (E4): BACK 键兜底状态。onKeyDown 把返回决策交给 JS
    //   （handleStatsBackPress/returnToGame），若 JS 异常或未定义则 Activity
    //   永远不会 finish，用户以为 BACK 失灵。JS 正常关闭路径会经桥接方法
    //   closeStatsPage()（关闭）置位 backCloseHandled，BACK_FALLBACK_MS（800ms） 超时
    //   兜底检测到已置位即放弃 finish()。
    // v1.2.4 round-100 (T-53): 「留在本页」这条回执改为带代次配对
    //   （ackStatsBackHandledForGeneration），由 backAckGeneration 记录
    //   本次按键的代号；无代次的旧回执 ackStatsBackHandled()（stats.html
    //   仍在调用）不再置位本标志 —— 上一代按键的回执可能晚到，会误取消
    //   本次按键的 BACK_FALLBACK_MS（800ms） 兜底，把用户困在统计页。
    /** v1.2.4 round-103 (T-18): serialises "re-arm this press" against "accept
     *  this press's ack". Without it an OLD ack could pass the generation check,
     *  then a NEW press reset backCloseHandled and bumped the generation, and the
     *  old ack still set backCloseHandled=true - so the new press's BACK_FALLBACK_MS（800ms） safety
     *  net saw "already handled" and never called finish(), trapping the user. */
    private final Object backAckLock = new Object();
    private final java.util.concurrent.atomic.AtomicBoolean backCloseHandled =
            new java.util.concurrent.atomic.AtomicBoolean(false);
    private android.os.Handler backFallbackHandler;
    // v1.2.4 round-180 (E06, 2.2.1): shared fallback delay constant; 800ms gives screen readers time to announce.
    private static final int BACK_FALLBACK_MS = 800;
    private float _lastFontScale = 1f;
    /** v1.2.4 round-94 (P1-19): one-shot WebView teardown guard. */
    private boolean _webViewTeardownDone = false;
    // v1.2.4 round-91 (P1-4): generation token so a stale BACK fallback
    //   from an earlier key press cannot finish() the Activity.
    // v1.2.4 round-93 (Sonar #4/#22): ++ on a volatile int is NOT atomic.
    //   A second BACK press racing the first could lose an increment and
    //   let a stale fallback finish() the Activity. Use AtomicInteger.
    private final java.util.concurrent.atomic.AtomicInteger backFallbackGeneration =
            new java.util.concurrent.atomic.AtomicInteger(0);
    /** v1.2.4 round-100 (T-53): the generation whose ack actually arrived.
     *  Mirrors MainActivity's round-94 (P1-22) pairing: a JS ack crosses the
     *  Java↔JS boundary asynchronously and can arrive AFTER a newer BACK
     *  press already re-armed its BACK_FALLBACK_MS（800ms） safety net. Only the CURRENT
     *  generation's ack may cancel that safety net — otherwise a stale ack
     *  left the user stuck on the stats page. -1 = no ack yet. */
    private final java.util.concurrent.atomic.AtomicInteger backAckGeneration =
            new java.util.concurrent.atomic.AtomicInteger(-1);
    // v1.2.3 round-48 (BUG-2): manifest opts into
    //   android:enableOnBackInvokedCallback="true", which suppresses
    //   KeyEvent.KEYCODE_BACK dispatch on API 33+ — without a registered
    //   callback the system would just finish() and bypass
    //   handleStatsBackPress()/returnToGame() (import interceptor, dialog
    //   closing, BACK_FALLBACK_MS（800ms） fallback). Platform API, no androidx dependency.
    private android.window.OnBackInvokedCallback _backInvokedCallback = null;

    /**
     * v1.2.3 round-48 (BUG-2): register the platform OnBackInvokedCallback on
     *   API 33+; the callback reuses handleBackKeyPress() (the exact logic of
     *   the onKeyDown(KEYCODE_BACK) branch) and finishes when it declines.
     */
    private void registerBackInvokedCallback() {
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
            try {
                _backInvokedCallback = new android.window.OnBackInvokedCallback() {
                    @Override
                    public void onBackInvoked() {
                        if (!handleBackKeyPress()) {
                            finish();
                        }
                    }
                };
                getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                        android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                        _backInvokedCallback);
            } catch (Throwable e) {
                Log.w(TAG, "OnBackInvokedCallback registration failed", e);
                _backInvokedCallback = null;
            }
        }
    }

    /**
     * v1.2.3 round-48 (BUG-2): core BACK handling extracted from onKeyDown so
     *   the API 33+ OnBackInvokedCallback reuses it verbatim.
     *   Returns true when the press was handed to the JS side; false means the
     *   caller must apply the system default (finish).
     */
    private boolean handleBackKeyPress() {
        // Handle Android back button.
        // v1.0.4 Rev28: Delegate to the JS-side returnToGame() so the
        // "🗃️ Import PGN to game?" interceptor can fire when a PGN was
        // imported on the stats page. returnToGame() either closes the
        // activity (no import) or shows the Yes/No/Cancel dialog (Cancel =
        // stay on stats page). If the import-back dialog is already visible,
        // back button = Cancel (dismiss dialog, stay on stats page).
        // v1.0.7 UI: Route through the unified handleStatsBackPress() which
        // also closes export/import dialogs created via DOM appendChild
        // (previously these were orphaned by the back button — only the
        // import-back Yes/No/Cancel was handled).
        if (webView != null) {
            // v1.2.3 round-44 (E4): 先复位标志，再发 JS；BACK_FALLBACK_MS（800ms） 后若 JS 未
            //   经 closeStatsPage()/ackStatsBackHandled() 置位（JS 异常/函数未定义），兜底
            //   finish()。正常关闭路径会置位 backCloseHandled，兜底
            //   Runnable 检测到后放弃 —— 超时兜底可被正常 closeStatsPage
            //   取消。
            // v1.2.4 round-100 (T-53): 回执改为「代次配对」——JS 通过
            //   ackStatsBackHandledForGeneration(gen) 回传本次按键的代号，
            //   只有当前代次的回执才能取消本次按键的 BACK_FALLBACK_MS（800ms） 兜底；无代次的
            //   旧回执 ackStatsBackHandled() 不再置位该标志，避免上一代回执
            //   误取消本次按键的兜底（用户会被困在统计页）。
            final int backGeneration;
            synchronized (backAckLock) {
                backCloseHandled.set(false);
                backGeneration = backFallbackGeneration.incrementAndGet();
            }
            // v1.2.4 round-100 (T-53): arm the ack generation BEFORE the
            //   dispatch. The JS side echoes this token back through
            //   ackStatsBackHandledForGeneration(), so only the CURRENT
            //   press's ack can cancel this press's BACK_FALLBACK_MS（800ms） safety net
            //   (MainActivity's round-94 P1-22 mechanism).
            backAckGeneration.set(-1);
            try {
                webView.evaluateJavascript(
                    // v1.2.4 round-103 (T-17): the ack moved OUT of finally. With finally the ack
                    //   was sent even when handleStatsBackPress() THREW, which cancelled this
                    //   press's BACK_FALLBACK_MS（800ms） safety net - the user stayed trapped on the stats page
                    //   and every repeat press hit the same exception and the same ack. On the
                    //   normal-return path the ack still fires; on an exception the safety net
                    //   stays armed.
                    "if(typeof handleStatsBackPress==='function'){" +
                    "try{handleStatsBackPress();" +
                    "if(typeof AndroidBridge!=='undefined'&&AndroidBridge.ackStatsBackHandledForGeneration){" +
                    "try{AndroidBridge.ackStatsBackHandledForGeneration(" + backGeneration + ");}catch(e){}}}catch(e){}}" +
                    "else if(typeof _statsImportBackDialogVisible!=='undefined'&&_statsImportBackDialogVisible){" +
                    "  _statsImportBackDismiss();" +
                    "} else if(typeof returnToGame==='function'){" +
                    "  returnToGame();" +
                    "}",
                    null);
            } catch (Throwable e) {
                Log.w(TAG, "evaluateJavascript for back key failed", e);
                return false;
            }
            if (backFallbackHandler != null) {
                backFallbackHandler.postDelayed(new Runnable() {
                        @Override
                        public void run() {
                            // v1.2.4 round-91 (P1-4): ignore a stale fallback.
                            // v1.2.4 round-100 (T-53): the safety net is cancelled
                            //   ONLY by the CURRENT generation's ack. A stale ack
                            //   (from an earlier press) must not keep this press's
                            //   fallback from finishing the page — that left the user
                            //   unable to leave the stats page.
                            if (backGeneration == backFallbackGeneration.get()
                                    && backAckGeneration.get() != backGeneration
                                    && !backCloseHandled.get() && !isFinishing() && !isDestroyed()) {
                                Log.w(TAG, "BACK fallback: JS did not close stats page within " + BACK_FALLBACK_MS + "ms — finishing");
                                finish();
                            }
                        }
                    }, BACK_FALLBACK_MS);
            }
            return true;
        }
        return false;
    }

    // JavaScript is required by the bundled statistics application. This local
    //   exemption is limited to this host: the navigation allow-list below
    //   **仅精确匹配** `file:///android_asset/stats.html` — handleUrlOverride()
    //   returns false for every other asset path, so files packaged NEXT TO
    //   stats.html are not reachable through it (the exact page is the scope,
    //   not the whole assets directory).
    //   External links are handed to the browser, file/content/universal-file
    //   access is disabled below, and the bridge exposes only explicit
    //   @JavascriptInterface methods. Do not broaden it to remote or
    //   arbitrary local content.
    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // v1.0.5 Rev55: Fullscreen immersive mode — match MainActivity's
        // Android-15-aware approach. Previously used deprecated FLAG_FULLSCREEN
        // which conflicts with Edge-to-Edge enforcement on API 35+ (causes
        // black screen / offset viewport on HyperOS 3).
        try {
            requestWindowFeature(Window.FEATURE_NO_TITLE);
        } catch (Throwable e) {
            Log.w(TAG, "requestWindowFeature failed", e);
        }
        if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.R) {
            // FLAG_FULLSCREEN is valid on API 23-29 only; on API 30+ it
            // conflicts with Edge-to-Edge.
            getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,
                    WindowManager.LayoutParams.FLAG_FULLSCREEN);
        }

        // Get the stats payload from the Intent
        statsPayload = getIntent().getStringExtra("statsPayload");
        if (statsPayload == null || statsPayload.isEmpty()) {
            Log.e(TAG, "No stats payload in Intent");
            finish();
            return;
        }

        // Create WebView
        webView = new WebView(this);
        // v1.0.5 Rev55: Match MainActivity's background color to avoid white flash.
        webView.setBackgroundColor(android.graphics.Color.parseColor("#1a0a0a"));
        // v1.0.5 Rev55: tapjacking defense (match MainActivity).
        webView.setFilterTouchesWhenObscured(true);
        // v1.2.4 round-180 (E05, 4.1.2): TalkBack announces the page purpose on entering the WebView.
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
            webView.setAccessibilityPaneTitle(
                    StockfishNative.isEnglishModeFor(getSharedPreferences("RegaliaEngine", MODE_PRIVATE))
                            ? "Statistics" : "\u7edf\u8ba1");
        }
        setContentView(webView);
        backFallbackHandler = new android.os.Handler(android.os.Looper.getMainLooper()); // v1.2.3 round-44 (E4)
        // v1.2.3 round-48 (BUG-2): API 33+ back events go to the dispatcher,
        //   not onKeyDown — register the callback now that webView/handler exist.
        registerBackInvokedCallback();

        // v1.0.5 Rev55: WebView security configuration — defense-in-depth parity
        // with MainActivity. The stats page also loads only local asset content,
        // but the security defaults should be identical to prevent a weaker
        // attack surface on the stats activity. Without these flags, a
        // compromised WebView (or a future code change that loads remote content)
        // could access file:// or content:// URIs.
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        // SECURITY: Disable all file/content access (same as MainActivity).
        // The stats page loads only from file:///android_asset/stats.html and
        // never needs file:// or content:// access — all PGN file I/O goes
        // through the JS bridge via SAF (Storage Access Framework).
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        // SECURITY: Block mixed content (no http subresource loads over https).
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        _lastFontScale = getResources().getConfiguration().fontScale;
        settings.setTextZoom(Math.round(100 * _lastFontScale));

        // v1.2.4 round-184 (F-06): mirror MainActivity's WebView force-dark off block.
        //   Both activities use a dark platform Theme; OEM dark-mode force-dark would
        //   invert the page's already-dark colours into unreadable black-on-black.
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
            try {
                settings.setForceDark(WebSettings.FORCE_DARK_OFF);
            } catch (Throwable e) {
                // setForceDark is deprecated in API 33+ but still functional; some OEM
                // WebViews throw — keep parity with MainActivity and catch silently.
                Log.w(TAG, "setForceDark failed (may be deprecated)", e);
            }
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
                boolean strategySet = false;
                // Try release API name first: setForceDarkStrategy
                try {
                    java.lang.reflect.Method method = WebSettings.class.getMethod("setForceDarkStrategy", int.class);
                    method.invoke(settings, 0); // FORCE_DARK_ONLY_ON_WEB_THEME_SUPPORT = 0
                    strategySet = true;
                    Log.d(TAG, "setForceDarkStrategy(0) applied");
                } catch (NoSuchMethodException e) {
                    Log.d(TAG, "setForceDarkStrategy not found, trying setForceDarkBehavior");
                } catch (Throwable e) {
                    Log.w(TAG, "setForceDarkStrategy failed", e);
                }
                // Fallback: try beta API name: setForceDarkBehavior
                if (!strategySet) {
                    try {
                        java.lang.reflect.Method method = WebSettings.class.getMethod("setForceDarkBehavior", int.class);
                        method.invoke(settings, 0);
                        strategySet = true;
                        Log.d(TAG, "setForceDarkBehavior(0) applied");
                    } catch (NoSuchMethodException e) {
                        Log.d(TAG, "Neither setForceDarkStrategy nor setForceDarkBehavior found — device may not support it");
                    } catch (Throwable e) {
                        Log.w(TAG, "setForceDarkBehavior failed", e);
                    }
                }
            }
        }

        // Register a minimal JS bridge for the stats page.
        // v1.2.3 note (Round 17 P1-5 false-positive clarification): The
        //   anonymous Object captures the outer StatsActivity, creating a
        //   cycle (Activity → webView → bridge → Activity). This is safe
        //   because: (1) StatsActivity.onDestroy() calls
        //   removeJavascriptInterface("AndroidBridge") + webView.destroy()
        //   + webView = null, which breaks the chain; (2) Java's tracing GC
        //   handles cycles when no node outlives the Activity; (3) the
        //   WebView's lifecycle is owned by the Activity. So this is not a
        //   real leak — it would only leak if onDestroy were skipped, which
        //   Android guarantees for Activity lifecycle.
        webView.addJavascriptInterface(new Object() {
            @JavascriptInterface
            public String getStatsPayload() {
                return statsPayload;
            }

            // v1.2.4 round-182 (F3): shared high-contrast preference bridge.
            //   Mirrors StockfishNative's kv_ prefix/RegaliaEngine prefs so a
            //   toggle on stats.html is read by chess.html on resume, and a
            //   toggle on chess.html is seen here on the next stats visit.
            @JavascriptInterface
            public String getA11yContrastPref() {
                try {
                    String v = getSharedPreferences("RegaliaEngine", MODE_PRIVATE)
                            .getString("kv_Regalia_a11y_contrast", null);
                    return ("on".equals(v) || "off".equals(v)) ? v : null;
                } catch (Throwable e) {
                    Log.w(TAG, "getA11yContrastPref failed", e); // mobsf-ignore: android_logging
                    return null;
                }
            }

            @JavascriptInterface
            public boolean setA11yContrastPref(String value) {
                if (!"on".equals(value) && !"off".equals(value)) return false;
                try {
                    return getSharedPreferences("RegaliaEngine", MODE_PRIVATE)
                            .edit().putString("kv_Regalia_a11y_contrast", value).commit();
                } catch (Throwable e) {
                    Log.w(TAG, "setA11yContrastPref failed", e); // mobsf-ignore: android_logging
                    return false;
                }
            }

            // v1.0.8 PHASE 22 (bug fix): Expose system dark-mode state to stats.html.
            // Same implementation as StockfishNative.isSystemDarkMode() — reads
            // UiModeManager to reliably detect system dark/light mode on all
            // devices including Xiaomi HyperOS 3 where prefers-color-scheme is
            // unreliable. stats.html init() calls this to set data-theme attribute.
            @JavascriptInterface
            public boolean isSystemDarkMode() {
                try {
                    android.app.UiModeManager umm = (android.app.UiModeManager) getSystemService(UI_MODE_SERVICE);
                    if (umm == null) return true;
                    int mode = umm.getNightMode();
                    if (mode == android.app.UiModeManager.MODE_NIGHT_NO) return false;
                    if (mode == android.app.UiModeManager.MODE_NIGHT_YES) return true;
                    int curMode = getResources().getConfiguration().uiMode
                            & android.content.res.Configuration.UI_MODE_NIGHT_MASK;
                    return curMode == android.content.res.Configuration.UI_MODE_NIGHT_YES;
                } catch (Throwable e) {
                    return true;
                }
            }

            @JavascriptInterface
            public void closeStatsPage() {
                // v1.2.3 round-44 (E4): 置位标志以取消 BACK 键的 BACK_FALLBACK_MS（800ms） 超时兜底。
                backCloseHandled.set(true);
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        finish();
                    }
                });
            }

            // v1.2.3 round-46 (PR53 CR#26): BACK 键的「已处理但留在本页」回执。
            //   handleStatsBackPress() 有多条合法分支只关对话框/取消导入而
            //   不关闭页面（不调用 closeStatsPage）——原设计里这些分支不会
            //   置位 backCloseHandled，BACK_FALLBACK_MS（800ms） 兜底会误判 JS 无响应并 finish()，
            //   把按「取消」的用户踢出统计页。
            // v1.2.4 round-100 (T-53): this LEGACY ack carries NO generation,
            //   so it cannot be matched to a BACK press: stats.html's
            //   _ackStatsBack() may fire it while an OLDER press is still
            //   unwinding, and that stale ack cancelled the NEWER press's
            //   BACK_FALLBACK_MS（800ms） safety net — the user then could not leave the page.
            //   The generation-tagged ack below supersedes it: the dispatch
            //   wrapper calls it from a JS `finally`, so every branch that
            //   used to rely on this legacy ack is covered. The legacy method
            //   is kept but it no longer sets the flag the fallback trusts.
            // v1.2.4 round-108 (C-11): stats.html's _ackStatsBack() is now an
            //   explicit no-op (it no longer calls this method), so this entry
            //   point has no caller at all. It is kept rather than deleted
            //   because removing a @JavascriptInterface method changes the
            //   JS-visible bridge set, and whether verifier/ asserts on that
            //   set is UNVERIFIED. The log level is dropped from INFO to DEBUG:
            //   with no caller it was only reachable via the dispatch wrapper's
            //   generation path, and an INFO line per BACK press is noise.
            @JavascriptInterface
            public void ackStatsBackHandled() {
                Log.d(TAG, "legacy stats BACK ack ignored — use ackStatsBackHandledForGeneration"); // mobsf-ignore: android_logging
            }

            /**
             * v1.2.4 round-100 (T-53): generation-tagged BACK ack — the same
             *   pairing MainActivity uses since round-94 (P1-22). Only the
             *   CURRENT generation's ack is accepted; a stale one is dropped
             *   so that it cannot cancel a newer press's BACK_FALLBACK_MS（800ms） safety net.
             */
            @JavascriptInterface
            public void ackStatsBackHandledForGeneration(int gen) {
                // v1.2.4 round-103 (T-18): the generation check and the flag write are
                //   ONE critical section on backAckLock, so a new press cannot re-arm
                //   between them. backCloseHandled.set(true) is deliberately KEPT.
                synchronized (backAckLock) {
                    if (gen != backFallbackGeneration.get()) {
                        Log.i(TAG, "stale stats BACK ack ignored (gen=" + gen + ", current="
                                + backFallbackGeneration.get() + ")"); // mobsf-ignore: android_logging
                        return;
                    }
                    backAckGeneration.set(gen);
                    backCloseHandled.set(true);
                }
            }

            // v1.0.2: Haptic feedback for stats page buttons.
            // v1.0.2 FIX: Respect the user's haptic preference (read from the
            // same "RegaliaEngine" prefs that StockfishNative.saveLangPref and
            // the haptic toggle use). Previously this always vibrated, ignoring
            // both the in-app haptic setting and the system haptic setting —
            // users who disabled haptic in main app settings still felt
            // vibration from stats page buttons. Also upgraded to VibrationEffect
            // on API 26+ to match StockfishNative's pattern (deprecated
            // vibrate(long) on newer APIs).
            @JavascriptInterface
            public void performHaptic(String type) {
                // v1.2.3 round-30 (redundant): delegate to HapticManager.
                //   Previously this method reimplemented the haptic-enabled
                //   check + VibrationEffect fallback chain inline, duplicating
                //   HapticManager's logic. The duplication created two sources
                //   of truth that could diverge (e.g. round-30's 5s setting
                //   cache would have needed to be applied in both places).
                //   The stats page only uses BUTTON_PRESS-style feedback, so
                //   the single 20ms pulse is sufficient. We delegate to
                //   HapticManager.performHaptic, which handles the gating +
                //   vibrator lookup + API-level dispatch centrally.
                try {
                    // v1.2.3 round-44 (E5): 懒初始化改 DCL。performHaptic 从 JS
                    //   binder 线程调用，旧的无锁 check-then-act 在快速连点时可
                    //   构造两个 HapticManager（后者覆盖前者，功能无害但浪费，
                    //   且字段发布无 happens-before 保证）。字段已是 volatile，
                    //   此处补 synchronized 双检。
                    HapticManager hm = _statsHapticManager;
                    if (hm == null) {
                        synchronized (StatsActivity.this) {
                            hm = _statsHapticManager;
                            if (hm == null) {
                                hm = new HapticManager(
                                    StatsActivity.this,
                                    getSharedPreferences("RegaliaEngine", MODE_PRIVATE)
                                );
                                _statsHapticManager = hm;
                            }
                        }
                    }
                    hm.performHaptic(type);
                } catch (Throwable e) {
                    Log.w(TAG, "performHaptic failed", e);
                }
            }

            @JavascriptInterface
            public void exportStatsHTML(String html) {
                // v1.2.4 round-100 (T-52): refuse a SECOND export while one is
                //   still in flight. The pending HTML lived in ONE slot, so a
                //   double tap OVERWROTE it: the first picker result then wrote
                //   the SECOND export's HTML into the file the user picked for
                //   the FIRST export (same defect class as T-50 in the main
                //   app's SAF export). The claim below is atomic.
                boolean accepted;
                synchronized (_statsExportLock) {
                    // v1.2.4 round-161 (N30): refuse while the background write of a previous
                    //   export is still running, not only while its picker is open.
                    accepted = !_statsExportInFlight && !_statsExportWriting;
                    if (accepted) {
                        _statsExportInFlight = true;
                        pendingExportHTML = html;
                    }
                }
                if (!accepted) {
                    Log.w(TAG, "exportStatsHTML: an export is already in progress — refusing a second one"); // mobsf-ignore: android_logging
                    showStatsExportAlreadyInProgressToast();
                    return;
                }
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                            intent.addCategory(Intent.CATEGORY_OPENABLE);
                            intent.setType("text/html");
                            intent.putExtra(Intent.EXTRA_TITLE, "Regalia_stats.html");
                            startActivityForResult(intent, REQUEST_CODE_EXPORT_HTML);
                        } catch (Throwable e) {
                            Log.e(TAG, "exportStatsHTML picker failed", e);
                            synchronized (_statsExportLock) {
                                pendingExportHTML = null;
                                _statsExportInFlight = false;
                            }
                            // v1.2.4 round-100 (T-52): the failure path MUST emit
                            //   a receipt. The export never started, so without
                            //   this the JS side never learned that it failed
                            //   and the export UI waited forever.
                            evalJs(JS_EXPORT_FAILED_RECEIPT);
                        }
                    }
                });
            }

            // v1.0.2 FIX: Direct SAF file picker for PGN import from stats page.
            // Previously, the stats import dialog's "Select PGN File" button called
            // statsRequestImport() which finished the stats activity and bounced the
            // user back to the main activity before opening the picker — jarring UX.
            // Now we open ACTION_OPEN_DOCUMENT directly from StatsActivity, read the
            // file in onActivityResult, and pass the content back to stats.html via
            // the onStatsPGNFileRead(content) JS callback so the stats page can
            // re-render with the imported PGN without leaving the stats view.
            //
            // v1.0.2 CLEANUP: The old statsRequestImport() bridge method, the
            // MainActivity.pendingStatsImportRequest flag, and the main-WebView
            // onStatsRequestImport() handler have all been removed — the entire
            // import flow now stays inside StatsActivity, eliminating the round-trip.
            // v1.2.4 round-85 review-2 (PR #64 Major): the @JavascriptInterface
            //   that originally belonged to statsSelectPGNFile() was left in
            //   front of the new method's comment block, so BOTH annotations
            //   attached to statsCancelPendingImports() (a non-repeatable
            //   annotation — compile error) and statsSelectPGNFile() lost its
            //   bridge exposure. Each method again carries exactly one.
            //
            // v1.2.4 round-85 (PR #64 review): called from stats.html's
            //   _statsPastePGN when a PASTE import is applied — any in-flight
            //   PGN file read (slow provider) becomes stale and its late
            //   onStatsPGNFileRead must not overwrite the pasted payload.
            //   Bumps the import generation; the guarded dispatch drops it.
            @JavascriptInterface
            public void statsCancelPendingImports() {
                statsImportGeneration.incrementAndGet();
                // Clear BOTH sides. The JS side already clears its own copy
                // BEFORE prompt(); this evalJs is the UI-thread mirror for any
                // case where the paste path is entered without the JS setter.
                statsImportToken = "";
                evalJs("if(typeof _statsSetImportToken==='function')_statsSetImportToken('');");
            }

            @JavascriptInterface
            public void statsSelectPGNFile() {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        // v1.2.4 round-124 (B10-10): the token is NOT replaced here. With A
                        //   still reading, opening picker B used to swap the page token, so
                        //   cancelling B left A's late result looking stale and the already
                        //   selected game was lost. The token is minted in onActivityResult,
                        //   when the user has actually selected a file (the generation is
                        //   bumped in that same step); a cancel or a launch failure keeps A.
                        try {
                            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                            intent.addCategory(Intent.CATEGORY_OPENABLE);
                            intent.setType("*/*");
                            intent.putExtra(Intent.EXTRA_MIME_TYPES,
                                    new String[]{"application/x-chess-pgn", "text/plain", "application/octet-stream"});
                            startActivityForResult(intent, REQUEST_CODE_IMPORT_PGN);
                        } catch (Throwable e) {
                            Log.e(TAG, "statsSelectPGNFile picker failed", e);
                            // round-54 (PR56 CR#11): explicit failure callback.
                            evalJs("if(typeof onStatsPGNFileError==='function'){onStatsPGNFileError();}"
                                    + "else if(typeof onStatsPGNFileRead==='function'){onStatsPGNFileRead('');}");
                        }
                    }
                });
            }

            @JavascriptInterface
            public void statsRequestReview() {
                // Close stats page and notify main WebView to enter review mode
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        // round-47 (S2696 kept): 跨 Activity 一次性请求标记（此处写、MainActivity.onResume 消费），有意写 static 字段。
                        MainActivity.pendingStatsReviewRequest = true;
                        finish();
                    }
                });
            }

            // v1.0.3: Load an asset file as base64 — used for GPL v3 logo in export dialog
            @JavascriptInterface
            public String loadAssetAsBase64(String assetPath) {
                // v1.2.3 round-30 (robustness): path-traversal check, mirroring
                //   FileIoHelper.loadAssetAsBase64. AssetManager.open
                //   itself rejects ".." traversal, but the explicit guard is
                //   defense-in-depth and matches the parallel implementation.
                // v1.2.3 round-56: aligned with FileIoHelper's segment-wise
                //   exact match (round-44 D6) — the old contains("..") substring
                //   check both over-rejected legitimate names like
                //   "icons..v2/x.png" and diverged from the parallel guard.
                if (assetPath == null || assetPath.isEmpty()) return null;
                for (String seg : assetPath.split("/")) {
                    if (seg.isEmpty() || seg.equals(".") || seg.equals("..")) {
                        Log.w(TAG, "loadAssetAsBase64: blocked path traversal: " + assetPath); // mobsf-ignore: android_logging
                        return null;
                    }
                }
                // v1.0.5 Rev61: try-with-resources guarantees InputStream is closed
                // even if baos.write throws (e.g. OOM on a huge asset).
                // v1.2.4 round-112 (O-08): the read is now BOUNDED. The cap
                //   is checked BEFORE each chunk is appended (the same
                //   "check before append" pattern the PGN/tags readers use),
                //   so an oversized asset is refused instead of being
                //   materialised in full. The segment-wise path-traversal
                //   guard above is unchanged.
                try (java.io.InputStream is = getAssets().open(assetPath)) {
                    java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
                    byte[] buffer = new byte[4096];
                    int len;
                    int total = 0;
                    while ((len = is.read(buffer)) != -1) {
                        if (total + len > MAX_ASSET_BASE64_BYTES) {
                            Log.w(TAG, "loadAssetAsBase64 refused: asset exceeds the size cap: " + assetPath); // mobsf-ignore: android_logging
                            return null;
                        }
                        total += len;
                        baos.write(buffer, 0, len);
                    }
                    return android.util.Base64.encodeToString(baos.toByteArray(), android.util.Base64.NO_WRAP);
                } catch (Throwable e) {
                    Log.w(TAG, "loadAssetAsBase64 failed: " + assetPath, e); // mobsf-ignore: android_logging
                    return null;
                }
            }

            // v1.0.4 Rev28: Record the PGN text imported on the stats page (via
            // 🗃️ Paste PGN or 📂 Select PGN File). Called from stats.html's
            // _statsPastePGN() and onStatsPGNFileRead() handlers. The imported
            // PGN is stashed in the static importedPGNOnStats field; when the
            // user returns to MainActivity, MainActivity.onResume() checks this
            // field and prompts "🗃️ Import PGN to game?" if non-null.
            // One-shot: MainActivity clears the field after reading it.
            @JavascriptInterface
            public void setImportedPGN(String pgnText) {
                // v1.2.4 round-123 (R123-36): the static writes live in ONE
                //   private static helper (SonarCloud java:S2696 — an instance
                //   method must not write static fields), the same shape as
                //   MainActivity's _beginStatsImportHandoff() /
                //   _clearStatsImportHandoffIfOwned() (round-120b). The fields
                //   are still the cross-Activity handshake (stashed here,
                //   read and cleared by MainActivity.onResume).
                _publishStatsImportHandoff(pgnText);
                Log.i(TAG, "Recorded imported PGN on stats page (" +
                        (pgnText != null ? pgnText.length() : 0) + " chars)"); // mobsf-ignore: android_logging
            }

            // v1.0.4 Round-5 Rev27: Open an external http(s) URL in the system default
            // browser. Called from JS when the user taps any hyperlink in stats.html
            // (e.g. license links). Same security model as StockfishNative.openUrlInBrowser:
            // only http(s) URLs are allowed; all other schemes are silently rejected.
            @JavascriptInterface
            public void openUrlInBrowser(String url) {
                if (url == null) return;
                String trimmed = url.trim();
                // v1.2.1 round-10 (review-E P2): case-insensitive scheme check
                //   (mirrors StockfishNative.isHttpUrl). RFC 3986 §3.1: scheme
                //   is case-insensitive — accept "HTTP://...", "Https://...", etc.
                // v1.2.1 round-10 regression: reuse `parsed` for the Intent instead
                //   of re-parsing (was a redundant second Uri.parse call).
                Uri parsed = Uri.parse(trimmed);
                String scheme = parsed.getScheme();
                if (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme)) {
                    // v1.2.4 round-184 (F-10): log only scheme://host, never the full URL/query.
                    Log.w(TAG, "openUrlInBrowser rejected non-http(s) URL: " + FileIoHelper.redactUrlForLog(trimmed)); // mobsf-ignore: android_logging
                    return;
                } // mobsf-ignore: android_logging
                try {
                    final Intent intent = new Intent(Intent.ACTION_VIEW, parsed);
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    // v1.2.4 round-91 (P1-3): @JavascriptInterface runs on the
                    //   WebView JavaBridge background thread; Activity.start-
                    //   Activity() is main-thread-only. Every other bridge
                    //   caller already uses runOnUiThread.
                    // v1.2.4 round-92 (CodeRabbit 03:36, Minor): the launch
                    //   runs LATER on the UI thread, so the outer try/catch
                    //   cannot catch ActivityNotFoundException. Keep the
                    //   exception handling INSIDE the Runnable; the outer
                    //   catch still covers Intent construction / enqueueing.
                    runOnUiThread(new Runnable() {
                        @Override public void run() {
                            try {
                                startActivity(intent);
                                Log.i(TAG, "Opened external URL in browser: " + FileIoHelper.redactUrlForLog(trimmed)); // mobsf-ignore: android_logging
                            } catch (Throwable e) {
                                Log.e(TAG, "openUrlInBrowser failed for: " + FileIoHelper.redactUrlForLog(trimmed), e); // mobsf-ignore: android_logging
                            } // mobsf-ignore: android_logging
                        }
                    });
                } catch (Throwable e) {
                    Log.e(TAG, "openUrlInBrowser failed for: " + FileIoHelper.redactUrlForLog(trimmed), e); // mobsf-ignore: android_logging
                } // mobsf-ignore: android_logging
            }
        }, "AndroidBridge");

        // Set WebViewClient to load stats.html from assets.
        // v1.0.4 Rev27: External http(s) URLs are now opened in the system browser
        // (defense-in-depth alongside the JS-side openUrlInBrowser bridge).
        // v1.1.2 PHASE 71 (robustness): Add the deprecated shouldOverrideUrlLoading
        //   overload (WebView, String) so that on API 23 (minSdk=23) external
        //   http(s) URLs are also redirected to the system browser. On those API
        //   levels, only the deprecated overload fires; the new
        //   WebResourceRequest-based overload is API 24+ only. Without this, a
        //   stats-page navigation to an external URL would load INTO the WebView
        //   (bypassing the system browser) on older devices. Also added
        //   onRenderProcessGone so that a render-process crash on the stats page
        //   finishes the activity instead of leaving a blank, unresponsive WebView
        //   (mirrors ChessWebViewClient's handling for the main chess board).
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = (request != null && request.getUrl() != null) ? request.getUrl().toString() : "";
                return handleUrlOverride(url);
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUrlOverride(url != null ? url : "");
            }

            @Override
            public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                // API 26+ callback; keep the didCrash() call behind an explicit
                //   SDK short-circuit so API 23-25 remains statically safe too.
                boolean crashed = android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O
                        && detail != null && detail.didCrash();
                Log.e(TAG, "Stats WebView render process gone: crashed=" + crashed); // mobsf-ignore: android_logging
                try {
                    // v1.2.4 round-94 (P1-19): clear the field BEFORE
                    //   destroying, exactly like MainActivity.clearWebViewIfMatches.
                    //   Otherwise onDestroy() ran the full 7-step teardown on
                    //   an already-destroyed WebView (second destroy() plus
                    //   stopLoading/removeView/clearHistory/loadUrl/onPause).
                    if (view != null && view == webView) {
                        webView = null;
                        _webViewTeardownDone = true;
                    }
                    if (view != null) {
                        // v1.2.4 round-117 (PR#68 Minor): Android requires the
                        //   instance to leave the view hierarchy BEFORE destroy();
                        //   onDestroy() skips its own removal because the field was
                        //   already nulled above.
                        if (view.getParent() instanceof android.view.ViewGroup) {
                            ((android.view.ViewGroup) view.getParent()).removeView(view);
                        }
                        view.destroy();
                    }
                } catch (Throwable ignored) {}
                finish();
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient());

        // v1.2.3 round-49 (ROB-1): same WebView version gate as MainActivity
        //   (stats.html shares the bundled JS parse floor — optional chaining
        //   needs Chromium 80+; see MainActivity.MIN_SUPPORTED_CHROME_MAJOR).
        //   This activity has no showFallbackUI equivalent, so the minimal
        //   fallback is a bilingual Toast + finish() (the user lands back on
        //   MainActivity, whose own gate shows the full fallback UI).
        //   Helpers live in MainActivity (package-private static, single
        //   source of truth — no public API added).
        int chromeMajor;
        try {
            chromeMajor = MainActivity.extractChromeMajorFromUA(webView.getSettings().getUserAgentString());
        } catch (Throwable e) {
            // UA unreadable — conservative: treat as too old, but log for diagnosis.
            Log.w(TAG, "WebView UA read failed — treating as too old", e);
            chromeMajor = -1;
        }
        if (chromeMajor < 0) {
            Log.w(TAG, "WebView UA missing/unparseable — treating as too old (conservative)");
        }
        if (chromeMajor < MainActivity.MIN_SUPPORTED_CHROME_MAJOR) {
            Log.w(TAG, "Stats WebView too old: Chrome major=" + chromeMajor
                    + " < " + MainActivity.MIN_SUPPORTED_CHROME_MAJOR + " — Toast + finish"); // mobsf-ignore: android_logging
            try {
                android.widget.Toast.makeText(this, MainActivity.webViewTooOldMessage(),
                        android.widget.Toast.LENGTH_LONG).show();
            } catch (Throwable ignored) {}
            finish();
            return;
        }

        // Load the stats.html asset
        webView.loadUrl("file:///android_asset/stats.html");

        // v1.0.5 Rev55: Apply immersive mode (hide system bars) — match MainActivity.
        // The user expects the stats page to be fully immersive too.
        applyImmersiveMode();

        Log.i(TAG, "StatsActivity created, loading stats.html");
    }

    /**
     * v1.1.2 PHASE 71: Shared URL-override logic for both the API 24+
     * {@link WebViewClient#shouldOverrideUrlLoading(WebView, WebResourceRequest)}
     * and the deprecated {@link WebViewClient#shouldOverrideUrlLoading(WebView, String)}
     * (which is the only one that fires on API 23). Returns {@code true} to
     * block the WebView from loading the URL ourselves; {@code false} to let
     * the WebView proceed (only for our own asset:// URLs).
     */
    private boolean handleUrlOverride(String url) {
        if (url == null || url.isEmpty()) {
            return true; // Block empty URLs
        }
        // v1.2.4 round-179 (B-06 / M-22 / #12): only the stats.html document
        //   itself (query/fragment stripped) may load inside the stats WebView;
        //   ".." traversal and other asset names are blocked.
        int _cut = url.length();
        int _q = url.indexOf('?');
        if (_q >= 0 && _q < _cut) _cut = _q;
        int _h = url.indexOf('#');
        if (_h >= 0 && _h < _cut) _cut = _h;
        String _clean = url.substring(0, _cut);
        if (_clean.equals("file:///android_asset/stats.html")) {
            return false; // Allow loading our own stats page
        }
        // v1.2.1 round-10 (review-E P2): case-insensitive scheme check.
        //   Previously case-sensitive startsWith rejected "HTTP://..." URLs.
        Uri parsed = Uri.parse(url);
        String scheme = parsed.getScheme();
        if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, parsed);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
            } catch (Throwable e) {
                Log.w(TAG, "Failed to open external URL from stats WebView: " + FileIoHelper.redactUrlForLog(url), e); // mobsf-ignore: android_logging
            }
            return true;
        }
        return true; // Block all other URL navigation (data:, javascript:, intent:, etc.)
    }

    /**
     * v1.0.5 Rev55: Apply immersive mode to hide system bars.
     * Mirrors MainActivity.enableImmersiveMode() — uses platform
     * WindowInsetsController on API 30+, legacy flags on API 23-29.
     */
    @android.annotation.SuppressLint("NewApi")
    private void applyImmersiveMode() {
        try {
            if (android.os.Build.VERSION.SDK_INT >= 35) {
                // Android 15+: Edge-to-Edge enforced, just hide system bars.
                try {
                    getWindow().getInsetsController().hide(android.view.WindowInsets.Type.systemBars());
                    getWindow().getInsetsController().setSystemBarsBehavior(
                            android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                } catch (Throwable e) {
                    Log.w(TAG, "Android 15+ immersive mode failed", e);
                    applyLegacyImmersive();
                }
                return;
            }
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                try {
                    getWindow().setDecorFitsSystemWindows(false);
                    getWindow().getInsetsController().hide(android.view.WindowInsets.Type.systemBars());
                    getWindow().getInsetsController().setSystemBarsBehavior(
                            android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                } catch (Throwable e) {
                    Log.w(TAG, "API 30-34 immersive mode failed", e);
                    applyLegacyImmersive();
                }
                return;
            }
            applyLegacyImmersive();
        } catch (Throwable e) {
            Log.w(TAG, "applyImmersiveMode failed", e);
        }
    }

    private void applyLegacyImmersive() {
        try {
            View decorView = getWindow().getDecorView();
            if (decorView != null) {
                decorView.setSystemUiVisibility(
                        View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                                | View.SYSTEM_UI_FLAG_FULLSCREEN
                );
            }
        } catch (Throwable e) {
            Log.w(TAG, "applyLegacyImmersive failed", e);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyImmersiveMode();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST_CODE_EXPORT_HTML) {
            if (resultCode != RESULT_OK) {
                // v1.2.4 round-162 (N22): consume the pending slot atomically; no write claim.
                synchronized (_statsExportLock) {
                    pendingExportHTML = null;
                    _statsExportInFlight = false;
                }
                evalJs("if(typeof onStatsHTMLExported==='function')onStatsHTMLExported(false,'','cancelled')");
                return;
            }
            if (data == null || data.getData() == null) {
                synchronized (_statsExportLock) {
                    pendingExportHTML = null;
                    _statsExportInFlight = false;
                }
                evalJs("if(typeof onStatsHTMLExported==='function')onStatsHTMLExported(false,'','empty_uri')");
                return;
            }
            // v1.2.4 round-162 (N22): consume the pending HTML AND hand over the write claim in
            //   ONE critical section — a second export can no longer slip in between them.
            final String html;
            final long writeToken;
            synchronized (_statsExportLock) {
                html = pendingExportHTML;
                pendingExportHTML = null;
                _statsExportInFlight = false;
                if (html != null) {
                    writeToken = ++_statsExportWriteSeq;
                    _statsExportWriting = true;
                    _statsExportWriteOwner = writeToken;
                } else {
                    writeToken = 0;
                }
            }
            if (html == null) {
                evalJs("if(typeof onStatsHTMLExported==='function')onStatsHTMLExported(false,'','no_data')");
                return;
            }
            final Uri htmlUri = data.getData();
            final String htmlToWrite = html;
            try {
            final Thread htmlExport = new Thread(new Runnable() {
                @Override public void run() {
                    try {
                        OutputStream os = getContentResolver().openOutputStream(htmlUri);
                        if (os == null) {
                            throw new IOException("openOutputStream returned null for " + htmlUri);
                        }
                        try (OutputStream autoClose = os;
                             OutputStreamWriter writer = new OutputStreamWriter(autoClose, "UTF-8")) {
                            writer.write(htmlToWrite);
                            writer.flush();
                        }
                        String displayName = "Regalia_stats.html";
                        try {
                            android.database.Cursor cursor = getContentResolver().query(htmlUri, null, null, null, null);
                            if (cursor != null) {
                                try {
                                    int nameIdx = cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                                    if (nameIdx >= 0 && cursor.moveToFirst()) {
                                        displayName = cursor.getString(nameIdx);
                                    }
                                } finally { cursor.close(); }
                            }
                        } catch (Throwable ignored) {}
                        String jsonName;
                        try {
                            jsonName = new org.json.JSONObject().put("name", displayName).toString();
                        } catch (Throwable je) {
                            jsonName = "{\"name\":\"Regalia_stats.html\"}";
                        }
                        if (!_statsDestroyed) {
                            // v1.2.4 round-169 (J71): ENQUEUE the receipt FIRST, then release only
                            //   OUR write claim. A newer export is refused while the claim is held,
                            //   so the older receipt is always queued before a newer export can be
                            //   accepted — an old success can no longer be shown over (or arrive
                            //   after) the newer export's failure notice.
                            evalJs("if(typeof onStatsHTMLExported==='function'){try{var _d=" + jsonName + ";onStatsHTMLExported(true,_d.name,'ok');}catch(e){console.error('stats HTML export callback error:',e);}}");
                            releaseStatsExportWriting(writeToken);
                        }
                    } catch (Throwable e) {
                        Log.e(TAG, "Stats HTML export failed", e);
                        if (!_statsDestroyed) {
                            evalJs(JS_EXPORT_FAILED_RECEIPT); // round-169 (J71): receipt before claim release
                            releaseStatsExportWriting(writeToken);
                        }
                    } finally {
                        releaseStatsExportWriting(writeToken);
                    }
                }
            }, "regalia-stats-html-export");
            htmlExport.setDaemon(true);
            htmlExport.start();
            } catch (RuntimeException | OutOfMemoryError startError) {
                // v1.2.4 round-162 (N19) / round-167 (K71): creation, setDaemon and start share ONE
                //   failure boundary (a native thread start failure surfaces as OutOfMemoryError) —
                //   release the claim and tell the page the export failed instead of throwing.
                //   After a normal start the worker owns the release.
                Log.e(TAG, "Stats HTML export thread failed to start", startError);
                if (!_statsDestroyed) {
                    evalJs(JS_EXPORT_FAILED_RECEIPT); // round-169 (J71): receipt before claim release
                }
                releaseStatsExportWriting(writeToken);
            }
        } else if (requestCode == REQUEST_CODE_IMPORT_PGN) {
            // v1.0.2 FIX: Read PGN file content and pass back to stats.html
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                evalJs("if(typeof onStatsPGNFileRead==='function')onStatsPGNFileRead('')");
                return;
            }
            final Uri uri = data.getData();
            // v1.2.4 round-124 (B10-10): the user has ACTUALLY selected a file, so this is
            //   where the read token is replaced and the generation bumped — any older
            //   in-flight read (slow provider A racing this import B) is stale from here on,
            //   while a cancelled picker left A valid.
            final int importGeneration = statsImportGeneration.incrementAndGet();
            final String readToken = "f" + System.nanoTime();
            statsImportToken = readToken;
            evalJs("if(typeof _statsSetImportToken==='function')_statsSetImportToken('" + readToken + "');");
            // v1.2.4 round-84 (R77 ROB-15/PERF-04): the bounded read (up to
            //   10M chars), the control-char sanitize and the JSON encode used
            //   to run on the UI thread inside onActivityResult — a large PGN
            //   froze the whole stats page for the duration of read + regex
            //   replace + JSON-quote of a 10M-char string. Do the heavy work
            //   off the main thread; evalJs() already hops back to the UI
            //   thread for the WebView dispatch, and the failure callback is
            //   preserved verbatim.
            // v1.2.4 round-87 (T-20): only ONE background read may be in
            //   flight. A new import cancels the previous read instead of
            //   letting both run: the superseded one kept pulling a 10 MB
            //   document through the heap for a result that the import
            //   generation would drop anyway.
            Thread previousRead = _pgnReadThread;
            if (previousRead != null && previousRead.isAlive()) {
                previousRead.interrupt();
            }
            Thread readThread = new Thread(new Runnable() {
                public void run() {
                    // v1.2.1: 不再 takePersistableUriPermission —— 一次性读取不需要持久授权，
                    //   且会无谓占用 SAF 512 上限。transient FLAG_GRANT_READ_URI_PERMISSION
                    //   from ACTION_OPEN_DOCUMENT 已足够读取本次内容。
                    // v1.2.3 round-62 (dedup, guide §5.1 item 3): the bounded chunked
                    //   read loop (8KB chunks, hard char cap, readLine()-compatible
                    //   line counting with CRLF folding) moved to
                    //   FileIoHelper.readCappedText — this was the third
                    //   line-for-line copy (after SafPickerHelper.readTextFromUri /
                    //   readPgnFromUri). Caps and truncation-warning semantics
                    //   preserved verbatim except for the caps, which now come
                    //   from FileIoHelper (the helper that performs the bounded
                    //   read) so that every importer uses the SAME numbers.
                    // v1.2.4 round-87 (T-10, IN-20 Major): this path still
                    //   used 5,000 lines while SafPickerHelper used 200,000 --
                    //   the statistics page truncated an ordinary PGN
                    //   collection at a fortieth of the main app's limit.
                    final int MAX_LINES = FileIoHelper.PGN_MAX_LINES;
                    final int MAX_CHARS = FileIoHelper.PGN_MAX_CHARS;
                    boolean[] truncated = new boolean[1];
                    try {
                        String content = FileIoHelper.readCappedText(getContentResolver(), uri,
                                MAX_CHARS, MAX_LINES, "PGN file", truncated);
                        if (truncated[0]) {
                            Log.w(TAG, "PGN file truncated at " + MAX_LINES + " lines");
                            // v1.2.4 round-87 (T-10, IN-20 Major): the
                            //   truncation marker used to be a COMMENT APPENDED
                            //   TO THE PGN PAYLOAD. It was invisible to the
                            //   user, it corrupted the imported game record
                            //   with a bogus annotation, and it was re-exported
                            //   into every saved PGN afterwards. The flag now
                            //   travels to the page, which shows the notice.
                        } // mobsf-ignore: android_logging
                        // Sanitize control characters (keep \n, \t, \r).
                        // v1.2.4 round-108 (P-05): 收口到 FileIoHelper —— 原先这里与
                        //   SafPickerHelper.sanitizePgnContent 各留一份逐字相同的
                        //   replaceAll，改一处忘另一处会让两条导入路径策略漂移。
                        content = FileIoHelper.stripPgnControlChars(content);
                        // JSON-encode for safe JS string passing
                        String jsonContent;
                        try {
                            jsonContent = new org.json.JSONObject().put("content", content).toString();
                        } catch (Throwable je) {
                            Log.e(TAG, "JSON encoding failed for stats PGN content", je);
                            jsonContent = "{\"content\":\"\"}";
                        }
                        // v1.2.4 round-87 (T-10): the truncation flag travels
                        //   with the payload so the page can tell the user
                        //   that the file was cut short -- instead of the
                        //   payload carrying a comment that said so.
                        evalJsForImport("if(typeof onStatsPGNFileRead==='function'){try{var _d=" + jsonContent + ";onStatsPGNFileRead(_d.content," + (truncated[0] ? "true" : "false") + ",'" + readToken + "');}catch(e){console.error('stats PGN read callback error:',e);}}", importGeneration);
                    } catch (Throwable e) {
                        Log.e(TAG, "Stats PGN file read failed", e);
                        // v1.2.3 round-54 (PR56 CR#11): signal the failure explicitly
                        //   instead of calling onStatsPGNFileRead('') — an empty
                        //   content callback is indistinguishable from a cancelled
                        //   picker in stats.html, so a failed import (e.g. over the
                        //   10M-char cap) previously failed silently.
                        // v1.2.4 round-124 (B5-23): the failure receipt carries the
                        //   same token as the success receipt — a read that failed for
                        //   a file the user already replaced must not raise an error
                        //   for the CURRENT import.
                        evalJsForImport("if(typeof onStatsPGNFileError==='function'){onStatsPGNFileError('" + readToken + "');}"
                                + "else if(typeof onStatsPGNFileRead==='function'){onStatsPGNFileRead('');}", importGeneration);
                    } finally {
                        // round-96 (ROB-03): clear ONLY if we are still the
                        //   registered worker. onDestroy() sets the field to
                        //   null, so a destroyed Activity is not resurrected
                        //   as the "owner" by a finishing thread.
                        if (Thread.currentThread() == _pgnReadThread) {
                            _pgnReadThread = null;
                        }
                    }
                }
            }, "regalia-stats-pgn-read");
            _pgnReadThread = readThread;
            readThread.setDaemon(true);
            readThread.start();
        }
    }

    private void evalJs(final String js) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView != null) webView.evaluateJavascript(js, null);
            }
        });
    }
    /**
     * v1.2.4 round-100 (T-52): the bilingual "an export is already running"
     *   notice for the stats page.
     *
     *   The stats page has its OWN i18n table (stats.html) and its OWN toast
     *   helper (_showStatsToast), so T() is tried first and the page's own
     *   inline bilingual literal is the fallback — the same pattern stats.html
     *   itself uses for its export banners ("HTML 导出失败" / "HTML export
     *   failed"). The shared key is also registered in the main app's i18n
     *   table (chess.src/game-logic.js) so the same wording is available to
     *   the main page.
     */
    private void showStatsExportAlreadyInProgressToast() {
        evalJs("try{if(typeof _showStatsToast==='function'){"
                + "var _m=(typeof T==='function')?T('stats_export_in_progress'):'';"
                + "if(!_m||_m==='stats_export_in_progress'){"
                + "_m=(typeof _lang!=='undefined'&&_lang==='zh')"
                + "?'导出正在进行中，请先完成当前导出':'An export is already in progress; finish it first';}"
                + "_showStatsToast(_m);}}catch(e){}");
    }

    /**
     * v1.2.4 round-85 (PR #64 review): generation-guarded dispatch for PGN
     *   import callbacks. The check runs on the UI thread immediately before
     *   evaluateJavascript — a read that was still current when the worker
     *   finished can be dropped if a newer import arrived during the
     *   runOnUiThread hop. Single-import flow: the generation matches itself
     *   and the callback is delivered normally.
     */
    private void evalJsForImport(final String js, final int generation) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (statsImportGeneration.get() != generation) {
                    Log.w(TAG, "Dropping stale stats PGN import callback — superseded by a newer import"); // mobsf-ignore: android_logging
                    return;
                }
                if (webView != null) webView.evaluateJavascript(js, null);
            }
        });
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        // v1.2.3 round-48 (BUG-2): logic extracted to handleBackKeyPress()
        //   (shared with the API 33+ OnBackInvokedCallback — on API 33+ this
        //   onKeyDown branch no longer receives KEYCODE_BACK at all).
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (handleBackKeyPress()) {
                return true;
            }
            finish();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    // v1.2.1 round-10 (review-E P2): Add onPause/onResume to pause/resume the
    //   WebView's JS timers when the user backgrounds the activity. Previously
    //   the stats page's setInterval-based animations and any in-flight
    //   evaluateJavascript callbacks kept running in the background, draining
    //   battery and (on HyperOS 3) raising the app's background-CPU score,
    //   which could trigger more aggressive process freezing. MainActivity
    //   has had this pair since v1.0.8; StatsActivity now matches.
    @Override
    protected void onPause() {
        super.onPause();
        if (webView != null) {
            try { webView.onPause(); } catch (Throwable ignored) {}
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            try { webView.onResume(); } catch (Throwable ignored) {}
        }
    }

    // v1.2.4 round-180 (E01, 1.4.4): configChanges now includes fontScale, so the system
    // does not recreate the Activity; apply the new text zoom here and let the page reflow.
    @Override
    public void onConfigurationChanged(android.content.res.Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (newConfig.fontScale != _lastFontScale) {
            _lastFontScale = newConfig.fontScale;
            if (webView != null) {
                try {
                    webView.getSettings().setTextZoom(Math.round(100 * newConfig.fontScale));
                } catch (Throwable e) {
                    Log.w(TAG, "Failed to apply font scale on config change", e);
                }
            }
        }
        if (webView != null) {
            try {
                webView.evaluateJavascript(
                        "try{if(typeof render==='function')render();}catch(e){}", null);
            } catch (Throwable ignored) {}
        }
    }

    @Override
    protected void onDestroy() {
        // v1.2.4 round-96 (ROB-03): invalidate a slow in-flight PGN read
        //   BEFORE tearing down the WebView. bumping the generation makes
        //   evalJsForImport() drop the stale callback; clearing the token
        //   invalidates the stats.html mirror; interrupt() asks the worker to
        //   stop. Providers that ignore interrupts are NOT claimed to be
        //   force-cancellable — the generation + webView==null guards still
        //   prevent any dispatch into the destroyed page.
        _statsDestroyed = true;
        statsImportGeneration.incrementAndGet();
        statsImportToken = "";
        Thread inflight = _pgnReadThread;
        if (inflight != null && inflight.isAlive()) {
            inflight.interrupt();
        }
        _pgnReadThread = null;
        // v1.2.3 round-48 (BUG-2): unregister the API 33+ back callback so the
        //   dispatcher cannot invoke a destroyed Activity.
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU && _backInvokedCallback != null) {
            try {
                getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(_backInvokedCallback);
            } catch (Throwable e) {
                Log.w(TAG, "OnBackInvokedCallback unregister failed", e);
            }
            _backInvokedCallback = null;
        }
        // v1.0.8 PHASE 30: Full 6-step WebView teardown (matching MainActivity).
        //   Previously only webView.destroy() was called, which could leak JS
        //   callbacks, cause WindowLeaked exceptions, and leave a stale
        //   AndroidBridge interface pointing to the destroyed StatsActivity.
        // v1.2.4 round-94 (P1-19): idempotence guard for the teardown.
        if (_webViewTeardownDone) {
            Log.i(TAG, "Stats WebView teardown already done — skipping"); // mobsf-ignore: android_logging
            webView = null;
        } else if (webView != null) {
            _webViewTeardownDone = true;
            // v1.2.1: 与 MainActivity.onDestroy 保持一致 —— 先 stopLoading() 终止
            //   in-flight 加载，避免某些 OEM ROM（HyperOS 3 / MIUI）在 destroy()
            //   后仍派发 load 回调到已销毁的 native peer，触发 SIGSEGV。
            try { webView.stopLoading(); } catch (Throwable ignored) {}
            try {
                if (webView.getParent() instanceof android.view.ViewGroup) {
                    ((android.view.ViewGroup) webView.getParent()).removeView(webView);
                }
            } catch (Throwable ignored) {}
            try { webView.clearHistory(); } catch (Throwable ignored) {}
            try { webView.loadUrl("about:blank"); } catch (Throwable ignored) {}
            try { webView.removeJavascriptInterface("AndroidBridge"); } catch (Throwable ignored) {}
            try { webView.onPause(); } catch (Throwable ignored) {}
            try { webView.destroy(); } catch (Throwable ignored) {}
            webView = null;
        }
        // v1.2.3 round-44 (E4): 清掉未触发的 BACK 兜底 Runnable，避免持有
        //   Activity 引用到超时。
        if (backFallbackHandler != null) {
            backFallbackHandler.removeCallbacksAndMessages(null);
        }
        super.onDestroy();
    }
}
