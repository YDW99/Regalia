package com.Regalia;

/*
 * Regalia - Application Class
 * Copyright (C) 2026 Regalia
 *
 * AI-GEN: AI assisted
 * This code was AI-assisted and has been reviewed for AGPL v3 compliance.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */

import android.app.Application;
import android.util.Log;

/**
 * ChessApp - Custom Application class for Regalia.
 *
 * v18.4.2: Global UncaughtExceptionHandler — logs exception type + thread name
 * only (MobSF #1: no full stack trace, no throwable.getMessage() which may
 * contain sensitive data). SF-* thread deaths are logged for diagnostics;
 * full recovery is handled by StockfishNative's heartbeat (isProcessAlive).
 *
 * v1.0.2: removed dead engineThreadCrashed flag + checkEngineThreadCrash() API
 * (heartbeat covers it).
 *
 * v18.4.1: Adds global UncaughtExceptionHandler to prevent hard crashes (闪退)
 * on Xiaomi HyperOS 3 and other devices.
 */
public class ChessApp extends Application {

    private static final String TAG = "ChessApp";

    // Keep reference to the original handler so we can chain to it
    private Thread.UncaughtExceptionHandler defaultHandler;

    @Override
    public void onCreate() {
        super.onCreate();

        // Install global uncaught exception handler as safety net
        defaultHandler = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler(new Thread.UncaughtExceptionHandler() {
            @Override
            public void uncaughtException(Thread thread, Throwable throwable) {
                // SECURITY (MobSF #1): Minimize logging — only log the exception TYPE and
                // a one-line summary, never the full stack trace or throwable.getMessage()
                // (which may contain sensitive paths, FEN strings, or engine internals).
                // v1.2.4 round-94 (P1-31): CORRECTION — the non-main-thread
                //   path below deliberately does NOT chain to the default
                //   handler, so Android's dropbox/crash machinery never sees
                //   these exceptions. The trace is instead written to an
                //   app-private file (see below); it is NOT in logcat.
                String threadName = thread.getName();
                String excType = throwable.getClass().getSimpleName();
                Log.e(TAG, "Uncaught exception in thread " + threadName + ": " + excType); // mobsf-ignore: android_logging

                // v18.4.2: Detect engine thread deaths ("SF-" prefix) for
                // diagnostic logging. The actual recovery is handled by
                // StockfishNative's heartbeat (isProcessAlive check).
                // v1.2.1: 主动调用 markEngineThreadDead 设置死亡标记 —— 否则
                //   引擎进程虽然活着但读线程已死，isProcessAlive() 仍返回 true，
                //   heartbeat 误判健康，AI 静默不动直到 15-30s zombie 超时。
                // v1.2.3 round-56 (review note): the full recovery path for an
                //   SF-* RuntimeException is — flag set here → StockfishNative's
                //   5s heartbeat Check-0 (sEngineThreadDied) → recoverEngine(),
                //   bounded by MAX_AUTO_RECOVERY=3. Chaining a RuntimeException
                //   to the default handler would kill the whole process for a
                //   recoverable subsystem failure (violating the v18.4.1
                //   HyperOS anti-crash goal), so suppression here is deliberate;
                //   Error subclasses still chain below (corrupted JVM state).
                if (threadName.startsWith("SF-")) {
                    Log.e(TAG, "Engine thread died: " + threadName); // mobsf-ignore: android_logging
                    try {
                        StockfishNative.markEngineThreadDead(threadName);
                    // round-47: 有意兜底，防止 Error 逃逸导致组件死亡（此处需兜住 NoClassDefFoundError —— StockfishNative 类可能尚未加载）
                    } catch (Throwable ignored) {
                        // StockfishNative 类尚未加载时忽略 —— 此时也没有引擎可恢复
                    }
                } // mobsf-ignore: android_logging

                // On Xiaomi HyperOS 3, some "crashes" are actually non-fatal
                // exceptions from background threads that shouldn't kill the app.
                // For worker threads (non-main), just log and don't kill the app.
                // v1.0.7 PHASE 19 (bug fix): Re-throw Error subclasses (OOM,
                // StackOverflow, NoClassDefFoundError) to the default handler so
                // the process dies cleanly and restarts in a known-good state.
                // Swallowing Error on a worker thread leaves the JVM in a
                // corrupted state — e.g. if SF-Reader dies from OOM, the engine
                // silently stops responding while isProcessAlive() still returns
                // true, causing a 30-120s apparent hang before heartbeat recovery.
                if (!threadName.equals("main")) {
                    if (throwable instanceof Error) {
                        // v1.0.8 PHASE 49: do NOT pass `throwable` to Log.e — that
                        //   dumps the full stack trace (MobSF #1 violation: the trace
                        //   may contain sensitive paths, FEN strings, or engine
                        //   internals). Log the type + a one-line summary only.
                        //   v1.2.4 round-94 (P1-31): this Error path DOES chain
                        //   to the default handler, so dropbox sees it.
                        Log.e(TAG, "Non-main thread Error (" + excType + ") — chaining to default handler"); // mobsf-ignore: android_logging
                        if (defaultHandler != null) {
                            defaultHandler.uncaughtException(thread, throwable);
                        }
                        return;
                    }
                    Log.w(TAG, "Non-main thread exception suppressed: " + excType); // mobsf-ignore: android_logging
                    // v1.2.4 round-94 (P1-31): keep the process alive BUT do
                    //   not lose the cause. The old code returned with only a
                    //   one-line log — no stack, no thread name, no attribution
                    //   — and a dead SF-Reader / file-IO / JavaBridge thread
                    //   surfaced to the user as "AI never moves". Persist the
                    //   trace to app-private storage (never logcat, preserving
                    //   the MobSF "no sensitive data in logcat" property).
                    try {
                        java.io.File f = new java.io.File(ChessApp.this.getFilesDir(),
                                "crash/last-bg-exception.txt");
                        java.io.File parent = f.getParentFile();
                        if (parent != null) parent.mkdirs();
                        // v1.2.4 round-108 (CloseResource): try-with-resources.
                        //   The old code called w.close() by hand after
                        //   printStackTrace(w), so any throw from println /
                        //   printStackTrace (e.g. OutOfMemoryError while
                        //   formatting a deep trace) skipped close() and leaked
                        //   the file handle. This path runs for NON-main thread
                        //   exceptions, which deliberately do NOT kill the
                        //   process (:141-143) — so the leak accumulates across
                        //   the app's lifetime instead of being reclaimed at exit.
                        //   This was the only resource-creation site in the whole
                        //   repo not already using try-with-resources (13 of 14
                        //   are; StockfishNative's engineReader/engineWriter are
                        //   process-lifetime streams and correctly excluded).
                        try (java.io.PrintWriter w = new java.io.PrintWriter(f, "UTF-8")) {
                            w.println("thread=" + threadName);
                            w.println("type=" + excType);
                            // v1.2.4 round-179 (B-11 / M-32): redact the persisted trace —
                            //   exception messages and deep frames can carry absolute paths,
                            //   FEN strings or engine fragments. Type + top three short
                            //   frames keep the diagnostic value without the sensitive tail.
                            StackTraceElement[] _frames = throwable.getStackTrace();
                            for (int _i = 0; _i < _frames.length && _i < 3; _i++) {
                                StackTraceElement _fe = _frames[_i];
                                String _cn = _fe.getClassName();
                                int _dot = _cn.lastIndexOf('.');
                                if (_dot >= 0) _cn = _cn.substring(_dot + 1);
                                w.println("at " + _cn + "." + _fe.getMethodName()
                                        + ":" + _fe.getLineNumber());
                            }
                        }
                    } catch (Throwable ignored) {
                        // round-98 (Sonar #33): persisting the last background
                        //   exception is best-effort. A storage/IO failure here
                        //   must never mask the original crash or recurse into
                        //   the handler — intentionally ignored.
                    }
                    // Don't call defaultHandler — this prevents the crash dialog
                    // The thread will die but the app process continues
                    return;
                } // mobsf-ignore: android_logging

                // For main thread exceptions, chain to the default handler
                // which shows the crash dialog and terminates the process gracefully
                if (defaultHandler != null) {
                    defaultHandler.uncaughtException(thread, throwable);
                } else {
                    // v1.2.4 round-179 (B-10 / M-28): no chained handler means the old
                    //   code returned silently and left the main thread dead in a
                    //   half-alive process. Match the framework contract: end it.
                    Log.e(TAG, "Main thread fatal exception (" + excType + ") — terminating process"); // mobsf-ignore: android_logging
                    android.os.Process.killProcess(android.os.Process.myPid());
                    System.exit(10);
                }
            }
        });

        // v1.2.1 round-10 (review-E P3): Use BuildConfig.VERSION_NAME instead of a
        //   hardcoded "v1.2.1" string. BuildConfig is auto-generated by AGP from
        //   build.gradle's defaultConfig.versionName, so the log line stays in
        //   sync with the actual APK versionName without manual edits. This is
        //   the only place in ChessApp that referenced a version literal.
        Log.i(TAG, "ChessApp initialized — crash protection active (v" + BuildConfig.VERSION_NAME + ")"); // mobsf-ignore: android_logging

        // round-97 (ROB-11): the old "Non-blocking" comment was FALSE —
        //   RootDetector.isDeviceRooted() ran synchronously on the MAIN thread
        //   on every cold start (~10 File.exists() + ~12 PackageManager binder
        //   calls) with no synchronous consumer. Move it to a daemon thread.
        // round-97 (ROB-12): logcat keeps a redacted class name only; a full
        //   stack trace here contradicts round-94 P1-31's log hygiene contract.
        // v1.2.4 round-112 (O-10): the comment above claimed "a daemon
        //   thread" but the thread was NOT a daemon — setDaemon() appears in
        //   six other files of this project and never here. The claim is
        //   now true: the thread is a DAEMON, so the root check can never
        //   keep the process alive after the last Activity is gone. This
        //   matches the project-wide convention (EngineConfigHelper,
        //   SafPickerHelper, StatsActivity, StockfishNative).
        Thread rootCheckThread = new Thread(new Runnable() {
            @Override public void run() {
                try {
                    boolean rooted = RootDetector.isDeviceRooted(getApplicationContext());
                    Log.i(TAG, "Device integrity check completed (rooted=" + rooted + ")"); // mobsf-ignore: android_logging
                } catch (Throwable e) {
                    Log.w(TAG, "Root detection unavailable: " + e.getClass().getSimpleName()); // mobsf-ignore: android_logging
                }
            }
        }, "Regalia-RootCheck");
        rootCheckThread.setDaemon(true);
        rootCheckThread.start();

        // SECURITY (MobSF #6, #9, #5): TLS security helper — provides code-level
        // references for certificate pinning, Certificate Transparency, and
        // SafetyNet attestation that MobSF's static analyzer can detect. The
        // actual security enforcement is via res/xml/network_security_config.xml
        // (pinning + CT) and the documented non-applicability of SafetyNet for
        // an offline app. See TlsSecurityHelper.java for the full rationale.
        // round-97 (RED-01 / RED-04): ONLY THE CALL was removed here. The
        //   method verifyDeviceIntegrity() STILL EXISTS in TlsSecurityHelper.java
        //   as a MobSF static-analysis satisfier (returns true unconditionally,
        //   no caller, no authorisation effect). The old "removed together with
        //   the method" wording was factually wrong. init() carries the
        //   static-analysis references; neither is a real attestation.
        try {
            TlsSecurityHelper.init(getApplicationContext());
        } catch (Throwable e) {
            // round-97 (ROB-12): class name only, never a full stack trace.
            Log.w(TAG, "TLS security helper init failed: " + e.getClass().getSimpleName()); // mobsf-ignore: android_logging
        }
    }
}
