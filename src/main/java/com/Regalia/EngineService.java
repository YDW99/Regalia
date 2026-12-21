package com.Regalia;

/*
 * Regalia - Engine Foreground Service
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
 *
 * Foreground service to keep the chess engine process alive on Android
 * 14/15 (especially Xiaomi HyperOS 3). Without this service, the OS
 * aggressively kills the engine subprocess when the app goes to
 * background, causing "engine not responding" errors and forced restarts.
 *
 * The service shows a persistent notification with engine process info
 * and holds a PARTIAL_WAKE_LOCK to prevent CPU suspension during analysis.
 * It auto-stops when the engine is shut down.
 *
 * The notification text is bilingual: it reads the app's language setting
 * from SharedPreferences and displays the appropriate language string.
 * v1.0.1: The notification shows ONLY three states — ready / analyzing / error.
 * Detailed depth/nps/score data is shown in the in-app eval bar instead.
 * The notification can be updated dynamically via updateNotification().
 */

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

public class EngineService extends Service {

    private static final String TAG = "EngineService";
    private static final int NOTIFICATION_ID = 1001;
    private static final String CHANNEL_ID = "regalia_engine_channel";
    // v1.0.2 FIX: Must match StockfishNative.PREFS_NAME ("RegaliaEngine"). The
    // previous code read from "Regalia_prefs" which is NEVER written to by any
    // code path — saveLangPref() writes to "RegaliaEngine". This mismatch caused
    // the foreground-service notification language to always fall back to the
    // system default, ignoring the user's in-app language preference.
    private static final String PREFS_NAME = "RegaliaEngine";

    // v1.2.3 round-51 (BG-2): static volatile — refreshWakeLock() is invoked
    //   from StockfishNative's engine executor thread (one re-arm per analyze-
    //   all batch step) while onCreate/onDestroy write it from the service
    //   main thread. volatile gives the cross-thread visibility the old
    //   instance field never needed (it was only touched on the service's
    //   own thread).
    private static volatile PowerManager.WakeLock wakeLock = null;
    // v1.0.8 PHASE 24 (bug fix): volatile — read from JS binder thread
    //   (updateNotification, start) and service main thread (onCreate/onDestroy).
    private static volatile boolean isRunning = false;
    /** v1.2.4 round-94 (P1-16): explicit "stop requested, onDestroy pending"
     *  state. isRunning is only cleared by the ASYNC onDestroy callback. */
    private static volatile boolean serviceStopping = false;
    /** v1.2.4 round-95 (C6): RETRY OBLIGATION. round-94 cleared this flag
     *  just to show a toast, so an already-ready engine never got its
     *  keep-alive back on foreground resume. */
    private static volatile boolean startPending = false;
    /** Separate from the retry obligation: whether the one-shot bilingual
     *  "deferred" notice is still due. */
    private static volatile boolean startDeferredNotified = false;
    // v1.2.4 round-85 (PR #64 review): the engine instance that most recently
    //   requested the service. MainActivity.onDestroy shut the engine down on a
    //   background thread (R77 ROB-04 anti-ANR fix), so an OLD instance's
    //   EngineService.stop() can now execute AFTER a NEW instance already
    //   started the service — an unconditional stopService would kill the new
    //   engine's foreground keep-alive. stop() now only stops when the caller
    //   is still the registered owner; a newer owner's service is left alone.
    //   volatile — start() runs on the engine executor thread and stop() on
    //   the regalia-engine-shutdown thread.
    private static volatile StockfishNative serviceOwner = null;
    // v1.2.4 round-85 review-2 (PR #64 Minor): ONE monitor guards the whole
    //   owner lifecycle — start()'s registration AND stop()'s check+clear+
    //   stopService() are mutually atomic. volatile alone only gave
    //   visibility: an old instance that had already passed the ownership
    //   check could still clear the owner and stop the app-global service
    //   after a newer instance registered (start()'s isRunning early-return
    //   would then leave the new engine running without its foreground
    //   keep-alive). Under the lock, either the new instance registers BEFORE
    //   the old instance's check (stop is skipped as superseded) or the old
    //   instance stops first and start() re-requests the service — the
    //   interleaving that killed the new instance's service is no longer
    //   reachable.
    private static final Object serviceOwnerLock = new Object();
    // v1.0.7 PHASE 19 (thread safety): lastStatusInfo is written from the JS
    // binder thread (via updateEngineNotification) and read from the service
    // main thread (in buildNotification/onCreate). Without volatile, stale
    // reads can cause the notification to display an old status.
    private static volatile String lastStatusInfo = "";
    // v1.2.4 round-155 (N43/N44): bumped by publishServiceRunning() on the service main looper.
    //   updateNotification() captures it on entry and delivers on that same looper, so a status
    //   update from a previous service incarnation cannot land on a restarted service's
    //   notification (after a restart the generation no longer matches and it returns false).
    private static volatile long serviceGeneration = 0L;
    // v1.2.4 round-184 (F-05): monotonic delivery sequence. updateNotification() reserves a
    //   ticket under serviceOwnerLock; deliverNotification() refuses stale tickets and only
    //   writes lastStatusInfo for the newest committed one. lastDeliveredSeq is guarded by
    //   serviceOwnerLock (notificationSequence is an AtomicLong so an increment never races).
    private static final java.util.concurrent.atomic.AtomicLong notificationSequence =
            new java.util.concurrent.atomic.AtomicLong(0L);
    private static long lastDeliveredSeq = 0L;

    /**
     * v1.0.1: Build the PendingIntent that opens MainActivity when the user taps
     * the persistent notification. We pre-build this once per service instance and
     * reuse it for every notification update (cheap to construct, but no point
     * re-doing it 1×/sec during engine progress updates).
     *
     * PendingIntent flags:
     *   - FLAG_IMMUTABLE (mandatory on Android 12+/API 31+)
     *   - FLAG_UPDATE_CURRENT: update extras if a new PendingIntent with the same
     *     requestCode is created — keeps the intent fresh.
     *   - On API 23+ we use FLAG_IMMUTABLE; on older devices FLAG_UPDATE_CURRENT only.
     */
    private static PendingIntent buildContentIntent(Context ctx) {
        // v1.2.4 round-108 (7.5): made static so BOTH callers share one copy — the
        //   instance path (onCreate -> buildNotification) and the static
        //   updateNotification (JS bridge). They used to be two byte-equivalent
        //   copies whose only difference was `this` vs `context`; and
        //   PendingIntent.getActivity's token depends on context.getPackageName()
        //   (identical for both), requestCode is 0 and FLAG_UPDATE_CURRENT updates
        //   the SAME PendingIntent — so the two were semantically one object built
        //   twice. Any future change to the notification-tap behaviour (e.g. adding
        //   FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS) had to be made in both places, and
        //   notification-tap behaviour is exactly the kind of thing that drifts.
        try {
            Intent intent = new Intent(ctx, MainActivity.class);
            intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            return PendingIntent.getActivity(ctx, 0, intent, flags);
        } catch (Throwable e) {
            Log.w(TAG, "buildContentIntent failed", e);
            return null;
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        // v1.2.1 round-10 (review-E P3): Moved `isRunning = true` to AFTER
        //   startForeground() succeeds. Previously it was set at the very top of
        //   onCreate, before createNotificationChannel() and startForeground().
        //   If startForeground() threw (e.g. ForegroundServiceTypeNotAllowed on
        //   Android 14+ when the FGS subtype property is missing — round-9 added
        //   it, but a future regression could re-trigger the crash), isRunning
        //   would be left `true` while the service is actually dead. Callers
        //   (EngineService.start, updateNotification) would then no-op or
        //   attempt to update a non-existent notification. Now isRunning only
        //   flips true once the service is genuinely in the foreground state.
        Log.i(TAG, "Engine service created");

        // Create notification channel (required Android 8+)
        createNotificationChannel();

        // Start as foreground service with a minimal notification
        Notification notification = buildNotification();

        // On Android 14+ (API 34+), startForeground() must include
        // the foreground service type parameter.
        // v1.2.3 round-49 (review-4 P3-5): wrap in try/catch — a throw here
        //   (OEM specialUse-FGS quirk, SecurityException, etc.) would otherwise
        //   escape onCreate as a hard crash AND leave the system-side
        //   "Service.startForeground() not called" superimposed crash. On
        //   failure: log, keep isRunning=false (callers stay honest), and
        //   stopSelf() so the service doesn't linger half-started.
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTIFICATION_ID, notification,
                        android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Throwable e) {
            // round-97 (ROB-03): a failed startForeground() still consumed the
            //   startForegroundService() call that created this service. The
            //   old catch only called stopSelf(): no retry obligation, no
            //   deferred notice, and the keep-alive silently disappeared.
            //   Register the SAME obligation that start()'s catch sets so
            //   MainActivity.onResume() -> retryStartIfPending() re-arms it.
            // round-98 C-03 (CodeRabbit): publish under the SAME lock that
            //   stop() uses to clear the obligation, and skip it when a stop
            //   already won. The static helper also closes Sonar #36 (S2696).
            publishDeferredStartFailure();
            Log.e(TAG, "startForeground failed in onCreate — stopping service", e);
            try { stopSelf(); } catch (Throwable ignored) {}
            return;
        }
        // round-99 (S2696): process-level state stays static but the WRITE
        //   is funnelled through publishServiceRunning() (see helper above).
        // v1.2.4 round-100 (T-18): re-check the owner lifecycle UNDER
        //   serviceOwnerLock BEFORE publishing "running" and BEFORE taking
        //   the wake lock. start() registers the owner and then requests the
        //   service; stop() may win that race in between (it clears
        //   serviceOwner, sets serviceStopping and calls stopService()). If
        //   stop() won, the service must NOT come up as a running foreground
        //   service with no owner — it would hold a wake lock and a
        //   notification for an engine that was already shut down. The lock
        //   makes the re-check atomic against stop()'s check+clear (the same
        //   boundary start() and stop() use).
        synchronized (serviceOwnerLock) {
            if (serviceStopping || serviceOwner == null) {
                Log.i(TAG, "Engine service create skipped — owner already stopped"); // mobsf-ignore: android_logging
                try { stopSelf(); } catch (Throwable ignored) {
                    // v1.2.4 round-103 (T-22): best-effort — the owner is already
                    //   gone, so a failure to stop the service here must not abort
                    //   the early return that keeps create() from re-publishing.
                }
                return;
            }
            // v1.2.4 round-184 (F-05): publish "running" and acquire the wake lock inside
            //   the SAME serviceOwnerLock section as the owner re-check, so stop() cannot
            //   interleave between them (lock order: serviceOwnerLock -> EngineService.class).
            publishServiceRunning(true);
            // Acquire partial wake lock to prevent CPU suspension during analysis.
        // v1.1.0 Phase 57+: Use a bounded timeout (30 min) as a safety net — if the
        // Service is silently killed by the OEM and onDestroy never runs, the wake
        // lock will still be released automatically.
        // v1.2.3 round-42 (42-4, P3-17, D4=A): comment corrected — the lock is
        //   acquired ONCE here in onCreate(); onStartCommand() does NOT
        //   re-acquire it, so after the 30-minute timeout lapses the CPU may
        //   suspend during very long background analysis sessions. The earlier
        //   wording ("longer sessions can re-acquire by re-entering the
        //   foreground state") described behavior that was never implemented.
        //   v1.2.3 round-51 (BG-2): re-acquisition on expiry IS now implemented
        //   for the analyze-all batch use case — see refreshWakeLock(). The
        //   D4=A rejection ("sessions beyond 30 min are not a target
        //   scenario") is superseded by the round-51 background-analysis
        //   requirement: a 100+ step batch at 5-15s/step legitimately exceeds
        //   30 minutes, and mid-batch CPU suspension silently stalls the
        //   analysis. StockfishNative re-arms the lock on every
        //   engineEvalDeep() dispatch and on engineEvalDeepBeginBatch().
        // v1.2.3 round-53 (S2696): the actual write moved into the static
        //   synchronized helper acquireEngineWakeLock() — instance methods
        //   (onCreate/onDestroy) no longer write the static wakeLock field,
        //   and all three accessors (acquire/refresh/release) now serialize
        //   on the class monitor, closing the refresh-vs-release race.
        // v1.2.4 round-184 (F-05): the call site moved into the serviceOwnerLock section above.
            acquireEngineWakeLock(this);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Log.i(TAG, "Engine service started");
        // v1.2.4 round-100 (T-18): the same owner check as onCreate(). When
        //   stop() already won (owner cleared / stopping flag set), the
        //   service must not linger as an ownerless foreground service —
        //   stop it instead.
        //   START_STICKY is still the return value on EVERY path: the restart
        //   contract is the established design and is NOT changed here.
        synchronized (serviceOwnerLock) {
            if (serviceStopping || serviceOwner == null) {
                Log.i(TAG, "Engine service start skipped — owner already stopped"); // mobsf-ignore: android_logging
                try { stopSelf(); } catch (Throwable ignored) {
                    // v1.2.4 round-103 (T-22): best-effort — the owner is already
                    //   gone, so a failure to stop the service here must not abort
                    //   the early return that keeps start() from re-publishing.
                }
                return START_STICKY;
            }
        }
        // START_STICKY: if the service is killed, restart it
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        // round-47 (S2696 kept): 同上 —— 进程级 Service 状态复位，有意写入 static 字段。
        // round-99 (S2696): single synchronized write, same helper as onCreate().
        // v1.2.4 round-134: publishServiceRunning() only takes the CLASS monitor, so it could land
        //   between updateNotification()'s state check and its lastStatusInfo write — a stopped
        //   service then still reported a delivered notification. Same lock as that block.
        synchronized (serviceOwnerLock) {
            publishServiceRunning(false);
        }

        // Release wake lock (round-53 (S2696): static synchronized helper).
        releaseEngineWakeLock();

        Log.i(TAG, "Engine service destroyed");
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null; // Not bindable
    }

    private boolean isEnglishMode() {
        // v1.2.4 round-108 (7.5): delegated to StockfishNative.isEnglishModeFor(),
        //   the single source of truth. This used to be a byte-equivalent copy
        //   reading the same prefs key — and the v1.0.2 FIX comment below records
        //   that it once read the WRONG prefs file, which is precisely the failure
        //   mode two copies invite. PREFS_NAME here is "RegaliaEngine", the same
        //   file StockfishNative.saveLangPref() writes.
        // v1.0.2 FIX: Read from PREFS_NAME ("RegaliaEngine") to match
        //   StockfishNative.saveLangPref(). Previously read from "Regalia_prefs"
        //   which is never written — caused the notification language to always
        //   fall back to system default, ignoring the user in-app choice.
        return StockfishNative.isEnglishModeFor(getSharedPreferences(PREFS_NAME, MODE_PRIVATE));
    }

    /** round-98 C-03 / Sonar #36: static helper so onCreate() no longer writes
     *  static fields from an instance method; serviceOwnerLock serialises this
     *  against stop()'s check+clear. */
    private static void publishDeferredStartFailure() {
        synchronized (serviceOwnerLock) {
            if (serviceStopping) return;
            startPending = true;
            startDeferredNotified = true;
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                String channelName = isEnglishMode() ? "Chess Engine" : "国际象棋引擎";
                String channelDesc = isEnglishMode()
                        ? "Chess engine analysis is running"
                        : "国际象棋引擎分析运行中";
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID,
                        channelName,
                        NotificationManager.IMPORTANCE_LOW // Low: no sound, no heads-up
                );
                channel.setDescription(channelDesc);
                channel.setShowBadge(false);
                NotificationManager nm = getSystemService(NotificationManager.class);
                if (nm != null) {
                    nm.createNotificationChannel(channel);
                }
            } catch (Throwable e) {
                Log.w(TAG, "Notification channel creation failed", e);
            }
        }
    }

    private Notification buildNotification() {
        boolean en = isEnglishMode();
        String title = "Regalia";
        String contentText;
        if (lastStatusInfo != null && !lastStatusInfo.isEmpty()) {
            contentText = lastStatusInfo;
        } else {
            contentText = en ? "Engine analysis running" : "引擎分析运行中";
        }

        PendingIntent contentIntent = buildContentIntent(this);
        // v1.0.5 Rev55: Use the shared notification-builder helper to avoid
        // duplicating the builder configuration between buildNotification()
        // and updateNotification(). Both methods construct identical
        // notifications (same title, content, icon, flags, channel) — only
        // the content text differs, which is passed as a parameter.
        return buildNotificationWithContent(this, title, contentText, contentIntent);
    }


    /** v1.2.4 round-94 (P1-15) / round-95 (C6): consumed by StockfishNative
     *  after start() to decide whether to show the deferred notice. Does NOT
     *  clear the retry obligation — that is owned by retryStartIfPending().
     *
     *  v1.2.4 round-100 (T-03): the read+clear now happens INSIDE
     *  serviceOwnerLock. Every WRITER of startDeferredNotified already holds
     *  that monitor (start() :511-512, stop() :550-551, retryStartIfPending()
     *  and publishDeferredStartFailure()), so reading and clearing it outside
     *  the lock was a lost-update / stale-notice race.
     *  v1.2.4 round-100 (T-22): renamed from consumeStartPending() — it
     *  consumes the deferred NOTICE flag, never the startPending obligation.
     *  Both the old and the new name are kept so an out-of-tree caller still
     *  compiles; the old one is @Deprecated and delegates.
     *
     *  round-167 (K65): the no-arg entry is gone — it could only pass a null owner and thereby
     *  bypass the ownership check, swallowing a notice that belongs to the registered engine.
     *  A null instance is now refused like any other non-owner. */
    public static boolean consumeDeferredNotice(StockfishNative instance) {
        synchronized (serviceOwnerLock) {
            if (instance == null || serviceOwner != instance) {
                return false;
            }
            boolean notify = startDeferredNotified;
            startDeferredNotified = false;
            return notify;
        }
    }

    // v1.2.4 round-103 (T-21): the consumeStartPending() alias is DELETED. Its
    //   only caller (StockfishNative) already migrated to consumeDeferredNotice(),
    //   and this is an app, not a library — there is no out-of-tree caller. The
    //   alias was dead code that also carried an incomplete @Deprecated
    //   (no since / forRemoval).

    /** v1.2.4 round-95 (C6 / CodeRabbit Major): actually RETRY the deferred
     *  foreground-service start when the app returns to the foreground.
     *  MainActivity.onResume() only re-initialises engines that are NOT ready,
     *  so an already-ready engine had no retry path at all. Safe to call
     *  repeatedly; a fresh refusal re-arms the obligation.
     *
     *  round-99 (CodeRabbit C6): the CHECK, the CLEAR and the SUBMIT now all
     *  happen inside serviceOwnerLock -- the very same monitor stop() uses to
     *  clear serviceOwner / serviceStopping / startPending and call
     *  stopService(). Previously a stop() landing between the check at the old
     *  line 338 and the submit at the old line 350 could be followed by a
     *  revived foreground service with no owner and a stale notification.
     *  Under the lock, stop() either wins first (retry returns immediately) or
     *  runs after and stops the service the retry just started. */
    public static void retryStartIfPending(Context context) {
        synchronized (serviceOwnerLock) {
            if (!startPending) return;
            if (isRunning && !serviceStopping) {
                startPending = false;
                // round-98 C-04 (CodeRabbit): do not let an old deferred notice
                //   surface on a LATER successful start.
                startDeferredNotified = false;
                return;
            }
            // An explicit stop() that already won must not be undone by a
            // deferred retry belonging to the PREVIOUS engine instance.
            if (serviceStopping) {
                startPending = false;
                startDeferredNotified = false;
                return;
            }
            startPending = false;
            // v1.2.4 round-100 (T-03): a successful retry must also drop the
            //   one-shot notice owed by the PREVIOUS failure, otherwise the next
            //   consumeDeferredNotice() surfaces a stale "deferred" toast on a
            //   start that actually succeeded.
            startDeferredNotified = false;
        }
        // v1.2.4 round-179 (B-03 / M-12 / #9): the Binder IPC is moved OUT of
        //   serviceOwnerLock, matching start() (round-152 R44) — a startService
        //   call blocking in system_server must not stall stop()/onDestroy.
        //   The reservation above keeps the retry exactly-once; the post-IPC
        //   re-check undoes the start if stop() won the race in between, and any
        //   failure re-arms the obligation through publishDeferredStartFailure()
        //   (which itself skips when a stop already won).
        try {
            Intent intent = new Intent(context, EngineService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
            Log.i(TAG, "Deferred FGS start retried on foreground resume");
            synchronized (serviceOwnerLock) {
                if (serviceStopping && serviceOwner == null) {
                    try {
                        context.stopService(new Intent(context, EngineService.class));
                        Log.i(TAG, "Deferred FGS start undone — stop won during the retry request");
                    } catch (Exception stopError) {
                        Log.w(TAG, "Failed to undo deferred engine service start", stopError);
                    }
                }
            }
        } catch (Throwable e) {
            // round-109 (CodeRabbit PR#68 #4): start() (:597-602) and onCreate() (:197)
            //   register the retry obligation for ANY Throwable (round-100 T-17 made
            //   BOTH branches do it). This deferred-retry path re-armed only for
            //   ForegroundServiceStartNotAllowedException, so an OEM
            //   IllegalStateException / RuntimeException here silently dropped the
            //   keep-alive: :428 had already cleared startPending, so onResume()
            //   never asked again. Keep the classification logs; register the
            //   obligation unconditionally. publishDeferredStartFailure() re-enters
            //   serviceOwnerLock (reentrant) and skips when a stop() already won.
            if (e.getClass().getName().contains("ForegroundServiceStartNotAllowedException")) {
                Log.w(TAG, "Deferred FGS start still not allowed — retaining retry", e); // mobsf-ignore: android_logging
            } else {
                Log.w(TAG, "Deferred FGS retry failed", e);
            }
            publishDeferredStartFailure();
        }
    }

    /** round-99 / Sonar S2696: instance lifecycle methods must not write
     *  process-level static state directly. Keep the fields static (cross-
     *  component readers rely on them) but funnel every write through this
     *  helper, matching acquireEngineWakeLock()'s style.
     *  v1.2.4 round-184 (F-05): now guarded by serviceOwnerLock (the same monitor as
     *  updateNotification/deliverNotification) instead of the class monitor. Lock order:
     *  serviceOwnerLock -> EngineService.class (onCreate holds serviceOwnerLock and calls
     *  the static synchronized acquireEngineWakeLock); no path takes the class monitor first. */
    private static void publishServiceRunning(boolean running) {
        synchronized (serviceOwnerLock) {
            serviceGeneration++;
            isRunning = running;
            if (!running) lastStatusInfo = "";
            // A new generation starts with no delivered ticket of its own.
            lastDeliveredSeq = 0L;
        }
    }

    /**
     * v1.2.3 round-51 (BG-2): re-arm the partial wake lock (30-minute timeout).
     *   Called by StockfishNative on every engineEvalDeep() dispatch (once per
     *   analyze-all batch step, 5-15s apart) and on engineEvalDeepBeginBatch(),
     *   so the lock can never lapse while a background analyze-all batch is
     *   actually progressing — the v1.1.0 Phase 57 30-minute safety net no
     *   longer aborts long batches mid-flight.
     *   Semantics (AOSP PowerManager): acquire(timeout) on a held lock RESETS
     *   the timeout (no extra reference is held); acquiring an already-expired
     *   lock is a plain acquire. Thread-safe — called from the engine executor
     *   thread. No-op when the service/wake lock does not exist.
     *   round-53 (S2696): synchronized — serializes with acquireEngineWakeLock/
     *   releaseEngineWakeLock so a re-arm can never interleave with the
     *   onDestroy release (a re-arm on a just-released lock would throw).
     */
    public static synchronized void refreshWakeLock() {
        PowerManager.WakeLock wl = wakeLock;
        if (wl == null) return;
        try {
            wl.acquire(30L * 60L * 1000L);
        } catch (Throwable e) {
            Log.w(TAG, "Wake lock re-arm failed", e);
        }
    }

    /**
     * v1.2.3 round-53 (S2696): static synchronized acquire helper — onCreate()
     *   delegates here so instance methods no longer write the static wakeLock
     *   field. Behaves exactly like the pre-round-53 inline block: create the
     *   PARTIAL_WAKE_LOCK, publish it, then acquire with the 30-minute timeout.
     *   The publish-then-acquire order matches the old code (a concurrent
     *   refreshWakeLock() may re-arm the lock between the two statements —
     *   harmless: a second acquire(timeout) on a held lock just resets the
     *   timeout). catch (Exception) per S1181: PowerManager only raises
     *   RuntimeExceptions here; Errors must propagate.
     */
    private static synchronized void acquireEngineWakeLock(Context ctx) {
        try {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                PowerManager.WakeLock wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Regalia:engine-analysis");
                // v1.2.3 round-54 (PR56 CR#10): non-reference-counted — every
                //   engineEvalDeep* call re-arms via refreshWakeLock(); with
                //   the default reference counting each timed acquire would
                //   pile on a reference + its own timeout releaser, so a single
                //   release() in onDestroy could not drop the lock (CPU held
                //   awake until the last timeout fired). With refcounting off,
                //   re-acquire just resets the timeout and one release() frees
                //   the lock regardless of how many refreshWakeLock() calls ran.
                //   NOTE: set BEFORE publishing to the static field — a racing
                //   refreshWakeLock() must never see a reference-counted lock.
                wl.setReferenceCounted(false);
                wakeLock = wl;
                wl.acquire(30L * 60L * 1000L); // 30 minutes
                Log.i(TAG, "Partial wake lock acquired (30min timeout)");
            }
        } catch (Exception e) {
            Log.w(TAG, "Wake lock acquire failed", e);
        }
    }

    /**
     * v1.2.3 round-53 (S2696): static synchronized release helper — onDestroy()
     *   delegates here. Identical semantics to the pre-round-53 inline block:
     *   null the field first (so a late refreshWakeLock() no-ops), then release
     *   if held. catch (Exception) per S1181.
     */
    private static synchronized void releaseEngineWakeLock() {
        PowerManager.WakeLock wl = wakeLock;
        wakeLock = null;
        if (wl != null && wl.isHeld()) {
            try {
                wl.release();
                Log.i(TAG, "Partial wake lock released");
            } catch (Exception e) {
                Log.w(TAG, "Wake lock release failed", e);
            }
        }
    }

    /**
     * Start the engine foreground service from the given context.
     * Safe to call multiple times — no-op if already running.
     */
    public static void start(Context context, StockfishNative owner) {
        // v1.2.4 round-85 (PR #64 review): the newest engine instance always
        //   takes ownership — even when isRunning short-circuits the start
        //   request, so a stop() from an older instance right after this is
        //   correctly skipped.
        // v1.2.4 round-85 review-2 (PR #64 Minor): the registration joins the
        //   same synchronized boundary as stop()'s check+clear+stopService —
        //   see serviceOwnerLock above for the closed race.
        // v1.2.4 round-94 (P1-16): the ownership registration, the liveness
        //   check and the start request now share ONE lock. The old code read
        //   isRunning OUTSIDE the lock while stop() cleared ownership INSIDE
        //   it; a start() landing between stopService() and the async
        //   onDestroy() early-returned on a stale isRunning and the service
        //   was then gone for good.
        synchronized (serviceOwnerLock) {
            serviceOwner = owner;
            if (isRunning && !serviceStopping) return;
            serviceStopping = false;
            // v1.2.4 round-152 (R44): the Binder IPC (startForegroundService)
            //   is moved OUT of serviceOwnerLock so it cannot block the Service
            //   main thread when system_server is under pressure.
            startPending = false;
            startDeferredNotified = false;
        }
        try {
            Intent intent = new Intent(context, EngineService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
            Log.i(TAG, "Engine service start requested");
            // round-159 (N60): stop() can win between the reservation above and this out-of-lock
            //   IPC; undo the start we just issued instead of leaving an ownerless service.
            synchronized (serviceOwnerLock) {
                if (serviceStopping && serviceOwner == null) {
                    try {
                        context.stopService(new Intent(context, EngineService.class));
                        Log.i(TAG, "Engine service start undone — stop won during the start request");
                    } catch (Exception stopError) {
                        Log.w(TAG, "Failed to undo engine service start", stopError);
                    }
                }
            }
        } catch (Throwable e) {
            // v1.2.4 round-94 (P1-15): Android 12+ (API 31) throws
            //   ForegroundServiceStartNotAllowedException when a
            //   backgrounded app calls startForegroundService(). The old
            //   generic catch(Throwable) merely logged it, so the engine
            //   silently lost exactly the keep-alive that justifies it.
            //   Compare by class name to stay loadable on minSdk 23.
            // v1.2.4 round-100 (T-17): BOTH branches now register the retry
            //   obligation through publishDeferredStartFailure(), exactly as
            //   onCreate() does for ANY Throwable. Previously only
            //   ForegroundServiceStartNotAllowedException armed it, so an OEM
            //   IllegalStateException / RuntimeException silently dropped the
            //   engine keep-alive with no retry and no user notice.
            if (e.getClass().getName().contains("ForegroundServiceStartNotAllowedException")) {
                Log.w(TAG, "FGS start not allowed while backgrounded — deferring to next resume"); // mobsf-ignore: android_logging
            } else {
                Log.w(TAG, "Failed to start engine service", e);
            }
            // v1.2.4 round-154 (C07): a SUPERSEDED start's failure must not arm the retry notice for
            //   the instance that now owns the service — check the owner under the same lock.
            synchronized (serviceOwnerLock) {
                if (serviceOwner == owner) publishDeferredStartFailure();
            }
        }
    }

    /**
     * Stop the engine foreground service.
     *
     * v1.2.4 round-85 (PR #64 review): ownership-guarded — the service is
     *   app-global (stopService acts on the whole process's service), so an
     *   OLD engine instance shutting down asynchronously after a NEWER
     *   instance already started the service must NOT stop it (the new
     *   engine would keep running without its foreground keep-alive and be
     *   killed in the background). Only the registered owner's stop goes
     *   through; a superseded owner's stop is logged and skipped.
     */
    public static void stop(Context context, StockfishNative owner) {
        // v1.2.4 round-85 review-2 (PR #64 Minor): owner check, owner clear and
        //   stopService() share ONE synchronized boundary with start()'s
        //   registration (see serviceOwnerLock) — the check can no longer pass
        //   just before a newer instance registers.
        synchronized (serviceOwnerLock) {
            if (owner != null && serviceOwner != null && owner != serviceOwner) {
                Log.i(TAG, "Engine service stop skipped — service is now owned by a newer engine instance"); // mobsf-ignore: android_logging
                return;
            }
            serviceOwner = null;
            // v1.2.4 round-94 (P1-16): mark the stop INSIDE the same lock
            //   so a concurrent start() does not short-circuit on stale
            //   isRunning (which onDestroy clears only asynchronously).
            serviceStopping = true;
            // round-97 (ROB-03): an explicit stop must also drop any stale
            //   retry obligation, otherwise a newer engine's onResume could
            //   revive a foreground service the user just stopped.
            startPending = false;
            startDeferredNotified = false;
            try {
                Intent intent = new Intent(context, EngineService.class);
                context.stopService(intent);
                Log.i(TAG, "Engine service stop requested");
            } catch (Throwable e) {
                Log.w(TAG, "Failed to stop engine service", e);
            }
        }
    }

    /**
     * Update the foreground service notification with engine process info.
     * This is called from JS to show real-time engine status in the
     * persistent notification, improving perceived responsiveness and
     * preventing the OS from killing the service (since the notification
     * is actively updated, the OS knows it's still in use).
     *
     * @param context Android context
     * @param info    Status string (v1.0.1: one of "ready" / "analyzing" / "error: ...")
     */
    public static boolean updateNotification(Context context, String info) {
        // v1.2.4 round-122 (R122-08): 返回是否真的投递成功（服务未运行 / 通知管理器缺失 / 抛异常均为 false）
        if (info == null) return false;
        final long genAtCall;
        final long mySeq;
        // v1.2.4 round-156 (N37/N38): snapshot isRunning and the service generation together
        //   BEFORE preparing the notification — reading the generation after the prep could
        //   capture a service B that started while service A's call was still building.
        // v1.2.4 round-184 (F-05): reserve a monotonic delivery ticket in the same section.
        synchronized (serviceOwnerLock) {
            if (!isRunning) return false;
            genAtCall = serviceGeneration;
            mySeq = notificationSequence.incrementAndGet();
        }
        try {
            // v1.2.3 round-13 (P3): corrected misleading comment — NotificationManager.notify
            //   works with any Context; the channel is looked up by CHANNEL_ID string,
            //   not by Context identity. The caller-supplied context (typically an Activity
            //   from the JS bridge) is fine here.
            android.app.NotificationManager nm =
                    (android.app.NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return false;
            // v1.2.4 round-124 (B4-09): notify() does NOT throw when the user denied
            //   POST_NOTIFICATIONS — returning true would make the JS side commit
            //   its dedup cache, so a later grant would never re-publish until the
            //   status text changes. areNotificationsEnabled() is API 24+.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && !nm.areNotificationsEnabled()) return false;
            // v1.2.4 round-147: API 23 has no areNotificationsEnabled(); the AppOps check is a
            //   HIDDEN API, so it is reached by reflection -- a direct reference does not
            //   compile against the public SDK stub (R139i/R139k both failed that way). Any
            //   failure counts as "enabled": the check may suppress a notification we would
            //   otherwise deliver, never block a working one.
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N && !notificationsEnabledApi23(context)) return false;
            // v1.2.4 round-125: areNotificationsEnabled() is APP-wide — a user who silenced
            //   this channel alone still reports enabled, and notify() would drop silently.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                final android.app.NotificationChannel channel = nm.getNotificationChannel(CHANNEL_ID);
                if (channel == null
                        || channel.getImportance() == android.app.NotificationManager.IMPORTANCE_NONE) {
                    return false;
                }
            }

            String title = "Regalia";

            // v1.0.5 Rev55: Build PendingIntent to open MainActivity on tap.
            // v1.2.4 round-108 (7.5): the inline copy is replaced by the shared
            //   static builder. The old inline block swallowed its own failure as
            //   "fallback: no content intent"; the shared builder logs and returns
            //   null, which buildNotificationWithContent already accepts.
            PendingIntent contentIntent = buildContentIntent(context);

            // v1.0.5 Rev55: Use the shared helper (was duplicated inline here).
            Notification notification = buildNotificationWithContent(context, title, info, contentIntent);
            // v1.2.4 round-158 (N62): deliver on the caller's (bridge) thread. The old
            //   main-looper post + 2s latch wait could only time out on WebView builds that
            //   block the main thread for the duration of a synchronous JS bridge call.
            //   deliverNotification() keeps the generation check and the post-notify re-check /
            //   cancel, so its true/false result is the real delivery outcome; the Binder IPC
            //   still stays outside serviceOwnerLock (round-152 R44), and a Throwable from it is
            //   converted to false by the outer catch below (round-156 N39/N40).
            return deliverNotification(nm, notification, info, genAtCall, mySeq);
        } catch (Throwable e) {
            Log.w(TAG, "Failed to update notification", e);
            return false;
        }
    }

    /** v1.2.4 round-155 (N43/N44): generation-scoped delivery; v1.2.4 round-158 (N62): called
     *  directly from updateNotification() on the caller's thread (no main-looper hop), so the
     *  post-notify re-check and late cancel below cover a teardown/restart racing the IPC. */
    private static boolean deliverNotification(android.app.NotificationManager nm,
                                               Notification notification, String info, long genAtCall, long mySeq) {
        // v1.2.4 round-126: the commit shares stop()/onDestroy()'s monitor — a service that
        //   stopped meanwhile must neither be notified nor report success.
        // v1.2.4 round-184 (F-05): a ticket older than the last committed one is dropped
        //   before the IPC (pre-check), and the post-notify re-check only commits when this
        //   ticket is still the newest so lastStatusInfo never goes backwards.
        synchronized (serviceOwnerLock) {
            if (!isRunning || serviceStopping || genAtCall != serviceGeneration) return false;
            if (mySeq < lastDeliveredSeq) return false;
        }
        // v1.2.4 round-152 (R44): the Binder IPC stays OUT of serviceOwnerLock so it cannot block
        //   the Service main thread; the generation matches below supply the atomicity.
        nm.notify(NOTIFICATION_ID, notification);
        synchronized (serviceOwnerLock) {
            if (isRunning && !serviceStopping && genAtCall == serviceGeneration
                    && mySeq >= lastDeliveredSeq) {
                lastDeliveredSeq = mySeq;
                lastStatusInfo = info;
                return true;
            }
        }
        // v1.2.4 round-154 (N78/N79): the service stopped while the notification was being posted —
        //   revoke it, otherwise the late update leaves a phantom "analysis running" notification.
        //   Only our own stale post may be cancelled: a restarted service's onCreate() cannot have
        //   run on this looper yet, and if it had, the generation would no longer match.
        // v1.2.4 round-184 (F-05): a ticket superseded by a newer committed delivery must not
        //   cancel that newer notification either.
        if (genAtCall == serviceGeneration) {
            if (mySeq < lastDeliveredSeq) return false;
            // v1.2.4 round-157: Exception, not Throwable (PMD) — an Error here means the process is failing anyway.
            try { nm.cancel(NOTIFICATION_ID); } catch (Exception ignored) {}
        }
        return false;
    }

    /**
     * v1.0.5 Rev55: Shared notification builder — used by both buildNotification()
     * (instance method, called from onCreate) and updateNotification() (static
     * method, called from JS bridge with a possibly-different context).
     *
     * Builds a notification with the standard Regalia engine-service configuration:
     *   - Title: "Regalia"
     *   - Content: passed in (one of "ready" / "analyzing" / "error: ...")
     *   - Small icon: app launcher icon
     *   - Ongoing (non-dismissable while service runs)
     *   - No timestamp, no re-alert, local-only, service category, low priority
     *   - FLAG_NO_CLEAR (defense-in-depth on top of setOngoing)
     *
     * @param context    Context for the Notification.Builder
     * @param title      Notification title
     * @param contentText Notification content text
     * @param contentIntent PendingIntent fired on tap (may be null)
     * @return configured Notification
     */
    private static Notification buildNotificationWithContent(Context context, String title,
                                                              String contentText,
                                                              PendingIntent contentIntent) {
        Notification notification;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder builder = new Notification.Builder(context, CHANNEL_ID)
                    .setContentTitle(title)
                    .setContentText(contentText)
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setOngoing(true)              // non-dismissable while service runs
                    .setShowWhen(false)            // cleaner look — no timestamp
                    .setOnlyAlertOnce(true)        // don't re-sound on every update
                    .setLocalOnly(true)            // don't mirror to other devices
                    .setCategory(Notification.CATEGORY_SERVICE)
                    .setPriority(Notification.PRIORITY_LOW);
            if (contentIntent != null) builder.setContentIntent(contentIntent);
            notification = builder.build();
        } else {
            // Pre-Android 8: use deprecated constructor (no channel)
            Notification.Builder builder = new Notification.Builder(context)
                    .setContentTitle(title)
                    .setContentText(contentText)
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setOngoing(true)
                    .setPriority(Notification.PRIORITY_LOW);
            if (contentIntent != null) builder.setContentIntent(contentIntent);
            notification = builder.build();
        }
        // FLAG_NO_CLEAR: prevent the notification from being cleared by "Clear all"
        // (in addition to setOngoing which prevents swipe-dismiss on most Android versions).
        // Note: Android 14+ may still allow user dismissal of foreground service
        // notifications, but the foreground service itself stays alive. Re-posting
        // via updateNotification() restores the notification.
        notification.flags |= Notification.FLAG_NO_CLEAR;
        return notification;
    }

    /** v1.2.4 round-147: the API 23 notification-enabled check. AppOpsManager's
     *  OP_POST_NOTIFICATION and checkOpNoThrow(int,int,String) are @hide, so they are reached
     *  by reflection. Returns true whenever the answer cannot be established, so a missing
     *  field / method / service can never block a notification. */
    private static boolean notificationsEnabledApi23(Context context) {
        try {
            Object appOps = context.getSystemService(Context.APP_OPS_SERVICE);
            if (appOps == null) return true;
            Class<?> appOpsClass = Class.forName("android.app.AppOpsManager");
            int op = appOpsClass.getField("OP_POST_NOTIFICATION").getInt(null);
            Object mode = appOpsClass.getMethod("checkOpNoThrow", int.class, int.class, String.class)
                    .invoke(appOps, op, android.os.Process.myUid(), context.getPackageName());
            return !(mode instanceof Integer) || (Integer) mode == 0; // MODE_ALLOWED
        } catch (Throwable t) {
            Log.w(TAG, "API 23 notification check unavailable: " + t); // mobsf-ignore: android_logging
            return true;
        }
    }
}
