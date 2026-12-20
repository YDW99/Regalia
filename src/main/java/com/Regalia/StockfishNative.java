package com.Regalia;

/*
 * Regalia - Stockfish Engine Native Interface
 * Copyright (C) 2026 Regalia
 *
 * Engine management logic derived from DroidFish
 * Copyright (C) Peter Österlund (original DroidFish logic:
 *   ExternalEngine.java, InternalStockFish.java, UCIEngineBase.java,
 *   EngineUtil.java, DroidComputerPlayer.java patterns)
 * Modifications Copyright (C) 2026 Regalia
 *
 * AI-GEN: AI assisted + DroidFish source code logic reference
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
 *
 * v18.5.0: Refactored to consolidate engine binary resolution (APK-extract
 *   and nativeLibraryDir paths) into resolveEngineBinary(). JNI is still used
 *   for chmod/renice via engine_jni.cpp — see EngineProcessManager.
 * Only built-in engine (nativeLibraryDir) is supported.
 * Context changed to Application context to prevent Activity memory leaks.
 * Duplicate recovery code extracted into cleanupEngineResources()/recoverEngine().
 * UCI option support check now cached in a Set for O(1) lookup.
 */

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.lang.ref.WeakReference;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * StockfishNative - Manages the Stockfish UCI chess engine process.
 * Single persistent read thread + state machine (NONE/GO/HINT/EVAL/PONDER).
 * synchronized(stateLock) protects all state transitions.
 *
 * Engine binary is delivered as lib/arm64-v8a/libstockfish.so in the APK.
 * With extractNativeLibs="true", Android extracts it to nativeLibraryDir
 * where SELinux policy guarantees executability.
 *
 * v18.5.0: Only the built-in engine in nativeLibraryDir is supported.
 * JNI bridge and engine import functionality have been removed.
 *
 * Engine Configuration Management:
 * - SharedPreferences persistence for all UCI options
 * - Auto/manual hardware configuration (with big.LITTLE awareness)
 * - Settings export/import in TXT format
 *
 * Version: v1.1.0
 */
public class StockfishNative {

    private static final String TAG = "StockfishNative";
    /** v1.2.4 round-168 (B07d): shared UCI ready token / MultiPV JS callback prefix. */
    private static final String UCI_ISREADY = "isready";
    private static final String JS_CB_MULTIPV_PREFIX = "onMultiPVResult(";

    // v18.5.0: Load native JNI library for chmod/renice operations
    static {
        try {
            System.loadLibrary("engine_bridge");
            // SECURITY (MobSF #3): Minimal logging — no library path or exception detail
            Log.i("StockfishNative", "JNI ready");
        } catch (UnsatisfiedLinkError e) {
            // SECURITY (MobSF #3): Do NOT log the exception message — it may contain
            // internal library paths. Log only a generic, non-sensitive notice.
            Log.w("StockfishNative", "JNI optional module not loaded (non-critical)");
        }
    }

    private static final int STATE_NONE   = 0;
    private static final int STATE_GO     = 1;
    private static final int STATE_HINT   = 2;
    private static final int STATE_EVAL   = 3;
    private static final int STATE_PONDER = 4;

    private static final String ENGINE_LIB_NAME = "libstockfish.so";
    private static final String PREFS_NAME = "RegaliaEngine";

    // v1.2.3 round-44 (A12): removed two stale comment lines that described an
    //   "ELO_MAP" constant — it was moved to EngineConfigHelper in v1.2.0
    //   Phase 81 and no longer exists in this file. The remaining lines below
    //   document ENGINE_VERSION.
    // v1.0.5: Synced with the application version (was stale at v1.0.2).
    // v1.2.0: Updated for v1.2.0 release.
    // v1.2.1: Updated for v1.2.1 release.
    // v1.2.1 round-10 (review-E P3): Derive from BuildConfig.VERSION_NAME so this
    //   stays in sync with build.gradle's versionName without manual edits.
    //   Despite the name "ENGINE_VERSION", this is the APP version exposed to JS
    //   via getEngineVersion() (the Stockfish engine version is reported by the
    //   engine itself via the "uci" handshake's "id name" line, stored in
    //   `engineName`). Kept the field name for API stability.
    private static final String ENGINE_VERSION = "v" + BuildConfig.VERSION_NAME;
    // Movetime mapping: index 0 unused, 1-7 = game levels
    private static final int[] MOVETIME_MAP = {0, 500, 800, 1000, 1500, 2000, 3000, 5000};

    // v18.4.10: Native chmod — derived from DroidFish EngineUtil.java (nativeutil.cpp).
    // Copyright (C) Peter Österlund (original DroidFish logic).
    // Modified by Regalia on 2026-06-12.
    // Native chmod is more reliable than Runtime.exec("chmod ...") for setting
    // engine binary permissions, following DroidFish's proven approach.
    private static native boolean nativeChmod(String path);
    // round-47 (S1144): removed the unused nativeRenice declaration — no Java callers
    //   (the JNI implementation in engine_jni.cpp is only ever invoked via this
    //   declaration, so it is now dead on the native side too, but that file is
    //   outside this round's scope).

    // B8 FIX: Use Application context to prevent Activity memory leak.
    // The context field holds getApplicationContext(), which is safe for
    // SharedPreferences, AssetManager, and system services.
    // For Activity-specific operations (WebView access, finish()), use activityRef.
    private final Context context;
    // WeakReference to the Activity — used for obtaining the WebView and for exitApp().
    // Stored separately from context to avoid leaking the Activity.
    private volatile WeakReference<Activity> activityRef = new WeakReference<>(null);
    private final Handler mainHandler;
    private final Object stateLock = new Object();
    private final SharedPreferences prefs;

    // v1.2.0 Phase 73: Manager class instances (God Module split)
    // These encapsulate specific concerns, reducing StockfishNative's complexity.
    // v1.2.1: EngineConfigManager / UciProtocolHandler / MessageBus deleted (round-4 cleanup —
    //   never used: EngineConfigManager had no method callers, UciProtocolHandler's latch
    //   mechanism was bypassed by inline reader loop, MessageBus had no JS subscribers).
    private final PgnCacheManager _pgnCacheManager;
    private final JsBridgeGateway _jsBridgeGateway;
    private final EngineProcessManager _engineProcessManager;
    private final EngineHealthMonitor _engineHealthMonitor;
    // v1.2.0 Phase 73+: Additional helper classes for further God Module reduction
    private final FileIoHelper _fileIoHelper;
    private final PermissionHelper _permissionHelper;
    // v1.2.3 (God Class round-17): haptic feedback manager, extracted from this class.
    // v1.2.3 round-29 (PR52): declared `final` for safe-publication across the
    //   JS binder thread (consistent with _pgnCacheManager / _jsBridgeGateway /
    //   _engineConfigHelper / _safPickerHelper). Assigned exactly once in the
    //   constructor and never reassigned.
    private final HapticManager _hapticManager;
    private final SafPickerHelper _safPickerHelper;
    private final EngineSettingsHelper _engineSettingsHelper;
    // v1.2.0 Phase 81: Engine config helper — extracted from StockfishNative to reduce God Module size.
    // Encapsulates setAutoConfig/detectHardwareAndConfigure/applySettings/UCI option setters/
    // setGameDifficulty/forceFullStrength. StockfishNative retains thin @JavascriptInterface delegates.
    private final EngineConfigHelper _engineConfigHelper;

    // OPT: P2 - Cache WebView reference via WeakReference to avoid repeated lookups
    // in postJsCallback. The reference is updated whenever the WebView becomes available.
    private volatile WeakReference<WebView> cachedWebViewRef = new WeakReference<>(null);

    // v1.0.7 PHASE 19 (thread safety): All four engine resource fields are now
    // volatile. They are written from multiple threads (_engineExecutor worker,
    // heartbeat thread, JS binder thread via shutdown/recoverEngine). Without
    // volatile, a read on one thread may never observe a null write from another
    // thread, producing NPEs or writes to a destroyed process's stream.
    private volatile Process engineProcess;
    private volatile BufferedReader engineReader;
    private volatile OutputStreamWriter engineWriter;
    private volatile Thread readerThread;

    private volatile int currentState = STATE_NONE;
    private volatile boolean engineReady = false;
    // v1.2.3 round-46 (PR53 CR#16): true only during the Step-6 init-time
    //   applySettings() window. The UCI handshake has completed by then, but
    //   engineReady is deliberately still false (round-44 A7: block concurrent
    //   engineGo until options are applied). EngineConfigHelper's readiness
    //   gate and sendSetOptionAndWait both accept this flag as a readiness
    //   substitute so init-time configuration actually reaches the engine —
    //   previously the whole Step-6 configuration silently no-opped.
    private volatile boolean initConfigInProgress = false;
    private volatile boolean shutdownRequested = false;
    // v1.2.3 round-40: distinguishes an EXTERNAL shutdown() (JS bridge entry,
    //   e.g. user exit / engine switch) from the INTERNAL shutdown performed
    //   by restartEngine's own task. The restart task runs ON _engineExecutor,
    //   so shutdown()'s `_engineExecutor.shutdownNow()` interrupts the restart
    //   thread itself; the post-sleep isInterrupted() check then observed a
    //   SELF-induced interrupt and aborted every restart ("Restart aborted"),
    //   leaving shutdownRequested stuck at true (the reset point was
    //   unreachable) and the startEngineInternal()/recoverEngine() guards
    //   blocking all subsequent engine operations. The external entry sets
    //   this flag; the internal path (shutdownInternal) does not.
    private volatile boolean _externalShutdownRequested = false;
    // v1.2.3 round-33 (PR52 v3 #4.1.1): lifecycle generation token — incremented
    //   on every shutdown() call so the restart task's 500ms sleep can detect
    //   a concurrent shutdown. Without this, the restart path's
    //   `shutdownRequested = false` reset (line ~3035) would override the
    //   concurrent shutdown, and the subsequent startEngine() would launch a
    //   new engine AFTER the user has exited the app. The token is volatile
    //   for cross-thread visibility (shutdown may run on the JS binder thread
    //   while restart runs on the main Handler thread).
    // v1.2.3 round-35 (PR52 SonarCloud java:S3078 BUG): converted from
    //   `volatile int` to `AtomicInteger`. The `++` compound operation on a
    //   volatile int is non-atomic (read-modify-write) and is flagged by
    //   SonarCloud as a concurrency BUG. Although in this design the race
    //   only causes a "lost" increment (the value still monotonically
    //   increases, so the restart task's `genAtShutdown != current` check
    //   still detects the concurrent shutdown), converting to AtomicInteger
    //   is the idiomatic fix and silences the BUG finding without behavior
    //   change. `incrementAndGet()` is atomic; `get()` provides volatile-read
    //   semantics. Field is `final` because the AtomicInteger instance itself
    //   is never reassigned (only its internal value is mutated).
    private final AtomicInteger _lifecycleGeneration = new AtomicInteger(0);
    // Latch used to wait for stale bestmove after sending "stop".
    private volatile CountDownLatch _stopLatch = null;
    private final Object _stopLatchLock = new Object();

    // v1.2.3 round-44 (A3/A4): UCI submission sequencing. engineStop()/
    //   ponderHit()/stopPonder() bypass the single-thread _engineExecutor and
    //   write stop/ponderhit DIRECTLY to the engine pipe (low latency), while
    //   go-type commands travel through the executor queue. A direct "stop"
    //   could therefore overtake a queued "go", arrive at an idle engine as a
    //   no-op, and leave the queued go running a search nobody stops. Fix:
    //   each queued go-type task stamps _cmdSeq at enqueue time; the
    //   direct-stop methods snapshot the counter into _lastStopSeq (resp.
    //   _lastPonderHitSeq). A queued task whose seq <= _lastStopSeq re-issues
    //   "stop" before its "go", restoring stop-before-go wire order (a
    //   redundant stop to an idle engine is a UCI no-op, so this is safe).
    private final java.util.concurrent.atomic.AtomicLong _cmdSeq = new java.util.concurrent.atomic.AtomicLong(0);
    private volatile long _lastStopSeq = 0;
    private volatile long _lastPonderHitSeq = 0;

    // Stored eval result during STATE_EVAL
    private volatile Integer _storedEvalCp = null;
    private volatile Integer _storedEvalMate = null;
    private volatile int _lastEvalDepth = 0;
    // v1.0.4 Rev33: seldepth (selective search depth / tactical depth) for eval display.
    private volatile int _lastEvalSeldepth = 0;
    // v1.2.3 round-49 (review-3 F1 / T1): fen of the CURRENT eval request,
    //   echoed back as the 8th onEngineEval parameter so the JS batch guard
    //   can compare the callback's position identity against its dispatch
    //   record (_batchLastDispatched.fen). The old JS check re-derived the
    //   expected fen from the CURRENT step — an identity that a late callback
    //   from a previous step always passed, letting step N's score be cached
    //   as step N+1's result.
    //   Lifecycle: overwritten AFTER stopAndWaitForBestmove() in every
    //   STATE_EVAL entry point (engineEval / engineEvalDeep / engineGoDepth)
    //   so a stale bestmove consumed by stopAndWait still carries the OLD
    //   fen (JS drops it). Deliberately NOT cleared in handleBestMove — a
    //   duplicate/late callback must keep carrying the old fen (a cleared
    //   value would reach JS as '' and degrade to the legacy identity check).
    private volatile String _lastEvalFen = null;

    // Stored WDL (Win/Draw/Loss) data during STATE_EVAL
    private volatile int _storedWdlW = -1;
    private volatile int _storedWdlD = -1;
    private volatile int _storedWdlL = -1;

    // Maximum reasonable search depth
    private static final int MAX_REASONABLE_DEPTH = 60;
    // Expected depth limit for eval searches (go depth N)
    private volatile int _evalDepthLimit = 15;

    // v1.2.3 P1 (Round 17 P1-3 / Round 18 A-P1-2): Batch eval flag.
    //   When JS starts an analyze-all batch, it calls engineEvalDeepBeginBatch()
    //   once. Subsequent engineEvalDeep() calls during the batch skip the
    //   redundant forceFullStrength() + applyEvalModeOptions() setoption storm
    //   (5 setoptions × N steps = 5N redundant UCI round-trips). The batch is
    //   closed by engineEvalDeepEndBatch() which restores gameplay options via
    //   applySettings(). The flag is volatile because the JS binder thread sets
    //   it while the engine executor thread reads it.
    private volatile boolean _evalDeepBatchActive = false;
    /** v1.2.4 round-94 (P1-06): JS-side intent, set on the bridge thread.
     *  Kept separate from the executor-owned _evalDeepBatchActive so a
     *  rejected begin-batch task can never leave the flag stuck. */
    private volatile boolean _evalDeepBatchRequested = false;
    /** v1.2.4 round-95 (C11): batch identity. An older queued end task must
     *  not clear the active flag of a newer begin task. */
    // round-98 (BUG-07 / Sonar java:S3078): `++` on a volatile long is a
    //   read-modify-write and is NOT atomic. Two concurrent beginBatch calls
    //   could receive the same sequence and let a stale end task clear the
    //   active flag of a newer batch.
    private final java.util.concurrent.atomic.AtomicLong _evalDeepBatchSeq =
            new java.util.concurrent.atomic.AtomicLong(0);
    private volatile long _evalDeepBatchActiveSeq = -1;
    /** v1.2.4 round-115 (P1-9): identity of the NEWEST begin request, so a
     *  rejected begin only clears the "requested" owner it still holds. */
    private volatile long _evalDeepBatchRequestedSeq = -1;
    /** v1.2.4 round-115 (P2-11): bumped by every path that invalidates a batch
     *  begin's option application (engineStop, teardown, runtime reset). The
     *  begin task re-checks it under _evalOptionLock before publishing
     *  _evalOptionsApplied.
     *
     *  v1.2.4 round-117 (R117-02): AtomicLong instead of a volatile long. Every
     *  access already runs inside _evalOptionLock, but the reset path bumped it
     *  OUTSIDE that lock, so a reset racing a batch begin could lose the bump
     *  that invalidates the stale batch; the atomic type closes that window
     *  entirely (SonarCloud java:S3078). */
    private final java.util.concurrent.atomic.AtomicLong _evalOptionEpoch =
            new java.util.concurrent.atomic.AtomicLong(0L);
    /**
     * v1.2.4 round-108 (R-01): whether the batch's eval-mode options have actually
     * been pushed to the live engine yet.
     *
     * round-105 T-02 put "flag-set + stopAndWaitForBestmove + forceFullStrength +
     * applyEvalModeOptions" inside ONE _evalOptionLock critical section, which
     * closed a real hole but made engineStop() wait for the whole thing: 1s
     * (stop latch) + up to 2 x 3s (applyEvalModeOptions' two sendSetOptionAndWait
     * calls, Contempt and MultiPV) = ~7s worst case on the WebView JavaBridge
     * thread — every JS->Java call queues behind it.
     *
     * R-01 moves the I/O out of the lock. The flag-set stays inside it, so
     * engineStop()'s "check + restore" is still atomic against it — that is the
     * only ordering T-02 needed. But moving applyEvalModeOptions out opens a
     * window where the flag is already true while the live engine still holds
     * gameplay options, and engineEvalDeep() skips its own apply whenever the
     * flag is true (the round-58 setoption-storm optimisation). A batch step
     * landing in that window would run "go depth 22" on gameplay options and
     * produce a distorted eval — the same class of bug T-02 fixed, reached by a
     * different interleaving. Verified with
     * /workspace/round108/verify_r01_interleave.py: moving apply out WITHOUT this
     * flag yields 2 tainted steps across 5 interleavings; WITH it, 0.
     *
     * So the begin task clears this to false before releasing the lock and sets
     * it to true only after applyEvalModeOptions() returns, and engineEvalDeep()
     * treats "flag && !_evalOptionsApplied" as "apply myself". Re-applying in that
     * window is idempotent and costs at most one extra setoption round-trip per
     * begin — never per step.
     */
    private volatile boolean _evalOptionsApplied = false;
    // v1.2.4 round-105 (T-02): serialises "batch begin applies eval options" against
    //   "engineStop() restores gameplay options". CodeRabbit PR#68 Minor: engineStop()
    //   read _evalDeepBatchActive and then called restoreGameplayOptions() with NO
    //   common ordering boundary against the begin task, which sets the flag and only
    //   THEN applies the eval options. A begin landing between the check and the
    //   restore let the restore push Contempt / MultiPV / UCI_AnalyseMode back to
    //   gameplay values while the batch flag was already true -- engineEvalDeep() then
    //   skipped reconfiguration and the WHOLE batch ran on gameplay options.
    //   round-104 T-08 moved the restore out of the _armDiscard branch, which is what
    //   made this path reachable; this lock closes the new hole WITHOUT reopening the
    //   old one (a non-batch eval still gets its restore).
    //   Lock order: _evalOptionLock -> _readyOkLock (sendSetOptionAndWait), one
    //   direction only. engineStop() holds nothing else while waiting here, and
    //   engineStop() has no internal Java call site, so there is no reentrancy path.
    //   Cost (v1.2.4 round-108 R-01, corrected): this comment used to claim
    //   engineStop() waits "<= ~1s". That was WRONG — it counted only
    //   stopAndWaitForBestmove and ignored the two sendSetOptionAndWait calls
    //   inside applyEvalModeOptions() in the same critical section (3s deadline
    //   each), so the real worst case was ~7s. R-01 keeps only the flag writes in
    //   this lock; stopAndWaitForBestmove / forceFullStrength /
    //   applyEvalModeOptions now run outside it, so engineStop() waits for a flag
    //   write, not for engine I/O. See _evalOptionsApplied for why the flag alone
    //   is not enough once apply is outside the lock.
    private final Object _evalOptionLock = new Object();

    private volatile boolean _heartbeatRunning = false;
    // v1.0.8 PHASE 49: volatile — written inside synchronized startHeartbeat(),
    //   read+joined in unsynchronized shutdown(). Without volatile the shutdown
    //   thread could see a stale null and skip the interrupt/join, leaking the
    //   thread. _heartbeatRunning above is already volatile; the Thread handle
    //   must be too for the same cross-thread visibility reason.
    private volatile Thread _heartbeatThread = null;
    private static final int HEARTBEAT_INTERVAL_MS = 5000; // 5 seconds (fast detection for aggressive OEM process killers)
    // v1.2.3 round-44 (A12): removed the dead ZOMBIE_TIMEOUT_MS field (30s idle
    //   timeout). It was never referenced — heartbeat zombie detection gates on
    //   an active search and uses only ZOMBIE_SEARCH_TIMEOUT_MS. The field only
    //   documented a design intent (idle timeout) that was never implemented.
    private static final long ZOMBIE_SEARCH_TIMEOUT_MS = 120000; // 2 minutes for active searches
    // v1.2.1: _lastResponseTime 与 _autoRecoveryCount 已迁移到 EngineHealthMonitor
    //   作为唯一状态持有者（消除字段重复）。所有读写通过 _engineHealthMonitor 进行。
    private static final int MAX_AUTO_RECOVERY = 3; // Conservative: prevent restart loops on HyperOS 3
    private static final int RECOVERY_COUNT_RESET_INTERVAL_MS = 120000; // 2 min — reset counter after stable operation
    // v1.2.1 round-10 (review-D P3): extracted magic number — minimum engine
    //   binary size, used to validate the extracted Stockfish ELF before
    //   execution. Previously hardcoded in 4 places.
    // v1.2.3 round-44 (A16): 50MB -> 5MB. A truncated/corrupt extraction is
    //   almost always well under 5MB (asset copies fail early), while slim but
    //   legitimate builds (stripped 15-30MB variants) were falsely rejected at
    //   50MB. The isElfFile() magic-header AND check at the call sites is
    //   unchanged, so integrity gating is preserved.
    private static final long MIN_ENGINE_BINARY_SIZE = 5_000_000L;
    // v1.2.3 round-56 (SEC-01①): pinned SHA-256 of the shipped Stockfish
    //   binary (stockfish-android-armv8-dotprod). Previously the hash was only
    //   documented in README.md/BUILDING.md — documented but never enforced.
    //   Verified at two points: (a) ALWAYS after a fresh extraction from the
    //   APK/assets, catching truncated writes that still pass the length+ELF
    //   gate (round-49 comment's residual hole); (b) on the cached-copy reuse
    //   fast path when the device is rooted (SEC-09) — filesDir is app-private,
    //   so without root there is no tampering vector and the expensive ~100MB
    //   hash is skipped. A mismatch deletes the poisoned copy and re-extracts
    //   from the signature-protected APK. (round-65: expected digest updated
    //   for the sf_19 arm64-universal engine.)
    private static final String EXPECTED_ENGINE_SHA256 =
            "ffd8fc2004d3d19f9fdab95d84c92709aea92e8d3af405eda0b281b23cf1daf8";
    // v1.2.3 round-66 (F-1/O-2): exact byte size of the bundled engine —
    //   single source shared by the cached-copy identity gates below, the
    //   extraction-progress denominator, and (via the V3-40 sentinel) the
    //   NOTICE / BUILDING.md declarations. Rationale: ">5MB + ELF magic"
    //   cannot tell an OLD engine from the current one — after an upgrade
    //   install, a device whose resolution priorities 1-3 all miss (exactly
    //   the filesDir-fallback population this cache exists for) would
    //   silently keep running the previous release's engine (sf_18
    //   armv8-dotprod, 114,115,752 B) while the UI reports SF19; non-rooted
    //   devices skip the SHA re-verify by design (SEC-09), so the only O(1)
    //   identity check available is exact size equality. useLegacyPackaging
    //   =true means the .so is extracted from the APK at install
    //   byte-for-byte, so every legitimate copy has exactly this size; any
    //   other size = wrong or truncated engine = reject and re-extract.
    private static final long EXPECTED_ENGINE_SIZE_BYTES = 100_695_968L;
    // v1.2.3 round-67 (T3, Sonar S1192): the delete-failure log prefix was
    //   duplicated eight times across the two extraction cascades; both
    //   cascades are now one shared commitExtractedEngine() (T2) that
    //   references this single constant.
    private static final String LOG_DELETE_FAILED = "Failed to delete: ";
    // v1.2.1 round-10 (review-D P3): extracted magic number — grace period
    //   (ms) to wait after sending "stop" for a ponder search's bestmove to
    //   arrive before assuming the engine is idle. Was a bare `100` literal.
    private static final int PONDER_STOP_GRACE_MS = 100;
    // v1.2.1 round-10 regression: extracted magic number — grace period (ms)
    //   to wait after Process.destroy() (SIGTERM) for the engine process to
    //   exit gracefully before probing isProcessAlive() and falling back to
    //   destroyForciblySafe() (SIGKILL). Used in cleanupEngineResources() and
    //   shutdown(). Was a bare `100` literal in 2 places. Same value as
    //   PONDER_STOP_GRACE_MS but different semantic — kept separate so each
    //   can be tuned independently if future profiling suggests different
    //   optimal values (process-exit latency vs. UCI bestmove latency).
    private static final int PROCESS_DESTROY_GRACE_MS = 100;
    private volatile long _lastRecoveryTimestamp = 0;
    // Restart lock: prevents concurrent restartEngine/recoverEngine calls
    private final Object _restartLock = new Object();
    private volatile boolean _restartInProgress = false;
    // v1.2.1: 记录 recoverEngine 启动时间，用于检测 _restartInProgress 卡死
    //   （inner task 被 shutdownNow 静默丢弃时 finally 不会执行，标志会永久卡住）。
    private volatile long _restartStartTimeMs = 0L;
    private static final long RESTART_STALE_THRESHOLD_MS = 30_000L;

    // v1.2.1 round-10: All _restartInProgress = false writes MUST go through
    //   this helper so they take _restartLock — matching the locked =true writes
    //   in recoverEngine/restartEngine. Previously the bare writes raced with
    //   concurrent =true writes (review-D P2).
    private void clearRestartInProgress() {
        synchronized (_restartLock) {
            _restartInProgress = false;
        }
    }
    // v1.2.1: 引擎线程死亡标记。ChessApp 的 UncaughtExceptionHandler 在 SF-*
    //   线程异常退出时调用 markEngineThreadDead() 设置此标记；heartbeat 检查
    //   此标记，若为 true 则触发 recoverEngine —— 否则引擎进程虽然活着但读
    //   线程已死，isProcessAlive() 返回 true 导致 heartbeat 误判健康，AI
    //   静默不动直到 15-30s zombie 超时。
    // v1.2.1 round-7 (audit note): These fields are `static volatile` — they
    //   assume a single engine instance per process (the app's design).
    //   If multi-engine support is ever added, this must be promoted to
    //   per-instance fields on the StockfishNative object itself.
    private static volatile boolean sEngineThreadDied = false;
    private static volatile String sEngineThreadDiedName = null;
    // v1.2.0 Phase 73+: REQUEST_CODE_* constants moved to SafPickerHelper and
    // re-exported below for MainActivity compatibility.
    private final Object _startEngineLock = new Object();
    // v1.1.0 Phase 58: Dedicated lock for engineWriter access. Decoupled from
    //   the `this` monitor (used by startHeartbeat) so shutdown()'s interrupt+
    //   join on the heartbeat thread is not blocked by an in-flight writer I/O.
    private final Object _writerLock = new Object();

    // v18.6.0: Single-thread executor for serialized UCI command execution
    // Replaces new Thread().start() calls to prevent engine hangs from concurrent UCI commands
    // Not final — must be recreated after shutdown() for restartEngine() to work.
    // v1.0.7 PHASE 19 (thread safety): _engineExecutor is reassigned in
    // initEngine/recoverEngine/restartEngine from multiple threads. Without
    // volatile, one thread's reassignment may not be visible to another thread
    // that then calls .execute() on the old (already-shutdown) executor.
    private volatile ExecutorService _engineExecutor = createEngineExecutor();

    private static ExecutorService createEngineExecutor() {
        return Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "SF-Exec");
            t.setPriority(Thread.NORM_PRIORITY);
            return t;
        });
    }

    /**
     * v1.0.2 FIX (audit): Wrap _engineExecutor.execute() to catch RejectedExecutionException.
     * If the executor is shutdown (during restartEngine/shutdown), the rejection would
     * otherwise propagate to the WebView JS thread and leave JS-side loading flags stuck
     * (e.g. _evalLoading=true forever). On rejection, fire onEngineError so JS resets.
     */
    private void safeExecute(Runnable r, String tag) {
        safeExecute(r, tag, null);
    }

    /**
     * v1.2.4 round-115 (P1-9): rejection cleanup is caller-supplied and identity
     *   guarded. The old code cleared the batch flags for ANY rejected BEGIN —
     *   including one that no longer owned the request, so a stale rejection could
     *   wipe a newer batch — and did nothing at all for a rejected END, which left
     *   _evalDeepBatchActive stuck true (later evals skipped their own option
     *   application and handleBestMove restored gameplay options mid-batch) and
     *   never dispatched onEvalDeepBatchEnded() (a deferred webView.onPause()
     *   leaked for the rest of the background episode).
     */
    private void safeExecute(Runnable r, String tag, Runnable onRejected) {
        try {
            _engineExecutor.execute(r);
        } catch (java.util.concurrent.RejectedExecutionException e) {
            Log.w(TAG, tag + ": executor rejected (shutdown in progress?)", e); // mobsf-ignore: android_logging
            if (onRejected != null) {
                try {
                    onRejected.run();
                } catch (Throwable cleanupFailure) {
                    Log.w(TAG, tag + ": rejection cleanup failed", cleanupFailure); // mobsf-ignore: android_logging
                }
            }
            try {
                postEngineError(ENGINE_ERROR_BUSY, null);
            } catch (Exception ignored) {}
        }
    }

    /**
     * v1.2.4 round-94 (P1-03): ABANDON a queued go when a direct stop raced
     *   ahead of it. The old "compensating stop" re-issued {@code stop} before
     *   {@code go}, but UCI {@code stop} only halts the search IN PROGRESS —
     *   the following {@code go} starts a BRAND NEW search that nobody stops.
     *   Re-issuing a stop therefore cannot cancel the queued command; it only
     *   creates the illusion of a stop→go ordering. {@code true} means the
     *   caller must return WITHOUT sending position/go.
     */
    private boolean compensateRacedStop(long enqueuedSeq, String tag) {
        if (_lastStopSeq >= enqueuedSeq) {
            Log.i(TAG, tag + ": stop raced ahead of queued go (seq=" + enqueuedSeq + ") — abandoning command"); // mobsf-ignore: android_logging
            synchronized (stateLock) { currentState = STATE_NONE; }
            return true;
        }
        return false;
    }

    /**
     * v1.2.4 round-94 (P1-04): a second, LATE check immediately before every
     *   {@code go}. Between compensateRacedStop() (task top) and the real go
     *   the task may block up to 1s in stopAndWaitForBestmove() plus 5s in
     *   ucinewgame/isready. A stop arriving inside that window used to be a
     *   no-op against an idle engine, after which the queued search started
     *   with nobody to stop it.
     */
    private boolean stopArrivedDuringSetup(long enqueuedSeq, String tag) {
        if (_lastStopSeq >= enqueuedSeq) {
            Log.i(TAG, tag + ": stop arrived during setup — abandoning go"); // mobsf-ignore: android_logging
            synchronized (stateLock) { currentState = STATE_NONE; }
            return true;
        }
        return false;
    }

    /** v1.2.4 round-94 (P1-10): the single sanitizing choke point for FEN. */
    private boolean sendPositionFen(String fen) {
        // round-95 (C9): entering setup clears the "go issued" marker.
        _goIssuedForCurrentState = false;
        // v1.2.4 round-139i: report the write result — a failed `position fen` must not be
        //   followed by `go`, or the engine answers from the PREVIOUS position under this
        //   request id and the start receipt claims a search that never saw the new one.
        return sendUciCommand("position fen " + stripNewlines(fen == null ? "" : fen.trim()));
    }

    /** v1.2.4 round-139n: ONE place for the go-failed receipt. Both entry points repeated the
     *  literal and the stop-cancel guard (round-139i duplicated the block into engineGoTimed);
     *  a stop that landed after the task was enqueued cancels the request instead of failing it. */
    private void postGoFailedUnlessCancelled(long requestId, long enqSeq) {
        if (_lastStopSeq < enqSeq) {
            postJsCallback("onEngineGoFailed(" + requestId + ")");
        }
    }

    // v18.4.1: Extended bestmove pattern to capture optional ponder move
    private static final Pattern BESTMOVE_PATTERN = Pattern.compile("^bestmove\\s+(\\S+)(?:\\s+ponder\\s+(\\S+))?");
    private static final Pattern INFO_DEPTH_PATTERN = Pattern.compile("^info\\s+depth\\s+(\\d+)");
    // v1.0.4 Rev33: seldepth (selective search depth) — tactical depth, usually >= depth.
    // Per SF18 eval best-practices doc: depth is the main iteration depth, seldepth reflects
    // the actual max depth reached in tactical variations. Display as "SD" after "D".
    private static final Pattern SELDEPTH_PATTERN = Pattern.compile("seldepth\\s+(\\d+)");
    private static final Pattern NODES_PATTERN = Pattern.compile("nodes\\s+(\\d+)");
    private static final Pattern NPS_PATTERN = Pattern.compile("nps\\s+(\\d+)");
    private static final Pattern SCORE_CP_PATTERN = Pattern.compile("score\\s+cp\\s+(-?\\d+)");
    private static final Pattern SCORE_MATE_PATTERN = Pattern.compile("score\\s+mate\\s+(-?\\d+)");
    private static final Pattern WDL_PATTERN = Pattern.compile("wdl\\s+(\\d+)\\s+(\\d+)\\s+(\\d+)");
    private static final Pattern MULTIPV_PATTERN = Pattern.compile("multipv\\s+(\\d+)");

    /**
     * v1.2.4 round-100 (T-02): linear replacement for the deleted PV_PATTERN.
     *
     * <p>Returns the trimmed PV move text of the FIRST {@code pv} section in
     * {@code line}, or {@code ""} when there is none.
     *
     * <p><b>Equivalence with the old regex.</b> The old code was
     * {@code \bpv\s+(([a-h][1-8]){2}[qrbn]?\s*)+} with
     * {@link Pattern#CASE_INSENSITIVE}, then {@code group(0).trim()} then
     * {@code .substring(3).trim()}. Reproduced here exactly:
     * <ul>
     *   <li>{@code \b} before {@code pv} — the preceding character must not be
     *       a word character ({@code [A-Za-z0-9_]}), or {@code pv} is at index 0.
     *       This is what keeps {@code multipv} from matching.</li>
     *   <li>{@code \s+} — at least one of {@code [ \t\n\x0B\f\r]}.</li>
     *   <li>one or more moves, each {@code ([a-h][1-8]){2}} + optional
     *       {@code [qrbn]} + {@code \s*}; the outer {@code +} is greedy and
     *       nothing follows it in the pattern, so the overall match can never
     *       fail once one move matched — therefore no backtracking shortens
     *       the extent, and a greedy left-to-right scan is equivalent.</li>
     *   <li>{@code find()} is leftmost: the scan restarts at the next index
     *       when a candidate {@code pv} has no move after it.</li>
     *   <li>{@code substring(3)} dropped {@code "pv"} plus exactly one
     *       separator character; a longer separator left leading whitespace
     *       that the final {@code trim()} removed. Taking the moves directly
     *       and trimming yields the identical string in both cases.</li>
     * </ul>
     *
     * <p><b>Cost.</b> One pass, no recursion, no backtracking, no allocation
     * beyond the returned substring.
     */
    private static String extractPvMoves(String line) {
        if (line == null) return "";
        final int n = line.length();
        for (int i = 0; i + 1 < n; i++) {
            final int movesStart = pvTokenMovesStart(line, i);
            // v1.2.4 round-104 (T-15): the three token-rejection `continue`s are now
            //   one -1 from pvTokenMovesStart(). A rejected position AND a position
            //   whose token carries no move BOTH keep scanning, exactly as before.
            if (movesStart < 0) continue;
            int movesEnd = movesStart;
            // v1.2.4 round-103 (T-24): the per-move matcher lives in pvMoveEnd(),
            //   which returns the index just past ONE move, or its own argument when
            //   no move starts there. Same single left-to-right pass, no backtracking,
            //   no recursion, O(1) extra space.
            int pvNext;
            while ((pvNext = pvMoveEnd(line, movesEnd)) > movesEnd) {   // (...)+
                movesEnd = pvNext;
            }
            if (movesEnd > movesStart) {
                return line.substring(movesStart, movesEnd).trim();
            }
        }
        return "";
    }

    /**
     * v1.2.4 round-104 (T-15): is there a usable `pv` token AT index {@code i}?
     * Returns the index of the first move after it, or -1 when this position is
     * not a usable token (not `pv`, or preceded by a word char, or no whitespace
     * after it). Extracted verbatim from extractPvMoves()'s loop body: identical
     * character tests in identical order, so the scan is byte-for-byte the same.
     *
     * <p>round-103 (T-24) took extractPvMoves() from cognitive complexity 38 to
     * 19, still above the S3776 limit of 15; this brings it well under.
     */
    private static int pvTokenMovesStart(String line, int i) {
        final int n = line.length();
        if (i + 1 >= n) return -1;
        final char c0 = line.charAt(i);
        final char c1 = line.charAt(i + 1);
        if (!((c0 == 'p' || c0 == 'P') && (c1 == 'v' || c1 == 'V'))) return -1;
        if (i > 0 && isPvWordChar(line.charAt(i - 1))) return -1;   // \b
        int j = i + 2;
        final int wsStart = j;
        while (j < n && isPvSpace(line.charAt(j))) j++;           // \s+
        if (j == wsStart) return -1;
        return j;
    }

    private static boolean isPvWordChar(char c) {
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
                || (c >= '0' && c <= '9') || c == '_';
    }

    private static boolean isPvSpace(char c) {
        return c == ' ' || c == '\t' || c == '\n' || c == '\u000B' || c == '\f' || c == '\r';
    }

    private static boolean isPvFile(char c) {
        return (c >= 'a' && c <= 'h') || (c >= 'A' && c <= 'H');
    }

    private static boolean isPvRank(char c) {
        return c >= '1' && c <= '8';
    }

    private static boolean isPvPromo(char c) {
        return c == 'q' || c == 'r' || c == 'b' || c == 'n'
                || c == 'Q' || c == 'R' || c == 'B' || c == 'N';
    }

    /**
     * v1.2.4 round-103 (T-24): matches ONE PV move starting at {@code k} -
     * from-square, to-square, an optional promotion piece and the trailing
     * whitespace - and returns the index just past it. Returns {@code k} itself
     * when no move starts there, which is what terminates the caller's loop.
     *
     * <p>Extracted verbatim from extractPvMoves()'s inner loop: identical
     * character tests in identical order, so the result is byte-identical. A
     * successful match always advances by at least 4, so "{@code > k}" is an
     * exact "did a move match" test.
     */
    private static int pvMoveEnd(String line, int k) {
        final int n = line.length();
        if (k + 3 >= n) return k;
        if (!isPvFile(line.charAt(k)) || !isPvRank(line.charAt(k + 1))) return k;
        if (!isPvFile(line.charAt(k + 2)) || !isPvRank(line.charAt(k + 3))) return k;
        int p = k + 4;                                        // ([a-h][1-8]){2}
        if (p < n && isPvPromo(line.charAt(p))) p++;           // [qrbn]?
        while (p < n && isPvSpace(line.charAt(p))) p++;         // \s*
        return p;
    }
    // v1.2.4 round-100 (T-02): PV_PATTERN is GONE. The old pattern was
    //   `\bpv\s+(([a-h][1-8]){2}[qrbn]?\s*)+` (CASE_INSENSITIVE). Its outer
    //   `(...)+` group is implemented by java.util.regex with a RECURSIVE Loop,
    //   so a long `info ... pv ...` line cost one stack frame per PV move.
    //   SonarCloud reports it as java:S5998 ("Refactor this repetition that can
    //   lead to a stack overflow for large inputs"): the ONLY Bug on PR #68 and
    //   therefore the sole reason the Quality Gate is ERROR.
    //   NOTE: the input is SHA-256-verified engine output and PV length is
    //   bounded in practice, so this is NOT an exploitable overflow. The value
    //   of the change is (a) clearing the only Quality Gate blocker and
    //   (b) removing a repetition-group regex from a 10-50 lines/sec hot path.
    //   round-99 had instead rewritten this regex to
    //   `(([a-h][1-8]){2}[qrbn]?\s*)+` while claiming it fixed S5843 -- but
    //   S5843 actually hits OPTION_PATTERN below, and nesting the quantifier
    //   only deepened the per-iteration stack cost.
    //   extractPvMoves() below is a single left-to-right pass: O(n) time,
    //   O(1) extra space, no backtracking, no recursion, no per-line Matcher.
    //   Its semantics are byte-identical to the old regex +
    //   `.trim().substring(3).trim()`; see the equivalence note on that method.

    // v1.2.3 round-44 (A10): reusable Matcher instances for processInfoLine() —
    //   previously 9 Matcher allocations per info line at 10-50 lines/sec.
    //   PRECONDITION: processInfoLine() is only invoked from the SF-Reader
    //   thread (single-threaded — sole call site is processEngineLine(), which
    //   runs on the reader loop). Matcher is NOT thread-safe; do not call
    //   processInfoLine() from any other thread without revisiting this.
    private final Matcher _mInfoDepth = INFO_DEPTH_PATTERN.matcher("");
    private final Matcher _mSeldepth  = SELDEPTH_PATTERN.matcher("");
    private final Matcher _mNodes     = NODES_PATTERN.matcher("");
    private final Matcher _mNps       = NPS_PATTERN.matcher("");
    private final Matcher _mScoreCp   = SCORE_CP_PATTERN.matcher("");
    private final Matcher _mScoreMate = SCORE_MATE_PATTERN.matcher("");
    private final Matcher _mWdl       = WDL_PATTERN.matcher("");
    private final Matcher _mMultiPV   = MULTIPV_PATTERN.matcher("");
    // v1.2.4 round-169 (#87): the reused Matchers above are NOT thread-safe. Teardown only
    //   waits 1s for a retiring SF-Reader, so an OLD reader can still be parked inside
    //   processInfoLine() while the replacement reader parses the next line — both would
    //   reset() the SAME Matcher. The parse section is serialised on this dedicated leaf lock
    //   (cheaper than 8 Matcher allocations per info line — round-44 A10).
    private final Object _infoParseLock = new Object();
    private static final Pattern UCIOK_PATTERN = Pattern.compile("^uciok");
    private static final Pattern READYOK_PATTERN = Pattern.compile("^readyok");
    // v1.2.1 round-7 (R3): validate eventName in the structured postJsCallback
    // overload. ECMAScript IdentifierName subset (no reserved words, no
    // Unicode escapes, no keywords) — sufficient for our onXxx callback names.
    private static final Pattern EVENT_NAME_PATTERN = Pattern.compile("^[A-Za-z_$][A-Za-z0-9_$]*$");
    // v1.2.3 P1 (Round 17 P1-2): Pre-compiled CR/LF stripper pattern for UCI
    //   command sanitization. Previously sendSetOptionAndWait called
    //   String.replaceAll("[\\r\\n]", "") on every invocation, re-compiling
    //   the regex every time. Reusing one Pattern avoids that per-call cost.
    private static final Pattern NEWLINE_PATTERN = Pattern.compile("[\\r\\n]");

    // ===================== ENGINE CONFIGURATION FIELDS =====================

    // round-98 (Sonar #2/#7/#22/#35/#42): one constant per command tag. The
    //   tag is used both for the raced-stop checks and as the queued runnable's
    //   name; duplicating the literal 3-5 times let them drift apart.
    private static final String TAG_GO_TIMED = "engineGoTimed";
    private static final String TAG_HINT = "engineHint";
    private static final String TAG_EVAL = "engineEval";
    private static final String TAG_EVAL_DEEP = "engineEvalDeep";
    private static final String TAG_EVAL_DEEP_BEGIN = "engineEvalDeepBeginBatch";
    private static final String UNKNOWN_AUTHOR = "Unknown";
    // round-99 (Sonar S1192): the remaining repeated command tags / log texts.
    //   Keeping them as constants prevents a rename of the queued-runnable
    //   name from silently diverging from the raced-stop check literal.
    private static final String TAG_GO_DEPTH = "engineGoDepth";
    private static final String TAG_GO_INTERNAL = "engineGoInternal";
    private static final String LOG_SETUP_RESTORE_FAILED = "setup abandon: restoreGameplayOptions failed";

    // Engine info collected during UCI handshake
    private volatile String engineName = "Stockfish";
    private volatile String engineAuthor = UNKNOWN_AUTHOR;
    // v1.2.4 round-108 (C-05): engineOptionsJson removed — it was written twice
    //   (handshake reset + uciok) and never read. engineSupportsOption() uses
    //   supportedOptionNames (the O(1) set below), so the field was pure debt:
    //   every handshake still paid a JSONArray.toString() for a string nobody
    //   consumed. supportedOptionNames is populated directly during option parsing.

    // P1 FIX: Cached set of UCI option names — populated after UCI handshake.
    // Provides O(1) lookup for engineSupportsOption() instead of re-parsing JSON every call.
    private final Set<String> supportedOptionNames = Collections.synchronizedSet(new HashSet<String>());

    // Current engine binary path
    // v1.2.4 round-91 (P1-1 / P1-2): these fields are written by SF-Exec /
    //   SF-Reader and read from the WebView JavaBridge thread. The engine
    //   pipe is not a Java synchronisation construct, so without volatile
    //   there is no happens-before edge (stale handshake arrays / stale
    //   engine info on the config panel).
    private volatile String currentEnginePath = null;

    // Auto config: when enabled, detectHardwareAndConfigure() is called automatically
    private volatile boolean autoConfigEnabled = true;

    // Current UCI option values (loaded from prefs or defaults)
    private volatile int engineThreads = 2;
    private volatile int engineHash = 64;
    private volatile int engineMoveOverhead = 30;
    private volatile int engineMultiPV = 1;
    private volatile boolean enginePonder = false;
    private volatile boolean engineShowWDL = true;
    private volatile int engineSkillLevel = 20;
    private volatile boolean engineLimitElo = false;
    private volatile int engineElo = 2800;

    // UCI option regex patterns for parsing engine capabilities
    private static final Pattern ID_NAME_PATTERN = Pattern.compile("^id\\s+name\\s+(.+)");
    private static final Pattern ID_AUTHOR_PATTERN = Pattern.compile("^id\\s+author\\s+(.+)");
    private static final Pattern OPTION_PATTERN = Pattern.compile(
            "^option\\s+name\\s+(.+?)\\s+type\\s+(\\w+)(?:\\s+default\\s+(\\S+))?(?:\\s+min\\s+(\\d+))?(?:\\s+max\\s+(\\d+))?"
    );

    // v18.4.1: MultiPV analysis results
    private volatile String _lastMultiPVJson = "[]";
    private volatile String _lastPonderMove = null;
    private volatile boolean _isPondering = false;
    // FIX: Flag to indicate that a ponder stop is in progress and the resulting
    // bestmove should be discarded. Without this, when stopAndWaitForBestmove()
    // sets _isPondering=false and sends "stop", the ponder search's bestmove
    // arrives and gets processed as a normal bestmove (since _isPondering is now
    // false), causing wrong state routing — e.g., entering review mode gets
    // a stale bestmove that corrupts the engine state machine.
    // v1.2.4 round-169 (#120): a single boolean let TWO stopped searches share one pending
    //   discard. Search A is stopped (flag=true), search B starts and is stopped (still true),
    //   A's bestmove clears the flag, and B's bestmove is then delivered as a live result.
    //   The pending discards are counted now: every stop that arms a discard owns ONE entry,
    //   and every bestmove consumes exactly one. UCI output is strictly ordered, so the
    //   oldest outstanding bestmove always belongs to the oldest armed discard. Guarded by
    //   _discardFlagLock (leaf lock, same discipline as the old boolean).
    private volatile int _pendingBestmoveDiscards = 0;
    /** v1.2.4 round-95 (C9): true only AFTER a real "go" was sent for the
     *  current state. During setup a go-task sets STATE_EVAL/STATE_HINT but
     *  has NOT submitted a search; an engineStop() in that window must not
     *  arm the discard flag, because no bestmove will ever arrive to consume
     *  it and it would eat the NEXT legitimate search's result. */
    private volatile boolean _goIssuedForCurrentState = false;
    // v1.1.2 PHASE 71 (concurrency fix): dedicated lock for the pending-bestmove
    //   discard counter (round-169 #120, previously the single
    //   _discardingPonderBestmove boolean). Previously, engineStop() set the flag
    //   (outside any lock) while the reader thread's bestmove handler read it
    //   (also outside any lock) — the reader could observe a half-written
    //   flag. All set / check-and-clear operations now go through
    //   synchronized blocks on this lock, so each individual read or write
    //   is atomic.
    // v1.2.4 round-100 (T-08 / D-03=B): the lock does NOT make the
    //   "check -> consume" SEQUENCE atomic. engineStop() may still arm the
    //   flag between the reader's check-and-clear and handleBestMove(); the
    //   reader therefore performs a SECOND in-lock check immediately before
    //   handleBestMove() (see the reader thread).
    private final Object _discardFlagLock = new Object();
    // v1.2.4 round-105 (T-04): the go-issued marker must not be re-armed after the
    //   reader thread has already CLAIMED the result of that same go. CodeRabbit
    //   PR#68 Minor (TLA+): sendUciCommand() set _goIssuedForCurrentState AFTER
    //   flush() returned and OUTSIDE _discardFlagLock, while the reader clears it
    //   INSIDE that lock (:3020). A fast bestmove claimed in that window let the
    //   sender re-arm the flag; engineStop() then armed _discardingPonderBestmove
    //   and sent "stop" for an already-consumed search, and that flag swallowed the
    //   NEXT legitimate bestmove -- JS could only wait for the safety timeout.
    //   _goDispatchSeq counts go dispatches; _goClaimSeq records the dispatch whose
    //   result the reader claimed. The sender publishes only while
    //   _goClaimSeq < _goDispatchSeq, i.e. only if THIS go result is still unclaimed.
    //   Both are touched ONLY under _discardFlagLock (a leaf lock: none of its six
    //   blocks acquires another lock, so nesting it inside _writerLock is safe).
    private long _goDispatchSeq = 0;
    private long _goClaimSeq = 0;
    // v1.2.4 round-159 (N73): search ownership also advances at each setup boundary
    //   (stopAndWaitForBestmove / startPonder), so a result claimed before the next
    //   search's setup cannot pass the ownership checks while its go is unwritten.
    //   _goOwnerSetupSeq is the setup generation of the last dispatched go.
    //   Touched ONLY under _discardFlagLock (same leaf-lock discipline).
    private long _goSetupSeq = 0;
    private long _goOwnerSetupSeq = 0;
    // round-109 (CodeRabbit PR#68 #6): engineStop() must be able to cancel a go that is
    //   dispatched but not yet published. _goDispatchSeq already counts dispatches; this
    //   counts stop requests, so sendUciCommand() can tell whether a stop arrived during
    //   its own write. Touched ONLY under _discardFlagLock (same leaf-lock discipline).
    private long _stopRequestedSeq = 0;
    // v1.2.1 round-10 (review-D P3): moved from line ~1175 (mid-class) to the
    //   main field block for readability. Holds the pending Chess960 mode so
    //   the flag survives engine restarts and is re-applied by startEngineInternal.
    private volatile boolean _pendingChess960 = false;
    // v1.2.4 round-123 (R123-01): bounded resend rounds for the Chess960
    //   setoption during the engine start. One round is one
    //   setoption/readyok round trip (up to 3s), so three rounds cover the
    //   switches a user can make while the engine is still initialising.
    private static final int CHESS960_RESEND_ROUNDS = 3;
    // v1.2.4 round-123 (R123-02): the last UCI write failed with an
    //   IOException. The start block needs it to tell "the option never
    //   reached the engine" from "the readyok was not confirmed" — only the
    //   first one may abort the start (the round-122 decision).
    private volatile boolean _lastUciWriteFailed = false;
    // v18.4.1: Accumulated MultiPV data during current search
    private final java.util.concurrent.ConcurrentHashMap<Integer, JSONObject> _multiPVData =
            new java.util.concurrent.ConcurrentHashMap<>();

    // ===================== UCI HANDSHAKE TRACKING =====================

    private volatile boolean isUciHandshakeActive = false;

    // B8 FIX: Constructor uses context.getApplicationContext() to prevent leaking
    // the Activity. The Activity is stored separately via a WeakReference for
    // WebView access and exitApp() only.
    /**
     * v1.2.4 round-115 (P1-14): the most recently constructed instance, kept so a
     *   lifecycle flush still works after the fallback UI or a failed re-creation
     *   dropped MainActivity's own reference. persistentFlush() only commits
     *   SharedPreferences, so holding the instance is safe even for a stopped
     *   engine; the app has a single engine per process by design.
     */
    private static volatile StockfishNative sFlushInstance;

    /** v1.2.4 round-115 (P1-14): see {@link #sFlushInstance}. */
    static StockfishNative flushInstance() {
        return sFlushInstance;
    }

    public StockfishNative(Context context) {
        this.context = context.getApplicationContext();
        // If the caller is an Activity, store a weak reference for WebView/exitApp access
        if (context instanceof Activity) {
            this.activityRef = new WeakReference<>((Activity) context);
        }
        this.mainHandler = new Handler(Looper.getMainLooper());
        this.prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        loadSettingsFromPrefs();
        // v1.2.4 round-119 (R119-21): publish the flush-only instance only AFTER
        //   prefs is assigned. Publishing it first left a half-initialised object
        //   (prefs == null) as the fallback flush target when the constructor threw
        //   between the two statements, and it could overwrite the previous valid
        //   instance.
        sFlushInstance = this;   // round-115 (P1-14)
        // OPT: P2 - Initialize cached WebView reference early
        updateCachedWebView();

        // v1.2.0 Phase 73: Initialize manager class instances (God Module split)
        // v1.2.1: EngineConfigManager / UciProtocolHandler / MessageBus instantiations removed (round-4 cleanup).
        this._pgnCacheManager = new PgnCacheManager(this.context);
        // v1.2.4 round-115 (P2-39): crash-residue sweep for this app's files dir (the eval cache
        //   writes its `.regalia-*.tmp` files there), the settings-export dir and the PGN cache.
        // v1.2.4 round-138: it is PROCESS-level — a second engine instance must not sweep again,
        //   an older instance's save may still be writing its temp file.
        try {
            final File filesDir = this.context.getFilesDir();
            AtomicFileStore.sweepStartupResidue(filesDir,
                    new File(filesDir, "export"),
                    new File(filesDir, PgnCacheManager.PGN_CACHE_DIR));
        } catch (Throwable sweepFailure) {
            Log.w(TAG, "startup stale temp sweep failed", sweepFailure); // mobsf-ignore: android_logging
        }
        this._jsBridgeGateway = new JsBridgeGateway(this.context);
        this._engineProcessManager = new EngineProcessManager(new EngineProcessManager.ChmodProvider() {
            @Override
            public boolean nativeChmod(String path) {
                return StockfishNative.nativeChmod(path);
            }
            // v1.2.1 round-9: isEnglishMode() and postProgress(int, String)
            //   overrides removed — the ChmodProvider interface was slimmed
            //   to just nativeChmod (the only method makeExecutable calls).
            //   The previous overrides were dead code left over from the
            //   round-4 cleanup that removed extractEngineFromApk().
        });
        // v1.2.1: EngineHealthMonitor slimmed to a state holder — no callback wiring needed.
        this._engineHealthMonitor = new EngineHealthMonitor();
        // v1.2.0 Phase 73+: Initialize additional helper classes
        this._fileIoHelper = new FileIoHelper(this.context, this.activityRef);
        this._permissionHelper = new PermissionHelper(this.context, this.activityRef);
        // v1.2.1 round-10 (review-E P2): the dead Phase-73 HapticHelper (never
        //   wired in) was removed; performHaptic then called the inline
        //   performHapticInternal directly.
        // v1.2.3 (God Class round-17): the inline haptic implementation
        //   (~420 lines) has now been properly extracted into HapticManager
        //   and is wired here — the real, fully-wired successor of the
        //   removed dead HapticHelper. The @JavascriptInterface delegates
        //   (isHapticEnabled / performHaptic) keep the JS API surface identical.
        // v1.2.4 round-108 (C-15): the mainHandler argument is gone (HapticManager
        //   vibrates on the calling thread since round-44 E8). this.mainHandler is
        //   kept — it has 4 other call sites in this class.
        this._hapticManager = new HapticManager(this.context, this.prefs);
        this._safPickerHelper = new SafPickerHelper(this.context, this.activityRef, new SafPickerHelper.Callbacks() {
            @Override
            public void postJsCallback(String jsExpression) {
                StockfishNative.this.postJsCallback(jsExpression);
            }
            @Override
            public String escapeJsString(String s) {
                return StockfishNative.escapeJsString(s);
            }
            @Override
            public void importSettings(String content) {
                StockfishNative.this.importSettings(content);
            }
            // v1.2.4 round-169 (J65): the PGN export's page receipt is queued just before this
            //   runs, so the host Activity may retry a stats-page import the page refused while
            //   the save was busy.
            @Override
            public void onPgnExportSettled() {
                Activity activity = activityRef.get();
                if (activity instanceof MainActivity) {
                    ((MainActivity) activity).onPgnExportSettled();
                }
            }
        });
        this._engineSettingsHelper = new EngineSettingsHelper(this.context, new EngineSettingsHelper.Callbacks() {
            @Override public String getEngineName() { return engineName; }
            @Override public String getEngineAuthor() { return engineAuthor; }
            @Override public String getCurrentEnginePath() { return currentEnginePath; }
            @Override public String getEngineVersion() { return ENGINE_VERSION; }
            @Override public int getEngineThreads() { return engineThreads; }
            @Override public int getEngineHash() { return engineHash; }
            @Override public int getEngineMoveOverhead() { return engineMoveOverhead; }
            @Override public int getEngineMultiPV() { return engineMultiPV; }
            @Override public boolean getEnginePonder() { return enginePonder; }
            @Override public boolean getEngineShowWDL() { return engineShowWDL; }
            @Override public int getEngineSkillLevel() { return engineSkillLevel; }
            @Override public boolean getEngineLimitElo() { return engineLimitElo; }
            @Override public int getEngineElo() { return engineElo; }
            @Override public boolean isAutoConfigEnabled() { return autoConfigEnabled; }
            @Override public boolean isEngineReady() { return engineReady; }
            @Override public void setEngineThreads(int v) { engineThreads = v; saveIntSetting("engineThreads", v); }
            @Override public void setEngineHash(int v) { engineHash = v; saveIntSetting("engineHash", v); }
            @Override public void setEngineMoveOverhead(int v) { engineMoveOverhead = v; saveIntSetting("engineMoveOverhead", v); }
            @Override public void setEngineMultiPV(int v) { engineMultiPV = v; saveIntSetting("engineMultiPV", v); }
            @Override public void setEnginePonder(boolean v) { enginePonder = v; saveBoolSetting("enginePonder", v); }
            @Override public void setEngineShowWDL(boolean v) { engineShowWDL = v; saveBoolSetting("engineShowWDL", v); }
            @Override public void setEngineSkillLevel(int v) { engineSkillLevel = v; saveIntSetting("engineSkillLevel", v); }
            @Override public void setEngineLimitElo(boolean v) { engineLimitElo = v; saveBoolSetting("engineLimitElo", v); }
            @Override public void setEngineElo(int v) { engineElo = v; saveIntSetting("engineElo", v); }
            @Override public boolean[] setEngineLimitEloPair(Boolean enabled, Integer elo) { return _engineConfigHelper.setLimitEloPairFromImport(enabled, elo); }
            @Override public boolean setAutoConfigEnabled(boolean v) { return _engineConfigHelper.setAutoConfigFromImport(v); }
            @Override public void stopAndWaitForBestmove(String callerTag) { StockfishNative.this.stopAndWaitForBestmove(callerTag); }
            @Override public boolean applySettings() { return StockfishNative.this.applySettings(); }
            // v1.2.4 round-169 (#28/#55): the import receipt reads the dispatch record of the
            //   applySettings() call above (mode + per-key Threads/Hash).
            @Override public EngineConfigHelper.ApplyDispatch lastApplyDispatch() {
                return _engineConfigHelper.getLastApplyDispatch();
            }
            @Override public void notifyEngineInfo() { StockfishNative.this.notifyEngineInfo(); }
            @Override public void postJsCallback(String jsExpression) { StockfishNative.this.postJsCallback(jsExpression); }
            @Override public void safeExecute(Runnable r, String tag) { StockfishNative.this.safeExecute(r, tag); }
            @Override public void reassertEngineOption(String name, String value) {
                // v1.2.4 round-95 (C10 / CodeRabbit Critical): this override
                //   belongs to EngineSettingsHelper.Callbacks (which DECLARES
                //   the abstract method), NOT EngineConfigHelper.Callbacks
                //   (which does not). The round-94 placement produced TWO
                //   compile errors at once: a missing implementation in the
                //   former anonymous class and an @Override with no matching
                //   superinterface method in the latter. importSettings()
                //   calls the EngineSettingsHelper callback, so the direct
                //   UCI re-assert is restored here.
                // v1.2.4 round-124 (B8-05): this explicit re-assert bypasses
                //   EngineConfigHelper, so the "last actually applied" record stayed at
                //   the previous values and notifyEngineInfo() kept pushing them. Update
                //   the same record when the write is confirmed.
                // v1.2.4 round-139g: an import still running on the OLD executor can resume after
                //   shutdown() + a new engine start; clearLastApplied() already ran for the
                //   new session, so recording here would publish the old session's value as
                //   the new one's applied value.
                //   the new one's applied value. The generation check now lives INSIDE the record
                //   write, under the same lock clearLastApplied() takes (round-139h).
                final long recordGenAtStart = _engineConfigHelper.getAppliedRecordGeneration();
                if (StockfishNative.this.sendSetOptionAndWait(name, value)) {
                    _engineConfigHelper.recordExplicitlyApplied(recordGenAtStart, name, value);
                }
            }
        });
        // v1.2.0 Phase 81: Engine config helper — Callbacks provide raw field access
        // (field + persist, no UCI command) so the helper owns all UCI command dispatch.
        this._engineConfigHelper = new EngineConfigHelper(this.context, new EngineConfigHelper.Callbacks() {
            // v1.2.3 round-46 (PR53 CR#16): also report ready during the
            //   init-time configuration window (see initConfigInProgress) —
            //   the engine process is handshaked and accepting setoption;
            //   only the public engineReady flag is still pending.
            @Override public boolean isEngineReady() { return engineReady || initConfigInProgress; }
            @Override public boolean isAutoConfigEnabled() { return autoConfigEnabled; }
            @Override public int getEngineThreads() { return engineThreads; }
            @Override public int getEngineHash() { return engineHash; }
            @Override public int getEngineMoveOverhead() { return engineMoveOverhead; }
            @Override public int getEngineMultiPV() { return engineMultiPV; }
            @Override public boolean getEnginePonder() { return enginePonder; }
            @Override public boolean getEngineShowWDL() { return engineShowWDL; }
            @Override public int getEngineSkillLevel() { return engineSkillLevel; }
            @Override public boolean getEngineLimitElo() { return engineLimitElo; }
            @Override public int getEngineElo() { return engineElo; }
            // v1.2.4 round-169 (J56/J57): persist BEFORE publishing the live field — same rule
            //   as setLimitEloField below. A refused write must leave the in-memory value at its
            //   old setting so a later applySettings() cannot read (and send) the rejected value.
            @Override public boolean setThreadsField(int v) { boolean ok = saveIntSetting("engineThreads", v); if (ok) engineThreads = v; return ok; }
            @Override public boolean setHashField(int v) { boolean ok = saveIntSetting("engineHash", v); if (ok) engineHash = v; return ok; }
            @Override public boolean setMoveOverheadField(int v) { boolean ok = saveIntSetting("engineMoveOverhead", v); if (ok) engineMoveOverhead = v; return ok; }
            @Override public boolean setMultiPVField(int v) { boolean ok = saveIntSetting("engineMultiPV", v); if (ok) engineMultiPV = v; return ok; }
            @Override public boolean setPonderField(boolean v) { boolean ok = saveBoolSetting("enginePonder", v); if (ok) enginePonder = v; return ok; }
            @Override public boolean setShowWDLField(boolean v) { boolean ok = saveBoolSetting("engineShowWDL", v); if (ok) engineShowWDL = v; return ok; }
            @Override public boolean setSkillLevelField(int v) { boolean ok = saveIntSetting("engineSkillLevel", v); if (ok) engineSkillLevel = v; return ok; }
            // v1.2.4 round-154 (C08/B31): persist BEFORE publishing the live field — a refused write
            //   must not reach applySettings(), which reads these right after an import.
            @Override public boolean setLimitEloField(boolean v) { boolean ok = saveBoolSetting("engineLimitElo", v); if (ok) engineLimitElo = v; return ok; }
            @Override public boolean setEloField(int v) { boolean ok = saveIntSetting("engineElo", v); if (ok) engineElo = v; return ok; }
            @Override public boolean setAutoConfigField(boolean v) { boolean ok = saveBoolSetting("autoConfig", v); if (ok) autoConfigEnabled = v; return ok; }
            @Override public boolean engineSupportsOption(String name) { return StockfishNative.this.engineSupportsOption(name); }
            @Override public boolean sendSetOptionAndWait(String name, String value) { return StockfishNative.this.sendSetOptionAndWait(name, value); }
            // v1.2.4 round-112 (O-03): the batched setoption write — ONE
            //   isready/readyok for the whole list and NO blocking wait on the
            //   readyok (a running search does not answer isready, and blocking
            //   there is what parks the JS bridge thread until its deadline).
            @Override public EngineConfigHelper.OptionBatchResult sendSetOptionBatch(java.util.List<EngineConfigHelper.OptionRequest> options) {
                return StockfishNative.this.sendSetOptionBatch(options);
            }
            @Override public void sendUciCommand(String command) { StockfishNative.this.sendUciCommand(command); }
            @Override public void notifyEngineInfo() { StockfishNative.this.notifyEngineInfo(); }
            @Override public void postJsCallback(String jsExpression) { StockfishNative.this.postJsCallback(jsExpression); }
            @Override public void postJsCallback(String eventName, Object... args) { StockfishNative.this.postJsCallback(eventName, args); }
        });
    }

    /**
     * v18.7.0: Check if the app is in English mode for bilingual messages.
     * Reads from SharedPreferences (written by JS on language toggle).
     */
    private boolean isEnglishMode() {
        return isEnglishModeFor(prefs);
    }

    /**
     * v1.2.4 round-108 (7.5): the single source of truth for "is the app in
     * English mode". EngineService carried a byte-equivalent copy reading the
     * same prefs key — and that copy is the one that once read the WRONG prefs
     * file (see its v1.0.2 FIX comment), which is exactly what two copies of a
     * language switch invite. Static + parameterised so both callers share it
     * without either needing an instance of the other.
     */
    static boolean isEnglishModeFor(SharedPreferences p) {
        try {
            String lang = p.getString("lang", "");
            if (lang != null && !lang.isEmpty()) return "en".equals(lang);
            return !java.util.Locale.getDefault().getLanguage().startsWith("zh");
        } catch (Throwable e) {
            return false;
        }
    }

    // ===================== ENGINE ERROR SURFACE (round-114 R-20) =====================
    // Java owns diagnostics; JavaScript owns presentation. The page receives
    // only a finite, locale-independent machine code. Raw exception messages,
    // filesystem paths and engine output stay in the controlled Java log.
    private static final String ENGINE_ERROR_INIT = "engine_init_failed";
    private static final String ENGINE_ERROR_START = "engine_start_failed";
    private static final String ENGINE_ERROR_RESTART = "engine_restart_failed";
    private static final String ENGINE_ERROR_BUSY = "engine_busy";
    private static final String ENGINE_ERROR_NOT_READY = "engine_not_ready";
    private static final String ENGINE_ERROR_SHUTDOWN = "shutdown_in_progress";
    private static final String ENGINE_ERROR_MISSING = "engine_file_missing";
    private static final String ENGINE_ERROR_INIT_TIMEOUT = "engine_init_timeout";
    private static final String ENGINE_ERROR_INIT_INTERRUPTED = "engine_init_interrupted";
    private static final String ENGINE_ERROR_RECOVERY = "engine_recovery_failed";

    /** Send one stable error code; never serialize a Throwable into JavaScript. */
    private void postEngineError(String code, Throwable cause) {
        Log.e(TAG, "engine error (" + code + ")", cause); // mobsf-ignore: android_logging
        postJsCallback("onEngineError(" + escapeJsString(code) + ")");
    }

    private volatile boolean initStarted = false;
    // v1.2.4 round-165 (P1-01): in-flight marker separate from initStarted.
    //   initStarted keeps its historical meaning ("a start was requested and the
    //   engine has not been torn down"); every init exit (publish, failure,
    //   abort, shutdown) clears this marker so a failed start never blocks retry.
    private volatile boolean _initInFlight = false;

    /**
     * Load all engine settings from SharedPreferences.
     * Called once in constructor.
     */
    private void loadSettingsFromPrefs() {
        autoConfigEnabled = prefs.getBoolean("autoConfig", true);
        engineThreads = prefs.getInt("engineThreads", 2);
        engineHash = prefs.getInt("engineHash", 64);
        engineMoveOverhead = prefs.getInt("engineMoveOverhead", 30);
        engineMultiPV = prefs.getInt("engineMultiPV", 1);
        enginePonder = prefs.getBoolean("enginePonder", false);
        engineShowWDL = prefs.getBoolean("engineShowWDL", true);
        engineSkillLevel = prefs.getInt("engineSkillLevel", 20);
        engineLimitElo = prefs.getBoolean("engineLimitElo", false);
        // round-167 (K64): older builds could persist an out-of-range Elo (e.g. 800); clamp on
        //   load so both the setoption path and the level-8 page echo only ever see 1320-3190.
        engineElo = Math.max(1320, Math.min(3190, prefs.getInt("engineElo", 2800)));
        Log.i(TAG, "Settings loaded from prefs: threads=" + engineThreads
                + " hash=" + engineHash + " autoConfig=" + autoConfigEnabled); // mobsf-ignore: android_logging
    }

    // v1.2.4 round-87 (T-28): the persistence helpers REPORT whether the value
    //   was accepted. `apply()` is asynchronous, so `true` means "accepted for
    //   persistence" -- a later disk failure is not observable here -- and
    //   `false` means the write was rejected outright (the editor threw).
    private boolean saveBoolSetting(String key, boolean value) {
        try {
            prefs.edit().putBoolean(key, value).apply();
            return true;
        } catch (Throwable e) {
            Log.w(TAG, "saveBoolSetting failed: " + key, e); // mobsf-ignore: android_logging
            return false;
        }
    }

    private boolean saveIntSetting(String key, int value) {
        try {
            prefs.edit().putInt(key, value).apply();
            return true;
        } catch (Throwable e) {
            Log.w(TAG, "saveIntSetting failed: " + key, e); // mobsf-ignore: android_logging
            return false;
        }
    }

    // ===================== JS CALLBACK HELPERS =====================
    // (v1.0.2: removed dead postJsCallbackJson() — all callers use postJsCallback directly.)

    @JavascriptInterface
    public void initEngine() {
        // v1.2.3 round-44 (A1): snapshot the lifecycle generation at entry so
        //   the shutdown-flag reset below can detect a concurrent shutdown()
        //   (same pattern as restartEngine's genAtShutdown).
        final int genAtInit = _lifecycleGeneration.get();
        synchronized (_readyPublishLock) {
            if (initStarted && engineReady && isProcessAlive()) {
                Log.i(TAG, "initEngine: engine already running and ready, skipping");
                return;
            }
            if (_initInFlight) {
                Log.i(TAG, "initEngine: initialization already in flight, skipping duplicate start");
                return;
            }
            _initInFlight = true;
            initStarted = true;
        }
        clearRestartInProgress(); // Reset lock for fresh init
        // v1.2.3 round-44 (A1): reset the shutdown flags for a fresh init.
        //   shutdown() sets shutdownRequested=true (plus the round-40
        //   _externalShutdownRequested twin); without this reset, a later
        //   initEngine() in the same process (e.g. Activity recreated after
        //   exit) is aborted forever by startEngineInternal's shutdownRequested
        //   guard. Semantics: shutdownRequested gates startEngineInternal/
        //   recoverEngine; _externalShutdownRequested only distinguishes the
        //   EXTERNAL shutdown() entry from restartEngine's internal shutdown —
        //   a genuine fresh init must clear both. Guarded by the generation
        //   snapshot: if shutdown() raced us (generation bumped), keep the
        //   flags set and let startEngineInternal's guard abort the start.
        synchronized (_readyPublishLock) {
            if (genAtInit == _lifecycleGeneration.get()) {
                shutdownRequested = false;
                _externalShutdownRequested = false;
            } else {
                Log.i(TAG, "initEngine: concurrent shutdown detected (generation changed) — keeping shutdown flags set");
            }
        }
        final Runnable initTask = new Runnable() {
            public void run() {
                try {
                    startEngine();
                } catch (Throwable e) { // round-47: intentional last-resort worker guard
                    initStarted = false;
                    engineReady = false;
                    _initInFlight = false;
                    clearRestartInProgress();
                    // v1.2.4 round-112 (WORK-CQ-01): expose only the stable
                    // machine code; retain the Throwable in the controlled log.
                    postEngineError(ENGINE_ERROR_INIT, e);
                }
            }
        };
        try {
            // Preserve the historical recovery from a broken isShutdown()
            // implementation, but keep executor-construction failures inside
            // the single terminal path below as well.
            try {
                if (_engineExecutor == null || _engineExecutor.isShutdown()) {
                    _engineExecutor = createEngineExecutor();
                }
            } catch (Exception e) {
                _engineExecutor = createEngineExecutor();
            }
            try {
                _engineExecutor.execute(initTask);
            } catch (java.util.concurrent.RejectedExecutionException e) {
                Log.w(TAG, "initEngine: executor rejected, recreating");
                _engineExecutor = createEngineExecutor();
                _engineExecutor.execute(initTask);
            }
        } catch (Throwable t) {
            // R-09: first/second submission rejection and executor-construction
            // failure share one terminal path. Never leave the watchdog stuck
            // in in-flight state, and never emit duplicate INIT notifications.
            initStarted = false;
            engineReady = false;
            _initInFlight = false;
            clearRestartInProgress();
            Log.e(TAG, "initEngine: submission failed", t); // mobsf-ignore: android_logging
            postEngineError(ENGINE_ERROR_INIT, t);
        }
    }

    /**
     * v1.2.1: 由 ChessApp 的 UncaughtExceptionHandler 调用 —— 当 SF-* 线程
     *   因未捕获异常退出时设置死亡标记。Heartbeat 会检测此标记并触发
     *   recoverEngine —— 否则引擎进程虽然活着但读线程已死，isProcessAlive()
     *   返回 true 导致 heartbeat 误判健康，AI 静默不动直到 15-30s zombie 超时。
     */
    public static void markEngineThreadDead(String threadName) {
        sEngineThreadDied = true;
        sEngineThreadDiedName = threadName;
        Log.e("StockfishNative", "Engine thread marked dead: " + threadName); // mobsf-ignore: android_logging
    }

    /** v1.2.1: 在引擎成功启动后清除死亡标记 */
    private void clearEngineThreadDeadFlag() {
        // round-47 (S2696 保留): 有意为之 —— sEngineThreadDied/sEngineThreadDiedName 是
        //   进程级静态标记（由静态方法 markEngineThreadDead 设置），实例方法负责在引擎
        //   重启成功后统一清零，故不改为 static 方法。
        sEngineThreadDied = false;
        sEngineThreadDiedName = null;
    }

    /**
     * v1.2.3 (S1141): Graceful sleep helper — sleeps {@code ms}, and on
     *   InterruptedException restores the thread's interrupt flag so callers
     *   can still observe the interrupt (via {@code isInterrupted()}) before
     *   returning. Extracted to eliminate the nested-try pattern flagged by
     *   SonarCloud java:S1141 and to keep the re-interrupt idiom consistent
     *   across all process-cleanup / ponder-stop grace sleeps.
     */
    private static void sleepGracefully(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private boolean isProcessAlive() {
        final Process p = engineProcess;
        if (p == null) return false;
        // v1.2.1 round-10 (review-D P3): Process.isAlive() is API 26+ only.
        //   Previously every call (heartbeat ~1Hz + every UCI send path) took
        //   the NoSuchMethodError hit on API 23-25 (minSdk=23). Pre-check
        //   SDK_INT so the common path (API 26+) is a direct virtual invoke
        //   with no try/catch overhead, and the legacy path uses exitValue()
        //   probing.
        // v1.2.4 round-152 (R10): snapshot engineProcess once to avoid NPE
        //   from concurrent teardown nulling the field between null-check and use.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return p.isAlive();
        }
        try {
            p.exitValue();
            return false;
        } catch (IllegalThreadStateException ex) {
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    // v1.0.2 FIX: Safe wrapper for Process.destroyForcibly() — that method is
    // API 26+ only, but our minSdk is 23. On API 23-25, fall back to a second
    // destroy() call (the OS will eventually reap the process). Also uses
    // isProcessAlive() instead of engineProcess.isAlive() for the same reason.
    private void destroyForciblySafe() {
        if (engineProcess == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                engineProcess.destroyForcibly();
            } else {
                // API 23-25: destroyForcibly() not available; second destroy()
                // call is a no-op if the process is already dead, but kicks
                // the OS to reap it if the first destroy() was graceful.
                engineProcess.destroy();
            }
        } catch (Exception ignored) {}
    }

    // v1.2.4 round-85 review-2 (PR #64 Major): engineGo/engineGoNewGame/
    //   engineGoTimed now carry the JS-side request identity (_aiMoveRequestId
    //   at dispatch time) so the onEngineGoStarted ack posted by the executor
    //   task names the request it belongs to — JS only re-syncs
    //   _currentAiRequestId for a task that is STILL the current request. See
    //   the engineGoInternal comment below for the closed stale-ack window.
    @JavascriptInterface
    public void engineGo(final String fen, final int level, final long requestId) {
        engineGoInternal(fen, level, false, requestId);
    }

    @JavascriptInterface
    public void engineGoNewGame(final String fen, final int level, final long requestId) {
        engineGoInternal(fen, level, true, requestId);
    }

    /**
     * v18.5.0: Go with a specific depth instead of movetime.
     *
     * v1.0.5 Rev55 FIX: This method is used by the JS layer for "deep eval"
     * (requestEngineEvalDeep / analyze-all). It enters STATE_EVAL — the same
     * state as engineEval — but was MISSING the applyEvalModeOptions() call
     * that engineEval has. Without it, a deep eval search ran with the
     * gameplay Contempt (default 24, biases scores by avoiding draws) and
     * the user's MultiPV setting (which may be >1, reducing depth). The
     * analysis was therefore BIASED and SHALLOWER than intended.
     *
     * Fix: call applyEvalModeOptions() before position+go (sets Contempt=0,
     * MultiPV=1, UCI_ShowWDL=true), matching engineEval. The bestmove
     * handler's STATE_EVAL branch already calls restoreGameplayOptions()
     * which restores the user's settings for the next gameplay search.
     */
    @JavascriptInterface
    public void engineGoDepth(final String fen, final int depth) {
        // v1.0.2 FIX (audit): use safeExecute to catch RejectedExecutionException
        // v1.2.3 round-30 (robustness): clamp depth to [1, MAX_REASONABLE_DEPTH]
        //   before sending to the engine. A JS bug passing depth=0 would cause
        //   the engine to return instantly with a poor move; depth>60 would
        //   cause an hours-long search. The MAX_REASONABLE_DEPTH constant (60)
        //   was previously only used for filtering info lines, not for
        //   clamping the go command.
        final int safeDepth = Math.max(1, Math.min(MAX_REASONABLE_DEPTH, depth));
        final long enqSeq = _cmdSeq.incrementAndGet(); // v1.2.3 round-44 (A3/A4)
        safeExecute(new Runnable() { // tag: engineGoDepth
            public void run() {
                if (!engineReady) {
                    postEngineError(ENGINE_ERROR_NOT_READY, null);
                    return;
                }
                if (compensateRacedStop(enqSeq, TAG_GO_DEPTH)) return; // v1.2.4 round-94 (P1-03)
                stopAndWaitForBestmove(TAG_GO_DEPTH);

                final long sessionAtStart = _engineSessionId;
                final long setupSeqAtStart = captureSetupSeq();
                synchronized (stateLock) {
                    currentState = STATE_EVAL;
                }
                _lastEvalFen = fen; // v1.2.3 round-49 (T1): see field doc — must be AFTER stopAndWaitForBestmove
                _storedEvalCp = null;
                _storedEvalMate = null;
                _lastEvalDepth = 0; _lastEvalSeldepth = 0; // v1.0.4 Rev33: reset seldepth too
                _storedWdlW = -1; _storedWdlD = -1; _storedWdlL = -1;
                _evalDepthLimit = safeDepth;
                forceFullStrength();
                // v1.0.5 Rev55: Apply eval-mode options for objective analysis.
                // Without this, deep eval used gameplay Contempt=24 (biased)
                // and the user's MultiPV (possibly >1, reducing depth).
                applyEvalModeOptions();
                if (stopArrivedDuringSetup(enqSeq, TAG_GO_DEPTH)) {
                    // round-97 (A07 / R97-X1): eval-mode options (Contempt=0,
                    //   MultiPV=1, UCI_AnalyseMode=true) were applied above.
                    //   handleBestMove() never runs on this path, and
                    //   engineStop()'s restore is gated by
                    //   _goIssuedForCurrentState — which round-96 R96-X1 now
                    //   keeps FALSE throughout setup. Without this call those
                    //   options leak into the NEXT gameplay search. The batch
                    //   guard matches handleBestMove()/engineStop().
                    if (!_evalDeepBatchActive) {
                        try { restoreGameplayOptions(); }
                        catch (Exception ro) { Log.w(TAG, LOG_SETUP_RESTORE_FAILED, ro); }
                    }
                    return;
                }
                if (!sendPositionFen(fen)) {
                    rollbackFailedPositionSetup(sessionAtStart, setupSeqAtStart, false, true);
                    return;
                }
                // v1.2.4 round-154 (B34): a go that never reached the engine leaves no search — the
                //   EVAL state must not survive it (its results/restore bookkeeping would misfire).
                // round-167 (K72): the rollback only runs while this task still owns the session
                //   and setup generation, so it cannot clear a newer search's state.
                if (!sendUciCommand("go depth " + safeDepth, enqSeq)) {
                    rollbackFailedPositionSetup(sessionAtStart, setupSeqAtStart, false, true);
                }
            }
        }, TAG_GO_DEPTH);
    }

    private void stopAndWaitForBestmove(String callerTag) {
        // round-95 (C9): any in-flight search is being stopped/consumed here;
        //   the next "go" is not issued yet.
        _goIssuedForCurrentState = false;
        // v18.6.0: Skip stop/wait entirely when engine is idle — avoids unnecessary
        // latch allocation and 1-second timeout when no search is running.
        // v1.2.3 round-52 (T6): no longer clears _discardingPonderBestmove here.
        //   The v1.2.1 clear targeted stale-flag residue, but it also disarmed a
        //   LEGITIMATELY armed flag whose stale bestmove was still in flight:
        //   engineStop()/stopPonder() reset currentState to STATE_NONE before
        //   their "stop"'s bestmove arrives, so a task entering via this fast
        //   path cleared the flag and the in-flight stale bestmove then fell
        //   through to handleBestMove under the NEXT search's state and
        //   _lastEvalFen — a mislabeled stale result that passes even the
        //   round-49/52 fen identity checks. Real residue is already cleared by
        //   the latch-consumption path, the reader discard path, and
        //   resetEngineRuntimeState() on engine restart.
        // v1.2.4 round-163 (C3-2): read and clear _isPondering under the same ownership
        //   lock used by the reader, so a stale bestmove can never clear a newer ponder.
        boolean _wasPondering;
        synchronized (_discardFlagLock) {
            _wasPondering = _isPondering;
            if (_wasPondering) _isPondering = false;
        }
        if (currentState == STATE_NONE && !_wasPondering) {
            synchronized (_discardFlagLock) {
                _goSetupSeq++;
            }
            return;
        }

        if (_wasPondering) {
            // v1.2.1 round-10 (review-D P2): set _discardingPonderBestmove under
            //   _discardFlagLock so the reader thread's check-and-clear is
            //   atomic w.r.t. this set. Previously the bare write raced with
            //   the reader's locked clear.
            synchronized (_discardFlagLock) {
                // v1.2.4 round-171 (#36): one discard for the stopped ponder and record the
                //   dispatch as accounted, so a later stop path cannot arm a second discard for
                //   the same bestmove (unclaimed ledger: _goClaimSeq < _goDispatchSeq).
                // v1.2.4 round-172 (E1): only an UNCLAIMED dispatch owes a discard. When the
                //   reader already claimed this ponder's bestmove (_goClaimSeq == _goDispatchSeq)
                //   arming another pending discard would swallow the NEXT search's bestmove.
                //   Do NOT re-read _goIssuedForCurrentState here — it was cleared at method
                //   entry (round-95 C9); _wasPondering itself already proves a go was submitted.
                if (_goClaimSeq < _goDispatchSeq) {
                    _pendingBestmoveDiscards++;
                    _goClaimSeq = _goDispatchSeq;
                }
            }
            synchronized (stateLock) {
                currentState = STATE_NONE;
            }
            sendUciCommand("stop");
            sleepGracefully(PONDER_STOP_GRACE_MS);
            synchronized (_discardFlagLock) {
                _goSetupSeq++;
            }
            // FIX: After stopping ponder, the engine is now idle (bestmove was discarded).
            // Previously, the code fell through to create a new latch and send "stop" again,
            // but the engine already sent its bestmove (which was discarded). The new latch
            // never gets counted down, causing a 1-second timeout stall on every transition
            // out of ponder (entering review, starting eval, etc.). Now we return early.
            return;
        }

        final CountDownLatch stopLatch = new CountDownLatch(1);
        synchronized (_stopLatchLock) {
            _stopLatch = stopLatch;
            sendUciCommand("stop");
        }
        boolean _discardArmedForWait = false;
        boolean _latchConsumedByReader = false;
        boolean _stopWaitAnswered = false;
        try {
            final boolean _latchAnswered = stopLatch.await(1, TimeUnit.SECONDS);
            _stopWaitAnswered = _latchAnswered;
            if (!_latchAnswered) {
                // v1.0.7 PHASE 19 (bug fix): Engine didn't respond to "stop" within
                // 1 second — likely a frozen/zombie engine. Set the discard flag so
                // the eventual late bestmove is NOT routed to handleBestMove as a
                // real move. Without this, a late bestmove from the stopped search
                // could corrupt the next position's game state (the bestmove is for
                // the OLD position, not the new one the user is now on).
                // v1.1.0 Phase 58: P0 concurrency fix — only set the discard flag if
                //   we STILL own the latch. If the bestmove handler already captured
                //   and cleared _stopLatch (race-free under _stopLatchLock), then
                //   the bestmove was actually received just before our timeout fired
                //   — in that case the late bestmove was already consumed by the
                //   handler and we must NOT arm the discard flag (it would
                //   incorrectly discard the NEXT legitimate bestmove).
                // v1.2.1 round-9: Fixed lock mismatch — the discard flag is read
                //   and cleared by the bestmove reader thread under _discardFlagLock
                //   (line ~1871), so the write here MUST also be under
                //   _discardFlagLock to provide mutual exclusion. Previously this
                //   write was under _stopLatchLock (the wrong lock), creating a
                //   TOCTOU window where the reader could observe a stale `false`
                //   value while this write was in flight, or vice versa.
                synchronized (_stopLatchLock) {
                    if (_stopLatch == stopLatch) {
                        // We still own it — bestmove hasn't arrived within 1s.
                        _stopLatch = null;
                        // v1.2.3 round-52 (T6): distinguish the timeout cause.
                        //   (a) Engine frozen mid-search: currentState is still
                        //       a search state — a late bestmove IS coming, so
                        //       the discard flag must be armed (as before).
                        //   (b) The "stop" raced with NATURAL completion: the
                        //       search finished on its own and its bestmove was
                        //       already consumed by handleBestMove (which resets
                        //       currentState to STATE_NONE) just before our latch
                        //       was installed — the "stop" went to an IDLE engine
                        //       and NO late bestmove exists. Arming the flag here
                        //       would silently eat the NEXT search's legitimate
                        //       bestmove: the new position's eval/AI move would
                        //       never arrive (the round-52 "stale eval shown,
                        //       then stuck analyzing" failure chain).
                        //       engineStop()/stopPonder() arm the flag themselves
                        //       when they reset state, so a genuinely in-flight
                        //       stale bestmove is still discarded.
                        // v1.2.4 round-161 (N31): a go result that was ALREADY CLAIMED by the
                        //   bestmove handler is not an unclaimed search — only an unclaimed dispatch
                        //   owes a late result.
                        // v1.2.4 round-171 (#36): arm the discard for EVERY unclaimed dispatch, even
                        //   when a hard stop already reset currentState to STATE_NONE. Checking the
                        //   state here left the late bestmove un-discarded, and the finally block's
                        //   unconditional _goClaimSeq push then let the NEXT search claim that stale
                        //   result under its own identity. The unclaimed ledger is the source of truth.
                        boolean _discardArmedNow = false;
                        synchronized (_discardFlagLock) {
                            if (_goClaimSeq < _goDispatchSeq) {
                                _pendingBestmoveDiscards++;
                                _goClaimSeq = _goDispatchSeq;
                                _discardArmedForWait = true;
                            }
                            _discardArmedNow = _discardArmedForWait;
                        }
                        if (_discardArmedNow) {
                            Log.w(TAG, callerTag + ": stopAndWaitForBestmove timed out — discarding late bestmove"); // mobsf-ignore: android_logging
                        } else {
                            Log.d(TAG, callerTag + ": stopAndWaitForBestmove timed out but the go result was already consumed (claim resolved) — no discard needed");
                        }
                        // v1.2.3 P2 (Round 17 P2-5): After a stop-timeout, check
                        //   whether the engine process is actually alive. A
                        //   frozen-but-alive engine will recover on its own (the
                        //   discard flag handles the late bestmove); a DEAD
                        //   process needs proactive recovery, otherwise the next
                        //   call will fail with "Engine not ready" and the user
                        //   has to manually restart. Marking the thread dead
                        //   triggers the heartbeat's Check-0 recovery path.
                        if (engineProcess != null && !isProcessAlive()) {
                            Log.e(TAG, callerTag + ": stop timeout + engine process dead — marking for recovery"); // mobsf-ignore: android_logging
                            engineReady = false;
                            try {
                                markEngineThreadDead("stopAndWaitForBestmove(" + callerTag + ")");
                            } catch (Exception t) {
                                Log.w(TAG, "markEngineThreadDead call failed", t);
                            }
                        }
                    } else {
                        // bestmove handler already claimed the latch just before our
                        // timeout — the late bestmove was already consumed. Do NOT
                        // arm the discard flag.
                        Log.d(TAG, callerTag + ": stopAndWaitForBestmove timed out but bestmove was already consumed (race resolved)"); // mobsf-ignore: android_logging
                        _latchConsumedByReader = true;
                    }
                }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt(); // v1.2.0 Phase 73: re-interrupt
            Log.w(TAG, callerTag + ": interrupted waiting for stop bestmove"); // mobsf-ignore: android_logging
        } finally {
            synchronized (_stopLatchLock) {
                if (_stopLatch == stopLatch) {
                    _stopLatch = null;
                }
            }
        }
        synchronized (_discardFlagLock) {
            // v1.2.4 round-162 (N05): the stop/wait has CONCLUDED the in-flight search —
            // either the reader claimed its bestmove during the wait, or the timeout path
            // armed the discard flag for a late one.
            // v1.2.4 round-171 (#36): advance _goClaimSeq ONLY when this wait actually accounted
            // the dispatch (latch answered, reader claimed it, or a discard was registered).
            // When a hard stop released the wait without either, advancing here would let the
            // late bestmove be claimed by the NEXT search's identity.
            if (_goClaimSeq < _goDispatchSeq
                    && (_latchConsumedByReader || _discardArmedForWait || _stopWaitAnswered)) {
                _goClaimSeq = _goDispatchSeq;
            }
            _goSetupSeq++;
        }
        // v1.0.8 PHASE 49: removed the dead `_timedOut` local boolean (was
        //   assigned true on timeout but never read — the _discardingPonderBestmove
        //   flag is the real signal consumers check).
    }

    /**
     * v1.2.4 round-100 (T-20): the "ucinewgame + isready" handshake, extracted
     *   from engineGoInternal() and engineGoTimed(). Both carried a VERBATIM
     *   copy of the same block (only the comment differed), so a fix applied
     *   to one of them silently did not apply to the other.
     *
     *   UCI ORDER (unchanged): the caller MUST invoke this BEFORE
     *   setGameDifficulty(level). "ucinewgame" resets the engine's search
     *   state, so it has to precede the new game's option set — otherwise the
     *   engine keeps the previous game's strength / ponder settings.
     *
     *   @param callerTag log tag identifying the calling command.
     */
    private void awaitReadyAfterNewGame(String callerTag) {
        sendUciCommand("ucinewgame");
        final ReadyOkRequest request = newReadyOkRequest(new CountDownLatch(1), null);
        synchronized (_readyOkLock) {
            _pendingReadyOkRequests.add(request);
            if (!sendUciCommand(UCI_ISREADY)) {
                _pendingReadyOkRequests.remove(request);
                request.cancelForTeardown();
                Log.w(TAG, callerTag + ": could not send isready after ucinewgame"); // mobsf-ignore: android_logging
                return;
            }
        }
        awaitReadyOkRequest(request, 5000L, "ucinewgame (" + callerTag + ")");
    }
    private void engineGoInternal(final String fen, final int level, final boolean needNewGame,
                                  final long requestId) {
        // v1.0.2 FIX (audit): use safeExecute to catch RejectedExecutionException
        final long enqSeq = _cmdSeq.incrementAndGet(); // v1.2.3 round-44 (A3/A4)
        safeExecute(new Runnable() { // tag: engineGoInternal
            public void run() {
                if (!engineReady) {
                    postEngineError(ENGINE_ERROR_NOT_READY, null);
                    return;
                }
                if (compensateRacedStop(enqSeq, TAG_GO_INTERNAL)) return; // v1.2.4 round-94 (P1-03)
                stopAndWaitForBestmove(TAG_GO_INTERNAL);

                final long sessionAtStart = _engineSessionId;
                final long setupSeqAtStart = captureSetupSeq();
                synchronized (stateLock) {
                    currentState = STATE_GO;
                }
                // v1.2.4 round-85 review-2 (PR #64 Major): ack the JS request-identity
                //   guard WITH the dispatch-time request id — posted AFTER the previous
                //   search was stopped and drained (stopAndWaitForBestmove above) and
                //   immediately BEFORE the new position+go is sent below. JS
                //   (game-logic.js onEngineGoStarted) re-syncs
                //   _currentAiRequestId ONLY when the ack's id still equals
                //   _aiMoveRequestId — the round-85 ack carried no identity, so a
                //   task from game A that executed after the user switched to
                //   game B blindly re-synced to B's request id and A's bestmove
                //   then passed onBestMove's identity guard and executed on B's
                //   position (R77 BUG-01 stale-bestmove-across-games residual
                //   window). A superseded task's ack is now ignored by JS and
                //   its late bestmove fails the guard and is discarded.
                // v1.2.4 round-124 (B10-11): the start receipt is posted only AFTER the
                //   `go` was actually written (below). A failed write used to leave the
                //   page believing a search had started and waiting for the 360 s safety
                //   timer; it now receives onEngineGoFailed(requestId) instead.
                if (needNewGame) {
                    // v1.2.4 round-100 (T-20): the ucinewgame + isready handshake
                    //   now lives in ONE helper (see awaitReadyAfterNewGame).
                    awaitReadyAfterNewGame(TAG_GO_INTERNAL);
                }
                // v1.1.0 Phase 56: Send setGameDifficulty BEFORE position fen
                //   (consistency with engineGoTimed — cleaner UCI ordering).
                setGameDifficulty(level);
                if (stopArrivedDuringSetup(enqSeq, TAG_GO_INTERNAL)) return;
                // v1.2.4 round-139i: a failed position write ends the request here — the engine
                //   would otherwise search the previous position under this request id.
                if (!sendPositionFen(fen)) {
                    rollbackFailedPositionSetup(sessionAtStart, setupSeqAtStart, false, false);
                    postGoFailedUnlessCancelled(requestId, enqSeq);
                    return;
                }
                int movetime = (level >= 1 && level < MOVETIME_MAP.length) ? MOVETIME_MAP[level] : 5000;
                beginGoStartAck(enqSeq, requestId);
                try {
                    if (sendUciCommand("go movetime " + movetime, enqSeq)) {
                        postJsCallback("onEngineGoStarted(" + requestId + ")");
                        endGoStartAckAndDeliverEarly(enqSeq);
                    } else {
                        cancelGoStartAck(enqSeq);
                        // round-167 (K72): only a search that still owns the session may clear its state.
                        rollbackFailedPositionSetup(sessionAtStart, setupSeqAtStart, false, false);
                        // v1.2.4 round-134: a go CANCELLED by a stop never reached the engine —
                        //   reporting it as a write failure shows a bogus toast (e.g. on resign).
                        //   Both cancel paths inside sendUciCommand() need a stop that landed after
                        //   this task was enqueued, which is exactly what _lastStopSeq records.
                        postGoFailedUnlessCancelled(requestId, enqSeq);
                    }
                } finally {
                    cancelGoStartAck(enqSeq);
                }
            }
        }, TAG_GO_INTERNAL);
    }

    /**
     * v1.0.4 LATEST: Timed-game engine go — sends "go" with wtime/btime/winc/binc
     * so Stockfish 18 manages its own time allocation per the time control.
     *
     * Per UCI protocol, the engine uses these parameters to decide how long to
     * search. For Fischer increment, winc/binc > 0. For sudden death, winc/binc=0.
     * For Bronstein/US delay, the delay is NOT passed to the engine (the engine
     * doesn't know about delays; the app handles delay deduction separately).
     *
     * The difficulty level still controls UCI_LimitStrength / Skill Level via
     * setGameDifficulty(), so timed games remain playable at all levels.
     *
     * @param fen current position FEN
     * @param level difficulty level (1-8)
     * @param needNewGame whether to send ucinewgame first
     * @param wtimeMs White's remaining clock time in milliseconds
     * @param btimeMs Black's remaining clock time in milliseconds
     * @param wincMs White's increment per move in milliseconds (Fischer only)
     * @param bincMs Black's increment per move in milliseconds (Fischer only)
     * @param requestId JS-side AI request id at dispatch time — carried into the
     *          onEngineGoStarted ack so JS can reject acks from superseded
     *          queued tasks (round-85 review-2, PR #64 Major)
     */
    @JavascriptInterface
    public void engineGoTimed(final String fen, final int level, final boolean needNewGame,
                               final long wtimeMs, final long btimeMs,
                               final long wincMs, final long bincMs,
                               final long requestId) {
        // v1.2.3 round-33 (PR52 v3 #4.1.2): capture the call timestamp BEFORE
        //   safeExecute so the queue wait is INCLUDED in setupElapsedMs. The
        //   previous code captured _callTimeMs inside the executor runnable,
        //   which meant any time spent waiting in the single-thread executor
        //   queue (e.g., behind another engineGoTimed call) was excluded —
        //   the engine received a stale clock value and could over-allocate
        //   search time, searching past the GUI's 0-mark. Capturing outside
        //   the runnable ensures setupElapsedMs reflects the true elapsed
        //   time since JS called us.
        final long _callTimeMs = SystemClock.elapsedRealtime();
        final long enqSeq = _cmdSeq.incrementAndGet(); // v1.2.3 round-44 (A3/A4)
        safeExecute(new Runnable() { // tag: engineGoTimed
            public void run() {
                if (!engineReady) {
                    postEngineError(ENGINE_ERROR_NOT_READY, null);
                    return;
                }
                // v1.0.4 Rev35 TIMED-GAME FIX: Record the JS-side clock snapshot
                // timestamp so we can deduct the elapsed setup time (stopAndWait +
                // ucinewgame + readyok wait) from the wtime/btime we finally send
                // to the engine. Previously, the engine received the STALE clock
                // value from when JS called engineGoTimed() — but by the time
                // "go" is actually sent, the real clock has decreased (by up to
                // 1s for stopAndWait, up to 5s for ucinewgame+readyok). The engine
                // then over-allocates search time, searching past the GUI's 0-mark.
                // v1.2.3 round-33: _callTimeMs is now captured OUTSIDE the runnable
                //   (above safeExecute) so the queue wait is included.

                if (compensateRacedStop(enqSeq, TAG_GO_TIMED)) return; // v1.2.4 round-94 (P1-03)
                stopAndWaitForBestmove(TAG_GO_TIMED);

                final long sessionAtStart = _engineSessionId;
                final long setupSeqAtStart = captureSetupSeq();
                synchronized (stateLock) {
                    currentState = STATE_GO;
                }
                // v1.2.4 round-85 review-2 (PR #64 Major): same identity-carrying
                //   ack as engineGoInternal — JS's onEngineGoStarted(requestId)
                //   re-syncs _currentAiRequestId HERE (old search drained, new go
                //   about to be sent) ONLY when requestId is still the current
                //   request, never inside doAIMove() and never for a superseded
                //   queued task, so stale pre-drain bestmoves cannot pass the
                //   identity guard. See game-logic.js's request-epoch block
                //   comment for the full invariant.
                // v1.2.4 round-124 (B10-11): the start receipt follows a successful
                //   `go` write (below); a failed write posts the failure receipt.
                if (needNewGame) {
                    // v1.2.4 round-100 (T-20): the ucinewgame + isready handshake
                    //   now lives in ONE helper (see awaitReadyAfterNewGame).
                    awaitReadyAfterNewGame(TAG_GO_TIMED);
                }
                // v1.1.0 Phase 56: Send setGameDifficulty BEFORE position fen.
                //   Previously, setGameDifficulty was called BETWEEN position fen
                //   and go — UCI commands are processed in order by the engine,
                //   so this worked, but it's cleaner per the UCI spec to send
                //   all setoption commands BEFORE position fen (the spec
                //   recommends setoption be sent during initialization or before
                //   position/go). This also ensures the engine applies the
                //   difficulty settings to the search from the very start.
                setGameDifficulty(level);
                // v1.2.4 round-139i: same guard as engineGoInternal.
                if (!sendPositionFen(fen)) {
                    rollbackFailedPositionSetup(sessionAtStart, setupSeqAtStart, false, false);
                    postGoFailedUnlessCancelled(requestId, enqSeq);
                    return;
                }

                // v1.0.4 Rev35: Re-compute the clock values to send, deducting
                // the setup overhead (time elapsed since JS called us). This
                // ensures the engine gets the ACTUAL remaining time, not the
                // stale snapshot. We also add a safety margin (engineMoveOverhead,
                // default 30ms but user-configurable up to 10s) to avoid the
                // engine's bestmove arriving AFTER the GUI clock hits 0.
                long setupElapsedMs = Math.max(0, SystemClock.elapsedRealtime() - _callTimeMs);
                // v1.2.3 round-44 (A15): removed the 6s clamp — deducting the
                //   TRUE elapsed setup from the clock is always correct; the
                //   clamp let the engine over-allocate by (elapsed-6s) after
                //   pathologically slow starts, risking a flag-fall. The
                //   Math.max(0,...) above guards clock regressions.
                if (setupElapsedMs > 6000) {
                    Log.w(TAG, "engineGoTimed: setup took " + setupElapsedMs + "ms (>6s) — deducting full amount from clock"); // mobsf-ignore: android_logging
                } // mobsf-ignore: android_logging
                long safetyMarginMs = Math.max(50, engineMoveOverhead); // at least 50ms
                // v1.2.4 round-162 (N09): only the SIDE TO MOVE loses time while the native
                //   setup waits (stop/ucinewgame/isready) — the opponent's clock is frozen.
                //   Deduct the elapsed setup from the mover only; the other side keeps the
                //   value JS computed.
                final String[] _fenParts = (fen != null) ? fen.trim().split("\\s+") : new String[0];
                final boolean _whiteToMove = _fenParts.length > 1 && "w".equals(_fenParts[1]);
                long _wtime = Math.max(0, wtimeMs - (_whiteToMove ? (setupElapsedMs + safetyMarginMs) : 0L));
                long _btime = Math.max(0, btimeMs - (_whiteToMove ? 0L : (setupElapsedMs + safetyMarginMs)));
                long _winc = Math.max(0, wincMs);
                long _binc = Math.max(0, bincMs);
                // UCI go command with time management. Stockfish 18 will allocate
                // search time intelligently based on remaining clock + increment.
                if (stopArrivedDuringSetup(enqSeq, TAG_GO_TIMED)) return;
                beginGoStartAck(enqSeq, requestId);
                try {
                    if (sendUciCommand("go wtime " + _wtime + " btime " + _btime +
                                   " winc " + _winc + " binc " + _binc, enqSeq)) {
                        postJsCallback("onEngineGoStarted(" + requestId + ")");
                        endGoStartAckAndDeliverEarly(enqSeq);
                    } else {
                        cancelGoStartAck(enqSeq);
                        // round-167 (K72): ownership-guarded failed-go rollback (see engineGoInternal).
                        rollbackFailedPositionSetup(sessionAtStart, setupSeqAtStart, false, false);
                        // v1.2.4 round-134: see engineGoInternal — a stop-cancelled go is not a
                        //   write failure.
                        postGoFailedUnlessCancelled(requestId, enqSeq);
                    }
                } finally {
                    cancelGoStartAck(enqSeq);
                }
                if (setupElapsedMs > 100) {
                    Log.i(TAG, "engineGoTimed: setup took " + setupElapsedMs + "ms, deducted from clock; wtime=" + _wtime + " btime=" + _btime + " margin=" + safetyMarginMs);
                } // mobsf-ignore: android_logging
            }
        }, TAG_GO_TIMED);
    }

    @JavascriptInterface
    public void engineHint(final String fen) {
        // v1.0.2 FIX (audit): use safeExecute to catch RejectedExecutionException
        final long enqSeq = _cmdSeq.incrementAndGet(); // v1.2.3 round-44 (A3/A4)
        safeExecute(new Runnable() { // tag: engineHint
            public void run() {
                if (!engineReady) {
                    postEngineError(ENGINE_ERROR_NOT_READY, null);
                    return;
                }
                if (compensateRacedStop(enqSeq, TAG_HINT)) return; // v1.2.4 round-94 (P1-03)
                stopAndWaitForBestmove(TAG_HINT);

                final long sessionAtStart = _engineSessionId;
                final long setupSeqAtStart = captureSetupSeq();
                synchronized (stateLock) {
                    currentState = STATE_HINT;
                }
                forceFullStrength();
                if (stopArrivedDuringSetup(enqSeq, TAG_HINT)) return;
                if (!sendPositionFen(fen)) {
                    rollbackFailedPositionSetup(sessionAtStart, setupSeqAtStart, false, true);
                    return;
                }
                // v1.2.4 round-154 (B34): same failed-go rollback as the eval paths.
                // round-167 (K72): ownership-guarded like the other failed-go rollbacks.
                if (!sendUciCommand("go movetime 5000", enqSeq)) {
                    rollbackFailedPositionSetup(sessionAtStart, setupSeqAtStart, false, true);
                }
            }
        }, TAG_HINT);
    }

    @JavascriptInterface
    public void engineEval(final String fen) {
        // v1.0.2 FIX (audit): use safeExecute to catch RejectedExecutionException
        final long enqSeq = _cmdSeq.incrementAndGet(); // v1.2.3 round-44 (A3/A4)
        safeExecute(new Runnable() { // tag: engineEval
            public void run() {
                if (!engineReady) {
                    postEngineError(ENGINE_ERROR_NOT_READY, null);
                    return;
                }
                if (compensateRacedStop(enqSeq, TAG_EVAL)) return; // v1.2.4 round-94 (P1-03)
                stopAndWaitForBestmove(TAG_EVAL);

                final long sessionAtStart = _engineSessionId;
                final long setupSeqAtStart = captureSetupSeq();
                synchronized (stateLock) {
                    currentState = STATE_EVAL;
                }
                _lastEvalFen = fen; // v1.2.3 round-49 (T1): see field doc — must be AFTER stopAndWaitForBestmove
                _storedEvalCp = null;
                _storedEvalMate = null;
                _lastEvalDepth = 0; _lastEvalSeldepth = 0; // v1.0.4 Rev33: reset seldepth too
                _storedWdlW = -1; _storedWdlD = -1; _storedWdlL = -1;
                _evalDepthLimit = 15;
                forceFullStrength();
                // v1.0.4 Rev32 UCI EVAL OPTIMIZATION (per SF18 eval best-practices):
                //   1. Set Contempt=0 for objective evaluation (default 24 biases scores
                //      by avoiding draws — distorts analysis. See SF18 docs §4, §11).
                //   2. Set MultiPV=1 for max search depth (MultiPV>1 reduces depth).
                //   3. Ensure UCI_ShowWDL=true for Win/Draw/Loss probability output.
                // These are set BEFORE `position`+`go` so they apply to this search.
                // After the eval, the next gameplay search will re-set MultiPV/Contempt
                // via setGameDifficulty() / applySettings() as needed.
                applyEvalModeOptions();
                if (stopArrivedDuringSetup(enqSeq, TAG_EVAL)) {
                    // round-97 (A07 / R97-X1): eval-mode options (Contempt=0,
                    //   MultiPV=1, UCI_AnalyseMode=true) were applied above.
                    //   handleBestMove() never runs on this path, and
                    //   engineStop()'s restore is gated by
                    //   _goIssuedForCurrentState — which round-96 R96-X1 now
                    //   keeps FALSE throughout setup. Without this call those
                    //   options leak into the NEXT gameplay search. The batch
                    //   guard matches handleBestMove()/engineStop().
                    if (!_evalDeepBatchActive) {
                        try { restoreGameplayOptions(); }
                        catch (Exception ro) { Log.w(TAG, LOG_SETUP_RESTORE_FAILED, ro); }
                    }
                    return;
                }
                if (!sendPositionFen(fen)) {
                    rollbackFailedPositionSetup(sessionAtStart, setupSeqAtStart, false, true);
                    return;
                }
                // v1.2.4 round-154 (B34): same failed-go rollback as engineGoDepth.
                // round-167 (K72): ownership-guarded like the other failed-go rollbacks.
                if (!sendUciCommand("go depth 15", enqSeq)) {
                    rollbackFailedPositionSetup(sessionAtStart, setupSeqAtStart, false, true);
                }
            }
        }, TAG_EVAL);
    }

    @JavascriptInterface
    public void engineEvalDeep(final String fen) {
        // v1.0.2 FIX (audit): use safeExecute to catch RejectedExecutionException
        final long enqSeq = _cmdSeq.incrementAndGet(); // v1.2.3 round-44 (A3/A4)
        safeExecute(new Runnable() { // tag: engineEvalDeep
            public void run() {
                if (!engineReady) {
                    postEngineError(ENGINE_ERROR_NOT_READY, null);
                    return;
                }
                if (compensateRacedStop(enqSeq, TAG_EVAL_DEEP)) return; // v1.2.4 round-94 (P1-03)
                stopAndWaitForBestmove(TAG_EVAL_DEEP);

                final long sessionAtStart = _engineSessionId;
                final long setupSeqAtStart = captureSetupSeq();
                synchronized (stateLock) {
                    currentState = STATE_EVAL;
                }
                _storedEvalCp = null;
                _storedEvalMate = null;
                _lastEvalDepth = 0; _lastEvalSeldepth = 0; // v1.0.4 Rev33: reset seldepth too
                _storedWdlW = -1; _storedWdlD = -1; _storedWdlL = -1;
                _evalDepthLimit = 22;
                _lastEvalFen = fen; // v1.2.3 round-49 (T1): record AFTER stopAndWaitForBestmove — see field doc
                // v1.2.3 P1 (Round 17 P1-3 / Round 18 A-P1-2): Skip the
                //   forceFullStrength() + applyEvalModeOptions() setoption
                //   storm when inside a batch — the batch's begin-hook already
                //   set these once, and they don't change between steps.
                //   5 setoptions × N steps = 5N UCI round-trips saved.
                if (!_evalDeepBatchActive || !_evalOptionsApplied) {
                    forceFullStrength();
                    // v1.0.4 Rev32 UCI EVAL OPTIMIZATION: same as engineEval —
                    // Contempt=0, MultiPV=1, UCI_ShowWDL=true for objective deep eval.
                    applyEvalModeOptions();
                    // round-108 (R-01): the batch flag alone is not enough — during the
                    //   window between the begin task's flag-set and its
                    //   applyEvalModeOptions() the live engine still holds gameplay
                    //   options, so a step arriving then must apply for itself.
                }
                if (stopArrivedDuringSetup(enqSeq, TAG_EVAL_DEEP)) {
                    // round-97 (A07 / R97-X1): eval-mode options (Contempt=0,
                    //   MultiPV=1, UCI_AnalyseMode=true) were applied above.
                    //   handleBestMove() never runs on this path, and
                    //   engineStop()'s restore is gated by
                    //   _goIssuedForCurrentState — which round-96 R96-X1 now
                    //   keeps FALSE throughout setup. Without this call those
                    //   options leak into the NEXT gameplay search. The batch
                    //   guard matches handleBestMove()/engineStop().
                    if (!_evalDeepBatchActive) {
                        try { restoreGameplayOptions(); }
                        catch (Exception ro) { Log.w(TAG, LOG_SETUP_RESTORE_FAILED, ro); }
                    }
                    return;
                }
                if (!sendPositionFen(fen)) {
                    rollbackFailedPositionSetup(sessionAtStart, setupSeqAtStart, false, true);
                    return;
                }
                // v1.2.4 round-138: a stop that landed at the write boundary makes sendUciCommand
                //   return false — no search started, so the wake lock must NOT be re-armed.
                if (sendUciCommand("go depth 22", enqSeq)) {
                    // v1.2.3 round-51 (BG-2): re-arm the EngineService partial wake lock
                    //   on every batch step dispatch. Steps arrive 5-15s apart, so the
                    //   30-minute lock can never lapse while a background analyze-all
                    //   batch is actually progressing (a 100+ step batch can exceed
                    //   30 min total). No-op when the service/wake lock doesn't exist.
                    EngineService.refreshWakeLock();
                }
            }
        }, TAG_EVAL_DEEP);
    }

    /**
     * v1.2.3 P1 (Round 17 P1-3 / Round 18 A-P1-2): Begin a batch of
     * engineEvalDeep() calls. Sets the eval-mode UCI options once
     * (forceFullStrength + applyEvalModeOptions) and marks the batch active
     * so subsequent engineEvalDeep() calls skip the per-step setoption storm.
     * Caller MUST pair with engineEvalDeepEndBatch() to restore gameplay
     * options (applySettings). Safe to call when the engine is not ready —
     * the flag is set but the option application is skipped; the first
     * engineEvalDeep() will then fail-fast with onEngineError.
     */
    @JavascriptInterface
    public void engineEvalDeepBeginBatch() {
        _evalDeepBatchRequested = true;
        final long beginSeq = _evalDeepBatchSeq.incrementAndGet();   // round-95 (C11) / round-98 B-01
        _evalDeepBatchRequestedSeq = beginSeq;   // round-115 (P1-9): request identity
        safeExecute(new Runnable() { // tag: engineEvalDeepBeginBatch
            public void run() {
                if (!engineReady) {
                    // v1.2.4 round-94 (P1-06): clear on fail-fast too — a
                    //   "flag stays set" here silently disabled eval-mode
                    //   options for every later eval on this engine.
                    // v1.2.4 round-115 (P1-9): only THIS begin's own state may be
                    //   cleared; a newer begin that already owns the request keeps it.
                    synchronized (_evalOptionLock) {
                        if (_evalDeepBatchRequestedSeq == beginSeq) {
                            _evalDeepBatchRequested = false;
                        }
                        if (_evalDeepBatchActiveSeq == beginSeq) {
                            _evalDeepBatchActive = false;
                            _evalOptionsApplied = false;
                            _evalDeepBatchActiveSeq = -1;
                            _evalOptionEpoch.incrementAndGet();
                        }
                    }
                    return;
                }
                // Ownership moves to the executor: the flag is set INSIDE the
                // task, so task rejection can no longer leak a stuck true.
                // v1.2.4 round-105 (T-02): flag-set + option application is ONE atomic
                //   unit against engineStop() restore -- see _evalOptionLock.
                final long epochAtBegin;   // round-115 (P2-11): captured inside the lock
                synchronized (_evalOptionLock) {
                    // v1.2.4 round-108 (R-01): the critical section is reduced to the
                    //   flag writes. That is all T-02 needed: engineStop()'s
                    //   "stateBefore == STATE_EVAL && !_evalDeepBatchActive" check and
                    //   its restoreGameplayOptions() stay atomic against this flag-set,
                    //   so a stop landing between them can no longer push gameplay
                    //   options onto an already-active batch. Everything below
                    //   (stopAndWaitForBestmove / forceFullStrength /
                    //   applyEvalModeOptions) is engine I/O and now runs OUTSIDE the
                    //   lock — engineStop() no longer queues behind ~7s of it.
                    //   _evalOptionsApplied is cleared here so engineEvalDeep() knows
                    //   the live engine still holds gameplay options until
                    //   applyEvalModeOptions() returns.
                    _evalDeepBatchActive = true;
                    _evalDeepBatchActiveSeq = beginSeq;   // round-95 (C11)
                    _evalOptionsApplied = false;
                    epochAtBegin = _evalOptionEpoch.get();   // round-115 (P2-11) / round-117 (R117-02)
                }
                // ---- everything below runs OUTSIDE _evalOptionLock (round-108 R-01) ----
                // Stop any in-flight gameplay search before changing options.
                //   Concurrent with engineStop()'s own stop, which is idempotent.
                stopAndWaitForBestmove(TAG_EVAL_DEEP_BEGIN);
                    // v1.2.3 round-58 (ghost-EVAL fix): do NOT set
                    //   currentState = STATE_EVAL here. No search is running yet
                    //   — beginBatch only applies UCI options. The premature
                    //   EVAL state made the FIRST engineEvalDeep()'s
                    //   stopAndWaitForBestmove misread an IDLE engine as
                    //   "search in flight": it sent "stop", waited out the full
                    //   1s latch timeout, and — per the round-52 T6 rule
                    //   (state != STATE_NONE ⇒ a late bestmove is coming) — armed
                    //   _discardingPonderBestmove. No late bestmove existed, so
                    //   the armed flag ate the FIRST batch step's REAL bestmove
                    //   (exactly the failure the T6 comment predicted: "eval
                    //   never completes until the JS safety timer fires"). The
                    //   user saw: batch starts, ~60-75s of silence, step-0
                    //   skipped by the safety timer, then every later step fine
                    //   (the discard had reset state to NONE, so step 2+ took
                    //   the idle fast-path). engineEvalDeep() sets STATE_EVAL
                    //   itself immediately before "go depth 22" — the correct
                    //   moment.
                forceFullStrength();
                applyEvalModeOptions();
                // round-108 (R-01) + round-115 (P2-11): the window closes only now —
                //   the live engine finally holds eval options. The publish happens
                //   under _evalOptionLock with an epoch check: a stop/restore that
                //   landed while applyEvalModeOptions() was running bumped
                //   _evalOptionEpoch, so the flag must stay false (the next batch step
                //   applies the options itself) instead of blessing gameplay options
                //   for the rest of the batch.
                synchronized (_evalOptionLock) {
                    if (epochAtBegin == _evalOptionEpoch.get()
                            && _evalDeepBatchActive
                            && _evalDeepBatchActiveSeq == beginSeq) {
                        _evalOptionsApplied = true;
                    } else {
                        _evalOptionsApplied = false;
                    }
                }
                // v1.2.3 round-51 (BG-2): batch start — re-arm the partial wake lock
                //   so background analysis starts with a full 30-minute budget.
                EngineService.refreshWakeLock();
            }
        }, TAG_EVAL_DEEP_BEGIN, new Runnable() {
            // v1.2.4 round-115 (P1-9): only the begin that still OWNS the request may
            //   clear it, and only its own active batch may be dropped — a rejected
            //   begin must never wipe a NEWER batch's flags.
            public void run() {
                synchronized (_evalOptionLock) {
                    if (_evalDeepBatchRequestedSeq == beginSeq) {
                        _evalDeepBatchRequested = false;
                    }
                    if (_evalDeepBatchActiveSeq == beginSeq) {
                        _evalDeepBatchActive = false;
                        _evalOptionsApplied = false;
                        _evalDeepBatchActiveSeq = -1;
                        _evalOptionEpoch.incrementAndGet();
                    }
                }
            }
        });
    }

    /**
     * v1.2.3 P1 (Round 17 P1-3 / Round 18 A-P1-2): End a batch of
     * engineEvalDeep() calls. Clears the batch flag and restores the
     * user's gameplay UCI options via applySettings(). Safe to call when
     * no batch was started (idempotent).
     */
    @JavascriptInterface
    public void engineEvalDeepEndBatch() {
        // v1.2.4 round-95 (C11): ONLY clear the "requested" owner on the
        //   caller thread. _evalDeepBatchActive is executor-owned and is
        //   cleared in the finally block below, guarded by batch identity —
        //   otherwise an end queued behind a newer begin leaves a finished
        //   batch marked active forever (or a stale begin re-arms it).
        _evalDeepBatchRequested = false;
        final long endSeq = _evalDeepBatchSeq.get();
        safeExecute(new Runnable() { // tag: engineEvalDeepEndBatch
            public void run() {
                try {
                // v1.2.3 round-61 (R61-d): the round-51 (BG-1) Activity
                //   notification below is now dispatched BEFORE the
                //   engineReady gate. When the engine died mid-batch, the old
                //   !engineReady early-return skipped the dispatch
                //   entirely, so a deferred webView.onPause() was NEVER applied
                //   and the WebView kept running JS timers in the background
                //   until the next resume (a background battery leak — a
                //   low-probability but real path). onEvalDeepBatchEnded() is
                //   guarded and idempotent (it acts only when a pause was
                //   actually skipped AND the app is still backgrounded), so
                //   the dead-engine path and the never-started idempotent
                //   call dispatch a harmless no-op. Posting before the engine
                //   work below is also safe: the JS caller has already torn
                //   the batch down when it calls engineEvalDeepEndBatch(), and
                //   the engine-side stop/restore below never touches the
                //   WebView (stopAndWaitForBestmove may block up to ~1s on
                //   its latch — the notification merely lands that much
                //   sooner; the deferred pause only fires while the app is
                //   backgrounded, when no JS timer is waiting on it).
                // v1.2.3 round-51 (BG-1): the batch just ended. If the host
                //   Activity skipped webView.onPause() when the user
                //   backgrounded the app mid-batch (MainActivity.onPause BG-1),
                //   the skipped pause must be applied now so background
                //   JS-timer churn ends WITH the batch — otherwise the WebView
                //   would keep ticking (clock/notification throttle timers)
                //   for as long as the app stays backgrounded. Routed through
                //   the main Handler because engineEvalDeepEndBatch runs on
                //   the engine executor thread and WebView.onPause() is
                //   main-thread-only API. Fire-and-forget: the MainActivity
                //   method is itself guarded and idempotent.
                // round-53 (S6201): pattern matching for instanceof — the
                //   pattern variable is effectively final, so the anonymous
                //   Runnable captures it directly (no cast needed).
                // v1.2.4 round-124 (B8-04): the Activity notification moved into the
                //   finally block below — it must run AFTER this batch's state is cleared.
                if (!engineReady) return;
                // v1.2.3 round-58 (ghost-EVAL fix, mirror): only run the
                //   stop-and-wait when a search COULD be in flight. After a
                //   normally-completed last step the state is already
                //   STATE_NONE (handleBestMove resets it); calling
                //   stopAndWaitForBestmove then would send "stop" to an IDLE
                //   engine, time out after 1s, see state == STATE_EVAL (set
                //   below? no — but beginBatch used to) and arm the discard
                //   flag — eating the NEXT legitimate eval's bestmove. With
                //   beginBatch no longer setting the ghost state, STATE_EVAL
                //   here means a search genuinely IS in flight (the batch
                //   ended mid-step), so the stop is exactly right. When the
                //   state is already NONE, skip straight to the option
                //   restore — no stray "stop", no discard flag.
                boolean searchMaybeInFlight;
                synchronized (stateLock) {
                    searchMaybeInFlight = (currentState != STATE_NONE) || _isPondering;
                }
                if (searchMaybeInFlight) {
                    stopAndWaitForBestmove("engineEvalDeepEndBatch");
                }
                synchronized (stateLock) {
                    currentState = STATE_NONE;
                }
                // v1.2.4 round-94 (P1-05): applySettings() restores the
                //   EngineConfigHelper-owned options (Threads/Hash/MultiPV/
                //   Ponder/Skill Level/UCI_Elo/...), but NOT Contempt nor
                //   UCI_AnalyseMode — those are set by applyEvalModeOptions()
                //   in the begin-hook and owned by restoreGameplayOptions().
                //   Without this call the engine leaves an "analyze all"
                //   batch still searching in UCI_AnalyseMode=true.
                restoreGameplayOptions();
                applySettings();
                } finally {
                    // round-95 (C11): only the batch that OWNS the active
                    //   flag may clear it.
                    // v1.2.4 round-158 (N89): the ownership check and the clear are ONE
                    //   critical section on _evalOptionLock, like every other batch-flag
                    //   transition — a concurrent begin/teardown could otherwise publish
                    //   between the check and the writes.
                    synchronized (_evalOptionLock) {
                        if (endSeq == _evalDeepBatchActiveSeq) {
                            _evalDeepBatchActive = false;
                            _evalOptionsApplied = false;   // round-108 (R-01): keep the window flag in lockstep
                            _evalDeepBatchActiveSeq = -1;
                        }
                    }
                    // v1.2.4 round-124 (B8-04): notify only AFTER the batch state is cleared.
                    //   MainActivity.onEvalDeepBatchEnded() returns early while
                    //   isEvalDeepBatchActive() is still true, so dispatching before this
                    //   finally made the check always see "still active" — the deferred
                    //   webView.onPause() was never applied. (round-154 N91: onPause() only pauses
                    //   animations/plugins, NOT JS — it does not explain timers on its own.) The
                    //   Activity's check for a genuinely newer batch stays.
                    dispatchEvalDeepBatchEnded();
                }
            }
        }, "engineEvalDeepEndBatch", new Runnable() {
            // v1.2.4 round-115 (P1-9): a rejected END must still release the batch it
            //   owns and dispatch the Activity notification — otherwise
            //   _evalDeepBatchActive stays true forever and a deferred
            //   webView.onPause() never fires. Option restore is left to the next
            //   applySettings()/restart: the executor is already shutting down.
            public void run() {
                boolean owned;
                synchronized (_evalOptionLock) {
                    owned = (endSeq == _evalDeepBatchActiveSeq);
                    if (owned) {
                        _evalDeepBatchActive = false;
                        _evalOptionsApplied = false;
                        _evalDeepBatchActiveSeq = -1;
                        _evalOptionEpoch.incrementAndGet();
                    }
                }
                if (owned) {
                    dispatchEvalDeepBatchEnded();
                }
            }
        });
    }

    /**
     * v1.2.3 round-51 (BG-1): whether an analyze-all eval batch is currently
     *   active (between engineEvalDeepBeginBatch and engineEvalDeepEndBatch).
     *   Read by MainActivity.onPause() to decide whether webView.onPause()
     *   must be deferred — pausing a WebView freezes ALL its JS timers
     *   (setTimeout/setInterval), which would stall the batch's
     *   _reviewAnalyzeAdvance setTimeout(0) chain and the 60s per-step
     *   safety net until the app returns to the foreground.
     *   NOT @JavascriptInterface — same-package Java caller only.
     *   Thread-safety: plain volatile read (the field is volatile).
     */
    public boolean isEvalDeepBatchActive() {
        // v1.2.4 round-94 (P1-06): the Activity's webView.onPause() decision
        //   must also honour a batch that was REQUESTED but whose task has not
        //   run yet (or was rejected).
        return _evalDeepBatchRequested || _evalDeepBatchActive;
    }

    /**
     * v1.2.4 round-115 (P1-9 / P2-7): the single dispatch point for the
     *   Activity's deferred-pause callback. Extracted so the END task and the
     *   END rejection cleanup cannot drift apart.
     */
    private void dispatchEvalDeepBatchEnded() {
        final Activity act = activityRef.get();
        if (act instanceof MainActivity mainActivity) {
            mainHandler.post(new Runnable() {
                public void run() {
                    try {
                        mainActivity.onEvalDeepBatchEnded();
                    // round-53 (S1181): catch Exception, not Throwable —
                    //   an Error (OOM, ThreadDeath) must not be swallowed
                    //   here; onEvalDeepBatchEnded only raises RuntimeExceptions
                    //   in practice (WebView state guards), which Exception covers.
                    } catch (Exception t) {
                        Log.w(TAG, "onEvalDeepBatchEnded dispatch failed", t);
                    }
                }
            });
        }
    }

    /**
     * v1.2.4 round-115 (P2-7): symmetric teardown for an in-flight analyze-all
     *   batch. MainActivity.onDestroy() calls this BEFORE the asynchronous engine
     *   shutdown: the batch flags must not survive the Activity, and the teardown
     *   must not touch engine I/O (the executor may already be going away).
     */
    public void resetEvalBatchForTeardown() {
        synchronized (_evalOptionLock) {
            _evalDeepBatchRequested = false;
            _evalDeepBatchRequestedSeq = -1;
            _evalDeepBatchActive = false;
            _evalOptionsApplied = false;
            _evalDeepBatchActiveSeq = -1;
            _evalOptionEpoch.incrementAndGet();
        }
    }

    /**
     * v1.0.4 Rev32: Apply engine options for objective position evaluation.
     * Per SF18 best-practices documentation:
     *   - Contempt=0: default Contempt=24 biases scores by avoiding draws,
     *     distorting analysis. Set to 0 for objective eval.
     *   - MultiPV=1: ensures maximum search depth (MultiPV>1 splits search
     *     effort across N lines, reducing depth).
     *   - UCI_ShowWDL=true: enables Win/Draw/Loss probability output in info
     *     lines, so the eval display can show accurate WDL percentages.
     *
     * These options are set BEFORE the `position`+`go` commands so they apply
     * to the upcoming eval search. After the eval, the next gameplay search
     * re-applies gameplay-appropriate settings via setGameDifficulty() /
     * applySettings().
     *
     * Note: We use sendSetOptionAndWait (synchronous, waits for readyok) for
     * Contempt and MultiPV since changing them may trigger internal engine
     * state changes. UCI_ShowWDL is a lightweight flag that doesn't need wait.
     */
    private void applyEvalModeOptions() {
        try {
            java.util.List<EngineConfigHelper.OptionRequest> batch =
                    new java.util.ArrayList<>();
            if (engineSupportsOption("Contempt")) {
                batch.add(new EngineConfigHelper.OptionRequest("Contempt", "0"));
            }
            if (engineMultiPV != 1 && engineSupportsOption("MultiPV")) {
                batch.add(new EngineConfigHelper.OptionRequest("MultiPV", "1"));
            }
            if (engineSupportsOption("UCI_ShowWDL")) {
                sendUciCommand("setoption name UCI_ShowWDL value true");
            }
            // v1.1.2 Phase 69 (UCI guide §3.3): UCI_AnalyseMode=true tells the
            //   engine to search more thoroughly (explore suboptimal moves for
            //   comprehensive variations). This is the correct mode for review
            //   analysis. The engine restores it to false via restoreGameplayOptions().
            if (engineSupportsOption("UCI_AnalyseMode")) {
                sendUciCommand("setoption name UCI_AnalyseMode value true");
            }
            // v1.2.4 round-152 (P08): replace two blocking sendSetOptionAndWait
            //   (up to 6s total) with one non-blocking sendSetOptionBatch
            //   (single isready handshake, ~0s blocking on healthy engines).
            if (!batch.isEmpty()) {
                sendSetOptionBatch(batch);
            }
        } catch (Exception e) {
            Log.w(TAG, "applyEvalModeOptions failed", e);
        }
    }

    /**
     * v1.0.4 Rev32: Restore gameplay-appropriate engine options after an eval
     * search. Counterpart to applyEvalModeOptions().
     *   - Contempt=24 (SF18 default): makes the engine play more aggressively
     *     during actual games (avoids easy draws).
     *   - MultiPV=user setting: restore the user's MultiPV preference for
     *     gameplay analysis display.
     * Uses ASYNC setoption (no isready wait) — the next search's
     * stopAndWaitForBestmove + isready handshake ensures options are applied
     * before the new search starts, so we don't need to block here.
     */
    private void restoreGameplayOptions() {
        restoreGameplayOptionsImpl(0L, 0L);
    }

    /**
     * v1.2.4 round-169 (#88/#121): restore the gameplay options ONLY while the calling task
     * still owns the engine session + search setup. The ownership check runs INSIDE the
     * writer's commit boundary (sendUciCommandOwned) — never in a separate check-then-send
     * window, which a restart or a superseding batch search could slip through.
     */
    private void restoreGameplayOptions(long sessionId, long setupSeq) {
        if (sessionId == 0L) {
            Log.w(TAG, "restoreGameplayOptions skipped — no engine session to own"); // mobsf-ignore: android_logging
            return;
        }
        restoreGameplayOptionsImpl(sessionId, setupSeq);
    }

    /** sessionId == 0 means "unowned caller" (engineStop, batch end, setup abandon). */
    private void restoreGameplayOptionsImpl(long sessionId, long setupSeq) {
        try {
            if (engineSupportsOption("Contempt")) {
                sendUciCommandOwned("setoption name Contempt value 24", sessionId, setupSeq);
            }
            if (engineMultiPV != 1 && engineSupportsOption("MultiPV")) {
                sendUciCommandOwned("setoption name MultiPV value " + engineMultiPV, sessionId, setupSeq);
            }
            // v1.1.2 Phase 69 (UCI guide §3.3): Restore UCI_AnalyseMode=false for
            //   gameplay. The engine should not waste time exploring suboptimal
            //   moves during actual games.
            if (engineSupportsOption("UCI_AnalyseMode")) {
                sendUciCommandOwned("setoption name UCI_AnalyseMode value false", sessionId, setupSeq);
            }
        } catch (Exception e) {
            Log.w(TAG, "restoreGameplayOptions failed", e);
        }
    }

    /**
     * v18.5.0: Alias for engineEval — matches the JS API contract.
     */
    @JavascriptInterface
    public void requestEngineEval(final String fen) {
        engineEval(fen);
    }

    /**
     * v18.5.0: Alias for getMultiPVResult — matches the JS API contract.
     */
    @JavascriptInterface
    public String requestMultiPV() {
        return getMultiPVResult();
    }

    /**
     * v1.0.1: Get the Android system language for i18n auto-detection.
     * Returns the ISO 639-1 language code (e.g., "zh", "en", "ja").
     */
    @JavascriptInterface
    public String getSystemLanguage() {
        return java.util.Locale.getDefault().getLanguage();
    }

    /**
     * Set game difficulty level (1-7). Controls UCI_LimitStrength + UCI_Elo only.
     * v1.2.0 Phase 81: Delegates to EngineConfigHelper.setGameDifficulty().
     * Kept as package-private so internal callers (engineGo, engineEval, etc.)
     * can still invoke it via StockfishNative.this.setGameDifficulty().
     */
    void setGameDifficulty(int level) {
        _engineConfigHelper.setGameDifficulty(level);
    }

    /**
     * Force full-strength engine play for evaluation and hint searches.
     * v1.2.0 Phase 81: Delegates to EngineConfigHelper.forceFullStrength().
     */
    void forceFullStrength() {
        _engineConfigHelper.forceFullStrength();
    }

    @JavascriptInterface
    public void syncGameDifficulty(int level) {
        _engineConfigHelper.syncGameDifficulty(level);
    }

    /**
     * v1.0.4 NEW: Enable/disable Stockfish's UCI_Chess960 option for Fischer
     * Random Chess (Chess960) games. When Chess960 is enabled, the engine
     * accepts Shredder-FEN castling rights (HAah format) and correctly handles
     * 960-style castling moves where king/rook end up on non-traditional squares.
     *
     * This MUST be called whenever the user starts a Chess960 game or switches
     * back to standard chess. The setting persists for the lifetime of the
     * engine process (until restart).
     *
     * Per UCI protocol: setoption is only allowed when the engine is idle
     * (not searching). We rely on the caller (JS side) to invoke this before
     * engineGo/engineGoNewGame, which themselves call stopAndWaitForBestmove().
     */
    @JavascriptInterface
    public void setChess960Mode(boolean enabled) {
        Log.i(TAG, "setChess960Mode: " + enabled); // mobsf-ignore: android_logging
        if (!engineReady) {
            Log.w(TAG, "setChess960Mode: engine not ready, will be applied at next startEngine");
            _pendingChess960 = enabled;
            return;
        }
        _pendingChess960 = enabled;
        if (engineSupportsOption("UCI_Chess960")) {
            safeExecute(new Runnable() { // tag: setChess960Mode
                public void run() {
                    stopAndWaitForBestmove("setChess960Mode");
                    sendSetOptionAndWait("UCI_Chess960", enabled ? "true" : "false");
                }
            }, "setChess960Mode");
        } else {
            Log.w(TAG, "Engine does not support UCI_Chess960 option — Chess960 moves will still work via standard FEN");
        }
    }

    /**
     * v1.0.4 NEW: Returns the last value passed to setChess960Mode
     * (_pendingChess960). This is the REQUEST value, not the engine-confirmed
     * state; setChess960Mode writes it even when engineSupportsOption fails.
     * Currently has no JS callers.
     */
    @JavascriptInterface
    public boolean isChess960Mode() {
        return _pendingChess960;
    }

    @JavascriptInterface
    public boolean isEngineReady() {
        return engineReady;
    }

    /** Independent in-flight state for MainActivity's retry watchdog (R-09). */
    public boolean isEngineInitInProgress() {
        return _initInFlight;
    }

    // v1.0.8 PHASE 22 (bug fix): Expose system dark-mode state to JS.
    // WebView's prefers-color-scheme传递依赖 APP 主题的 isLightTheme 属性。
    // 由于 APP 使用 Theme.NoTitleBar（非 DayNight），isLightTheme 不随系统切换，
    // 导致 prefers-color-scheme 始终为固定值（在某些 OEM ROM 如小米澎湃 OS 3 上
    // 可能始终为 dark）。此方法通过 UiModeManager 直接检测系统夜间模式，
    // 让 JS 在 CSS 媒体查询之外额外检查，确保浅/深色模式正确切换。
    // 兼容 Android 6.0 (API 23, minSdk) 及以上，包括小米澎湃 OS 3。
    @JavascriptInterface
    public boolean isSystemDarkMode() {
        try {
            // v1.2.1 round-10 (review-D P3): `context` is a final field set in
            //   the constructor — it can never be null. Removed the dead
            //   `if (ctx == null) return true;` guard.
            android.content.Context ctx = context;
            android.app.UiModeManager umm = (android.app.UiModeManager) ctx.getSystemService(android.content.Context.UI_MODE_SERVICE);
            if (umm == null) return true;
            int mode = umm.getNightMode();
            // MODE_NIGHT_NO → 浅色; MODE_NIGHT_YES → 深色; MODE_NIGHT_AUTO / MODE_NIGHT_CUSTOM → 跟随系统
            if (mode == android.app.UiModeManager.MODE_NIGHT_NO) return false;
            if (mode == android.app.UiModeManager.MODE_NIGHT_YES) return true;
            // MODE_NIGHT_AUTO_TIME or MODE_NIGHT_CUSTOM: check current UI mode
            int curMode = ctx.getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK;
            return curMode == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        } catch (Throwable e) {
            return true; // 出错时默认深色（安全回退）
        }
    }

    // ===================== ENGINE BINARY RESOLUTION =====================

    /**
     * Find the Stockfish binary. Resolution order:
     * 1. nativeLibraryDir (SELinux-trusted, guaranteed executable)
     * 2. app lib subdirectory (alternative extraction path)
     * 3. Search parent directories for stockfish-named files
     * 4. Extract directly from APK zip (fallback)
     * 5. Extract from assets (universal APK compatibility)
     */
    private File resolveEngineBinary() {
        // Priority 1: nativeLibraryDir (SELinux-trusted, guaranteed executable)
        try {
            ApplicationInfo appInfo = context.getApplicationInfo();
            String nativeLibDir = appInfo.nativeLibraryDir;
            // v1.2.3 round-48 (SEC-6): downgraded i/w -> d — full private paths
            //   must not reach release logcat (proguard-rules.pro strips only
            //   Log.v/d via -assumenosideeffects). Boolean state is kept.
            Log.d(TAG, "nativeLibraryDir: " + nativeLibDir); // mobsf-ignore: android_logging

            if (nativeLibDir != null && !nativeLibDir.isEmpty()) {
                File libFile = new File(nativeLibDir, ENGINE_LIB_NAME);
                Log.d(TAG, "Looking for engine at: " + libFile.getAbsolutePath()
                        + " exists=" + libFile.exists()
                        + " canRead=" + libFile.canRead()
                        + " canExecute=" + libFile.canExecute()
                        + " length=" + libFile.length()); // mobsf-ignore: android_logging

                if (libFile.exists() && libFile.canRead()) {
                    // v1.2.3 round-66 (O-3): cheap identity check — exact size
                    //   equality against the bundled engine (see
                    //   EXPECTED_ENGINE_SIZE_BYTES) unifies every resolution
                    //   path with the cached-copy gate. A wrong-size file is
                    //   not our engine; fall through rather than execute it.
                    if (libFile.length() != EXPECTED_ENGINE_SIZE_BYTES) {
                        Log.d(TAG, "Engine in nativeLibraryDir has unexpected size " + libFile.length() + " — skipping"); // mobsf-ignore: android_logging
                    } else if (isElfFile(libFile)) {
                        Log.i(TAG, "Engine binary found in nativeLibraryDir (SELinux-trusted)");
                        currentEnginePath = libFile.getAbsolutePath();
                        return libFile;
                    } else {
                        Log.d(TAG, "Engine in nativeLibraryDir failed ELF verification: " + libFile.getAbsolutePath()); // mobsf-ignore: android_logging
                    }
                } // mobsf-ignore: android_logging

                // List directory contents for diagnostics
                File libDir = new File(nativeLibDir);
                if (libDir.exists() && libDir.isDirectory()) {
                    String[] files = libDir.list();
                    Log.d(TAG, "nativeLibraryDir contents: " + (files != null ? Arrays.toString(files) : "null")); // mobsf-ignore: android_logging
                }
            }
        } catch (Throwable e) {
            Log.e(TAG, "Error accessing nativeLibraryDir", e);
        }

        // Priority 2: app's lib subdirectory
        try {
            File appLibDir = new File(context.getApplicationInfo().dataDir, "lib");
            File appLibFile = new File(appLibDir, ENGINE_LIB_NAME);
            // v1.2.3 round-66 (O-3): same exact-size identity check as
            //   priority 1 (see EXPECTED_ENGINE_SIZE_BYTES).
            // v1.2.3 round-68 (T10, Sonar S1066): the two nested guards are
            //   one condition now — same semantics, one branch level fewer
            //   (round-67 T4 did the same merge for the priority-3 candidate).
            if (appLibFile.exists() && appLibFile.canRead()
                    && appLibFile.length() == EXPECTED_ENGINE_SIZE_BYTES && isElfFile(appLibFile)) {
                Log.i(TAG, "Engine binary found in app lib dir: " + appLibFile.getAbsolutePath()); // mobsf-ignore: android_logging
                currentEnginePath = appLibFile.getAbsolutePath();
                return appLibFile;
            } // mobsf-ignore: android_logging
        } catch (Throwable e) {
            Log.w(TAG, "Error checking app lib dir", e);
        }

        // Priority 3: look for any file containing "stockfish" in nativeLibraryDir parent
        try {
            ApplicationInfo appInfo = context.getApplicationInfo();
            String nativeLibDir = appInfo.nativeLibraryDir;
            if (nativeLibDir != null) {
                File parentDir = new File(nativeLibDir).getParentFile();
                if (parentDir != null && parentDir.isDirectory()) {
                    File[] candidates = parentDir.listFiles(new java.io.FilenameFilter() {
                        public boolean accept(File dir, String name) {
                            return name.toLowerCase().contains("stockfish") || name.equals(ENGINE_LIB_NAME);
                        }
                    });
                    if (candidates != null) {
                        for (File candidate : candidates) {
                            // v1.2.3 round-66 (O-3): exact-size identity
                            //   check — a name-matching file of the wrong
                            //   size (e.g. a stale engine restored by a
                            //   backup tool) is not our engine.
                            // v1.2.3 round-67 (T4, Sonar S1066): the two
                            //   nested guards are one condition now — same
                            //   semantics, one branch level fewer.
                            if (candidate.exists() && candidate.canRead() && candidate.isFile()
                                    && candidate.length() == EXPECTED_ENGINE_SIZE_BYTES && isElfFile(candidate)) {
                                Log.i(TAG, "Engine binary found by search: " + candidate.getAbsolutePath()); // mobsf-ignore: android_logging
                                currentEnginePath = candidate.getAbsolutePath();
                                return candidate;
                            }
                        }
                    }
                }
            }
        } catch (Throwable e) {
            Log.w(TAG, "Error searching for engine", e);
        }

        // Priority 4: extract engine directly from APK
        File extracted = extractEngineFromApk();
        if (extracted != null) {
            return extracted;
        }

        // v1.0.8 PHASE 30: Do NOT postJsCallback here — caller (startEngineInternal) handles the error.
        // Previously both this method AND the caller fired onEngineError, causing double error toasts.
        String msg = isEnglishMode() ? "Stockfish engine binary not found, please reinstall" : "\u672a\u627e\u5230Stockfish\u5f15\u64ce\u4e8c\u8fdb\u5236\u6587\u4ef6\uff0c\u8bf7\u91cd\u65b0\u5b89\u88c5\u5e94\u7528";
        Log.e(TAG, msg); // mobsf-ignore: android_logging
        return null;
    }

    // ===================== ENGINE PROCESS MANAGEMENT =====================

    private void startEngine() throws IOException {
        // v18.4.7: Synchronize to prevent concurrent startEngine() calls
        synchronized (_startEngineLock) {
            startEngineInternal();
        }
    }

    /**
     * v1.2.4 round-120 (R120-07): has a shutdown landed since this
     *   startEngineInternal() invocation captured its generation?
     *
     *   shutdown() bumps _lifecycleGeneration AND sets shutdownRequested; the
     *   entry guard historically read only the boolean and the step-3 guard
     *   only the generation, so each window trusted a different half of the
     *   same signal. Both are read here so every abort site agrees.
     *
     *   Not extracted by any verifier harness, so the helper is free to read
     *   instance state.
     *
     * @param genAtStart the _lifecycleGeneration value captured on entry
     * @return true when the engine must be abandoned instead of published
     */
    private boolean shutdownLandedSince(final int genAtStart) {
        return genAtStart != _lifecycleGeneration.get() || shutdownRequested;
    }

    private void startEngineInternal() throws IOException {
        // v1.2.4 round-94 (P1-01): capture the generation BEFORE the long,
        //   uninterruptible binary-resolution / process-spawn window. shutdown()
        //   bumps it; the late reset below MUST NOT clear a newer intent.
        final int genAtStart = _lifecycleGeneration.get();
        // v1.2.1 round-10 (review-D P2): bail out early if a shutdown was
        //   requested between the time the recovery task was scheduled and
        //   the time it actually starts running. Without this check, a race
        //   between recoverEngine's inner task (which calls startEngine) and
        //   a concurrent shutdown() would spawn a fresh engine process AFTER
        //   the user asked to quit, leaking the new process and its executor.
        if (shutdownRequested) {
            Log.i(TAG, "startEngineInternal: shutdownRequested — aborting engine start");
            // v1.2.4 round-120 (R120-07 / R119-04): initEngine() sets
            //   initStarted=true BEFORE this method runs. A shutdown that
            //   already reset the flag can therefore be overwritten by this
            //   very entry, and without the reset below initStarted would stay
            //   true forever — isInitInProgress() would report an init that
            //   can never finish and every later initEngine() would bail out.
            initStarted = false;
            _initInFlight = false;
            clearRestartInProgress();
            // v1.2.3 round-44 (A1): notify JS — otherwise it waits forever for
            //   an onEngineReady() that will never arrive (exit→reinit race).
            postEngineError(ENGINE_ERROR_SHUTDOWN, null);
            return;
        }

        postJsCallback("onInitProgress(5, " + escapeJsString(isEnglishMode() ? "Starting engine initialization..." : "\u5f00\u59cb\u521d\u59cb\u5316\u5f15\u64ce...") + ")");

        if (engineProcess != null && isProcessAlive()) {
            // round-167 (K73): a live process alone is not a ready engine. A session invalidated by a
            //   failed UCI write or a dead reader must not be published as ready; only a healthy,
            //   already-ready session takes the fast path, anything else is torn down and restarted
            //   through the normal start + handshake below.
            final Thread readerNow = readerThread;
            if (engineReady && engineWriter != null && !_lastUciWriteFailed
                    && readerNow != null && readerNow.isAlive()) {
                Log.w(TAG, "Engine already running");
                postJsCallback("onInitProgress(100, " + escapeJsString(isEnglishMode() ? "Engine already running" : "\u5f15\u64ce\u5df2\u8fd0\u884c") + ")");
                postJsCallback("onEngineReady()");
                engineReady = true;
                _initInFlight = false;
                return;
            }
            Log.w(TAG, "Engine process alive but the session is not healthy — restarting the engine"); // mobsf-ignore: android_logging
            cleanupFailedEngine();
        }

        try {
        // Step 1: Locate engine binary (10% -> 25%)
        postJsCallback("onInitProgress(10, " + escapeJsString(isEnglishMode() ? "Locating engine file..." : "\u6b63\u5728\u5b9a\u4f4d\u5f15\u64ce\u6587\u4ef6...") + ")");
        File stockfishBin = resolveEngineBinary();
        if (stockfishBin == null) {
            Log.e(TAG, "Engine binary resolution failed — resetting initStarted for retry");
            initStarted = false;
            _initInFlight = false;
            clearRestartInProgress(); // v1.0.8 PHASE 30: clear restart lock so future recoverEngine() calls can proceed
            postEngineError(ENGINE_ERROR_MISSING, null);
            return;
        }

        Log.i(TAG, "Starting Stockfish: " + stockfishBin.getAbsolutePath()
                + " size=" + stockfishBin.length()
                + " canExecute=" + stockfishBin.canExecute()); // mobsf-ignore: android_logging

        // Step 2: Start engine process (25% -> 50%)
        postJsCallback("onInitProgress(25, " + escapeJsString(isEnglishMode() ? "Starting engine process..." : "\u6b63\u5728\u542f\u52a8\u5f15\u64ce\u8fdb\u7a0b...") + ")");
        boolean started = startEngineViaProcessBuilder(stockfishBin);

        if (!started) {
            Log.e(TAG, "Engine process start failed");
            initStarted = false;
            _initInFlight = false;
            clearRestartInProgress(); // v1.0.8 PHASE 30: clear restart lock so future recoverEngine() calls can proceed
            postEngineError(ENGINE_ERROR_START, null);
            return;
        }

        // Step 3: Initialize I/O streams (50% -> 60%)
        postJsCallback("onInitProgress(50, " + escapeJsString(isEnglishMode() ? "Establishing engine communication..." : "\u6b63\u5728\u5efa\u7acb\u5f15\u64ce\u901a\u4fe1...") + ")");
        engineReader = new BufferedReader(new java.io.InputStreamReader(engineProcess.getInputStream()));
        engineWriter = new OutputStreamWriter(engineProcess.getOutputStream());

        // v1.2.4 round-94 (P1-01): never clear a shutdown that arrived while
        //   resolveEngineBinary()/startEngineViaProcessBuilder() were running.
        //   shutdownNow() cannot interrupt a 100MB APK extraction, so this
        //   window is seconds wide and used to resurrect the engine (plus its
        //   foreground service) after the Activity was already destroyed.
        // v1.2.4 round-126: this reader thread reads ONLY the stream it was started with —
        //   an old thread must never switch to a newer engine's input stream.
        final BufferedReader readerForThisThread = engineReader;
        final Thread newReaderThread = new Thread(new Runnable() {
            public void run() {
                readEngineOutput(readerForThisThread);
            }
        }, "SF-Reader");
        newReaderThread.setDaemon(true);
        // v1.2.4 round-123 (R123-03): publish the reader thread that may
        //   resolve this engine's readyok requests. The holder is updated on
        //   every start and never cleared — a retired reader is rejected by
        //   the identity re-check in onEngineReadyOk().
        final CountDownLatch uciOkLatch = new CountDownLatch(1);
        final long sessionAtStart;
        // v1.2.4 round-158 (N90/N91): the generation check, the shutdown-flag reset and
        //   the session/reader/barrier registration are ONE critical section on
        //   _readyPublishLock (same lock order as shutdownInternal). A shutdown landing in
        //   between used to leave a barrier nobody releases — 10s later this thread posted
        //   an init-timeout error for an engine that was already torn down.
        synchronized (_readyPublishLock) {
            if (genAtStart != _lifecycleGeneration.get()) {
                Log.i(TAG, "startEngineInternal: concurrent shutdown detected — aborting"); // mobsf-ignore: android_logging
                cleanupFailedEngine();
                // v1.2.4 round-120 (R120-07 / R119-04): same reason as the entry
                //   guard — an abort must never leave initStarted stuck true.
                initStarted = false;
                _initInFlight = false;
                clearRestartInProgress();
                return;
            }
            shutdownRequested = false;
            synchronized (_discardFlagLock) {
                readerThread = newReaderThread;
            }
            synchronized (_readyOkLock) {
                // v1.2.4 round-124 (B22): publish this start's session id and its reader
                //   together with the handshake barrier — a retired reader can neither
                //   release the new barrier nor confirm a request of this session.
                _engineSessionId = _engineSessionSeq.incrementAndGet();
                _readyOkOwnerReader = newReaderThread;
                // v1.2.4 round-124 (T14): install the handshake barrier under the
                //   same lock the uciok branch uses for its identity re-check, so a
                //   retired reader can never capture the NEW engine's latch.
                uciOkLatchHolder = uciOkLatch;
            }
            sessionAtStart = _engineSessionId;
            newReaderThread.start();
        }

        // Step 4: UCI handshake (60% -> 75%)
        postJsCallback("onInitProgress(60, " + escapeJsString(isEnglishMode() ? "Performing UCI handshake..." : "\u6b63\u5728\u6267\u884cUCI\u63e1\u624b...") + ")");


        // Reset engine info before handshake
        engineName = "Stockfish";
        engineAuthor = UNKNOWN_AUTHOR;
        supportedOptionNames.clear();
        // v1.2.3 round-44 (A5): drop stale MultiPV rows from a previous engine
        //   incarnation so the first post-restart search starts clean.
        _multiPVData.clear();
        clearPendingMultiPvJs();

        isUciHandshakeActive = true;

        sendUciCommand("uci");

        try {
            boolean gotUciOk = uciOkLatch.await(10, TimeUnit.SECONDS);
            if (!gotUciOk) {
                Log.e(TAG, "Timed out waiting for uciok");
                cleanupFailedEngine();
                initStarted = false;
                _initInFlight = false;
                postEngineError(ENGINE_ERROR_INIT_TIMEOUT, null);
                return;
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt(); // v1.2.0 Phase 73: re-interrupt
            Log.e(TAG, "Interrupted waiting for uciok");
            cleanupFailedEngine();
            initStarted = false;
            _initInFlight = false;
            postEngineError(ENGINE_ERROR_INIT_INTERRUPTED, null);
            return;
        } finally {
            uciOkLatchHolder = null;
            isUciHandshakeActive = false;
        }

        // Step 5: Wait for engine ready (75% -> 90%)
        postJsCallback("onInitProgress(75, " + escapeJsString(isEnglishMode() ? "Waiting for engine ready..." : "\u6b63\u5728\u7b49\u5f85\u5f15\u64ce\u5c31\u7eea...") + ")");
        final ReadyOkRequest initialReadyRequest =
                newReadyOkRequest(new CountDownLatch(1), null);
        boolean readyWriteFailed = false;
        synchronized (_readyOkLock) {
            _pendingReadyOkRequests.add(initialReadyRequest);
            if (!sendUciCommand(UCI_ISREADY)) {
                _pendingReadyOkRequests.remove(initialReadyRequest);
                initialReadyRequest.cancelForTeardown();
                readyWriteFailed = true;
            }
        }
        // v1.2.4 round-125: cleanupFailedEngine() takes _readyPublishLock; a shutdown thread
        //   that holds it and waits for _readyOkLock would deadlock with the init thread
        //   still inside the lock. Only the request bookkeeping happens under the lock.
        if (readyWriteFailed) {
            cleanupFailedEngine();
            initStarted = false;
            _initInFlight = false;
            postEngineError(ENGINE_ERROR_INIT, null);
            return;
        }
        if (!awaitReadyOkRequest(initialReadyRequest, 10000L, "engine initialization")) {
            cleanupFailedEngine();
            initStarted = false;
            _initInFlight = false;
            // v1.2.4 round-123 (R123-06): report WHY the readyok barrier
            //   failed — a timeout and an interrupt have their own bilingual
            //   texts; a teardown cancellation keeps the existing generic code.
            //   The cleanup and the retry path are unchanged.
            if (initialReadyRequest.failureReason == ReadyOkRequest.FAILURE_TIMEOUT) {
                postEngineError(ENGINE_ERROR_INIT_TIMEOUT, null);
            } else if (initialReadyRequest.failureReason == ReadyOkRequest.FAILURE_INTERRUPTED) {
                postEngineError(ENGINE_ERROR_INIT_INTERRUPTED, null);
            } else {
                postEngineError(ENGINE_ERROR_INIT, null);
            }
            return;
        }

        // v1.2.4 round-120 (R120-07): the readyok barrier does NOT prove that
        //   no shutdown landed while we were waiting. Two windows survive the
        //   barrier itself:
        //   (a) the reader thread had already POLLED initialReadyRequest out of
        //       the FIFO when shutdown() ran failPendingReadyOkRequests() (the
        //       queue was empty by then, so nothing was cancelled) and only
        //       called confirm() afterwards — the waiter still returns true;
        //   (b) the request was confirmed normally and shutdown() arrived
        //       during the wait, before this thread woke up.
        //   In both cases the engine is already torn down, so continuing would
        //   apply settings to a dead process and then publish engineReady=true
        //   plus onEngineReady() for an engine that no longer exists. Re-check
        //   the shutdown signals and take the failure path instead.
        if (shutdownLandedSince(genAtStart)) {
            Log.i(TAG, "startEngineInternal: shutdown landed during the readyok wait — aborting without marking the engine ready"); // mobsf-ignore: android_logging
            cleanupFailedEngine();
            initStarted = false;
            _initInFlight = false;
            clearRestartInProgress();
            return;
        }

        // Step 6: Apply settings with correct ordering
        postJsCallback("onInitProgress(80, " + escapeJsString(isEnglishMode() ? "Applying engine configuration..." : "\u6b63\u5728\u5e94\u7528\u5f15\u64ce\u914d\u7f6e...") + ")");
        initConfigInProgress = true; // v1.2.3 round-46 (PR53 CR#16): see field doc
        try {
            // v1.2.4 round-124 (B6-06): the flag must describe THIS start only.
            //   sendUciCommand()'s IOException branch sets it and it used to be
            //   reset only inside the Chess960 branch, so a stale value from an
            //   earlier engine process aborted every later start — and B5-16
            //   would have made the Chess960 branch abort on it as well.
            _lastUciWriteFailed = false;
            applySettings();
            // v1.2.4 round-121 (R121-03): the Chess960 re-apply is a BLOCKING
            //   setoption/readyok round trip. It used to run AFTER engineReady
            //   was published, so a shutdown landing during that wait still
            //   ended with onEngineReady() fired for a torn-down engine. It now
            //   runs inside this configuration block — initConfigInProgress is
            //   the same "ready" gate the option senders accept — and the
            //   readiness publish happens once, after the whole configuration,
            //   behind the generation check below.
            if (engineSupportsOption("UCI_Chess960")) {
                boolean applied = false;
                boolean stable = false;
                // v1.2.4 round-123 (R123-02): only a failed WRITE may abort the
                //   start. The flag is reset here so it covers the Chess960
                //   writes only — a missing readyok means the option is most
                //   likely in place (the round-122 decision).
                // v1.2.4 round-124 (B5-16): the reset must NOT swallow the
                //   configuration batch's own write failure (T13 only covered the
                //   engine without UCI_Chess960) — remember it and abort on it.
                final boolean cfgWriteFailed = _lastUciWriteFailed;
                _lastUciWriteFailed = false;
                try {
                    // v1.2.4 round-123 (R123-01): bounded resend loop. The
                    //   setoption/readyok round trip takes up to 3s and a
                    //   switch during that wait only updates _pendingChess960
                    //   (the engine is not ready yet, so setChess960Mode sends
                    //   nothing). A single resend could therefore still publish
                    //   a stale value. Every round sends the current value and
                    //   re-reads it; the loop ends when the value stayed the
                    //   same.
                    for (int round = 0; round < CHESS960_RESEND_ROUNDS; round++) {
                        final String want = _pendingChess960 ? "true" : "false";
                        applied = sendSetOptionAndWait("UCI_Chess960", want);
                        final String now = _pendingChess960 ? "true" : "false";
                        if (want.equals(now)) {
                            stable = true;
                            break;
                        }
                    }
                } catch (Exception e) {
                    Log.w(TAG, "Failed to re-apply UCI_Chess960 after engine start: " + e.getMessage()); // mobsf-ignore: android_logging
                }
                // v1.2.4 round-122 (R122-07) + round-123 (R123-01/R123-02): the
                //   engine may only be published as ready when it carries the
                //   current Chess960 value. A failed WRITE (the flag) or a
                //   vanished engine aborts the start; a missing readyok alone
                //   does not — the option is most likely written.
                if (!stable
                        || cfgWriteFailed
                        || (!applied && (engineWriter == null || engineProcess == null
                                || !isProcessAlive() || _lastUciWriteFailed))) {
                    Log.e(TAG, "startEngineInternal: UCI_Chess960 was not applied — aborting without marking the engine ready"); // mobsf-ignore: android_logging
                    cleanupFailedEngine();
                    initStarted = false;
                    _initInFlight = false;
                    clearRestartInProgress();
                    postEngineError(ENGINE_ERROR_INIT, null);
                    return;
                }
            } else if (_lastUciWriteFailed) {
                // v1.2.4 round-124 (T13): without UCI_Chess960 the resend loop
                //   above never runs, so nothing else would notice that the
                //   configuration batch failed to write — the engine would be
                //   published as ready with options never sent.
                Log.e(TAG, "startEngineInternal: configuration batch write failed — aborting without marking the engine ready"); // mobsf-ignore: android_logging
                cleanupFailedEngine();
                initStarted = false;
                _initInFlight = false;
                clearRestartInProgress();
                postEngineError(ENGINE_ERROR_INIT, null);
                return;
            }
        } finally {
            initConfigInProgress = false;
        }
        // v1.2.3 round-44 (A7): engineReady set AFTER applySettings() and before
        //   notifyEngineInfo(). Previously it was set before applySettings, so a
        //   concurrent engineGo on another thread could pass the engineReady
        //   guard and fire "go" before UCI options (Threads/Hash/Skill) were
        //   applied to the fresh engine.
        //
        // v1.2.4 round-120 (R120-07, second window): applySettings() can take
        //   seconds, so a shutdown may land after the check above and before
        //   this publish. Publishing engineReady=true here would resurrect a
        //   torn-down engine and fire onEngineReady() for it, so the check is
        //   repeated immediately before the publish — the last point at which
        //   the engine can still be abandoned cleanly.
        // v1.2.4 round-124 (#28): the shutdown check and the publish are ONE atomic
        //   decision under _readyPublishLock (shutdown bumps the generation inside the
        //   same lock), and the session must still be the one this start published.
        //   The old "check → publish → re-check → roll back" let a shutdown land
        //   between the check and the assignment, so isEngineReady() could return true
        //   for an engine that was already being torn down.
        boolean processDiedBeforePublish = false;
        synchronized (_readyPublishLock) {
            if (shutdownLandedSince(genAtStart) || _engineSessionId != sessionAtStart) {
                Log.i(TAG, "startEngineInternal: shutdown landed while applying settings — aborting without marking the engine ready"); // mobsf-ignore: android_logging
                initStarted = false;
                _initInFlight = false;
                clearRestartInProgress();
                return;
            }
            // v1.2.4 round-155 (N52/N53): the engine may exit right after answering readyok (the
            //   recovery task has not run yet) — never publish readiness for a dead process.
            if (!isProcessAlive()) {
                processDiedBeforePublish = true;
            } else {
                engineReady = true;
                _initInFlight = false;
            }
        }
        if (processDiedBeforePublish) {
            Log.e(TAG, "startEngineInternal: engine process died before the ready publish — aborting"); // mobsf-ignore: android_logging
            cleanupFailedEngine();
            initStarted = false;
            _initInFlight = false;
            clearRestartInProgress();
            postEngineError(ENGINE_ERROR_INIT, null);
            return;
        }

        // v1.2.4 round-121 (R121-03): the Chess960 re-apply moved into the
        //   configuration block above so that the readiness publish below is the
        //   LAST step of the start and is guarded by the generation check.

        // Step 7: Engine ready (90% -> 100%)
        postJsCallback("onInitProgress(90, " + escapeJsString(isEnglishMode() ? "Engine ready!" : "\u5f15\u64ce\u5c31\u7eea\uff01") + ")");
        Log.i(TAG, "Stockfish engine ready: " + engineName); // mobsf-ignore: android_logging
        _engineHealthMonitor.resetRecoveryCount();
        clearRestartInProgress(); // Clear restart lock on successful start
        clearEngineThreadDeadFlag(); // v1.2.1: 引擎成功启动，清除前次死亡标记
        postJsCallback("onEngineReady()");

        // Start the foreground service to keep the engine process alive.
        // v1.2.4 round-85 (PR #64 review): register THIS instance as the
        //   service owner — see EngineService.stop's ownership guard.
        EngineService.start(context, this);
        // v1.2.4 round-94 (P1-15): surface a deferred foreground-service
        //   start (Android 12+ background restriction) instead of silently
        //   losing the engine keep-alive. Bilingual, same T() mechanism.
        if (EngineService.consumeDeferredNotice(this)) {
            postJsCallback("if(typeof showToast==='function')showToast(T('engine_service_deferred'));");
        }

        // Notify JS with engine info
        notifyEngineInfo();

        startHeartbeat();

        } catch (Throwable t) {
            Log.e(TAG, "Unexpected error in startEngine — resetting initStarted", t);
            initStarted = false;
            engineReady = false;
            _initInFlight = false;
            if (t instanceof IOException) throw (IOException) t;
            if (t instanceof RuntimeException) throw (RuntimeException) t;
            throw new RuntimeException(t);
        }
    }

    /**
     * Start an engine via ProcessBuilder.
     * Tries direct ProcessBuilder first, then /system/bin/sh -c as fallback.
     */
    private boolean startEngineViaProcessBuilder(File engineBin) {
        String binPath = engineBin.getAbsolutePath();
        File workDir = engineBin.getParentFile();

        // Ensure the file is executable
        makeExecutable(engineBin);

        // v1.2.4 round-124 (B8-11): a NEW process has applied nothing yet. Keeping the
        //   previous process's Threads/Hash records made notifyEngineInfo() push 4/128
        //   even when this process's first auto-config write failed. 0 = unknown.
        if (_engineConfigHelper != null) _engineConfigHelper.clearLastApplied();

        // Attempt 1: Direct ProcessBuilder
        try {
            ProcessBuilder pb = new ProcessBuilder(binPath);
            pb.redirectErrorStream(true);
            if (workDir != null) pb.directory(workDir);
            engineProcess = pb.start();
            Log.i(TAG, "Started via direct ProcessBuilder");
        } catch (IOException e1) {
            Log.w(TAG, "Direct ProcessBuilder failed: " + e1.getMessage()); // mobsf-ignore: android_logging

            // Attempt 2: /system/bin/sh -c with quoted path
            try {
                String quotedPath = "exec '" + binPath.replace("'", "'\\''") + "'";
                ProcessBuilder pb = new ProcessBuilder("/system/bin/sh", "-c", quotedPath);
                pb.redirectErrorStream(true);
                if (workDir != null) pb.directory(workDir);
                engineProcess = pb.start();
                Log.i(TAG, "Started via /system/bin/sh -c");
            } catch (IOException e2) {
                // v1.0.8 PHASE 30: use e2 (the fallback failure), not e1 (the original failure)
                // v1.2.4 round-112 (WORK-CQ-01): the page receives the stable
                //   bilingual START code; the raw IOException message (which
                //   carries the engine path and the OS error text) stays in
                //   the CONTROLLED JAVA LOG inside postEngineError and never
                //   reaches the page.
                Log.w(TAG, "Fallback ProcessBuilder failed", e2); // mobsf-ignore: android_logging
                return false;
            }
        }

        // v1.2.3 round-44 (A9): replaced the fixed sleep(800)+sleep(1000) with
        //   a 50ms isProcessAlive() poll, capped at 2s. A healthy engine (the
        //   common case) proceeds after ~50ms instead of a mandatory 800ms
        //   stall; an exec-failing engine is detected at the first poll.
        //   Worst-case 2000ms ≈ the old 1800ms (small detection-margin bump).
        //   Interruptible: sleepGracefully re-asserts the interrupt flag and
        //   the loop exits on interrupt so shutdown is not delayed.
        final long pollStartMs = SystemClock.elapsedRealtime();
        while (!isProcessAlive()
                && SystemClock.elapsedRealtime() - pollStartMs < 2000
                && !Thread.currentThread().isInterrupted()) {
            sleepGracefully(50);
        }

        if (!isProcessAlive()) {
            Log.e(TAG, "Engine process died immediately after starting from: " + binPath); // mobsf-ignore: android_logging
            // v1.2.4 round-85 (SonarCloud S2259, PR #64): engineProcess is a
            //   mutable field — a concurrent teardown (cleanupEngineResources /
            //   shutdown on another thread) can null it between the
            //   isProcessAlive() poll and this dereference, and the old bare
            //   engineProcess.exitValue() then threw NPE. Capture the reference
            //   once and null-guard the whole diagnostic/teardown block: a null
            //   process logs and still returns false.
            final Process failedProcess = engineProcess;
            if (failedProcess == null) {
                Log.e(TAG, "Engine process is null after start attempts — no exit code available"); // mobsf-ignore: android_logging
            } else {
                try {
                    int exitCode = failedProcess.exitValue();
                    Log.e(TAG, "Engine exit code: " + exitCode); // mobsf-ignore: android_logging
                    if (exitCode == 127) {
                        Log.e(TAG, "Exit 127 = command not found or SELinux blocked execution");
                    } else if (exitCode == 126) {
                        Log.e(TAG, "Exit 126 = permission denied (not executable or SELinux W^X)");
                    } else if (exitCode == 139) {
                        Log.e(TAG, "Exit 139 = SIGSEGV (wrong ABI or corrupted binary)");
                    }
                } catch (Throwable ignored) {
                    // SonarCloud S108 (round-85 review-2): exitValue() throws
                    //   when the process is already dead/reaped — the exit code
                    //   is a best-effort diagnostic; the teardown below runs
                    //   regardless of which sub-step observed the death.
                }
                // SonarCloud S108 (round-85 review-2): best-effort stream closes —
                //   the process is being torn down and its streams may already
                //   be dead; a failed close must not mask the teardown.
                try { failedProcess.getInputStream().close(); } catch (Exception ignored) { /* best-effort close */ }
                try { failedProcess.getOutputStream().close(); } catch (Exception ignored) { /* best-effort close */ }
                try { failedProcess.getErrorStream().close(); } catch (Exception ignored) { /* best-effort close */ }
            }
            engineProcess = null;
            return false;
        } // mobsf-ignore: android_logging

        Log.i(TAG, "Engine process started successfully");
        return true;
    }

    // Latch holder for the UCI capability handshake.
    private volatile CountDownLatch uciOkLatchHolder = null;

    /**
     * v1.2.4 round-114 (R-02): ONE ordered owner queue for every isready.
     * A UCI readyok acknowledges exactly one isready, so a blocking waiter and
     * an option batch must never consume the same line independently.
     *
     * The queue is guarded by _readyOkLock. A timed-out request remains as an
     * abandoned tombstone until its own late readyok arrives; removing it would
     * let that late line acknowledge the following request incorrectly.
     */
    private static final class ReadyOkRequest {
        final CountDownLatch latch;
        final EngineConfigHelper.OptionBatchResult batch;
        volatile boolean confirmed = false;
        volatile boolean abandoned = false;
        // v1.2.4 round-123 (R123-06): why a wait ended without a confirmation
        //   (timeout / interrupt / teardown cancellation).
        static final int FAILURE_NONE = 0;
        static final int FAILURE_TIMEOUT = 1;
        static final int FAILURE_INTERRUPTED = 2;
        static final int FAILURE_CANCELLED = 3;
        volatile int failureReason = FAILURE_NONE;
        // v1.2.4 round-124 (B22): the engine session this request belongs to and its
        //   own monotonic id. The cross-instance static ownerReader is gone — the
        //   owner reader now lives on the instance (_readyOkOwnerReader) and the
        //   callback must match instance + session + FIFO head.
        final long sessionId;
        final long requestId;

        ReadyOkRequest(CountDownLatch latch, EngineConfigHelper.OptionBatchResult batch,
                       long sessionId, long requestId) {
            this.latch = latch;
            this.batch = batch;
            this.sessionId = sessionId;
            this.requestId = requestId;
        }

        synchronized void confirm() {
            // A caller may already have timed out, but the protocol response is
            // still consumed here exactly once. Only a live waiter is confirmed.
            if (abandoned) {
                // v1.2.4 round-138: the engine DID apply the batch — a late readyok still marks the
                //   CURRENT batch confirmed so the panel stops showing "unconfirmed"; the timed-out
                //   waiter stays released and a replaced batch is left alone.
                // v1.2.4 round-154 (N102): the replaced check and the write share the
                //   batch monitor with markReplaced(), so a takeover cannot land between them.
                if (batch != null) {
                    synchronized (batch) {
                        if (!batch.isReplaced()) batch.setConfirmed(true);
                    }
                }
                return;
            }
            confirmed = true;
            if (batch != null) {
                synchronized (batch) {
                    if (!batch.isReplaced()) batch.setConfirmed(true);
                }
            }
            if (latch != null) latch.countDown();
        }

        synchronized void abandon() {
            abandoned = true;
        }

        /**
         * v1.2.4 round-138: check-and-abandon in ONE step on this request's monitor — a confirm()
         *   landing between the watchdog's check and its abandon() would otherwise leave the batch
         *   both confirmed and logged as unconfirmed.
         *
         * @return true when THIS call abandoned the request
         */
        synchronized boolean abandonIfUnsettled() {
            if (confirmed || abandoned) return false;
            abandoned = true;
            return true;
        }

        synchronized void cancelForTeardown() {
            abandoned = true;
            if (latch != null) latch.countDown();
        }
    }

    // v1.2.4 round-124 (B22): one monotonic session id per engine start and one
    //   request id per isready. A readyok is accepted only by the CURRENT instance's
    //   reader, for the CURRENT session and the CURRENT (FIFO head) request — the old
    //   cross-instance static ownerReader could let a retired reader of another
    //   instance confirm a live request.
    private final java.util.concurrent.atomic.AtomicLong _engineSessionSeq =
            new java.util.concurrent.atomic.AtomicLong(0);
    private volatile long _engineSessionId = 0;
    private final java.util.concurrent.atomic.AtomicLong _readyOkRequestSeq =
            new java.util.concurrent.atomic.AtomicLong(0);
    private volatile Thread _readyOkOwnerReader = null;
    // v1.2.4 round-124 (#28): the readiness publish and the shutdown generation bump
    //   take this lock, so "did a shutdown land?" and "publish engineReady" are one
    //   atomic decision. Lock order: _readyPublishLock -> _readyOkLock.
    private final Object _readyPublishLock = new Object();

    private final Object _readyOkLock = new Object();
    private final java.util.ArrayDeque<ReadyOkRequest> _pendingReadyOkRequests =
            new java.util.ArrayDeque<ReadyOkRequest>();

    // v1.2.4 round-112 (O-03): asynchronous batch confirmation deadline.
    private static final long OPTION_BATCH_CONFIRM_TIMEOUT_MS = 3000L;

    // ===================== R1/R2 FIX: Extracted recovery helpers =====================

    /**
     * v1.2.3 round-44 (A2): shared runtime-state reset used by
     *   cleanupEngineResources() and shutdownInternal(). Clears flags that must
     *   not leak across an engine teardown/restart: _isPondering,
     *   _evalDeepBatchActive (else a crashed engine leaves the batch flag set
     *   and later engineEvalDeep calls run with biased gameplay options),
     *   _discardingPonderBestmove (else the first bestmove of the recovered
     *   engine is silently dropped — "AI never moves"), _multiPVData (A5:
     *   stale MultiPV rows from the dead search), sEngineThreadDied (the death
     *   that triggered this teardown is being handled right now), and
     *   _stopLatch (now cleared under _stopLatchLock).
     *
     *   Deliberately NOT reset here:
     *   - _pendingChess960: must survive restarts — startEngineInternal
     *     re-applies UCI_Chess960 from it after the handshake.
     *   - supportedOptionNames: already reset on the
     *     success path of startEngineInternal (the handshake re-populates
     *     them); clearing here would briefly expose an empty option set to JS
     *     callers querying during teardown.
     */
    private void resetEngineRuntimeState() {
        // round-96 (R96-X1): the go-issued marker is per-runtime state too.
        _goIssuedForCurrentState = false;
        _evalDeepBatchActive = false;
        _evalOptionsApplied = false;   // round-108 (R-01): keep the window flag in lockstep
        _evalDeepBatchActiveSeq = -1;
        _evalDeepBatchRequested = false;
        // v1.2.4 round-115 (P1-9 / P2-11): the request identity and the option
        //   epoch are per-runtime state too — a fresh engine incarnation must not
        //   inherit them.
        _evalDeepBatchRequestedSeq = -1;
        // v1.2.4 round-117 (R117-02): every other epoch access runs inside
        //   _evalOptionLock; this reset path used to bump it outside, so a reset
        //   racing a batch begin could lose the bump that invalidates the stale
        //   batch. Kept as a standalone block so no lock is held across the
        //   _discardFlagLock / _stopLatchLock sections below.
        synchronized (_evalOptionLock) {
            _evalOptionEpoch.incrementAndGet();
        }
        synchronized (_discardFlagLock) {
            _isPondering = false;
            _pendingBestmoveDiscards = 0;
            // v1.2.4 round-175 (P1-02): retire the go-claim ledger with the retired
            //   engine. Leaving _goClaimSeq < _goDispatchSeq made the FIRST idle
            //   engineStop() after recovery believe an old search still owed a
            //   bestmove, arm a discard flag, and swallow the next engine's first reply.
            _goClaimSeq = _goDispatchSeq;
        }
        _multiPVData.clear();
        // v1.2.4 round-171 (#35): do NOT reset _initInFlight here — shutdownInternal(),
        //   every startEngineInternal() exit path and cleanupFailedEngine()'s callers already
        //   clear their own initialisation flag; this reset cleared another task's in-flight state.
        clearEngineThreadDeadFlag();
        synchronized (_stopLatchLock) {
            _stopLatch = null;
        }
    }

    /**
     * Clean up engine process resources (streams, process, reader thread).
     * Used by both readEngineOutput() EOF/IOException paths and heartbeat
     * zombie recovery to avoid duplicate code.
     */
    private void cleanupEngineResources() {
        // v1.2.4 round-124 (B22): invalidate the session before anything else.
        invalidateEngineSession();
        // v1.2.1 round-9: Reset currentState to STATE_NONE FIRST so that any
        //   buffered bestmove/info lines the reader thread processes during
        //   the teardown below (before it sees `interrupt()`) route through
        //   the STATE_NONE branches of handleBestMove / handleInfo / etc.
        //   and become no-ops. Without this, a stale bestmove could fire
        //   onBestMove / onHintMove / onEngineEval for a position being
        //   torn down, racing with onEngineRestarting() and corrupting the
        //   JS-side state machine. shutdown() (line ~2500) and engineStop()
        //   (line ~3066) both reset state; cleanupEngineResources was the
        //   only teardown path that didn't.
        synchronized (stateLock) {
            currentState = STATE_NONE;
        }
        // Close process streams
        if (engineProcess != null) {
            try { engineProcess.getInputStream().close(); } catch (Exception ignored) {}
            try { engineProcess.getOutputStream().close(); } catch (Exception ignored) {}
            try { engineProcess.getErrorStream().close(); } catch (Exception ignored) {}
            try {
                engineProcess.destroy();
                sleepGracefully(PROCESS_DESTROY_GRACE_MS);
                // v1.0.2 FIX: use isProcessAlive() + destroyForciblySafe() —
                // direct engineProcess.isAlive() / destroyForcibly() throw
                // NoSuchMethodError on API 23-25 (minSdk).
                if (isProcessAlive()) destroyForciblySafe();
            } catch (Exception ignored) {}
            engineProcess = null;
        }
        // Close writer
        // v1.1.1 Phase 60 (audit P0-3.1): Use _writerLock (not `this`) for writer
        //   access — consistent with the heartbeat path's _writerLock usage (Phase 58).
        //   The old `synchronized(this)` was inconsistent with the heartbeat's
        //   `synchronized(_writerLock)`, risking writer being closed mid-write by
        //   the heartbeat thread. All engineWriter access now goes through _writerLock.
        synchronized (_writerLock) {
            if (engineWriter != null) {
                try { engineWriter.close(); } catch (IOException ignored) {}
                engineWriter = null;
            }
        }
        // Interrupt reader thread
        if (readerThread != null) {
            readerThread.interrupt();
            try { readerThread.join(1000); } catch (InterruptedException e) { Thread.currentThread().interrupt(); } catch (Exception ignored) {}
            synchronized (_discardFlagLock) {
                readerThread = null;
            }
        }
        engineReader = null;
        engineReady = false;
        initStarted = false;
        // v1.0.2 FIX (audit): Reset ponder/discarded-bestmove flags so a crashed
        // engine doesn't leave _discardingPonderBestmove=true, which would cause
        // the FIRST bestmove from the recovered engine to be silently dropped
        // (manifesting as "AI never moves" after recovery). Also clear latch
        // holders so a stale latch from the dead engine doesn't block the new
        // engine's isready handshake.
        // v1.2.3 round-44 (A2/A5): extracted to resetEngineRuntimeState() —
        //   resets _isPondering, _evalDeepBatchActive (round-13 P1 rationale
        //   preserved on the method), _discardingPonderBestmove (under
        //   _discardFlagLock), _multiPVData, sEngineThreadDied and _stopLatch
        //   (now under _stopLatchLock).
        resetEngineRuntimeState();
        _lastPonderMove = null;
        failPendingReadyOkRequests();
        uciOkLatchHolder = null;
    }

    /**
     * Attempt engine recovery after a failure (EOF, IOException, zombie detection).
     * Uses cleanupEngineResources() to tear down the old process, then restarts
     * with auto-recovery counting to prevent infinite loops.
     *
     * @param reason Human-readable reason for the recovery (for logging)
     * @param errorCode stable machine code mapped to bilingual text by JavaScript
     */
    private void recoverEngine(final String reason, final String errorCode) {
        // Prevent concurrent restart — if another restart is already in progress, skip
        synchronized (_restartLock) {
            if (_restartInProgress) {
                // v1.2.1: stale detection —— inner task 可能被 shutdownNow() 静默
                //   丢弃（execute() 成功但任务从未运行），导致 _restartInProgress
                //   永久卡住、未来 recoverEngine 全部早退。超过阈值则强制重置。
                long stuckMs = SystemClock.elapsedRealtime() - _restartStartTimeMs;
                if (stuckMs < RESTART_STALE_THRESHOLD_MS) {
                    Log.w(TAG, "Recovery skipped — restart already in progress (" + reason + ")"); // mobsf-ignore: android_logging
                    return;
                }
                Log.w(TAG, "Stale _restartInProgress detected (" + (stuckMs/1000)
                        + "s), forcing reset for new recovery (" + reason + ")"); // mobsf-ignore: android_logging
            }
            _restartInProgress = true;
            _restartStartTimeMs = SystemClock.elapsedRealtime();
        }

        // Reset recovery count if engine has been stable for a while
        long timeSinceLastRecovery = SystemClock.elapsedRealtime() - _lastRecoveryTimestamp;
        if (timeSinceLastRecovery > RECOVERY_COUNT_RESET_INTERVAL_MS && _engineHealthMonitor.getRecoveryCount() > 0) {
            Log.i(TAG, "Resetting auto-recovery count (" + _engineHealthMonitor.getRecoveryCount() + ") after " + (timeSinceLastRecovery/1000) + "s of stable operation"); // mobsf-ignore: android_logging
            _engineHealthMonitor.resetRecoveryCount();
        } // mobsf-ignore: android_logging

        if (_engineHealthMonitor.getRecoveryCount() >= MAX_AUTO_RECOVERY) {
            Log.e(TAG, "Auto-recovery limit reached (" + MAX_AUTO_RECOVERY + "), giving up. Reason: " + reason); // mobsf-ignore: android_logging
            clearRestartInProgress();
            postEngineError(errorCode, null);
            return;
        }
        // v1.2.3 round-44 (A8): incrementRecoveryCount()/_lastRecoveryTimestamp
        //   moved INTO the scheduled task (first statements of run()). A task
        //   that is rejected, or silently dropped by shutdownNow() before it
        //   runs, no longer burns one of the MAX_AUTO_RECOVERY attempts — so no
        //   rollback/decrement is needed in the rejection catch below (an
        //   attempt is only counted once recovery work actually starts).
        final int plannedAttempt = _engineHealthMonitor.getRecoveryCount() + 1;

        // CRITICAL FIX: Notify JS that engine is restarting so it can reset stale state.
        // Without this, JS state (isAIThinking, _evalLoading, etc.) remains stale from
        // before the crash, causing doAIMove() to early-return when onEngineReady() fires.
        postJsCallback("onEngineRestarting()");

        // Ensure executor is available — recreate if shutdown
        try {
            if (_engineExecutor.isShutdown()) {
                _engineExecutor = createEngineExecutor();
            }
        } catch (Exception e) {
            _engineExecutor = createEngineExecutor();
        }
        // v1.2.1 round-10 (review-D P2): re-check shutdownRequested AFTER
        //   recreating the executor but BEFORE scheduling the delayed task.
        //   If shutdown() raced between the top-of-method check and the
        //   executor recreation, the freshly-created executor would be
        //   leaked (no shutdown hook registered). Bail out cleanly instead.
        if (shutdownRequested) {
            Log.i(TAG, "recoverEngine: shutdownRequested after executor recreation — aborting (" + reason + ")"); // mobsf-ignore: android_logging
            clearRestartInProgress();
            return;
        }

        final int delay = Math.min(1000 + (plannedAttempt - 1) * 500, 5000); // Cap at 5s
        try {
            _engineExecutor.execute(new Runnable() {
                // v1.2.3 round-44 (A8): field (not a run() local) so the nested
                //   startEngine runnable below can read the attempt number
                //   assigned when this task actually started executing.
                private int attemptNum = plannedAttempt;
                public void run() {
                    try {
                        // v1.2.3 round-44 (A8): count the attempt only now —
                        //   the task is genuinely executing.
                        _engineHealthMonitor.incrementRecoveryCount();
                        _lastRecoveryTimestamp = SystemClock.elapsedRealtime();
                        attemptNum = _engineHealthMonitor.getRecoveryCount();
                        Thread.sleep(delay);
                        if (shutdownRequested) { clearRestartInProgress(); return; }
                        Log.i(TAG, "Auto-recovery attempt " + attemptNum + "/" + MAX_AUTO_RECOVERY + " (" + reason + ")"); // mobsf-ignore: android_logging
                        cleanupEngineResources();
                        // v1.0.8 PHASE 24 (bug fix): shut down the current executor
                        //   before creating a fresh one. Previously each recovery
                        //   cycle leaked an ExecutorService (and its non-daemon
                        //   thread) because the old executor was never shut down.
                        try { _engineExecutor.shutdown(); } catch (Exception tsh) {}
                        _engineExecutor = createEngineExecutor(); // Fresh executor after cleanup
                        _engineExecutor.execute(new Runnable() {
                            public void run() {
                                try {
                                    startEngine();
                                } catch (Throwable t2) { // round-47: 有意兜底 —— 执行器任务 run() 的最外层捕获，防止引擎自动恢复线程因 Error 死亡
                                    Log.e(TAG, "Auto-recovery startEngine failed (" + reason + ")", t2); // mobsf-ignore: android_logging
                                    if (attemptNum >= MAX_AUTO_RECOVERY) {
                                        postEngineError(errorCode, null);
                                    }
                                } finally {
                                    clearRestartInProgress();
                                }
                            }
                        });
                    } catch (InterruptedException e) {
                        // v1.2.3 round-12 (SonarCloud Bug #2 fix, java:S2142):
                        //   Thread.sleep() throws InterruptedException AND clears
                        //   the thread's interrupt flag. The previous catch
                        //   (Throwable t) swallowed it without re-asserting the
                        //   flag, so the subsequent shutdownRequested check (and
                        //   any downstream blocking calls) could not observe the
                        //   interrupt. On app shutdown / process termination this
                        //   meant the recovery task kept running past the
                        //   shutdown signal, leaking the engine process
                        //   (potential zombie). Restore the flag and bail out
                        //   cleanly so the executor can be torn down promptly.
                        Thread.currentThread().interrupt();
                        clearRestartInProgress();
                        Log.i(TAG, "Auto-recovery sleep interrupted — aborting attempt " + attemptNum + " (" + reason + ")"); // mobsf-ignore: android_logging
                        return;
                    } catch (Throwable t) {
                        Log.e(TAG, "Auto-recovery attempt " + attemptNum + " failed (" + reason + ")", t); // mobsf-ignore: android_logging
                        clearRestartInProgress();
                        if (attemptNum >= MAX_AUTO_RECOVERY) {
                            postEngineError(errorCode, null);
                        }
                    }
                } // mobsf-ignore: android_logging
            });
        } catch (java.util.concurrent.RejectedExecutionException e) {
            // Executor was shutdown — recreate and retry
            Log.w(TAG, "Recovery executor rejected, recreating (" + reason + ")"); // mobsf-ignore: android_logging
            // v1.2.3 round-44 (A8): no count rollback needed — the rejected
            //   task never ran its first line, so no attempt was counted. The
            //   retry task performs the increment itself if (and only if) it
            //   actually runs.
            _engineExecutor = createEngineExecutor();
            try {
                _engineExecutor.execute(new Runnable() {
                    public void run() {
                        try {
                            // v1.2.3 round-44 (A8): count only on actual execution.
                            _engineHealthMonitor.incrementRecoveryCount();
                            _lastRecoveryTimestamp = SystemClock.elapsedRealtime();
                            cleanupEngineResources();
                            startEngine();
                        } catch (Throwable t) {
                            Log.e(TAG, "Recovery retry failed (" + reason + ")", t); // mobsf-ignore: android_logging
                            if (plannedAttempt >= MAX_AUTO_RECOVERY) {
                                postEngineError(errorCode, null);
                            }
                        } finally {
                            clearRestartInProgress();
                        }
                    }
                });
            } catch (Throwable t2) {
                clearRestartInProgress();
                Log.e(TAG, "Recovery retry also failed (" + reason + ")", t2); // mobsf-ignore: android_logging
            }
        }
    }

    /**
     * Read engine output in a blocking loop.
     * Uses simple blocking readLine() for reliable UCI response processing.
     */
    private void readEngineOutput(BufferedReader reader) {
        try {
            String line;
            // v1.2.4 round-126: the stream is the one captured when THIS thread started —
            //   re-reading the volatile field let a retired thread switch to a newer engine.
            while (!shutdownRequested && reader != null) {
                try {
                    line = reader.readLine();
                } catch (java.net.SocketException e) {
                    if (!shutdownRequested) {
                        Log.w(TAG, "Socket exception while reading engine output (process likely killed)");
                    }
                    break;
                }

                if (line == null) {
                    // End of stream — engine process has terminated
                    // v1.2.4 round-121 (R121-04): a RETIRED reader must not
                    //   schedule a recovery. After a handshake failure
                    //   cleanupFailedEngine() destroys the process WITHOUT
                    //   setting shutdownRequested, and join(1000) can time out,
                    //   so an old reader that wakes up on EOF would call
                    //   recoverEngine() and tear down the engine that replaced
                    //   it. Same identity rule as the dispatch below.
                    if (Thread.currentThread() != readerThread) {
                        Log.w(TAG, "Retired engine reader saw EOF — not scheduling a recovery"); // mobsf-ignore: android_logging
                        break;
                    }
                    if (!shutdownRequested) {
                        Log.e(TAG, "Engine output stream ended unexpectedly — attempting auto-recovery");
                        // R1/R2 FIX: Use recoverEngine() instead of inline duplicate code
                        recoverEngine("EOF", ENGINE_ERROR_RECOVERY);
                    }
                    break;
                }
                if (shutdownRequested) break;
                // v1.2.4 round-120 (R120-08): a RETIRED reader must not deliver
                //   anything to the current incarnation. Teardown only joins the
                //   old SF-Reader for 1s, so an old reader can still be parked
                //   between readLine() and this dispatch; if a new engine has
                //   registered its initialization barrier in the meantime, the
                //   old thread's readyok would poll the NEW request out of the
                //   FIFO and confirm it (and a stale bestmove would be routed
                //   into the new game). readerThread is volatile and is nulled
                //   by every teardown path, so "not the registered reader"
                //   covers both the nulled and the replaced case. This is the
                //   only caller of processEngineLine(), so the identity check
                //   belongs here rather than in the extracted line handler.
                if (Thread.currentThread() != readerThread) {
                    Log.w(TAG, "Engine reader thread retired — dropping a late engine line"); // mobsf-ignore: android_logging
                    break;
                }
                // v1.2.4 round-108 (C-06): the onResponseReceived() call that
                //   used to sit here is removed. processEngineLine() already
                //   calls it as its first statement, so every engine line was
                //   stamped twice. The call is idempotent today
                //   (lastResponseTime = SystemClock.elapsedRealtime()), and at
                //   80-400 lines/sec the duplicate cost is tens of microseconds
                //   per second — negligible. The real cost is cognitive: one
                //   responsibility maintained in two places, so any future
                //   side effect added to onResponseReceived() would fire twice.
                //   Keeping it in processEngineLine (the inner, "who handles
                //   output records the time" position) is the right owner.
                processEngineLine(line.trim());
            }
        } catch (IOException e) {
            // v1.2.4 round-121 (R121-04): same identity rule for the read-error
            //   path — only the CURRENT reader may ask for a recovery.
            if (Thread.currentThread() != readerThread) {
                Log.w(TAG, "Retired engine reader hit an IOException — not scheduling a recovery"); // mobsf-ignore: android_logging
            } else if (!shutdownRequested) {
                Log.e(TAG, "Error reading engine output", e);
                // R1/R2 FIX: Use recoverEngine() instead of inline duplicate code
                recoverEngine("IOException", ENGINE_ERROR_RECOVERY);
            }
        } finally {
            Log.i(TAG, "Engine reader thread exiting");
        }
    }

    private void processEngineLine(String line) {
        _engineHealthMonitor.onResponseReceived();

        if (line.isEmpty()) return;

        if (!line.startsWith("info")) {
            Log.d(TAG, "Engine output: " + line); // mobsf-ignore: android_logging
        }

        try {
            if (isUciHandshakeActive) {
                parseUciInfo(line);
            }

            if (line.startsWith("uciok")) {
                // v1.2.4 round-123 (R123-03): uciOkLatchHolder is an instance
                //   field that every start replaces, so a retired reader's
                //   stale uciok would release the CURRENT engine's handshake
                //   barrier. Same identity rule as the dispatch check above.
                final CountDownLatch latch;
                synchronized (_readyOkLock) {
                    // v1.2.4 round-124 (T14): the identity re-check and the
                    //   latch read must be atomic with the install in
                    //   startEngineInternal(). A retired reader that passed the
                    //   check before a new start installed its barrier would
                    //   otherwise release the NEW engine's handshake.
                    if (Thread.currentThread() != readerThread) {
                        Log.w(TAG, "Retired engine reader received uciok — not releasing the handshake barrier"); // mobsf-ignore: android_logging
                        return;
                    }
                    latch = uciOkLatchHolder;
                }
                if (latch != null) {
                    latch.countDown();
                }
                return;
            }

            if (line.startsWith("readyok")) {
                // R-02: the FIFO resolver is the ONLY readyok consumer.
                onEngineReadyOk();
                return;
            }

            if (line.startsWith("bestmove")) {
                Matcher bestMoveMatcher = BESTMOVE_PATTERN.matcher(line);
                if (bestMoveMatcher.find()) {
                // v1.1.0 Phase 58: P0 concurrency fix — eliminate stopLatch TOCTOU race.
                //   Previously: read _stopLatch (volatile), if non-null countDown+return,
                //   else check _discardingPonderBestmove. The race window was:
                //     1. bestmove handler reads _stopLatch = X (non-null)
                //     2. stopAndWaitForBestmove's await() times out, sets
                //        _discardingPonderBestmove = true, finally{} clears _stopLatch = null
                //     3. bestmove handler calls X.countDown() and returns — but the discard
                //        flag is now stuck TRUE, incorrectly discarding the NEXT legitimate
                //        bestmove.
                //   Fix: atomically capture-and-clear _stopLatch under _stopLatchLock so
                //   exactly one consumer (either the bestmove handler OR the timeout path)
                //   "owns" the latch. If we capture it, we countDown and the timeout path
                //   sees null (no discard). If the timeout path already cleared it, we see
                //   null and fall through to the discard check.
                CountDownLatch stopLatch = null;
                // v1.2.4 round-160 (N33): the reader identity re-check shares ONE boundary with the
                //   latch claim and the discard-flag / MultiPV cleanup. A retired reader can reach
                //   here after a new session installed its own latch (teardown only waits 1s for the
                //   old reader); with the check outside, it released the NEW session's stop wait and
                //   wiped its MultiPV rows. Lock order stays _stopLatchLock -> _discardFlagLock
                //   (as in stopAndWaitForBestmove's timeout path); _discardFlagLock remains a leaf.
                synchronized (_stopLatchLock) {
                    synchronized (_discardFlagLock) {
                        if (Thread.currentThread() != readerThread) {
                            Log.w(TAG, "Retired engine reader dropped a late bestmove"); // mobsf-ignore: android_logging
                            return;
                        }
                        // round-167 (K74): a bestmove still owed to an already-stopped search must not
                        //   release the CURRENT stop wait. Consume its discard flag and drop it; the
                        //   latch stays armed for the answer to its own "stop".
                        if (_pendingBestmoveDiscards > 0) {
                            _pendingBestmoveDiscards--;
                            _lastPonderMove = null;
                            _multiPVData.clear();
                            clearPendingMultiPvJs();
                            Log.d(TAG, "Discarding a stale bestmove instead of releasing the current stop wait");
                            return;
                        }
                        stopLatch = _stopLatch;
                        if (stopLatch != null) {
                            _stopLatch = null;  // claim ownership; stopAndWaitForBestmove sees null
                            // v1.2.4 round-169 (#120): the pending-discard check above consumed
                            //   every armed discard, so none is left to clear here. Two stopped
                            //   searches now keep two separate entries instead of sharing one flag.
                            // v1.2.4 round-115 (P2-14): this bestmove belongs to a stopped
                            //   search — its MultiPV rows must not survive into the next one.
                            _multiPVData.clear();
                            clearPendingMultiPvJs();
                        }
                    }
                }
                if (stopLatch != null) {
                    stopLatch.countDown();
                    return;
                }
                // v1.0.8 PHASE 33: FIX: Discard bestmove from a stopped ponder.
                //   _isPondering is already false by the time the bestmove arrives
                //   (stopPonder/stopAndWaitForBestmove set it before sending "stop"),
                //   so without this discard flag the stale bestmove would route to
                //   handleBestMove() with STATE_NONE and corrupt the state machine.
                // v1.1.2 PHASE 71 (concurrency fix): check-and-clear
                //   _discardingPonderBestmove under _discardFlagLock, so a
                //   concurrent engineStop() can never observe a HALF-SET flag
                //   (the set and this read/clear are mutually exclusive).
                // v1.2.4 round-100 (T-08 / D-03=B): the lock only makes the
                //   flag's read and write ATOMIC — it does NOT make the
                //   "check -> consume" sequence atomic. engineStop() can
                //   still arm the flag AFTER this check-and-clear and BEFORE
                //   handleBestMove() runs, so the stopped search's bestmove
                //   could still be processed as a real AI move. The window is
                //   closed by the SECOND in-lock check immediately before
                //   handleBestMove() below (full bestmove-id tokenisation is
                //   deferred to a later round).
                boolean _shouldDiscard;
                // v1.2.4 round-161 (N32): the reader identity re-check belongs INSIDE the same
                //   _discardFlagLock section as the flag consume. A retired reader can reach this
                //   branch after passing the check at :3651 (teardown only waits 1s for the old
                //   reader); without the re-check it consumed the NEW session's discard flag and
                //   wiped its MultiPV rows. The cleanup stays inside the critical section too
                //   (_discardFlagLock is a leaf lock, so nesting stateLock is safe).
                synchronized (_discardFlagLock) {
                    if (Thread.currentThread() != readerThread) {
                        Log.w(TAG, "Retired engine reader dropped a stale discard flag"); // mobsf-ignore: android_logging
                        return;
                    }
                    _shouldDiscard = _pendingBestmoveDiscards > 0;
                    if (_shouldDiscard) {
                        // v1.2.4 round-169 (#120): consume exactly ONE pending discard.
                        _pendingBestmoveDiscards--;
                        // v1.2.4 round-115 (P2-14): the discarded search's MultiPV rows
                        //   would otherwise leak into the next search's JSON.
                        _multiPVData.clear();
                        clearPendingMultiPvJs();
                    }
                }
                if (_shouldDiscard) {
                    // v1.2.3 round-52 (T6): no longer forces currentState to
                    //   STATE_NONE here. Every armer of the discard flag either
                    //   already set STATE_NONE eagerly (engineStop / stopPonder /
                    //   the ponder-stop branch above), or is a stopAndWait
                    //   timeout whose caller ALWAYS establishes a fresh state
                    //   immediately after (engineGo*/engineEval*/BeginBatch set
                    //   theirs; EndBatch sets STATE_NONE itself). The
                    //   unconditional write could clobber a NEW search's state
                    //   when this stale bestmove arrived after the next search
                    //   had already started — its info lines would then be
                    //   dropped and its bestmove misrouted (eval never
                    //   completes until the JS safety timer fires).
                    Log.d(TAG, "Discarding stale bestmove from stopped ponder (stopAndWaitForBestmove)");
                    return;
                }
                String bestMove = bestMoveMatcher.group(1);
                String ponderMove = bestMoveMatcher.group(2);
                // v1.2.4 round-164: keep the suggested move local until the reader/session/search
                //   ownership check below has accepted THIS result. Publishing it here let a
                //   retired reader overwrite the new search's valid ponder suggestion.
                final String pendingPonderMove = (ponderMove != null && !ponderMove.isEmpty())
                        ? ponderMove : null;
                // v1.2.4 round-100 (T-08 / D-03=B): re-check the discard flag
                //   IMMEDIATELY before the bestmove is consumed. The check
                //   above is NOT atomic with the consumption: an engineStop()
                //   landing in between arms the flag, which means THIS
                //   bestmove belongs to a search that was stopped and must
                //   not be routed to handleBestMove(). The flag is cleared
                //   under the same lock so the next legitimate bestmove is
                //   not eaten, and _lastPonderMove is cleared so the
                //   discarded bestmove's ponder move does not leak into the
                //   next search (same effect as the discard branch above).
                long claimedJsRequestId = 0L;
                long claimedAckOwner = 0L;
                boolean claimedAckPending = false;
                long claimedGoSeq;
                long claimedSetupSeq;
                synchronized (_discardFlagLock) {
                  // v1.2.4 round-159 (N71/N72): the identity re-check and the claim share
                  //   _discardFlagLock with every readerThread install/retire write, so a
                  //   retired reader can neither claim a result nor clear the new search.
                  if (Thread.currentThread() != readerThread) {
                    Log.w(TAG, "Retired engine reader dropped a late bestmove"); // mobsf-ignore: android_logging
                    return;
                  }
                  if (_pendingBestmoveDiscards > 0) {
                    _pendingBestmoveDiscards--;
                    _lastPonderMove = null;
                    Log.d(TAG, "Discarding bestmove (stop raced in before handleBestMove)"); // mobsf-ignore: android_logging
                    // v1.2.4 round-115 (P2-14): same stale-row release as the other
                    //   discard paths.
                    _multiPVData.clear();
                    clearPendingMultiPvJs();
                    return;
                  }
                  // v1.2.4 round-103 (T-10): the go that produced THIS bestmove is consumed
                  //   HERE, in the SAME critical section as the flag check. engineStop() used
                  //   to read _goIssuedForCurrentState OUTSIDE the lock, so a stop landing
                  //   during handleBestMove() still saw an outstanding go, armed the discard
                  //   flag and sent "stop" to an already-idle engine — the flag then survived
                  //   and swallowed the NEXT legitimate bestmove.
                  _goIssuedForCurrentState = false;
                  // v1.2.4 round-164: publish the accepted result's ponder suggestion (or clear
                  //   it when this search has none) inside the ownership boundary.
                  _lastPonderMove = pendingPonderMove;
                  if (pendingPonderMove != null) {
                    Log.i(TAG, "Ponder move received: " + pendingPonderMove); // mobsf-ignore: android_logging
                  }
                  // v1.2.4 round-105 (T-04): this go result is now CLAIMED, so the
                  //   sender must not publish the marker for it afterwards.
                  _goClaimSeq = _goDispatchSeq;
                  claimedGoSeq = _goClaimSeq;
                  // v1.2.4 round-159 (N73): stamp the result with the setup generation of
                  //   the go that produced it; a newer search already in setup invalidates it.
                  claimedSetupSeq = _goOwnerSetupSeq;
                  // v1.2.4 round-155 (N54/N55): bind the JS request id to THIS result while it is
                  //   claimed — a later go's beginGoStartAck() overwrites the shared _goJsRequestId,
                  //   so reading it later in handleBestMove() could stamp A's move with B's id.
                  //   Lock order: _discardFlagLock -> _goStartAckLock (never the reverse).
                  synchronized (_goStartAckLock) {
                    claimedJsRequestId = _goJsRequestId;
                    // v1.2.4 round-163 (C3-1): bind the held-move slot to THIS go's ack
                    // owner; a newer beginGoStartAck() must never receive this old move.
                    claimedAckPending = _goStartAckPending;
                    claimedAckOwner = _goStartAckOwner;
                  }
                }
                handleBestMove(bestMove, claimedJsRequestId, claimedAckPending,
                        claimedAckOwner, claimedGoSeq, claimedSetupSeq);
                // v1.2.4 round-158 (N92/N93/N94): only the search this result belongs to may
                //   clear the state — a go that superseded it already owns currentState, and
                //   an unconditional clear wiped the new search's state (its bestmove was
                //   then routed to STATE_NONE and the AI stalled until the JS timeout).
                synchronized (_discardFlagLock) {
                    if (Thread.currentThread() == readerThread
                            && _goDispatchSeq == claimedGoSeq
                            && _goSetupSeq == claimedSetupSeq) {
                        synchronized (stateLock) {
                            currentState = STATE_NONE;
                        }
                    }
                }
                return;
            }
            }

            if (line.startsWith("info")) {
                synchronized (stateLock) {
                    if (currentState == STATE_NONE) return;
                }
                // v1.2.3 round-52 (T6): while a stale bestmove is pending
                //   discard, every arriving info line still belongs to the
                //   STOPPED search — UCI output is strictly ordered, so the
                //   stopped search's bestmove (which consumes the flag) always
                //   precedes any output of a later search. Processing such
                //   lines would overwrite the NEW search's _storedEvalCp /
                //   _lastEvalDepth with old-position data, and the result would
                //   then carry the NEW fen — passing even the round-49/52 fen
                //   identity checks. Skip until the stale bestmove arrives.
                synchronized (_discardFlagLock) {
                    if (_pendingBestmoveDiscards > 0) return;
                }
                processInfoLine(line);
            }
        } catch (Throwable e) {
            Log.e(TAG, "Error processing engine line (len=" + (line == null ? 0 : line.length()) + ")", e); // mobsf-ignore: android_logging // round-176 SEC-001 redacted
        }
    }

    // v18.4.0: Accumulator for UCI options during handshake

    /**
     * Parse id name, id author, and option lines during UCI handshake.
     * P1 FIX: Also populates supportedOptionNames Set for O(1) lookup.
     */
    private void parseUciInfo(String line) {
        Matcher nameMatcher = ID_NAME_PATTERN.matcher(line);
        if (nameMatcher.find()) {
            engineName = nameMatcher.group(1).trim();
            Log.i(TAG, "Engine name: " + engineName); // mobsf-ignore: android_logging
            return;
        }

        Matcher authorMatcher = ID_AUTHOR_PATTERN.matcher(line);
        if (authorMatcher.find()) {
            engineAuthor = authorMatcher.group(1).trim();
            Log.i(TAG, "Engine author: " + engineAuthor); // mobsf-ignore: android_logging
            return;
        }

        Matcher optionMatcher = OPTION_PATTERN.matcher(line);
        if (optionMatcher.find()) {
            try {
                String optionName = optionMatcher.group(1).trim();
                JSONObject opt = new JSONObject();
                opt.put("name", optionName);
                opt.put("type", optionMatcher.group(2));
                if (optionMatcher.group(3) != null) {
                    opt.put("default", optionMatcher.group(3));
                }
                if (optionMatcher.group(4) != null) {
                    opt.put("min", Integer.parseInt(optionMatcher.group(4)));
                }
                if (optionMatcher.group(5) != null) {
                    opt.put("max", Integer.parseInt(optionMatcher.group(5)));
                }
                // v1.2.3 round-44 (A14): combo options carry their value list as
                //   repeated " var <value>" tokens, which OPTION_PATTERN does
                //   not capture (regex intentionally untouched). Parse them
                //   manually and expose as a "vars" JSONArray so the JS config
                //   panel can render the dropdown choices.
                JSONArray vars = null;
                int varIdx = line.indexOf(" var ");
                while (varIdx >= 0) {
                    int vStart = varIdx + 5;
                    int vEnd = line.indexOf(" var ", vStart);
                    String v = (vEnd >= 0 ? line.substring(vStart, vEnd) : line.substring(vStart)).trim();
                    if (!v.isEmpty()) {
                        if (vars == null) vars = new JSONArray();
                        vars.put(v);
                    }
                    varIdx = vEnd;
                }
                if (vars != null) {
                    opt.put("vars", vars);
                }
                // P1 FIX: Cache option name for O(1) lookup in engineSupportsOption()
                supportedOptionNames.add(optionName);
            } catch (Throwable e) {
                Log.w(TAG, "Error parsing option line: " + line, e); // mobsf-ignore: android_logging
            }
        }
    }

    /**
     * Notify JS with current engine info via onEngineInfo callback.
     */
    private void notifyEngineInfo() {
        try {
            JSONObject info = new JSONObject();
            info.put("name", engineName);
            info.put("author", engineAuthor);
            info.put("path", currentEnginePath != null ? currentEnginePath : "");
            // v1.2.4 round-123 (R123-09): 上报引擎**实际下发**的 Threads/Hash——自动配置时它们与手动
            //   偏好不同，页面与配置面板原先显示的是手动值。手动偏好字段仍只用于持久化与导入导出
            //   （round-94 P1-11 不写回）。
            final int _appliedThreads = _engineConfigHelper.getLastAppliedThreads();
            final int _appliedHash = _engineConfigHelper.getLastAppliedHash();
            info.put("threads", _appliedThreads > 0 ? _appliedThreads : engineThreads);
            info.put("hash", _appliedHash > 0 ? _appliedHash : engineHash);
            // v1.2.4 round-124 (B4): the page must be able to tell a CONFIRMED value
            //   from one that was only dispatched or whose write failed.
            info.put("threadsState", _engineConfigHelper.getThreadsState());
            info.put("hashState", _engineConfigHelper.getHashState());
            info.put("autoConfig", autoConfigEnabled);
            postJsCallback("onEngineInfo(" + info.toString() + ")");
        } catch (Throwable e) {
            Log.w(TAG, "Error notifying engine info", e);
        }
    }

    private void processInfoLine(String line) {
        try {
            // v1.2.4 round-169 (#87): bind the line to the reader session + search that produced
            //   it. UCI output is ordered, so an info line belongs to whatever search is current
            //   when it arrives; this identity is re-checked under _discardFlagLock before
            //   anything is committed, so a retired reader (teardown waits only 1s) or a
            //   superseded search cannot write its eval fields / MultiPV rows into a new search.
            final long infoSessionId;
            final long infoSetupSeq;
            final long infoDispatchSeq;
            synchronized (_discardFlagLock) {
                if (Thread.currentThread() != readerThread) {
                    Log.d(TAG, "Retired engine reader dropped a late info line");
                    return;
                }
                if (_pendingBestmoveDiscards > 0) return;
                infoSessionId = _engineSessionId;
                infoSetupSeq = _goSetupSeq;
                infoDispatchSeq = _goDispatchSeq;
            }

            // ---- parse: serialised on _infoParseLock — the reused Matchers are NOT thread-safe,
            //   and an old reader can still be inside this method when a new reader starts (#87).
            int depth;
            int seldepth = 0;
            Long nodes = null;
            Long nps = null;
            int scoreCp = 0;
            int scoreMate = 0;
            boolean hasMate = false;
            boolean hasCp = false;
            int wdlW = -1, wdlD = -1, wdlL = -1;
            int multiPVIndex = 1;
            synchronized (_infoParseLock) {
                Matcher depthMatcher = _mInfoDepth.reset(line); // v1.2.3 round-44 (A10): reused Matcher
                if (!depthMatcher.find()) return;

                depth = Integer.parseInt(depthMatcher.group(1));

                if (depth > MAX_REASONABLE_DEPTH) {
                    Log.w(TAG, "Skipping unrealistic depth " + depth + " (likely stale info line)"); // mobsf-ignore: android_logging
                    return;
                } // mobsf-ignore: android_logging

                // v1.0.4 Rev33: parse seldepth (selective search depth / tactical depth).
                // Seldepth is usually >= depth (reflects actual max depth in tactical
                // variations). Display as "SD" after "D" in the eval/AI bars.
                Matcher seldepthMatcher = _mSeldepth.reset(line); // v1.2.3 round-44 (A10): reused Matcher
                if (seldepthMatcher.find()) {
                    try {
                        seldepth = Integer.parseInt(seldepthMatcher.group(1));
                        if (seldepth > MAX_REASONABLE_DEPTH * 2) seldepth = 0; // sanity cap
                    } catch (Exception ignored) { seldepth = 0; }
                }

                Matcher nodesMatcher = _mNodes.reset(line); // v1.2.3 round-44 (A10): reused Matcher
                if (nodesMatcher.find()) {
                    // v1.1.2 Phase 67: P2 fix — wrap Long.parseLong in try-catch so a
                    // malformed/malicious engine output cannot crash info-line processing.
                    try { nodes = Long.parseLong(nodesMatcher.group(1)); }
                    catch (NumberFormatException ignored) { nodes = null; }
                }
                Matcher npsMatcher = _mNps.reset(line); // v1.2.3 round-44 (A10): reused Matcher
                if (npsMatcher.find()) {
                    try { nps = Long.parseLong(npsMatcher.group(1)); }
                    catch (NumberFormatException ignored) { nps = null; }
                }

                Matcher mateMatcher = _mScoreMate.reset(line); // v1.2.3 round-44 (A10): reused Matcher
                if (mateMatcher.find()) {
                    scoreMate = Integer.parseInt(mateMatcher.group(1));
                    hasMate = true;
                }

                Matcher cpMatcher = _mScoreCp.reset(line); // v1.2.3 round-44 (A10): reused Matcher
                if (cpMatcher.find()) {
                    scoreCp = Integer.parseInt(cpMatcher.group(1));
                    hasCp = true;
                }

                Matcher wdlMatcher = _mWdl.reset(line); // v1.2.3 round-44 (A10): reused Matcher
                if (wdlMatcher.find()) {
                    wdlW = Integer.parseInt(wdlMatcher.group(1));
                    wdlD = Integer.parseInt(wdlMatcher.group(2));
                    wdlL = Integer.parseInt(wdlMatcher.group(3));
                }

                Matcher multiPVMatcher = _mMultiPV.reset(line); // v1.2.3 round-44 (A10): reused Matcher
                if (multiPVMatcher.find()) {
                    multiPVIndex = Integer.parseInt(multiPVMatcher.group(1));
                }
            }

            // v1.2.4 round-100 (T-02): linear scanner replaces the reused
            //   _mPv Matcher (round-44 A10). No allocation per info line.
            String pvMoves = extractPvMoves(line);

            boolean isUpperBound = line.contains("upperbound");
            boolean isLowerBound = line.contains("lowerbound");

            JSONObject pvData = null;
            if (multiPVIndex >= 1 && !isUpperBound && !isLowerBound && !pvMoves.isEmpty()) {
                try {
                    pvData = new JSONObject();
                    pvData.put("index", multiPVIndex);
                    pvData.put("depth", depth);
                    if (seldepth > 0) pvData.put("seldepth", seldepth); // v1.0.4 Rev33
                    if (hasCp) pvData.put("scoreCp", scoreCp);
                    if (hasMate) pvData.put("scoreMate", scoreMate);
                    pvData.put("wdlW", wdlW);
                    pvData.put("wdlD", wdlD);
                    pvData.put("wdlL", wdlL);
                    pvData.put("pv", pvMoves);
                } catch (Throwable e) {
                    pvData = null;
                    Log.w(TAG, "Error storing MultiPV data", e);
                }
            }

            final int state;
            boolean evalDepthSkipped = false;
            // v1.2.4 round-169 (#87): COMMIT boundary — the ownership check is repeated under
            //   _discardFlagLock (same lock that guards the reader/session/setup identity) right
            //   before the MultiPV rows and eval fields are written, so a stale info line can no
            //   longer pollute the current search's result data.
            synchronized (_discardFlagLock) {
                if (Thread.currentThread() != readerThread
                        || _engineSessionId != infoSessionId
                        || _goSetupSeq != infoSetupSeq
                        || _goDispatchSeq != infoDispatchSeq
                        || _pendingBestmoveDiscards > 0) {
                    Log.d(TAG, "Dropping info line of a retired reader or superseded search");
                    return;
                }
                if (pvData != null) {
                    _multiPVData.put(multiPVIndex, pvData);
                }
                synchronized (stateLock) {
                    state = currentState;
                }
                if (state == STATE_EVAL) {
                    if (depth <= _evalDepthLimit) {
                        _lastEvalDepth = depth;
                        if (seldepth > 0) _lastEvalSeldepth = seldepth; // v1.0.4 Rev33
                    } else {
                        evalDepthSkipped = true;
                    }
                    // FIX: Do not update eval state from upperbound/lowerbound info lines.
                    // These are intermediate bounds from aspiration window misses, not final
                    // scores. Storing them would corrupt the eval display — e.g., an
                    // upperbound of 0 cp could overwrite a valid +2.5 evaluation.
                    if (!isUpperBound && !isLowerBound) {
                        _storedWdlW = wdlW;
                        _storedWdlD = wdlD;
                        _storedWdlL = wdlL;
                        if (hasMate) {
                            _storedEvalCp = null;
                            _storedEvalMate = scoreMate;
                        } else if (hasCp) {
                            _storedEvalCp = scoreCp;
                            _storedEvalMate = null;
                        }
                    }
                }
            }
            if (evalDepthSkipped) {
                Log.w(TAG, "Skipping eval depth " + depth + " > limit " + _evalDepthLimit);
            }

            switch (state) {
                case STATE_GO:
                case STATE_HINT:
                    // v1.2.4 round-94 (P1-32): when MultiPV is actually
                    // enabled, index 1 must also travel on the LIVE progress
                    // channel (it carries this search's PV). JS used to
                    // source the primary line from the PREVIOUS search's
                    // _multiPVResult. Keep engineMultiPV>1 so single-PV
                    // searches still emit onEngineProgress.
                    emitSearchProgress(multiPVIndex, depth, seldepth, hasCp, scoreCp, hasMate, scoreMate, wdlW, wdlD, wdlL, pvMoves, nodes, nps);
                    break;

                case STATE_EVAL:
                    // v1.2.4 round-94 (P1-32): when MultiPV is actually
                    // enabled, index 1 must also travel on the LIVE progress
                    // channel (it carries this search's PV). JS used to
                    // source the primary line from the PREVIOUS search's
                    // _multiPVResult. Keep engineMultiPV>1 so single-PV
                    // searches still emit onEngineProgress.
                    emitSearchProgress(multiPVIndex, depth, seldepth, hasCp, scoreCp, hasMate, scoreMate, wdlW, wdlD, wdlL, pvMoves, nodes, nps);
                    break;

                case STATE_PONDER:
                    // v1.0.4 Rev33: added seldepth (6th param) and nodes/nps to
                    // onPonderProgress so the review eval bar can show real-time
                    // depth/SD/nodes/nps during ponder too. Previous signature was
                    // (depth, nodes, nps, scoreCp, scoreMate); new signature is
                    // (depth, nodes, nps, scoreCp, scoreMate, seldepth).
                    // v1.2.4 round-169 (#89): the throttled delivery records THIS ponder's
                    //   identity so an already-taken payload cannot be delivered next to a
                    //   newer ponder's move.
                    postPonderProgress("onPonderProgress(" + depth + ", "
                            + (nodes != null ? nodes : "null") + ", "
                            + (nps != null ? nps : "null") + ", "
                            + (hasCp ? scoreCp : "null") + ", "
                            + (hasMate ? scoreMate : "null") + ", "
                            + seldepth + ")",
                            infoSessionId, infoSetupSeq, infoDispatchSeq);
                    break; // mobsf-ignore: android_logging
            }
        } catch (Throwable e) {
            Log.w(TAG, "Error parsing info line", e);
        }
    }
    /**
     * v1.2.4 round-100 (T-19): the search-progress emitter, extracted from
     *   processInfoLine(). The STATE_GO/STATE_HINT branch and the STATE_EVAL
     *   branch each carried a VERBATIM copy of the same ~39-line progress
     *   block (the onMultiPVProgress emission plus the onEngineProgress
     *   emission; only the PERF comment differed), so a fix applied to one
     *   branch silently did not apply to the other. Both branches now call
     *   this ONE implementation — each switch branch is a single call.
     *
     *   INSTANCE method on purpose: the `engineMultiPV > 1` conditions read
     *   the INSTANCE field engineMultiPV (per-engine-profile state, read
     *   here and written by the engine-settings callbacks). A static helper
     *   could not express that and would have to thread the value through
     *   every call site.
     *
     *   Behaviour is unchanged: same JSON shape, same StringBuilder
     *   allocation strategy (v1.0.2 PERF), same catch/log on failure. The
     *   `engineMultiPV > 1 && multiPVIndex >= 1` guard moved INTO this
     *   method so the two call sites stay a single line each.
     *
     * v1.2.4 round-112 (WORK-04): the parameter-object variant of this
     *   method (ONE immutable snapshot instead of thirteen positional
     *   parameters) was implemented and measured; it was byte-equivalent but
     *   measurably slower on the info-line path, so the parameter lists
     *   stay. The measurement, the candidate and the equivalence proof live
     *   in verifier/v13/round112-progress-snapshot-test.py and
     *   verifier/v13/round112-progress-benchmark.py; the rationale is
     *   recorded next to the helpers below.
     */
    private void emitSearchProgress(int multiPVIndex, int depth, int seldepth,
                                    boolean hasCp, int scoreCp, boolean hasMate, int scoreMate,
                                    int wdlW, int wdlD, int wdlL, String pvMoves,
                                    Long nodes, Long nps) {
        if (engineMultiPV > 1 && multiPVIndex >= 1) {
            // v1.0.2 PERF (audit): build JSON via StringBuilder instead of
            // JSONObject allocation (saves ~8 JSONObject.put calls + a
            // HashMap allocation per info line — significant at 10-50
            // info lines/sec during MultiPV search).
            try {
                // v1.2.4 round-103 (T-25): the payload moved to buildMultiPVProgressJson()
                //   so this method's cognitive complexity drops. The StringBuilder sequence
                //   is byte-identical; only the shape changed.
                // round-108 (P-02): throttled per-index delivery instead of
                //   postJsCallback (which would take the un-throttled path).
                postMultiPVProgress(multiPVIndex, "onMultiPVProgress("
                    + buildMultiPVProgressJson(multiPVIndex, depth, seldepth,
                            hasCp, scoreCp, hasMate, scoreMate, wdlW, wdlD, wdlL, pvMoves)
                    + ")");
            } catch (Throwable e) {
                Log.w(TAG, "Error sending MultiPV progress", e);
            }
        }
        // round-97 (A06): index 1 must ALSO travel on the LIVE
        //   onEngineProgress channel. With engineMultiPV>1 the old
        //   `else` was unreachable for EVERY info line, so the
        //   batch watchdog lost its proof-of-life and killed a
        //   healthy >60 s analyze-all search. index>=2 still only
        //   emits onMultiPVProgress; single-PV behaviour is intact.
        if (engineMultiPV <= 1 || multiPVIndex == 1) {
            // v1.0.4 Rev33: added seldepth as 9th param to onEngineProgress.
            // v1.2.4 round-103 (T-25): the argument list moved to
            //   buildEngineProgressArgs(). The concatenation order and the null
            //   handling are unchanged, so the emitted string is identical.
            postJsCallback("onEngineProgress("
                + buildEngineProgressArgs(depth, nodes, nps, hasCp, scoreCp, hasMate, scoreMate,
                        wdlW, wdlD, wdlL, seldepth)
                + ")");
        }
    }
    /**
     * v1.2.4 round-103 (T-25): the MultiPV progress payload, extracted from
     * emitSearchProgress(). Same StringBuilder append sequence and the same
     * v1.0.2 PERF rationale (no JSONObject allocation per info line).
     *
     * v1.2.4 round-112 (WORK-04): the immutable-snapshot variant of this
     *   builder was measured and rejected (see the note next to the
     *   helpers below), so the parameter list stays. The emitted string is
     *   byte-identical to the baseline — proved for every field combination
     *   by verifier/v13/round112-progress-snapshot-test.py.
     */
    private String buildMultiPVProgressJson(int multiPVIndex, int depth, int seldepth,
                                          boolean hasCp, int scoreCp, boolean hasMate, int scoreMate,
                                          int wdlW, int wdlD, int wdlL, String pvMoves) {
        StringBuilder sb = new StringBuilder(128);
        sb.append("{\"index\":").append(multiPVIndex);
        sb.append(",\"depth\":").append(depth);
        if (seldepth > 0) sb.append(",\"seldepth\":").append(seldepth); // v1.0.4 Rev33
        if (hasCp) sb.append(",\"scoreCp\":").append(scoreCp);
        else sb.append(",\"scoreCp\":null");
        if (hasMate) sb.append(",\"scoreMate\":").append(scoreMate);
        else sb.append(",\"scoreMate\":null");
        sb.append(",\"wdlW\":").append(wdlW);
        sb.append(",\"wdlD\":").append(wdlD);
        sb.append(",\"wdlL\":").append(wdlL);
        sb.append(",\"pv\":").append(JSONObject.quote(pvMoves));
        sb.append("}");
        return sb.toString();
    }

    /**
     * v1.2.4 round-103 (T-25): the onEngineProgress() argument list, extracted
     * from emitSearchProgress(). Identical concatenation order and identical
     * null handling, so the emitted JS call string is unchanged.
     *
     * v1.2.4 round-112 (WORK-04): the immutable-snapshot variant of this
     *   builder was measured and rejected (see the note next to the
     *   helpers below), so the parameter list stays. The emitted argument
     *   list is byte-identical to the baseline — proved by
     *   verifier/v13/round112-progress-snapshot-test.py.
     */
    private String buildEngineProgressArgs(int depth, Long nodes, Long nps,
                                         boolean hasCp, int scoreCp, boolean hasMate, int scoreMate,
                                         int wdlW, int wdlD, int wdlL, int seldepth) {
        return depth + ", "
                + (nodes != null ? nodes : "null") + ", "
                + (nps != null ? nps : "null") + ", "
                + (hasCp ? scoreCp : "null") + ", "
                + (hasMate ? scoreMate : "null") + ", "
                + wdlW + ", " + wdlD + ", " + wdlL + ", "
                + seldepth;
    }

    // v1.2.4 round-112 (WORK-04): the parameter-object variant of these
    //   three helpers was IMPLEMENTED, MEASURED and REJECTED — the current
    //   parameter lists stay. The candidate replaced the 13 / 11 / 11
    //   positional parameters with one private immutable SearchProgressSnapshot
    //   (one object per parsed info line). It was byte-equivalent (see
    //   verifier/v13/round112-progress-snapshot-test.py, which still carries
    //   the candidate and compares it against the baseline), but the hot-path
    //   benchmark in verifier/v13/round112-progress-benchmark.py measured a
    //   REGRESSION on the info-line path: the snapshot is one more object per
    //   info line (+40..112 B) and the candidate was never FASTER than the
    //   parameter lists (in the runs where the JIT treated both variants
    //   alike it was +1%..+9% slower; the absolute difference is a few
    //   nanoseconds per info line).
    //
    //   The v1.0.2 PERF note above is explicit that per-info-line allocations
    //   are "significant at 10-50 info lines/sec", so a per-info-line object
    //   is NOT free here: the clarity win does not pay for the extra
    //   allocation and the extra indirection on the hottest loop of the
    //   engine. The parameter lists therefore stay, and the two risk points
    //   they carry (two adjacent ints of the same type could be transposed by
    //   a future edit) are mitigated by the byte-equivalence gate in
    //   verifier/v13/round112-progress-snapshot-test.py, which compares the
    //   emitted bytes of every channel against the recorded baseline.

    // v1.2.4 round-125: a bestmove can arrive BEFORE the go-start receipt is posted (a
    //   short remaining time makes the engine answer at once), and JS drops a move that
    //   arrives before onEngineGoStarted. While a start receipt is pending the move is
    //   held and delivered right after it; a failed write never delivers it.
    private final Object _goStartAckLock = new Object();
    // v1.2.4 round-143: _engineExecutor is RECREATED after shutdown(), so a late go task of the
    //   OLD executor can still run its finally while the NEW executor's task owns the pending
    //   receipt. Every mutator therefore carries the owning enqSeq: an unowned cancel cleared the
    //   replacement search's pending flag AND its held bestmove, which then reached JS before
    //   onEngineGoStarted and was discarded -- the move was lost until the 360s safety timer.
    //   0L means "nobody owns it"; _cmdSeq starts at 0, so incrementAndGet() never returns 0.
    private boolean _goStartAckPending = false;
    private long _goStartAckOwner = 0L;
    // v1.2.4 round-154 (B35): the JS request id this go belongs to (0 = unknown, e.g. a ponder
    //   resumed by ponderhit), carried into onBestMove/onMultiPVResult so JS drops stale moves.
    private long _goJsRequestId = 0L;
    private String _heldBestMoveUci = null;
    private String _heldBestMoveMultiPV = null;
    private long _heldBestMoveRequestId = 0L;

    // v1.2.4 round-163 (C3-2): all non-reader ponder clears go through the ownership lock.
    private void _clearPonderingFlag() {
        synchronized (_discardFlagLock) {
            _isPondering = false;
        }
    }

    /** v1.2.4 round-164: snapshot the engine session / setup generation a task is about to own. */
    private long captureSetupSeq() {
        synchronized (_discardFlagLock) {
            return _goSetupSeq;
        }
    }

    /**
     * v1.2.4 round-164: roll back a failed position setup only while THIS task still owns the
     * current engine session and setup generation. A retirement/restart or a superseding
     * search may have installed newer state; an old task must never overwrite it.
     */
    private boolean rollbackFailedPositionSetup(long sessionId, long setupSeq,
                                                boolean clearPonder, boolean restoreGameplayOptions) {
        boolean owned;
        synchronized (_discardFlagLock) {
            owned = sessionId != 0 && _engineSessionId == sessionId && _goSetupSeq == setupSeq;
            if (!owned) {
                Log.w(TAG, "Failed position setup no longer owns the engine state — skipping rollback");
                return false;
            }
            if (clearPonder) {
                _isPondering = false;
            }
            synchronized (stateLock) {
                currentState = STATE_NONE;
            }
        }
        if (restoreGameplayOptions && !_evalDeepBatchActive) {
            // v1.2.4 round-169 (#88): the ownership check no longer sits in a separate
            //   check-then-send window (round-167 K72). The restore carries the original
            //   session + setup into the writer's commit boundary (restoreGameplayOptions ->
            //   sendUciCommandOwned), so a restart or a superseding search landing after the
            //   check above can no longer receive this retired task's gameplay setoptions.
            //   When ownership is unchanged, the non-batch eval still restores its options.
            restoreGameplayOptions(sessionId, setupSeq);
        }
        return true;
    }

    private void beginGoStartAck(long owner, long jsRequestId) {
        synchronized (_goStartAckLock) {
            if (_goStartAckOwner > owner) return; // a newer go request already owns the receipt
            _goStartAckPending = true;
            _goStartAckOwner = owner;
            _goJsRequestId = jsRequestId;
            _heldBestMoveUci = null;
            _heldBestMoveMultiPV = null;
            _heldBestMoveRequestId = 0L;
        }
    }

    private void cancelGoStartAck(long owner) {
        synchronized (_goStartAckLock) {
            if (_goStartAckOwner != owner) return; // superseded -- not ours to clear
            _goStartAckPending = false;
            _goStartAckOwner = 0L;
            _heldBestMoveUci = null;
            _heldBestMoveMultiPV = null;
            _heldBestMoveRequestId = 0L;
        }
    }

    private void endGoStartAckAndDeliverEarly(long owner) {
        final String uci;
        final String pv;
        final long jsRequestId;
        synchronized (_goStartAckLock) {
            if (_goStartAckOwner != owner) return;
            _goStartAckPending = false;
            _goStartAckOwner = 0L;
            uci = _heldBestMoveUci;
            pv = _heldBestMoveMultiPV;
            jsRequestId = _heldBestMoveRequestId;
            _heldBestMoveUci = null;
            _heldBestMoveMultiPV = null;
            _heldBestMoveRequestId = 0L;
        }
        if (uci != null) {
            postJsCallback("onBestMove(" + escapeJsString(uci) + "," + jsRequestId + ")");
            postJsCallback(JS_CB_MULTIPV_PREFIX + pv + "," + jsRequestId + ")");
        }
    }

    private void handleBestMove(String uciMove, long jsRequestId, boolean claimedAckPending,
                                long claimedAckOwner, long claimedGoSeq, long claimedSetupSeq) {
        int state;
        // v1.2.4 round-161 (N33): the eval receipt must read ONE search's fields. The old
        //   code released _discardFlagLock after capturing only `state`, so a new search's
        //   setup thread could rewrite _lastEvalFen/_storedEvalCp (engineEvalDeep at :1907)
        //   before this receipt was built — an old/empty score was then published with the
        //   NEW fen, bypassing the position-identity check in JS. Capture the eval fields,
        //   build the MultiPV payload and clear the fields INSIDE the ownership boundary.
        String multiPVJson;
        Integer evalCp, evalMate, evalWdlW, evalWdlD, evalWdlL;
        int evalDepth, evalSeldepth;
        String evalFen;
        // v1.2.4 round-169 (#121): the engine session this result belongs to, captured inside
        //   the ownership boundary. The gameplay-option restore below carries it into the
        //   writer's commit check, so a retired result never writes options to a replacement.
        long evalSessionId;
        synchronized (_discardFlagLock) {
            // v1.2.4 round-158 (N92/N93/N94): the same ownership check as the claim — a go
            //   dispatched while this result was in flight owns the state machine, so the
            //   superseded result is dropped instead of delivered as that search's move.
            // v1.2.4 round-159 (N71/N72/N73): a retired reader, or a search superseded by a
            //   newer go/setup, must not touch the state machine either.
            if (Thread.currentThread() != readerThread
                    || _goDispatchSeq != claimedGoSeq
                    || _goSetupSeq != claimedSetupSeq) {
                Log.d(TAG, "Discarding bestmove of a superseded search (claim=" + claimedGoSeq + ")");
                return;
            }
            synchronized (stateLock) {
                state = currentState;
            }
            evalCp = _storedEvalCp;
            evalMate = _storedEvalMate;
            evalDepth = _lastEvalDepth;
            evalSeldepth = _lastEvalSeldepth;
            evalWdlW = _storedWdlW;
            evalWdlD = _storedWdlD;
            evalWdlL = _storedWdlL;
            evalFen = _lastEvalFen;
            evalSessionId = _engineSessionId;
            multiPVJson = buildMultiPVJson(uciMove);
            _lastMultiPVJson = multiPVJson;
            // v1.2.4 round-131: this search is over — clear ITS throttled MultiPV payloads on BOTH
            //   the stashed and the direct-delivery path, so a later buildMultiPVJson() cannot carry
            //   an index from this search into the next result.
            clearPendingMultiPvJs();
            // v1.2.4 round-133: this search is over — drop its accumulated MultiPV data as well, so
            //   BOTH the stashed and the direct-delivery path share the cleanup and a later
            //   buildMultiPVJson() cannot carry an index from this search into the next result.
            _multiPVData.clear();
            // v1.2.4 round-161 (N33): the post-receipt cleanup belongs to the same ownership
            //   boundary — only the search that still owns the state machine may clear it.
            if (state == STATE_EVAL) {
                _storedEvalCp = null;
                _storedEvalMate = null;
                _storedWdlW = -1; _storedWdlD = -1; _storedWdlL = -1;
            }
            // v1.2.4 round-163 (C3-2): only the still-owning search clears pondering, inside
            //   the same ownership boundary (a newer startPonder bumps _goSetupSeq under this
            //   lock, so it either runs before this flag clear -> this check fails, or after ->
            //   its true is preserved).
            _isPondering = false;
        }

        switch (state) {
            case STATE_GO:
                synchronized (_goStartAckLock) {
                    if (_goStartAckPending) {
                        // v1.2.4 round-163 (C3-1): hold only for the ack owner captured at
                        //   claim time. A newer go replaced pending/owner in between: drop this
                        //   superseded move instead of polluting the new request's held slot.
                        if (!claimedAckPending || claimedAckOwner == 0L
                                || _goStartAckOwner != claimedAckOwner) {
                            Log.d(TAG, "Discarding bestmove superseded during go-start ack");
                            return;
                        }
                        // v1.2.4 round-125: the start receipt for this search has not been
                        //   posted yet — hold the move so JS does not drop it.
                        _heldBestMoveUci = uciMove;
                        _heldBestMoveMultiPV = multiPVJson;
                        // round-154 (B35) + round-155 (N54/N55): hold the CLAIMED result's identity
                        _heldBestMoveRequestId = jsRequestId;
                        return;
                    }
                }
                postJsCallback("onBestMove(" + escapeJsString(uciMove) + "," + jsRequestId + ")");
                postJsCallback(JS_CB_MULTIPV_PREFIX + multiPVJson + "," + jsRequestId + ")");
                break;
            case STATE_HINT:
                postJsCallback("onHintMove(" + escapeJsString(uciMove) + ")");
                postJsCallback(JS_CB_MULTIPV_PREFIX + multiPVJson + ")");
                break;
            case STATE_EVAL:
                // v1.0.4 Rev33: added _lastEvalSeldepth as 7th param to onEngineEval
                // so the eval bar can display "D15 SD22" (depth + tactical depth).
                // v1.2.3 round-49 (review-3 F1 / T1): added _lastEvalFen as 8th
                //   param — the fen of the request this result belongs to. JS
                //   compares it against its per-step dispatch record to reject
                //   late callbacks from a previous batch step (the old
                //   gen/step/fen re-derivation check was an identity and could
                //   not tell two steps apart). escapeJsString(null) -> '' — JS
                //   treats an empty/missing 8th param as "legacy runtime" and
                //   falls back to the old check.
                // v1.2.4 round-161 (N33): publish the SNAPSHOT captured under the ownership
                //   boundary, never the live fields (a newer search may already own them).
                if (evalMate != null) {
                    postJsCallback("onEngineEval(" + evalCp + ", " + evalMate + ", " + evalDepth + ", " + evalWdlW + ", " + evalWdlD + ", " + evalWdlL + ", " + evalSeldepth + ", " + escapeJsString(evalFen) + ")");
                } else if (evalCp != null) {
                    postJsCallback("onEngineEval(" + evalCp + ", null, " + evalDepth + ", " + evalWdlW + ", " + evalWdlD + ", " + evalWdlL + ", " + evalSeldepth + ", " + escapeJsString(evalFen) + ")");
                } else {
                    postJsCallback("onEngineEval(0, null, " + evalDepth + ", " + evalWdlW + ", " + evalWdlD + ", " + evalWdlL + ", " + evalSeldepth + ", " + escapeJsString(evalFen) + ")");
                }
                postJsCallback(JS_CB_MULTIPV_PREFIX + multiPVJson + ")");
                // v1.2.4 round-161 (N33): the field cleanup moved into the ownership boundary
                //   above (only the search that still owns the state machine may clear it).
                // v1.0.4 Rev32: Restore default Contempt=24 + user MultiPV after eval.
                // applyEvalModeOptions() set Contempt=0 and MultiPV=1 for objective
                // eval; restore gameplay-appropriate values so the next gameplay
                // search isn't distorted. Use async setoption (no wait) — the next
                // search's stopAndWaitForBestmove + isready handshake ensures the
                // options are applied before the new search starts.
                // v1.2.3 round-51 (BUG-1): SKIP the restore while an analyze-all
                //   eval batch is active. engineEvalDeepBeginBatch() sets
                //   Contempt=0 / MultiPV=1 / UCI_AnalyseMode=true exactly once for
                //   the whole batch, and the per-step engineEvalDeep() deliberately
                //   skips re-applying them (the round-44 P1 optimization). But THIS
                //   unconditional per-bestmove restore undid those options after
                //   EVERY step — from step 2 onward each batch search ran with the
                //   gameplay Contempt=24 (draw-avoidance bias) and the user's
                //   MultiPV (>1 splits search effort, reducing depth), and
                //   UCI_AnalyseMode=false — exactly the distortion the batch hook
                //   design was supposed to prevent. v1.2.4 round-94 (P1-05):
                //   engineEvalDeepEndBatch() now restores gameplay options via
                //   BOTH restoreGameplayOptions() (Contempt/UCI_AnalyseMode)
                //   and applySettings(); the restore here is only needed for
                //   single (non-batch) evals.
                if (!_evalDeepBatchActive) {
                    // v1.2.4 round-169 (#121): the restore is bound to the session + search
                    //   ownership captured above and re-checked at the writer commit boundary.
                    //   A single eval that still owns its session restores gameplay options;
                    //   a retired result must not write them onto the replacement engine.
                    restoreGameplayOptions(evalSessionId, claimedSetupSeq);
                }
                break;
        }
    }

    /**
     * Build MultiPV JSON array from accumulated data.
     */
    private String buildMultiPVJson(String bestMove) {
        try {
            JSONArray arr = new JSONArray();
            JSONObject pv1 = new JSONObject();
            pv1.put("index", 1);
            pv1.put("move", bestMove);
            JSONObject stored1 = _multiPVData.get(1);
            if (stored1 != null) {
                pv1.put("depth", stored1.optInt("depth", 0));
                if (stored1.has("scoreCp")) pv1.put("scoreCp", stored1.getInt("scoreCp"));
                if (stored1.has("scoreMate")) pv1.put("scoreMate", stored1.getInt("scoreMate"));
                pv1.put("wdlW", stored1.optInt("wdlW", -1));
                pv1.put("wdlD", stored1.optInt("wdlD", -1));
                pv1.put("wdlL", stored1.optInt("wdlL", -1));
                pv1.put("pv", stored1.optString("pv", ""));
            }
            arr.put(pv1);

            java.util.ArrayList<Integer> keys = new java.util.ArrayList<>(_multiPVData.keySet());
            java.util.Collections.sort(keys);
            for (int idx : keys) {
                if (idx == 1) continue;
                JSONObject stored = _multiPVData.get(idx);
                if (stored != null) {
                    arr.put(stored);
                }
            }
            return arr.toString();
        } catch (Throwable e) {
            Log.w(TAG, "Error building MultiPV JSON", e);
            return "[]";
        }
    }

    /**
     * Send a UCI command to the engine process.
     * Synchronized on `this` to prevent command interleaving from concurrent threads.
     * v1.1.1 Phase 60 (audit P0-3.1): Writer access is now inside _writerLock
     *   to be consistent with cleanupEngineResources/shutdown/heartbeat — prevents
     *   the writer being closed mid-write by a concurrent cleanup path. The `this`
     *   monitor is retained for command ordering (only one command at a time).
     * v1.2.4 round-112 (O-03): the return value reports whether the command
     *   actually reached the engine. The batched setoption writer needs it to
     *   name the ONE option whose write failed — a batch must stay as
     *   diagnosable as the per-option writes it replaces. Callers that do not
     *   care about the outcome keep ignoring it (the behaviour is unchanged).
     */
    private synchronized boolean sendUciCommand(String command) {
        return sendUciCommand(command, 0L);
    }

    /**
     * v1.2.4 round-124 (CR-6 / B23): the write with the caller's enqueue epoch. A go
     * whose epoch a stop already covers is cancelled INSIDE the write boundary — the
     * stop paths take the same _writerLock for their decision, so "was a stop
     * requested?" and "write the go" can no longer interleave.
     */
    private synchronized boolean sendUciCommand(String command, long enqSeq) {
        // round-109 (CR-6): stop-vs-commit bookkeeping for a go command.
        long _stopSeqAtDispatch = 0;
        boolean _stopAfterGoWrite = false;
        if (engineWriter == null) {
            Log.e(TAG, "Cannot send command - engine writer is null");
            return false;
        }
        if (engineProcess == null || !isProcessAlive()) {
            Log.e(TAG, "Cannot send command - engine process is not alive");
            engineReady = false;
            return false;
        }
        // v1.1.1 Phase 60: Acquire _writerLock for the actual write so that
        //   cleanup paths (which now also use _writerLock) cannot close the
        //   writer while we're mid-write. Re-check engineWriter != null inside
        //   the lock in case a cleanup ran between the outer check and here.
        synchronized (_writerLock) {
            if (engineWriter == null) {
                Log.e(TAG, "Cannot send command - engine writer became null");
                return false;
            }
            // v1.2.4 round-105 (T-04): declared BEFORE the try so BOTH the publish
            //   below and the IOException rollback can see it (it was duplicated
            //   inline twice before this round).
            final boolean _isGoCommand = command != null
                    && (command.equals("go") || command.startsWith("go "));
            // v1.2.4 round-123 (R123-07): a new search ("go") or the end of
            //   the current one ("stop") invalidates the throttled MultiPV
            //   payloads of the finished search — the 16ms throttle queue is
            //   independent of _multiPVData, so a payload captured before the
            //   boundary would be delivered into the NEXT game. This boundary
            //   also covers stopPonder() and resetEngineRuntimeState(), which
            //   cannot clear the queue themselves (the round-115 verifier
            //   harnesses compile both methods verbatim into fixtures that
            //   have no throttle queue).
            if (_isGoCommand || "stop".equals(command)) {
                clearPendingMultiPvJs();
            }
            if (_isGoCommand) {
                // v1.2.4 round-124 (CR-6 / B23): a stop that was ALREADY requested for
                //   this task's enqueue epoch cancels the go here, inside the write
                //   boundary. The stop paths snapshot _lastStopSeq and decide whether
                //   to write "stop" under this same lock, so a stop that bumped the
                //   epoch without writing "stop" (no go outstanding yet) can no longer
                //   be missed by a go that takes its baseline afterwards.
                if (enqSeq > 0 && _lastStopSeq >= enqSeq) {
                    Log.i(TAG, "go cancelled at the write boundary — a stop covers this task (seq=" + enqSeq + ")"); // mobsf-ignore: android_logging
                    return false;
                }
                // Register the dispatch BEFORE any bestmove can exist, so the
                //   post-flush publish can tell whether the reader already
                //   claimed THIS go result.
                synchronized (_discardFlagLock) {
                    _goDispatchSeq++;
                    _goOwnerSetupSeq = _goSetupSeq;
                    _stopSeqAtDispatch = _stopRequestedSeq;
                }
                // round-109 (CR-6): a stop that arrived BEFORE the bytes went out wins --
                //   do not submit the search at all. engineStop() has already put the
                //   state into STATE_NONE and cleared _isPondering, so returning here
                //   leaves the state consistent with a stopped engine.
                synchronized (_discardFlagLock) {
                    if (_stopRequestedSeq != _stopSeqAtDispatch) {
                        Log.i(TAG, "go cancelled before write - a stop arrived during setup");
                        // v1.2.4 round-171 (#36): this go never reached the engine — account the
                        //   dispatch immediately so the unclaimed ledger does not owe a bestmove.
                        _goClaimSeq = _goDispatchSeq;
                        return false;
                    }
                }
            }
            try {
                Log.d(TAG, "Sending UCI: " + command); // mobsf-ignore: android_logging
                engineWriter.write(command + "\n");
                engineWriter.flush();
                // round-95 (C9) / round-96 (R96-X1): mark only AFTER a
                //   SUCCESSFUL write+flush. round-95 already narrowed it to
                //   "only when actually written", but the marker was set
                //   BEFORE write(), so an IOException left it true.
                //   round-97 (Kimi K3.1 Pro re-check, NOTE WEAKENED): IOException
                //   does NOT strictly prove the `go` was never delivered — a
                //   partial write or a flush failure can happen after some
                //   bytes reached the pipe. R96-X1 is a source-shape guard for
                //   the common fail-before-write case, NOT a proof about the
                //   partial-write interleaving. engineReady=false, runtime
                //   state cleanup and the existing bestmove guards still
                //   cover that window; a fault-injection / device test is
                //   required before claiming otherwise. Tracked as an
                //   uncovered interleaving, NOT a confirmed new bug.
                if (_isGoCommand) {
                    // v1.2.4 round-105 (T-04): publish only if the reader has NOT
                    //   already claimed this go result. Same lock as the claim, so
                    //   the two writes are ordered. Publishing before write() was
                    //   rejected: a failed write would then leave the marker true
                    //   for a go that never produced a bestmove, and engineStop()
                    //   could arm the discard flag with nothing left to consume it.
                    synchronized (_discardFlagLock) {
                        // round-110 (CR-D2): the discard flag may only be armed while THIS go's
                        //   result is still UNCLAIMED. If the reader already consumed a bestmove
                        //   for it, arming now would leave a flag with no matching bestmove and
                        //   the NEXT legitimate bestmove would be swallowed (the caller then
                        //   waits for its timeout). Same claim check as the publish above.
                        final boolean _unclaimed = _goClaimSeq < _goDispatchSeq;
                        if (_unclaimed) { _goIssuedForCurrentState = true; }
                        if (_unclaimed && _stopRequestedSeq != _stopSeqAtDispatch) {
                            _pendingBestmoveDiscards++;
                            // v1.2.4 round-171 (#36): account the dispatch by this discard so a
                            //   later engineStop()/timeout cannot arm a SECOND discard for the
                            //   same pending bestmove.
                            _goClaimSeq = _goDispatchSeq;
                            _stopAfterGoWrite = true;
                        }
                    }
                    if (_stopAfterGoWrite) {
                        _stopAfterGoWrite = false;
                        try { sendUciCommand("stop"); } catch (Exception ex) {
                            Log.w(TAG, "post-write stop failed", ex);
                        }
                    }
                }
                // v1.2.4 round-112 (O-03): the bytes are out — the command
                //   reached the engine.
                return true;
            } catch (IOException e) {
                // v1.2.3 round-69 (CodeRabbit PR#57 Minor): never log the raw
                //   command here. UCI commands include "position fen ..." which
                //   embeds the full game position — a write failure would leak
                //   the game state into logcat, and Log.e SURVIVES the release
                //   proguard strip (only Log.v/d/i/w are stripped,
                //   proguard-rules.pro), so this was a real release-build leak
                //   surface that the .mobsf android_logging suppression was
                //   masking. Static message + exception object carry the
                //   diagnosis; the length aids correlation without content.
                //   (The Log.d above is debug-build-only — stripped in release
                //   — and stays for development diagnostics.)
                Log.e(TAG, "Error sending command (length=" + command.length() + ")", e); // mobsf-ignore: android_logging
                engineReady = false;
                // v1.2.4 round-123 (R123-02): the write failed — the command
                //   did NOT reach the engine. The start block reads this flag
                //   to tell a failed write from a missing readyok; the writer
                //   and the process can still be non-null here, so the old
                //   "the engine is gone" test does not see this case.
                _lastUciWriteFailed = true;
                // round-96 (R96-X1): the "go" was NOT delivered. Roll back
                //   the marker AND the state so engineStop() cannot arm the
                //   discard flag for a bestmove that will never arrive.
                //   Deliberately does NOT clear an existing discard flag —
                //   it may legitimately belong to an OLDER search whose late
                //   bestmove is still in flight.
                if (_isGoCommand) {
                    // round-105 (T-04): rollback now under the same lock, so it cannot
                    //   interleave with the reader claim.
                    synchronized (_discardFlagLock) {
                        _goIssuedForCurrentState = false;
                        // v1.2.4 round-171 (#36): a go whose write failed owes no bestmove —
                        //   account the dispatch so engineStop()/timeout cannot arm a phantom discard.
                        _goClaimSeq = _goDispatchSeq;
                    }
                    synchronized (stateLock) { currentState = STATE_NONE; }
                }
                // v1.2.4 round-112 (O-03): the write failed — the command did
                //   not reach the engine.
                return false;
            }
        }
    }

    /**
     * v1.2.4 round-124 (CR-6 / B23): the raw write for a caller that ALREADY holds
     * _writerLock (the stop paths). It must not take the instance monitor — the write
     * lock is the outer lock there and sendUciCommand() takes them in the opposite
     * order.
     */
    private boolean writeUciLineLocked(String command) {
        if (engineWriter == null) return false;
        try {
            engineWriter.write(command + "\n");
            engineWriter.flush();
            return true;
        } catch (IOException e) {
            Log.w(TAG, "writeUciLineLocked failed", e); // mobsf-ignore: android_logging
            // v1.2.4 round-134: mirror sendUciCommand()'s failure state — a stop that never
            //   reached the engine must not leave the bridge reporting a ready engine.
            engineReady = false;
            return false;
        }
    }

    /**
     * v1.2.4 round-169 (#88/#121): write an option only while the calling task still owns the
     * engine session and the search setup that scheduled it. The ownership check runs INSIDE
     * the writer's commit boundary — same lock order as sendUciCommand()
     * (this monitor -> _writerLock -> _discardFlagLock) — so a restart or a newer search that
     * lands after an earlier check can no longer receive a retired task's setoption.
     * sessionId == 0 is the unowned call shape (engineStop / batch end) and behaves exactly
     * like sendUciCommand(command).
     */
    private synchronized boolean sendUciCommandOwned(String command, long sessionId, long setupSeq) {
        if (sessionId == 0L) {
            return sendUciCommand(command);
        }
        if (engineWriter == null) {
            Log.e(TAG, "Cannot send command - engine writer is null");
            return false;
        }
        if (engineProcess == null || !isProcessAlive()) {
            Log.e(TAG, "Cannot send command - engine process is not alive");
            engineReady = false;
            return false;
        }
        synchronized (_writerLock) {
            if (engineWriter == null) {
                Log.e(TAG, "Cannot send command - engine writer became null");
                return false;
            }
            synchronized (_discardFlagLock) {
                if (_engineSessionId != sessionId || _goSetupSeq != setupSeq) {
                    Log.d(TAG, "Retired task no longer owns the engine session — skipping option write");
                    return false;
                }
            }
            try {
                Log.d(TAG, "Sending UCI: " + command); // mobsf-ignore: android_logging
                engineWriter.write(command + "\n");
                engineWriter.flush();
                return true;
            } catch (IOException e) {
                Log.e(TAG, "Error sending command (length=" + command.length() + ")", e); // mobsf-ignore: android_logging
                engineReady = false;
                _lastUciWriteFailed = true;
                return false;
            }
        }
    }

    /**
     * Send a setoption command and wait for readyok confirmation.
     * v1.2.4 round-114 (R-02): queue insertion and writes are synchronized on
     *   _readyOkLock; the wait itself is outside the lock. Every isready owns
     *   exactly one FIFO request, including init/new-game and option batches.
     */
    private boolean sendSetOptionAndWait(String name, String value) {
        if ((!engineReady && !initConfigInProgress) || engineWriter == null) {
            Log.w(TAG, "Cannot set option " + name + " - engine not ready"); // mobsf-ignore: android_logging
            return false;
        }
        final String safeName = stripNewlines(name);
        final String safeValue = stripNewlines(value);
        final ReadyOkRequest request = newReadyOkRequest(new CountDownLatch(1), null);
        synchronized (_readyOkLock) {
            _pendingReadyOkRequests.add(request);
            if (!sendUciCommand("setoption name " + safeName + " value " + safeValue)
                    || !sendUciCommand(UCI_ISREADY)) {
                // No complete isready was written, so no response can belong to
                // this request. Removing this exact entry is therefore safe.
                _pendingReadyOkRequests.remove(request);
                request.cancelForTeardown();
                return false;
            }
        }
        return awaitReadyOkRequest(request, 3000L, "setting " + safeName);
    }

    /** v1.2.4 round-124 (B22): every isready request is stamped with the current session and its own id. */
    private ReadyOkRequest newReadyOkRequest(CountDownLatch latch,
                                             EngineConfigHelper.OptionBatchResult batch) {
        return new ReadyOkRequest(latch, batch, _engineSessionId, _readyOkRequestSeq.incrementAndGet());
    }

    /**
     * v1.2.4 round-124 (B22): invalidate the session BEFORE anything else can publish
     * a new one — a retired reader must not be able to confirm or release anything.
     */
    private void invalidateEngineSession() {
        synchronized (_readyPublishLock) {
            synchronized (_readyOkLock) {
                _engineSessionId = 0;
                _readyOkOwnerReader = null;
            }
        }
    }

    /** Wait for one registered request without holding the producer lock. */
    private boolean awaitReadyOkRequest(ReadyOkRequest request, long timeoutMs, String operation) {
        try {
            final boolean signalled = request.latch.await(timeoutMs, TimeUnit.MILLISECONDS);
            if (!signalled) {
                request.abandon();
                // v1.2.4 round-123 (R123-06): remember WHY the wait failed so
                //   the caller can report a specific reason (the request
                //   carries it — the caller cannot change this signature
                //   without breaking the round-112 O-03 verifier harness).
                request.failureReason = ReadyOkRequest.FAILURE_TIMEOUT;
                Log.w(TAG, "Timeout waiting for readyok after " + operation); // mobsf-ignore: android_logging
                return false;
            }
            // Teardown releases waiters with confirmed=false, not false success.
            if (!request.confirmed) {
                request.failureReason = ReadyOkRequest.FAILURE_CANCELLED;
            }
            return request.confirmed;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            request.abandon();
            request.failureReason = ReadyOkRequest.FAILURE_INTERRUPTED;
            Log.w(TAG, "Interrupted waiting for readyok after " + operation); // mobsf-ignore: android_logging
            return false;
        }
    }

    /** Release every waiter and invalidate all requests during teardown. */
    private void failPendingReadyOkRequests() {
        final java.util.List<ReadyOkRequest> requests =
                new java.util.ArrayList<ReadyOkRequest>();
        synchronized (_readyOkLock) {
            while (!_pendingReadyOkRequests.isEmpty()) {
                requests.add(_pendingReadyOkRequests.removeFirst());
            }
        }
        for (ReadyOkRequest request : requests) request.cancelForTeardown();
    }

    /**
     * v1.2.4 round-112 (O-03): send a BATCH of setoption commands with ONE
     * isready/readyok round-trip.
     *
     * Why this exists (round-44 C9 design debt, closed here): applySettings()
     * used to call sendSetOptionAndWait() once per option, and each of those
     * calls wrote its own "isready" and then WAITED for its own "readyok".
     * Nine options meant nine round trips on a path that runs on the JS
     * bridge thread — up to 9 x 3s of blocking, and a search that was
     * already running could not get its own readyok back in time.
     *
     * Protocol (the old one, minus the intermediate handshakes):
     *     setoption name Threads value 4
     *     setoption name Hash value 64
     *     ...
     *     isready              <- ONE round trip for the whole batch
     * The engine applies the options in the order they were written and the
     * single readyok confirms that it drained the whole batch, so the UCI
     * command sequence is equivalent to the old one minus the intermediate
     * isready/readyok pairs.
     *
     * NON-BLOCKING (round-112 constraint): the caller does NOT wait for the
     * readyok. The engine does not answer isready while a search is running,
     * so a blocking wait here would park the caller until its deadline
     * expired while the running search starved. The confirmation is observed
     * asynchronously instead: the reader thread resolves the batch when the
     * readyok arrives (onEngineReadyOk) and a watchdog resolves it with a
     * per-option ledger when the engine never answers.
     *
     * PER-OPTION DIAGNOSABILITY: UCI has no per-option acknowledgement
     * channel — Stockfish silently ignores an unknown option name and clamps
     * an out-of-range value — so the only failure a single option can
     * produce is a failed WRITE. The batch records the outcome of every
     * item: the item whose write failed is reported by name and value, the
     * items after it are reported as not sent, and a batch that was written
     * but never confirmed is reported with the full per-option ledger
     * instead of one opaque "the batch failed".
     *
     * Lock order: the caller holds _engineOptionSendLock (and possibly
     * _autoConfigLock) around this call, so the chain stays
     * _autoConfigLock -> _engineOptionSendLock -> _readyOkLock. This method
     * holds _readyOkLock for the WRITES only — it never waits inside it, so
     * it cannot extend the hold of a blocking readyok waiter.
     */
    private EngineConfigHelper.OptionBatchResult sendSetOptionBatch(
            java.util.List<EngineConfigHelper.OptionRequest> options) {
        final EngineConfigHelper.OptionBatchResult result =
                new EngineConfigHelper.OptionBatchResult(options);
        final int n = options.size();
        if (n == 0) return result;
        // v1.2.3 round-46 (PR53 CR#16): initConfigInProgress counts as ready
        //   (same gate as sendSetOptionAndWait).
        if ((!engineReady && !initConfigInProgress) || engineWriter == null) {
            Log.w(TAG, "Cannot set " + n + " engine options - engine not ready"); // mobsf-ignore: android_logging
            return result;
        }
        final ReadyOkRequest request = newReadyOkRequest(null, result);
        synchronized (_readyOkLock) {
            for (int i = 0; i < n; i++) {
                final EngineConfigHelper.OptionRequest opt = options.get(i);
                // v1.2.1 / round-17 P1-2: the same CR/LF stripping as
                //   sendSetOptionAndWait — a value must never be able to
                //   inject an extra UCI line.
                final String safeName = stripNewlines(opt.name);
                final String safeValue = stripNewlines(opt.value);
                if (!sendUciCommand("setoption name " + safeName + " value " + safeValue)) {
                    result.markWriteFailed(i);
                    Log.w(TAG, "Failed to set option '" + safeName + "' (value " + safeValue
                            + ") — batch position " + (i + 1) + "/" + n
                            + "; the " + (n - i - 1) + " option(s) after it were not sent"); // mobsf-ignore: android_logging
                    return result;
                }
                result.markSent(i);
            }
            // Register in the SAME FIFO as blocking handshakes before isready.
            _pendingReadyOkRequests.add(request);
            if (!sendUciCommand(UCI_ISREADY)) {
                _pendingReadyOkRequests.remove(request);
                request.cancelForTeardown();
                Log.w(TAG, "Could not send the confirming isready for " + n
                        + " engine options: " + result.describe()); // mobsf-ignore: android_logging
                return result;
            }
            scheduleOptionBatchWatchdog(request);
        }
        return result;
    }

    /**
     * Resolve exactly the oldest isready request. There is deliberately no
     * second latch consumer in processEngineLine(): one readyok, one owner.
     */
    private ReadyOkRequest dequeueReadyOkRequest() {
        synchronized (_readyOkLock) {
            // v1.2.4 round-124 (B22): the callback must match the CURRENT instance's
            //   reader, the CURRENT session and the CURRENT (FIFO head) request. The
            //   check and the FIFO poll run under _readyOkLock, i.e. atomically with
            //   the session publication in startEngineInternal().
            final Thread owner = _readyOkOwnerReader;
            if (owner == null || Thread.currentThread() != owner) {
                Log.w(TAG, "Retired engine reader received readyok — not confirming a pending request"); // mobsf-ignore: android_logging
                return null;
            }
            final ReadyOkRequest request = _pendingReadyOkRequests.peekFirst();
            if (request == null) {
                Log.d(TAG, "readyok received with no pending request");
                return null;
            }
            if (request.sessionId != _engineSessionId) {
                // A request of a retired session can never be confirmed by this
                // engine's readyok: drop it and release its waiter as cancelled.
                _pendingReadyOkRequests.pollFirst();
                Log.w(TAG, "readyok for a retired engine session — dropping the stale request"); // mobsf-ignore: android_logging
                request.cancelForTeardown();
                return null;
            }
            _pendingReadyOkRequests.pollFirst();
            return request;
        }
    }

    /**
     * v1.2.4 round-164: confirm a dequeued request only while its reader and session are still
     * current. The dequeue and this confirmation are separate lock sections, so teardown can
     * invalidate the session in between; in that case release the waiter as cancelled without
     * marking the request/batch confirmed or refreshing the config panel.
     */
    private boolean confirmReadyOkRequest(ReadyOkRequest request) {
        synchronized (_readyOkLock) {
            final Thread owner = _readyOkOwnerReader;
            if (owner == null || Thread.currentThread() != owner
                    || request.sessionId != _engineSessionId) {
                Log.w(TAG, "readyok request invalidated before confirmation — cancelling it"); // mobsf-ignore: android_logging
                request.cancelForTeardown();
                return false;
            }
            request.confirm();
            return true;
        }
    }

    private void onEngineReadyOk() {
        final ReadyOkRequest request = dequeueReadyOkRequest();
        if (request == null) return;
        if (!confirmReadyOkRequest(request)) return;
        // v1.2.4 round-134: an option BATCH that just turned confirmed must refresh an open
        //   config panel — the auto-config push ran BEFORE the readyok and left it showing
        //   "unconfirmed". Only a real pending->confirmed transition pushes (confirm() leaves
        //   confirmed=false for an abandoned request).
        // v1.2.4 round-135: the refresh is BUILT on its own thread. notifyEngineInfo() reads the
        //   config under _engineOptionSendLock, whose holder can wait for two 3s readyok
        //   receipts (EngineConfigHelper.setEngineLimitElo) — on the main thread that froze the
        //   UI, and the single-thread _engineExecutor can be the holder itself.
        // v1.2.4 round-138: the batch flag is the source of truth — a LATE readyok for an abandoned
        //   request still confirms the current batch, and a replaced batch never does.
        // v1.2.4 round-138b: a batch that has been REPLACED must not refresh the panel either —
        //   its own readyok is consumed from the FIFO, but only a still-current batch may push.
        if (request.batch != null && request.batch.isConfirmed() && !request.batch.isReplaced()) {
            postEngineInfoSnapshotAsync();
        }
    }

    /**
     * v1.2.4 round-135: build the onEngineInfo payload on a dedicated thread — neither the main
     *   thread nor the UCI reader — and hand only the finished string to the main thread
     *   (postJsCallback posts it itself). Never the single-thread _engineExecutor: it can be the
     *   task holding the option send lock this snapshot waits for.
     */
    private void postEngineInfoSnapshotAsync() {
        Thread t = new Thread(new Runnable() {
            @Override public void run() { notifyEngineInfo(); }
        }, "SF-Info");
        t.setDaemon(true);
        t.start();
    }

    /** Mark an unanswered batch abandoned without dequeuing its tombstone. */
    private void scheduleOptionBatchWatchdog(final ReadyOkRequest request) {
        final EngineConfigHelper.OptionBatchResult batch = request.batch;
        mainHandler.postDelayed(new Runnable() {
            @Override
            public void run() {
                // v1.2.4 round-138: the check and the abandon are ONE atomic step — a confirm()
                //   between them would log a batch that is in fact confirmed.
                if (!request.abandonIfUnsettled()) return;
                Log.w(TAG, "Engine option batch not confirmed after " + OPTION_BATCH_CONFIRM_TIMEOUT_MS
                        + " ms (no readyok): " + batch.describe()
                        + " — the engine was busy or stalled; the last option written was '"
                        + batch.lastName() + "' = '" + batch.lastValue() + "'"); // mobsf-ignore: android_logging
            }
        }, OPTION_BATCH_CONFIRM_TIMEOUT_MS);
    }

    /**
     * Update the cached WebView reference using the Activity weak reference.
     */
    private void updateCachedWebView() {
        Activity activity = activityRef.get();
        if (activity instanceof MainActivity) {
            WebView wv = ((MainActivity) activity).getWebView();
            if (wv != null) {
                cachedWebViewRef = new WeakReference<>(wv);
            }
        }
    }

    // v1.2.3 round-44 (A11): 16ms throttle/coalescing for the high-frequency
    //   onEngineProgress callback (10-50+ calls/sec during search — each call
    //   previously allocated a Runnable + JS string on the main Handler queue).
    //   Only the latest payload per 16ms window is delivered; bestmove/error/
    //   ready and all other callbacks stay immediate. Written by the SF-Reader
    //   thread, flushed on the main thread. v1.2.4 round-154 (N92/N93): an AtomicReference so the
    //   flush's take-and-clear is ONE step — a plain read-then-null dropped a payload written between
    //   the two (same defect _pendingMultiPvJs already fixed with getAndSet).
    private static final long PROGRESS_THROTTLE_MS = 16;
    // v1.2.4 round-169 (#89): the slot carries the payload AND the ponder identity that produced
    //   it. onEngineProgress payloads stay unowned (behaviour unchanged); an onPonderProgress
    //   payload is re-checked against the current ponder at final delivery, so a payload already
    //   taken from the slot (or already posted to the main thread) cannot be delivered next to
    //   a newer ponder's move. Clearing the slot alone cannot stop an in-flight payload.
    private static final class PendingProgress {
        final String jsExpression;
        final boolean owned;
        final long ownerSessionId;
        final long ownerSetupSeq;
        final long ownerDispatchSeq;

        PendingProgress(String jsExpression, boolean owned,
                        long ownerSessionId, long ownerSetupSeq, long ownerDispatchSeq) {
            this.jsExpression = jsExpression;
            this.owned = owned;
            this.ownerSessionId = ownerSessionId;
            this.ownerSetupSeq = ownerSetupSeq;
            this.ownerDispatchSeq = ownerDispatchSeq;
        }
    }
    private final java.util.concurrent.atomic.AtomicReference<PendingProgress> _pendingProgressJs =
            new java.util.concurrent.atomic.AtomicReference<>(null);
    private volatile boolean _progressFlushScheduled = false;

    /**
     * v1.2.4 round-169 (#89): true while the ponder that produced a deferred progress payload
     *   still owns the engine (same session + setup/dispatch generation and still pondering).
     *   Called on the main thread at final delivery time.
     */
    private boolean ownsPonderProgress(long sessionId, long setupSeq, long dispatchSeq) {
        synchronized (_discardFlagLock) {
            return _isPondering
                    && _engineSessionId == sessionId
                    && _goSetupSeq == setupSeq
                    && _goDispatchSeq == dispatchSeq;
        }
    }

    /**
     * v1.2.4 round-169 (#89): throttle an onPonderProgress payload with the ponder identity
     *   captured at production time (processInfoLine). Same 16ms coalescing as postJsCallback.
     */
    private void postPonderProgress(final String jsExpression,
                                    final long sessionId, final long setupSeq, final long dispatchSeq) {
        if (jsExpression == null || jsExpression.trim().isEmpty()) return;
        final PendingProgress pending =
                new PendingProgress(jsExpression, true, sessionId, setupSeq, dispatchSeq);
        _pendingProgressJs.set(pending);
        if (!_progressFlushScheduled) {
            _progressFlushScheduled = true;
            mainHandler.postDelayed(new Runnable() {
                public void run() {
                    _progressFlushScheduled = false;
                    final PendingProgress p = _pendingProgressJs.getAndSet(null);
                    if (p != null) {
                        postPendingProgressDirect(p);
                    }
                }
            }, PROGRESS_THROTTLE_MS);
        }
    }

    /**
     * v1.2.4 round-108 (P-02): throttled MultiPV progress, one slot per multipv
     * index.
     *
     * onPonderProgress is also throttled here; onMultiPVProgress was the only unthrottled channel.
     * round-44 (A11) throttled onEngineProgress, which is the index==1 main
     * channel; round-103 (T-25) split emitSearchProgress and the MultiPV branch
     * was never re-assessed. With engineMultiPV > 1 the engine emits N info lines
     * per depth iteration and EVERY one of them produces an
     * onMultiPVProgress callback, each costing a buildMultiPVProgressJson
     * StringBuilder + JSONObject.quote, a mainHandler.post(Runnable) and a
     * webView.evaluateJavascript. At 10-50 iterations/sec and N=8 that is
     * 80-400 cross-process JS evaluations per second on the UI thread.
     *
     * The single-slot _pendingProgressJs cannot be reused here: dropping "the
     * previous payload" is only correct when there is exactly one logical
     * stream. With MultiPV, index 3's line would overwrite index 1's and the UI
     * would lose lines. Hence one slot per index, flushed together.
     *
     * Decision (round-108, robustness first): throttle only — do NOT change the
     * JS contract. The real fix is merging a whole iteration's N lines into one
     * callback (as buildMultiPVJson already does at bestmove), which would cut
     * the load to 10-50/sec, but that is a JS API change and belongs to the
     * chess.src batch. The throttle bounds the worst case to at most 8 deliveries
     * per 16 ms window; the steady-state reduction is modest and that is
     * accepted. The multi-PV callback rate has NOT been measured on a device —
     * the 80-400/sec figure is derived from the iteration frequency in the
     * comments above, so measure before deciding whether to merge payloads.
     */
    private static final int MULTIPV_SLOTS = 8;
    private final java.util.concurrent.atomic.AtomicReferenceArray<String> _pendingMultiPvJs =
            new java.util.concurrent.atomic.AtomicReferenceArray<>(MULTIPV_SLOTS);
    private volatile boolean _multiPvFlushScheduled = false;

    /**
     * v1.2.4 round-123 (R123-07): drop the throttled onMultiPVProgress
     *   payloads of a finished search. The 16ms throttle queue is
     *   independent of _multiPVData: a payload captured just before a search
     *   boundary would otherwise be delivered to the NEXT game.
     */
    private void clearPendingMultiPvJs() {
        for (int i = 0; i < MULTIPV_SLOTS; i++) {
            _pendingMultiPvJs.set(i, null);
        }
    }

    /**
     * v1.2.4 round-108 (P-02): throttled onMultiPVProgress delivery, one slot
     * per multipv index. See _pendingMultiPvJs for why a per-index slot array is
     * needed instead of the single-slot onEngineProgress throttle.
     *
     * An index outside 1..MULTIPV_SLOTS (defensive — Stockfish indexes start at
     * 1) falls back to immediate delivery rather than being dropped.
     */
    private void postMultiPVProgress(final int multiPvIndex, final String jsExpression) {
        if (jsExpression == null || jsExpression.trim().isEmpty()) return;
        final int slot = multiPvIndex - 1;
        if (slot < 0 || slot >= MULTIPV_SLOTS) {
            postJsCallbackDirect(jsExpression);
            return;
        }
        _pendingMultiPvJs.set(slot, jsExpression);
        if (!_multiPvFlushScheduled) {
            _multiPvFlushScheduled = true;
            mainHandler.postDelayed(new Runnable() {
                public void run() {
                    _multiPvFlushScheduled = false;
                    for (int i = 0; i < MULTIPV_SLOTS; i++) {
                        // round-109 (CodeRabbit PR#68 #5): getAndSet makes "take and clear"
                        //   atomic. The old read-then-null let the reader thread write B into
                        //   the slot between the two statements, and the null-ing then deleted
                        //   B -- that progress line was neither delivered nor retained. The
                        //   atomic array also gives the main thread a visibility guarantee the
                        //   plain String[] never had.
                        final String js = _pendingMultiPvJs.getAndSet(i, null);
                        if (js != null) {
                            postJsCallbackDirect(js);
                        }
                    }
                }
            }, PROGRESS_THROTTLE_MS);
        }
    }

    /**
     * Deliver a JS callback to the WebView via evaluateJavascript.
     */
    private void postJsCallback(final String jsExpression) {
        // v1.2.3 (robustness, dev-guide §5.1 direction-1): reject null/blank
        //   JS before wrapping — an empty payload would evaluate to the
        //   no-op `try{}catch(e){...}`, silently masking caller bugs; a null
        //   payload would produce the misleading script "try{null}catch...".
        if (jsExpression == null || jsExpression.trim().isEmpty()) {
            Log.w(TAG, "postJsCallback: null/empty JS expression, skipping");
            return;
        }
        // v1.2.3 round-44 (A11): coalesce onEngineProgress — stash the latest
        //   payload and let the scheduled flush deliver it (at most one flush
        //   per 16ms window). The flush calls postJsCallbackDirect to avoid
        //   re-entering this throttle branch (which would defer forever).
        if (jsExpression.startsWith("onEngineProgress(")) {
            final PendingProgress pending = new PendingProgress(jsExpression, false, 0L, 0L, 0L);
            _pendingProgressJs.set(pending);
            if (!_progressFlushScheduled) {
                _progressFlushScheduled = true;
                mainHandler.postDelayed(new Runnable() {
                    public void run() {
                        _progressFlushScheduled = false;
                        final PendingProgress js = _pendingProgressJs.getAndSet(null);
                        if (js != null) {
                            postPendingProgressDirect(js);
                        }
                    }
                }, PROGRESS_THROTTLE_MS);
            }
            return;
        }
        if (jsExpression.startsWith("onPonderProgress(")) {
            // Fallback path: production passes the identity captured at production time via
            // postPonderProgress(); bind to the CURRENT ponder generation otherwise.
            final long sessionId;
            final long setupSeq;
            final long dispatchSeq;
            synchronized (_discardFlagLock) {
                sessionId = _engineSessionId;
                setupSeq = _goSetupSeq;
                dispatchSeq = _goDispatchSeq;
            }
            postPonderProgress(jsExpression, sessionId, setupSeq, dispatchSeq);
            return;
        }
        postJsCallbackDirect(jsExpression);
    }

    /**
     * v1.2.3 round-44 (A11): immediate-delivery path (extracted from
     *   postJsCallback). All callbacks except throttled onEngineProgress land
     *   here directly; the progress-flush runnable lands here too.
     */
    private void postJsCallbackDirect(final String jsExpression) {
        final String cleanJs = jsExpression;
        try {
            mainHandler.post(new Runnable() {
                public void run() {
                    deliverJsToWebView(cleanJs);
                }
            });
        } catch (Throwable e) {
            Log.e(TAG, "Error queuing JS callback", e);
        }
    }

    /**
     * v1.2.4 round-169 (#89): final delivery of a throttled payload. The ponder identity is
     *   re-checked HERE, on the main thread right before the JS call: a payload already taken
     *   from the throttle slot (or already posted) must not reach the page once a newer ponder
     *   owns the engine.
     */
    private void postPendingProgressDirect(final PendingProgress pending) {
        final String cleanJs = pending.jsExpression;
        try {
            mainHandler.post(new Runnable() {
                public void run() {
                    if (pending.owned && !ownsPonderProgress(pending.ownerSessionId,
                            pending.ownerSetupSeq, pending.ownerDispatchSeq)) {
                        Log.d(TAG, "postJsCallback: dropping deferred onPonderProgress of a retired ponder");
                        return;
                    }
                    deliverJsToWebView(cleanJs);
                }
            });
        } catch (Throwable e) {
            Log.e(TAG, "Error queuing JS callback", e);
        }
    }

    /** v1.2.4 round-169: the WebView delivery body shared by the immediate and deferred paths. */
    private void deliverJsToWebView(final String cleanJs) {
        try {
            // v1.1.0 Phase 57+: Guard against callbacks executing after the
            // host Activity is finishing or destroyed. evaluateJavascript on
            // a destroyed WebView throws IllegalStateException on some OEM
            // ROMs (notably HyperOS 3), causing engine-init retries to
            // crash the process instead of degrading gracefully.
            Activity activity = activityRef.get();
            // v1.2.4 round-108 (R-13): isActivityDestroyed() — union of
            //   MainActivity's own flag and the framework method.
            if (activity != null && (activity.isFinishing() || MainActivity.isActivityDestroyed(activity))) {
                Log.d(TAG, "postJsCallback: host activity is finishing/destroyed, skipping: " + cleanJs); // mobsf-ignore: android_logging
                return;
            }
            WebView webView = cachedWebViewRef.get();
            if (webView == null) {
                // Try to get WebView from Activity reference
                if (activity instanceof MainActivity) {
                    webView = ((MainActivity) activity).getWebView();
                    if (webView != null) {
                        cachedWebViewRef = new WeakReference<>(webView);
                    }
                }
            }
            if (webView == null) {
                Log.w(TAG, "postJsCallback: webView is null, skipping: " + cleanJs); // mobsf-ignore: android_logging
                return;
            }
            String safeJs = "try{" + cleanJs + "}catch(e){console.error('BridgeCB error:',e.message);}";
            webView.evaluateJavascript(safeJs, null);
        } catch (Throwable e) {
            // v1.2.3 round-70 (CodeRabbit PR#59 #1): cleanJs embeds the
            //   full callback payload — onEngineEval's 8th argument is the
            //   FEN (the whole game state), and Log.e SURVIVES the release
            //   proguard strip (proguard-rules.pro:135-139). Log the event
            //   name + payload length only; payload text never enters logcat.
            Log.e(TAG, "Error posting JS callback (event=" + callbackEventName(cleanJs)
                    + ", length=" + cleanJs.length() + ")", e); // mobsf-ignore: android_logging
        }
    }

    /**
     * v1.2.3 round-70 (CodeRabbit PR#59 #1): callback event name for LOG-ONLY use —
     *   the text before the first '(' of a JS callback expression ("onEngineEval",
     *   "onBestMove", "onEngineProgress", …). Callback payloads embed FENs (the
     *   whole game state) via onEngineEval's 8th argument, so logs may carry the
     *   event name and the payload length — never the payload text itself.
     */
    private static String callbackEventName(String js) {
        if (js == null) {
            return "?";
        }
        int paren = js.indexOf('(');
        return (paren > 0) ? js.substring(0, paren) : "?";
    }

    /**
     * v1.2.1 round-7 (security hardening, R3): Structured JS callback helper.
     * Builds a JS call of the form {@code eventName(arg0, arg1, ...)} where each
     * argument is JSON-encoded via {@link JSONArray} — guaranteeing proper
     * escaping of strings, numbers, booleans, and null. Callers MUST prefer
     * this method over the raw {@link #postJsCallback(String)} variant whenever
     * the arguments come from anything other than a hard-coded literal, so that
     * JS-injection-via-forgotten-escaping cannot occur by construction.
     *
     * <p>Examples:
     * <pre>{@code
     * postEngineError(ENGINE_ERROR_NOT_READY, null);
     * postJsCallback("onInitProgress", 25, "Locating engine file...");
     * postJsCallback("onBestMove", "e2e4", null);
     * }</pre>
     *
     * @param eventName global JS function name to invoke (must match ^[A-Za-z_$][A-Za-z0-9_$]*$)
     * @param args arguments to pass; each is JSON-encoded (String/Number/Boolean/null/Object)
     */
    private void postJsCallback(String eventName, Object... args) {
        if (eventName == null || eventName.isEmpty()) {
            Log.w(TAG, "postJsCallback: eventName is null/empty, skipping");
            return;
        }
        // Defend against a malformed eventName being used to inject JS. The
        // regex below is the ECMAScript IdentifierName spec (subset; no
        // reserved words or Unicode escapes). If a caller passes a non-
        // identifier, we refuse to dispatch rather than risk eval-style
        // injection through the function-name slot.
        if (!EVENT_NAME_PATTERN.matcher(eventName).matches()) {
            Log.w(TAG, "postJsCallback: rejected non-identifier eventName: " + eventName); // mobsf-ignore: android_logging
            return;
        }
        // Build the args list as a JSON array, then strip the outer [] so the
        // result is a comma-separated JS argument list. JSONArray.toString()
        // produces valid JSON, which is a strict subset of JS expression
        // syntax — so the resulting string is safe to splice into a JS call.
        String argsJs;
        try {
            argsJs = new JSONArray(args).toString();
        } catch (Throwable t) {
            // JSONArray can throw on non-encodable values (very unlikely for
            // our caller-controlled inputs, but be defensive).
            Log.e(TAG, "postJsCallback: failed to encode args for " + eventName, t); // mobsf-ignore: android_logging
            return;
        }
        // Strip leading '[' and trailing ']' (length is >= 2 because "[]" is
        // the empty-array encoding).
        if (argsJs.length() >= 2 && argsJs.charAt(0) == '[' && argsJs.charAt(argsJs.length() - 1) == ']') {
            argsJs = argsJs.substring(1, argsJs.length() - 1);
        } else {
            // Defensive: should never happen — JSONArray always emits [].
            argsJs = "";
        }
        postJsCallback(eventName + "(" + argsJs + ")");
    }

    @JavascriptInterface
    public void shutdown() {
        // v1.2.3 round-40: EXTERNAL shutdown entry (JS bridge). Marks the
        //   shutdown as externally requested — state-machine transition
        //   RUNNING/RESTARTING/RECOVERING -> SHUTTING_DOWN -> STOPPED — so the
        //   restart task's interrupt triage can tell a genuine user shutdown
        //   apart from the restart's own internal shutdown (whose shutdownNow
        //   self-interrupt must NOT abort the restart). Delegates to
        //   shutdownInternal() for the actual teardown.
        shutdownInternal(true);
    }

    // v1.2.3 round-40: internal shutdown path. Body is verbatim the pre-round-40
    //   shutdown(); the externalRequest flag distinguishes the JS entry from
    //   restartEngine's executor task. The external marker is published in the
    //   same _readyPublishLock critical section as the generation bump and
    //   shutdownRequested, so a concurrent init cannot clear a newer request.
    private void shutdownInternal(boolean externalRequest) {
        // v1.0.8 PHASE 33: NOT synchronized on `this` (unlike startHeartbeat).
        //   There is a benign race: shutdown() could run between startHeartbeat's
        //   check-and-set and thread.start(). In that case the new heartbeat
        //   thread sees _heartbeatRunning=false and exits immediately — no leak,
        //   no double heartbeat. _heartbeatRunning is volatile so visibility is
        //   fine. Synchronizing shutdown() would risk deadlock if the heartbeat
        //   thread holds the lock during recoverEngine().
        _heartbeatRunning = false;
        // v1.2.3 round-33 (PR52 v3 #4.1.1): bump lifecycle generation BEFORE
        //   setting shutdownRequested. The restart task captures the generation
        //   before its 500ms sleep and re-checks after — if the generation
        //   changed during the sleep, a concurrent shutdown occurred and the
        //   restart must abort (do NOT recreate the executor, do NOT reset
        //   shutdownRequested, do NOT submit startEngine).
        // v1.2.3 round-35 (PR52 java:S3078): use AtomicInteger.incrementAndGet()
        //   instead of `++` — the compound `++` on a volatile int is non-atomic.
        // v1.2.4 round-115 (P2-10): both writes now happen BEFORE the heartbeat is
        //   interrupted and joined. The join can wait up to 1s, and inside that
        //   window the heartbeat's own guards still read the OLD values — a tick
        //   (or an in-flight recoverEngine) could pass them and resurrect the
        //   engine after the user already exited.
        // v1.2.4 round-124 (#28 / B22): the generation bump, the shutdown flag and
        //   the session invalidation are ONE atomic step against the readiness
        //   publish — a start that already passed its last check can no longer
        //   publish engineReady=true, and a retired reader can no longer confirm
        //   anything of this session.
        synchronized (_readyPublishLock) {
            if (externalRequest) {
                _externalShutdownRequested = true;
            }
            _lifecycleGeneration.incrementAndGet();
            shutdownRequested = true;
            synchronized (_readyOkLock) {
                _engineSessionId = 0;
                _readyOkOwnerReader = null;
            }
        }
        // v1.2.4 round-119 (R119-22): read the reference ONCE. The old code
        //   re-read the field for interrupt() and join(); the heartbeat thread can
        //   exit and null the field in between, so the second read could NPE
        //   before the try and skip the engine-process / waiter / foreground
        //   service cleanup below.
        final Thread heartbeat = _heartbeatThread;
        if (heartbeat != null) {
            heartbeat.interrupt();
            try { heartbeat.join(1000); } catch (InterruptedException e) { Thread.currentThread().interrupt(); } catch (Exception ignored) {}
            if (_heartbeatThread == heartbeat) {
                _heartbeatThread = null;
            }
        }
        synchronized (stateLock) {
            currentState = STATE_NONE;
        }
        engineReady = false;

        CountDownLatch uciLatch = uciOkLatchHolder;
        if (uciLatch != null) uciLatch.countDown();
        failPendingReadyOkRequests();

        // v1.1.1 Phase 60 (audit P0-3.1): Use _writerLock (not `this`) for writer
        //   access — consistent with cleanupEngineResources() and the heartbeat path.
        synchronized (_writerLock) {
            try {
                if (engineWriter != null) {
                    try {
                        engineWriter.write("quit\n");
                        engineWriter.flush();
                    } catch (IOException ignored) {}
                    try {
                        engineWriter.close();
                    } catch (IOException ignored) {}
                    engineWriter = null;
                }
            } catch (Exception e) {
                Log.w(TAG, "Error during shutdown", e);
            }
        }

        if (engineProcess != null) {
            try {
                engineProcess.destroy();
                // v1.2.3 round-13 (P2): use the named constant instead of a
                //   bare 200 literal. cleanupEngineResources() and
                //   cleanupFailedEngine() both use PROCESS_DESTROY_GRACE_MS
                //   (=100); this shutdown() path used 200 — an undocumented
                //   divergence. The 100ms grace is sufficient per the original
                //   v1.0.2 comment (process.destroy() returns immediately and
                //   the engine exits promptly on SIGTERM). Aligning prevents
                //   future drift and matches the documentation in BUILDING.md.
                sleepGracefully(PROCESS_DESTROY_GRACE_MS);
                // v1.0.2 FIX: use isProcessAlive() + destroyForciblySafe() —
                // direct engineProcess.isAlive() / destroyForcibly() throw
                // NoSuchMethodError on API 23-25 (minSdk).
                if (isProcessAlive()) {
                    destroyForciblySafe();
                    Log.w(TAG, "Engine process did not exit gracefully, force-killed");
                }
            } catch (Throwable e) {
                Log.w(TAG, "Error destroying process", e);
            }
            engineProcess = null;
        }

        if (readerThread != null) {
            try {
                readerThread.interrupt();
                readerThread.join(1000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            } catch (Exception ignored) {}
            synchronized (_discardFlagLock) {
                readerThread = null;
            }
        }

        CountDownLatch stopLatch = _stopLatch;
        if (stopLatch != null) stopLatch.countDown();

        // v1.2.3 round-44 (A2): reset runtime flags on full shutdown too, so a
        //   later initEngine() in the same process starts from a clean slate
        //   (the countDown above releases any waiter before the latch is nulled).
        resetEngineRuntimeState();

        engineReader = null;
        initStarted = false;
        _initInFlight = false;
        cachedWebViewRef.clear();

        // v1.2.4 round-85 (PR #64 review): ownership-guarded stop — when an
        //   old activity's onDestroy races a newer engine instance that
        //   already started the service, this instance's stop is skipped
        //   instead of killing the new engine's foreground keep-alive.
        EngineService.stop(context, this);

        // v18.6.0: Shut down the single-thread executor for UCI commands
        _engineExecutor.shutdownNow();

        Log.i(TAG, "Stockfish engine shut down");
    }

    /**
     * Clean up partially-initialized engine after UCI handshake timeout.
     */
    private void cleanupFailedEngine() {
        // v1.2.4 round-124 (B22): the session is invalidated FIRST — a reader of
        //   this failed start must not confirm a request of the next one.
        invalidateEngineSession();
        // v1.2.4 round-94 (P1-02): a HANDSHAKE FAILURE is not a user exit.
        //   Setting shutdownRequested here permanently disabled both
        //   recoverEngine() and every later startEngineInternal(), because
        //   their guards read the same boolean. Only shutdown() may set it.
        engineReady = false;

        CountDownLatch uciLatch = uciOkLatchHolder;
        if (uciLatch != null) uciLatch.countDown();
        failPendingReadyOkRequests();
        CountDownLatch stopLatch = _stopLatch;
        if (stopLatch != null) stopLatch.countDown();

        // v1.1.1 Phase 60 (audit P0-3.1): Use _writerLock (not `this`) for writer
        //   access — consistent with cleanupEngineResources() and the heartbeat path.
        synchronized (_writerLock) {
            if (engineWriter != null) {
                try { engineWriter.close(); } catch (IOException ignored) {}
                engineWriter = null;
            }
        }

        if (engineProcess != null) {
            try {
                engineProcess.destroy();
                sleepGracefully(PROCESS_DESTROY_GRACE_MS);
                // v1.0.2 FIX: use isProcessAlive() + destroyForciblySafe() —
                // direct engineProcess.isAlive() / destroyForcibly() throw
                // NoSuchMethodError on API 23-25 (minSdk).
                if (isProcessAlive()) destroyForciblySafe();
            } catch (Exception ignored) {}
            engineProcess = null;
        }

        if (readerThread != null) {
            readerThread.interrupt();
            try { readerThread.join(1000); } catch (InterruptedException e) { Thread.currentThread().interrupt(); } catch (Exception ignored) {}
            synchronized (_discardFlagLock) {
                readerThread = null;
            }
        }

        engineReader = null;
        isUciHandshakeActive = false;
        // v1.2.4 round-115 (P2-13): a handshake failure must leave NO stale
        //   per-runtime state behind. resetEngineRuntimeState() is the single
        //   place that clears _isPondering / _goIssuedForCurrentState /
        //   _evalDeepBatchActive / _evalOptionsApplied / _evalDeepBatchActiveSeq /
        //   _evalDeepBatchRequested / _discardingPonderBestmove / _multiPVData /
        //   the engine-thread-dead flag / _stopLatch, and cleanupFailedEngine()
        //   used to skip it — so the NEXT engine incarnation inherited an armed
        //   discard flag (its first legitimate bestmove was swallowed) or a stale
        //   batch flag (evals skipped their own option application). currentState
        //   is reset here because resetEngineRuntimeState() deliberately leaves
        //   the state machine to its callers.
        resetEngineRuntimeState();
        synchronized (stateLock) {
            currentState = STATE_NONE;
        }
        Log.i(TAG, "Cleaned up failed engine process");
    }

    /**
     * v1.2.4 round-100 (T-21): the heartbeat's graceful "quit" write, extracted
     *   from the zombie-recovery branch. The inline try/catch was a SECOND try
     *   nested inside the heartbeat's per-iteration try/catch — Sonar S1141
     *   ("try/catch blocks should not be nested"). Moving it into a helper
     *   removes the nesting without changing what the code does.
     *
     *   MUST keep _writerLock — NEVER synchronized(this): startHeartbeat() is
     *   `synchronized` on `this`, so a heartbeat blocked on I/O while holding
     *   the `this` monitor would make shutdown()'s _heartbeatThread.join(1000)
     *   wait for the heartbeat to release it. _writerLock is dedicated to
     *   engineWriter access, so shutdown's interrupt/join is never blocked by
     *   the heartbeat's writer access (cleanupEngineResources() and
     *   recoverEngine() use their own locks and do not hold _writerLock).
     */
    private void writeQuitToEngine() {
        synchronized (_writerLock) {
            try {
                if (engineWriter != null) {
                    engineWriter.write("quit\n");
                    engineWriter.flush();
                }
            } catch (IOException ignored) {}
        }
    }
    // v1.0.8 PHASE 30: synchronized to prevent two heartbeat threads on concurrent calls
    private synchronized void startHeartbeat() {
        if (_heartbeatRunning) return;
        _heartbeatRunning = true;
        _heartbeatThread = new Thread(new Runnable() {
            public void run() {
                try {
                while (_heartbeatRunning && !shutdownRequested) {
                    try {
                        Thread.sleep(HEARTBEAT_INTERVAL_MS);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt(); // v1.2.0 Phase 73: re-interrupt
                        break;
                    }
                    if (!_heartbeatRunning || shutdownRequested) break;
                    // round-97 (ROB-01): one unexpected RuntimeException/Error
                    //   must NOT kill the watchdog for the rest of the process.
                    try {

                    // v1.2.1: Check 0 —— Engine-thread-alive health. SF-Reader /
                    //   SF-Heartbeat 等线程因未捕获异常退出时，ChessApp 的
                    //   UncaughtExceptionHandler 调用 markEngineThreadDead() 设置
                    //   此标记。引擎进程可能仍存活，但读线程已死，bestmove 永远
                    //   不会被消费 —— 必须主动恢复。
                    if (sEngineThreadDied) {
                        Log.e(TAG, "Heartbeat: engine thread died (" + sEngineThreadDiedName
                                + "), attempting restart"); // mobsf-ignore: android_logging
                        recoverEngine("heartbeat-thread-died", ENGINE_ERROR_RECOVERY);
                        continue; // Skip other checks this cycle
                    }

                    // Check 1: Process-level health
                    if (!isProcessAlive()) {
                        Log.e(TAG, "Heartbeat: engine process is dead, attempting restart");
                        // R1/R2 FIX: Use recoverEngine() instead of inline duplicate code
                        recoverEngine("heartbeat-dead-process", ENGINE_ERROR_RECOVERY);
                        continue; // Skip zombie check this cycle
                    }

                    // Check 2: Responsiveness — zombie detection
                    // v1.0.8 PHASE 30: Only check zombie when actively searching. A healthy IDLE
                    //   engine emits nothing, so _lastResponseTime goes stale after 30s and would
                    //   falsely trigger a full recoverEngine() cycle (1-5s delay + process restart)
                    //   during quiet play. The process-alive check above already covers the
                    //   "engine process died" case for idle engines.
                    // v1.0.8 PHASE 33: removed dead `isSearching` local + ternary (the outer guard
                    //   already ensures currentState!=STATE_NONE, so the ternary always picked
                    //   ZOMBIE_SEARCH_TIMEOUT_MS). Use the search timeout directly.
                    // v1.2.3 round-44 (A12): the ZOMBIE_TIMEOUT_MS field previously
                    //   referenced here was dead code and has been deleted.
                    if (engineReady && (currentState != STATE_NONE)) {
                        long timeSinceLastResponse = SystemClock.elapsedRealtime() - _engineHealthMonitor.getLastResponseTime();
                        if (timeSinceLastResponse > ZOMBIE_SEARCH_TIMEOUT_MS) {
                            Log.e(TAG, "Heartbeat: engine zombie detected (no response for " + timeSinceLastResponse + " ms), attempting recovery"); // mobsf-ignore: android_logging
                            // v1.1.0 Phase 58: P0 concurrency fix — use _writerLock instead
                            //   of synchronized(StockfishNative.this). The old monitor used
                            //   the same lock as startHeartbeat() (which is `synchronized`
                            //   on `this`), creating a deadlock risk: if shutdown() ran
                            //   while the heartbeat held `this` monitor inside the
                            //   engineWriter.write() call, shutdown's
                            //   _heartbeatThread.join(1000) would wait for the heartbeat
                            //   to release `this` — but the heartbeat was blocked on I/O.
                            //   _writerLock is a separate lock dedicated to engineWriter
                            //   access, so shutdown's interrupt/join is not blocked by
                            //   heartbeat's writer access. cleanupEngineResources() and
                            //   recoverEngine() use their own locks (_restartLock,
                            //   _stopLatchLock) and do not hold _writerLock.
                            // v1.2.4 round-100 (T-21): the graceful "quit" write is
                            //   a helper — the inline try/catch was NESTED inside the
                            //   heartbeat's per-iteration try (Sonar S1141). The
                            //   helper keeps the _writerLock contract (see its
                            //   javadoc) and must NOT be changed to synchronized(this).
                            writeQuitToEngine();
                            // Wait briefly for graceful exit
                            sleepGracefully(200); if (Thread.currentThread().isInterrupted()) break;
                            // Clean up all resources
                            cleanupEngineResources();
                            // Wait before restarting
                            sleepGracefully(500); if (Thread.currentThread().isInterrupted()) break;
                            // Attempt recovery (recoverEngine handles counter incrementing)
                            recoverEngine("heartbeat-zombie", ENGINE_ERROR_RECOVERY);
                        } // mobsf-ignore: android_logging
                    }
                    } catch (RuntimeException hbRt) {
                        // round-97 (ROB-12): class name only, never a full stack
                        //   trace in logcat (round-94 P1-31 log hygiene).
                        Log.w(TAG, "heartbeat iteration failed: " + hbRt.getClass().getSimpleName()); // mobsf-ignore: android_logging
                    } catch (Error hbErr) {
                        Log.e(TAG, "heartbeat iteration error: " + hbErr.getClass().getSimpleName()); // mobsf-ignore: android_logging
                    }
                }
                } finally {
                    // round-97 (ROB-01) / round-98 C-06 (CodeRabbit): an OLD
                    //   heartbeat thread whose join timed out can exit AFTER a
                    //   replacement thread was started. Clearing the shared
                    //   flag unconditionally made the NEW watchdog exit on its
                    //   first loop. Only the thread that still owns the handle
                    //   may release it; startHeartbeat() is synchronized on the
                    //   same monitor, so check+clear is atomic w.r.t. a restart.
                    synchronized (StockfishNative.this) {
                        if (_heartbeatThread == Thread.currentThread()) {
                            _heartbeatRunning = false;
                            _heartbeatThread = null;
                        }
                    }
                }
            }
        }, "SF-Heartbeat");
        _heartbeatThread.setDaemon(true);
        _heartbeatThread.start();
    }

    @JavascriptInterface
    public void restartEngine() {
        // v1.2.3 round-40: engine lifecycle state machine (documentation).
        //   States: RUNNING / SHUTTING_DOWN / RESTARTING / RECOVERING / STOPPED.
        //   Legal transitions:
        //     RUNNING       -> SHUTTING_DOWN  external shutdown() (sets
        //                       _externalShutdownRequested + shutdownRequested)
        //     SHUTTING_DOWN -> STOPPED        shutdown teardown completes; the
        //                       startEngineInternal/recoverEngine guards hold
        //     RUNNING       -> RESTARTING     restartEngine: _restartInProgress
        //                       =true, then shutdownInternal() WITHOUT the
        //                       external flag
        //     RESTARTING    -> RUNNING        shutdownRequested + external flag
        //                       reset, startEngine resubmitted
        //     RESTARTING    -> STOPPED        external shutdown during restart
        //                       (gen-token / _externalShutdownRequested abort)
        //     RUNNING       -> RECOVERING     recoverEngine on failure/heartbeat
        //     RECOVERING    -> RUNNING        recovery succeeded
        //     RECOVERING    -> STOPPED        external shutdown during recovery
        //                       (the shutdownRequested guard aborts)
        // Prevent concurrent restart — if another restart is already in progress, skip
        synchronized (_restartLock) {
            if (_restartInProgress) {
                // v1.2.1: stale detection —— 与 recoverEngine 保持一致
                long stuckMs = SystemClock.elapsedRealtime() - _restartStartTimeMs;
                if (stuckMs < RESTART_STALE_THRESHOLD_MS) {
                    Log.w(TAG, "restartEngine: skipping — restart already in progress");
                    return;
                }
                Log.w(TAG, "restartEngine: stale _restartInProgress detected (" + (stuckMs/1000) + "s), forcing reset"); // mobsf-ignore: android_logging
            }
            _restartInProgress = true;
            _restartStartTimeMs = SystemClock.elapsedRealtime();
        }

        // Ensure executor is available — recreate if shutdown (common after recoverEngine)
        try {
            if (_engineExecutor.isShutdown()) {
                _engineExecutor = createEngineExecutor();
            }
        } catch (Exception e) {
            _engineExecutor = createEngineExecutor();
        }

        final ExecutorService executor = _engineExecutor;
        try {
            executor.execute(new Runnable() {
                public void run() {
                  try {
                    Log.i(TAG, "Restarting engine by JS request");
                    _engineHealthMonitor.resetRecoveryCount();
                    // v1.2.3 round-40: INTERNAL shutdown — must NOT set
                    //   _externalShutdownRequested (this is a RUNNING ->
                    //   RESTARTING transition, not a user-initiated STOP).
                    //   This task runs on _engineExecutor, so the
                    //   shutdownNow() below self-interrupts this thread; the
                    //   post-sleep triage uses the flag to tell that apart
                    //   from an external shutdown.
                    shutdownInternal(false);
                    // v1.2.3 round-33 (PR52 v3 #4.1.1): capture the lifecycle
                    //   generation BEFORE the 500ms sleep so we can detect a
                    //   concurrent shutdown() during the sleep. If the generation
                    //   changes, a shutdown occurred and we must abort the restart
                    //   (do NOT recreate the executor, do NOT reset
                    //   shutdownRequested, do NOT submit startEngine) — otherwise
                    //   we'd launch a new engine AFTER the user has exited.
                    // v1.2.3 round-35 (PR52 java:S3078): use AtomicInteger.get()
                    //   instead of bare field read — volatile-int read was OK,
                    //   but AtomicInteger is now the field type.
                    final int genAtShutdown = _lifecycleGeneration.get();
                    try {
                        Thread.sleep(500);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                    // Re-check: did a concurrent shutdown happen during the sleep?
                    if (genAtShutdown != _lifecycleGeneration.get()) {
                        Log.i(TAG, "Restart aborted — concurrent shutdown detected (gen " + genAtShutdown + " → " + _lifecycleGeneration.get() + ")"); // mobsf-ignore: android_logging
                        clearRestartInProgress();
                        return;
                    } // mobsf-ignore: android_logging
                    // v1.2.3 round-34 (PR52 v4 #4.2.1): also abort if the thread
                    //   was interrupted during sleep. shutdownNow() on the old
                    //   executor interrupts this task; the catch above restores
                    //   the interrupt flag but execution continued. Without this
                    //   check, the restart would proceed (recreate executor +
                    //   reset shutdownRequested + submit startEngine) despite
                    //   the concurrent shutdownNow() — defeating the gen-token
                    //   check's purpose.
                    // v1.2.3 round-40: triage the interrupt source.
                    //   shutdownInternal()'s _engineExecutor.shutdownNow()
                    //   interrupts THIS thread (the task runs on that
                    //   executor), so isInterrupted() is true on EVERY
                    //   restart even with no concurrent shutdown — previously
                    //   this aborted the restart unconditionally while
                    //   shutdownRequested stayed true forever. Only abort
                    //   when an EXTERNAL shutdown was requested; otherwise
                    //   the interrupt is self-induced, so clear the bit via
                    //   Thread.interrupted() and continue the restart.
                    if (Thread.currentThread().isInterrupted()) {
                        if (_externalShutdownRequested) {
                            Log.i(TAG, "Restart aborted — thread interrupted during sleep (shutdownNow)");
                            clearRestartInProgress();
                            return;
                        }
                        Thread.interrupted(); // clear the self-induced interrupt bit
                    }
                    // Recreate the executor since shutdown() destroyed it
                    _engineExecutor = createEngineExecutor();
                    initStarted = false;
                    // v1.2.3 round-34 (PR52 v4 #4.2.1): FINAL generation re-check
                    //   BEFORE resetting shutdownRequested. A concurrent shutdown()
                    //   between the sleep-check above and this point would have
                    //   bumped _lifecycleGeneration; resetting shutdownRequested
                    //   here would override the concurrent shutdown's true value,
                    //   and the subsequent startEngine would launch a new engine
                    //   after the user exited. This closes the remaining race
                    //   window that CodeRabbit identified in v4 review.
                    // v1.2.4 round-175 (P1-01): the generation re-check and both
                    //   shutdown-flag resets are ONE critical section against
                    //   shutdownInternal()'s generation bump + flag writes. A check
                    //   outside the lock let a concurrent shutdown land between the
                    //   check and the resets, then the resets override shutdownRequested
                    //   and this task launches a new engine after the user exited.
                    boolean restartAborted;
                    synchronized (_readyPublishLock) {
                        restartAborted = genAtShutdown != _lifecycleGeneration.get();
                        if (!restartAborted) {
                            // v1.2.3 round-40: restart is proceeding — reset the
                            //   external-shutdown flag alongside shutdownRequested so
                            //   both "engine intentionally down" markers stay in sync
                            //   (the :1541/:1951 guards' semantics are unchanged).
                            shutdownRequested = false;
                            _externalShutdownRequested = false;
                            _engineExecutor.execute(new Runnable() {
                                public void run() {
                                    try {
                                        startEngine();
                                    } catch (Throwable e) { // round-47: 有意兜底 —— 执行器任务 run() 的最外层捕获，防止引擎重启任务线程因 Error 死亡
                                        // v1.2.4 round-112 (WORK-CQ-01): stable bilingual
                                        //   RESTART code on the page; the raw message
                                        //   stays in the controlled Java log.
                                        postEngineError(ENGINE_ERROR_RESTART, e);
                                    } finally {
                                        clearRestartInProgress();
                                    }
                                }
                            });
                        }
                    }
                    if (restartAborted) {
                        Log.i(TAG, "Restart aborted — concurrent shutdown detected post-executor-recreation (gen " + genAtShutdown + " → " + _lifecycleGeneration.get() + ")"); // mobsf-ignore: android_logging
                        clearRestartInProgress();
                        return;
                    } // mobsf-ignore: android_logging
                  } catch (Throwable t) {
                    // v1.2.4 round-115 (P2-9): an unexpected failure inside the restart
                    //   task — shutdownInternal() raising, executor recreation failing,
                    //   or the nested submission being rejected — must not leave
                    //   _restartInProgress stuck. Before this the only recovery was the
                    //   30s stale threshold, so one failed restart silently blocked
                    //   every later recoverEngine() for half a minute.
                    initStarted = false;
                    clearRestartInProgress();
                    Log.e(TAG, "restartEngine task failed", t); // mobsf-ignore: android_logging
                    try { postEngineError(ENGINE_ERROR_RESTART, t); } catch (Exception ignored) {}
                  }
                }
            });
        } catch (java.util.concurrent.RejectedExecutionException e) {
            // Executor was shutdown — recreate and retry directly
            Log.w(TAG, "restartEngine: executor rejected, recreating");
            // v1.2.3 round-34 (PR52 v4 #4.2.1): if a concurrent shutdown()
            //   happened, the new executor we'd recreate would also be
            //   shut down by that concurrent shutdown's _engineExecutor.
            //   shutdownNow(). Check shutdownRequested before retrying to
            //   avoid launching a new engine after the user exited.
            if (shutdownRequested) {
                Log.i(TAG, "Restart retry aborted — shutdownRequested is true (concurrent shutdown)");
                clearRestartInProgress();
                return;
            }
            try {
                _engineExecutor = createEngineExecutor();
                _engineExecutor.execute(new Runnable() {
                    public void run() {
                        try {
                            _engineHealthMonitor.resetRecoveryCount();
                            cleanupEngineResources();
                            startEngine();
                        } catch (Throwable t) { // round-47: 有意兜底 —— 执行器任务 run() 的最外层捕获，防止引擎重启任务线程因 Error 死亡
                            // v1.2.4 round-112 (WORK-CQ-01): stable bilingual
                            //   RESTART code on the page; the raw message stays
                            //   in the controlled Java log.
                            postEngineError(ENGINE_ERROR_RESTART, t);
                        } finally {
                            clearRestartInProgress();
                        }
                    }
                });
            } catch (Throwable retryFailure) {
                // v1.2.4 round-115 (P2-9): the retry submission itself can be
                //   rejected — a concurrent shutdownNow() may already have taken
                //   the fresh executor down. Without this the exception escaped
                //   restartEngine() and left _restartInProgress stuck until the
                //   30s stale threshold expired.
                initStarted = false;
                clearRestartInProgress();
                Log.e(TAG, "restartEngine retry submission failed", retryFailure); // mobsf-ignore: android_logging
                try { postEngineError(ENGINE_ERROR_RESTART, retryFailure); } catch (Exception ignored) {}
            }
        }
    }

    /**
     * v1.2.3 P1 (Round 17 P1-2): Strip CR/LF from a UCI command argument
     * using the pre-compiled {@link #NEWLINE_PATTERN}. Returns "" for null
     * input (UCI does not distinguish empty from null). Centralizing this
     * here keeps the sanitization rule in one place if we ever need to
     * tighten it further (e.g. reject other control chars).
     */
    private static String stripNewlines(String s) {
        if (s == null) return "";
        return NEWLINE_PATTERN.matcher(s).replaceAll("");
    }

    private static String escapeJsString(String s) {
        if (s == null) return "''";
        StringBuilder sb = new StringBuilder("'");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '\\': sb.append("\\\\"); break;
                case '\'': sb.append("\\'"); break;
                case '\"': sb.append("\\\""); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                // v18.7.0 FIX: Escape Unicode line/paragraph separators — these are
                // invalid inside JavaScript string literals and can cause syntax errors
                // when PGN files contain them. Also escape NULL byte and other C0 controls.
                case '\u2028': sb.append("\\u2028"); break;
                case '\u2029': sb.append("\\u2029"); break;
                // v1.2.3 round-13 (P3): removed explicit `case '\u0000'` — the
                //   default branch below handles all C0 controls (0x00-0x1F)
                //   via String.format("\\u%04x", ...), producing the identical
                //   "\\u0000" output. The explicit case was unreachable for any
                //   different behavior.
                default:
                    // v1.2.1 round-10 (review-D P3): The previous guard
                    //   `c != '\t' && c != '\n' && c != '\r'` was dead code —
                    //   those three chars are caught by explicit cases above.
                    //   Escape other C0 control chars (0x00-0x1F) as backslash-u-XXXX.
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
                    break;
            }
        }
        sb.append("'");
        return sb.toString();
    }

    /**
     * B8 FIX: exitApp() now uses activityRef (WeakReference) instead of
     * casting context (which is now Application context and cannot be cast to Activity).
     */
    @JavascriptInterface
    public void exitApp() {
        postExitApp(null);
    }

    /**
     * v1.2.4 round-162 (N23) / round-167 (K75/K76): the JS BACK wrapper's exception path may only
     *   close the activity while its generation is still the CURRENT one. The check runs in the
     *   posted main-thread task, where finish() runs, so a BACK press armed in between still wins;
     *   the plain exitApp() path stays generation-independent.
     */
    @JavascriptInterface
    public void exitAppForBackGeneration(final int gen) {
        postExitApp(Integer.valueOf(gen));
    }

    /** round-167 (K75/K76): close the activity on the main thread, honouring an optional BACK gen. */
    private void postExitApp(final Integer expectedGen) {
        mainHandler.post(new Runnable() {
            public void run() {
                try {
                    Activity activity = activityRef.get();
                    if (expectedGen != null && activity instanceof MainActivity mainActivity
                            && mainActivity.currentBackGeneration() != expectedGen.intValue()) {
                        Log.i(TAG, "stale BACK exception exit ignored (gen=" + expectedGen + ")"); // mobsf-ignore: android_logging
                        return;
                    }
                    if (activity != null && !activity.isFinishing()) {
                        activity.finish();
                    } else {
                        Log.w(TAG, "exitApp: no valid Activity reference, cannot finish");
                    }
                } catch (Throwable e) {
                    Log.w(TAG, "exitApp failed", e);
                }
            }
        });
    }

    /**
     * v1.2.3 round-49 (review-4 P3-3): JS-side receipt that a BACK press on
     *   MainActivity was consumed by handleBackPress() (ANY branch, including
     *   its intentional no-op tail — the ack wrapper fires from a JS `finally`,
     *   see MainActivity.handleBackKeyPress). Sets MainActivity's
     *   backCloseHandled flag so the 250ms hung-renderer fallback does NOT
     *   finish() the activity. Mirrors StatsActivity.ackStatsBackHandled
     *   (round-44 E4 / round-46 CR#26).
     */
    @JavascriptInterface
    public void ackMainBackHandled() {
        Activity activity = activityRef.get();
        if (activity instanceof MainActivity) {
            // Legacy no-arg ack: treat as "current generation" for callers
            // that predate the generation token.
            ((MainActivity) activity).notifyBackHandled(
                    ((MainActivity) activity).currentBackGeneration());
        }
    }

    /**
     * v1.2.4 round-94 (P1-22): generation-tagged BACK ack. A JS ack crosses
     *   the Java↔JS boundary asynchronously and can arrive AFTER a newer
     *   BACK press already re-armed its fallback. Without the token, the
     *   stale ack set backCloseHandled=true and the NEW press's 250ms
     *   fallback skipped finish(), leaving the user unable to leave.
     */
    @JavascriptInterface
    public void ackMainBackHandledForGeneration(int gen) {
        Activity activity = activityRef.get();
        if (activity instanceof MainActivity mainActivity) {
            mainActivity.notifyBackHandled(gen);
        }
    }

    // ===================== ENGINE CONFIGURATION API =====================

    /**
     * Check if a file has a valid ELF header (starts with 0x7f ELF).
     */
    private boolean isElfFile(File file) {
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] header = new byte[4];
            int read = fis.read(header);
            if (read >= 4) {
                return header[0] == (byte) 0x7f && header[1] == 'E' && header[2] == 'L' && header[3] == 'F';
            }
        } catch (IOException e) {
            Log.w(TAG, "Error checking ELF header for " + file.getName(), e); // mobsf-ignore: android_logging
        }
        return false;
    }

    /**
     * Get current engine information including name, author, path, and config.
     */
    @JavascriptInterface
    public String getEngineInfo() {
        // v1.2.4 round-124 (M13): the pull must report the SAME actual engine
        //   configuration as the push (notifyEngineInfo) — otherwise reopening
        //   the panel shows the manual preference while the push showed what the
        //   engine really runs. getEngineSettings() and the settings export keep
        //   the manual preference.
        final String raw = _engineSettingsHelper.getEngineInfo();
        try {
            final int appliedThreads = _engineConfigHelper.getLastAppliedThreads();
            final int appliedHash = _engineConfigHelper.getLastAppliedHash();
            final org.json.JSONObject info = new org.json.JSONObject(raw);
            if (appliedThreads > 0) info.put("threads", appliedThreads);
            if (appliedHash > 0) info.put("hash", appliedHash);
            // v1.2.4 round-125: the pull must carry the SAME confirmation states as the push,
            //   or reopening the panel loses the "unconfirmed" marker.
            info.put("threadsState", _engineConfigHelper.getThreadsState());
            info.put("hashState", _engineConfigHelper.getHashState());
            return info.toString();
        } catch (Throwable e) {
            Log.w(TAG, "getEngineInfo: could not apply the last-applied values", e); // mobsf-ignore: android_logging
            return raw;
        }
    }

    // ===================== AUTO / MANUAL CONFIG =====================
    // v1.2.0 Phase 81: Config logic extracted to EngineConfigHelper.
    //                   StockfishNative retains @JavascriptInterface delegates.

    @JavascriptInterface
    public void setAutoConfig(boolean enabled) {
        _engineConfigHelper.setAutoConfig(enabled);
    }

    @JavascriptInterface
    public boolean isAutoConfig() {
        return autoConfigEnabled;
    }

    /**
     * P1 FIX: Check if the current engine supports a given UCI option name.
     * Uses the cached supportedOptionNames Set for O(1) lookup instead of
     * re-parsing the handshake option JSON on every call.
     *
     * v1.2.0 Phase 81: Retained on StockfishNative (not extracted) because it
     *   is called from many non-config paths (setChess960Mode, startEngine,
     *   onUciReady, etc.) and is a pure query on supportedOptionNames.
     *   EngineConfigHelper accesses it via the Callbacks.engineSupportsOption()
     *   bridge.
     */
    // v1.0.8 PHASE 30: synchronize the combined check-then-contains to prevent a race where
    //   the UCI handshake thread clears supportedOptionNames between isEmpty() and contains().
    private boolean engineSupportsOption(String optionName) {
        synchronized (supportedOptionNames) {
            if (supportedOptionNames.isEmpty()) {
                // v1.2.4 round-94 (P1-08 / I6): "capabilities unknown" is NOT
                //   "capabilities present". Answering true made every caller
                //   send setoption for options the engine may not have, each
                //   sendSetOptionAndWait variant blocking 3s for a readyok.
                //   Skip (and log) instead of assuming support.
                Log.w(TAG, "Option capabilities unknown — skipping '" + optionName + "'"); // mobsf-ignore: android_logging
                return false;
            }
            if (!supportedOptionNames.contains(optionName)) {
                Log.i(TAG, "Engine does not support option: " + optionName + " (skipping)"); // mobsf-ignore: android_logging
                return false;
            }
            return true;
        }
    }

    /**
     * Apply all current settings to the engine in the correct order.
     * v1.2.0 Phase 81: Delegates to EngineConfigHelper.applySettings().
     * Kept as package-private so EngineSettingsHelper.Callbacks.applySettings()
     * can call it via StockfishNative.this.applySettings().
     * v1.2.4 round-161 (N26): returns whether the AUTO configuration was actually
     * dispatched, so the import receipt can report the real outcome (N27).
     */
    boolean applySettings() {
        return _engineConfigHelper.applySettings();
    }

    @JavascriptInterface
    public int setEngineThreads(int threads) {
        return _engineConfigHelper == null ? -1 : _engineConfigHelper.setEngineThreads(threads);
    }

    @JavascriptInterface
    public int setEngineHash(int hashMB) {
        return _engineConfigHelper == null ? -1 : _engineConfigHelper.setEngineHash(hashMB);
    }

    @JavascriptInterface
    public int setEngineMoveOverhead(int ms) {
        return _engineConfigHelper == null ? -1 : _engineConfigHelper.setEngineMoveOverhead(ms);
    }

    @JavascriptInterface
    public int setEngineMultiPV(int multiPV) {
        return _engineConfigHelper == null ? -1 : _engineConfigHelper.setEngineMultiPV(multiPV);
    }

    @JavascriptInterface
    public void setEnginePonder(boolean enabled) {
        _engineConfigHelper.setEnginePonder(enabled);
    }

    // ===================== PONDER MANAGEMENT =====================

    /**
     * Start pondering (thinking on opponent's time) on the given position.
     *
     * v1.0.4 Rev31 UCI COMPLIANCE FIX: Per UCI spec and Stockfish documentation,
     * `go ponder` MUST include time parameters (wtime/btime/winc/binc) so that
     * when the GUI later sends `ponderhit`, the engine can switch to normal
     * time management using those parameters. Without time params, the engine
     * doesn't know how much time it has after ponderhit, leading to either:
     *   - Engine searches way too long after ponderhit (no time pressure)
     *   - Engine returns bestmove almost instantly after ponderhit (panic mode)
     * Both are incorrect behavior for timed games.
     *
     * The previous implementation sent only "go ponder" with no time params,
     * which broke timed-game ponder. Now we accept optional time params from
     * the JS layer and include them in the go ponder command.
     *
     * For untimed games, the JS layer passes all zeros, which produces a plain
     * "go ponder" (engine ignores zero time params effectively, but we still
     * send them for consistency).
     *
     * @param fenWithPonderMove FEN of the position AFTER the predicted opponent move
     * @param wtimeMs White's remaining clock (ms), 0 if untimed
     * @param btimeMs Black's remaining clock (ms), 0 if untimed
     * @param wincMs White's increment per move (ms), 0 if none
     * @param bincMs Black's increment per move (ms), 0 if none
     */
    @JavascriptInterface
    public void startPonder(final String fenWithPonderMove,
                             final long wtimeMs, final long btimeMs,
                             final long wincMs, final long bincMs) {
        if (!engineReady || !enginePonder) return;
        // v1.0.2 FIX (audit): use safeExecute to catch RejectedExecutionException
        final long enqSeq = _cmdSeq.incrementAndGet(); // v1.2.3 round-44 (A3/A4)
        safeExecute(new Runnable() { // tag: startPonder
            public void run() {
                // v1.2.3 round-44 (A3/A4): a direct engineStop()/stopPonder()
                //   raced ahead of this queued ponder — its "stop" reached an
                //   idle engine as a no-op. Don't start a ponder nobody stops.
                if (_lastStopSeq >= enqSeq) {
                    Log.d(TAG, "startPonder: stop raced ahead (seq=" + enqSeq + "), skipping ponder start"); // mobsf-ignore: android_logging
                    return;
                }
                // v1.2.4 round-163 (C3-2): publish the ponder flag and its setup generation
                //   in ONE ownership-lock section; a retiring reader validates against the
                //   same section and can no longer clear a freshly-started ponder.
                final long sessionAtStart = _engineSessionId;
                final long setupSeqAtStart;
                synchronized (_discardFlagLock) {
                    if (_isPondering) {
                        Log.w(TAG, "Already pondering, skipping startPonder");
                        return;
                    }
                    _isPondering = true;
                    _goSetupSeq++;
                    setupSeqAtStart = _goSetupSeq;
                }
                synchronized (stateLock) {
                    currentState = STATE_PONDER;
                }
                Log.i(TAG, "Starting ponder on position: " + fenWithPonderMove); // mobsf-ignore: android_logging
                if (!sendPositionFen(fenWithPonderMove)) {
                    rollbackFailedPositionSetup(sessionAtStart, setupSeqAtStart, true, false);
                    return;
                }
                // v1.2.4 round-100 (T-06): the SECOND stop-race re-check that every
                //   other go path already has (engineGoInternal :1274, engineGoTimed,
                //   engineHint, engineEval, engineEvalDeep, engineGoDepth). startPonder was
                //   the ONLY one missing it: if engineStop() landed between the entry check
                //   above and the go below, _goIssuedForCurrentState was already false, so
                //   engineStop() sent NO "stop" and armed no discard flag — and then we still
                //   issue `go ponder`. Nothing in the process can ever stop that ponder
                //   (engineStop sees STATE_NONE, stopPonder returns on !_isPondering,
                //   stopAndWaitForBestmove takes the idle fast path), while its info lines
                //   keep the heartbeat zombie detector alive. The engine would sit on an
                //   unowned ponder forever and the AI would never move again.
                if (stopArrivedDuringSetup(enqSeq, "startPonder")) {
                    _clearPonderingFlag();
                    synchronized (stateLock) { currentState = STATE_NONE; }
                    return;
                }
                // v1.2.4 round-120 (R120-03): the second check above still leaves a
                //   window between it and the dispatch. A stopPonder() completing in
                //   that window sees _goIssuedForCurrentState == false, so it sends no
                //   stop and arms no discard flag, and sendUciCommand() then captures
                //   the ALREADY incremented _stopRequestedSeq as its baseline — neither
                //   the pre-write check nor the post-write compensation sees it and
                //   `go ponder` is still issued. Re-check immediately before the send.
                if (stopArrivedDuringSetup(enqSeq, "startPonder")) {
                    _clearPonderingFlag();
                    synchronized (stateLock) { currentState = STATE_NONE; }
                    return;
                }
                long _wtime = Math.max(0, wtimeMs);
                long _btime = Math.max(0, btimeMs);
                long _winc = Math.max(0, wincMs);
                long _binc = Math.max(0, bincMs);
                // For untimed games (all zeros), send plain "go ponder" to avoid
                // any engine confusion about zero-time scenarios.
                final boolean _ponderWritten = (_wtime == 0 && _btime == 0 && _winc == 0 && _binc == 0)
                        ? sendUciCommand("go ponder", enqSeq)
                        : sendUciCommand("go ponder wtime " + _wtime + " btime " + _btime +
                                   " winc " + _winc + " binc " + _binc, enqSeq);
                // v1.2.4 round-154 (B36): the write failed (or a stop cancelled it at the boundary) —
                //   nothing ponders, so the compensation/replay below must not run and _isPondering
                //   must not claim a search that does not exist.
                if (!_ponderWritten) {
                    // round-167 (K72): the ponder flag and state belong to THIS task only while the
                    //   session and setup generation are still its own.
                    rollbackFailedPositionSetup(sessionAtStart, setupSeqAtStart, true, false);
                    return;
                }
                // v1.2.4 round-171 (#34): the stop-before-write case is already rejected by
                //   sendUciCommand()'s own boundary check (returns false -> _ponderWritten false
                //   -> rollback above), and a stop landing DURING the write is already handled by
                //   that same boundary (one pending discard + a post-write stop). This compensation
                //   block ran only when the boundary had already handled it and could register a
                //   SECOND discard for the same ponder bestmove; removed.
                // v1.2.3 round-44 (A3/A4): if ponderHit() raced ahead of this
                //   queued "go ponder" (its direct ponderhit reached an idle
                //   engine as a no-op), re-apply it here: the engine switches
                //   to normal timed search; local state mirrors ponderHit().
                if (_lastPonderHitSeq >= enqSeq) {
                    Log.d(TAG, "startPonder: ponderhit raced ahead (seq=" + enqSeq + ") — re-applying ponderhit"); // mobsf-ignore: android_logging
                    _clearPonderingFlag();
                    synchronized (stateLock) {
                        currentState = STATE_GO;
                    }
                    synchronized (_goStartAckLock) { _goJsRequestId = 0L; } // round-154 (B35): same as ponderHit()
                    sendUciCommand("ponderhit");
                }
            }
        }, "startPonder");
    }

    /**
     * Legacy single-arg startPonder — kept for backward compatibility with any
     * JS code that might still call it. Delegates to the timed version with
     * all-zero time params (untimed ponder).
     * @deprecated Use the 5-arg version with time params for timed games.
     */
    @JavascriptInterface
    public void startPonder(final String fenWithPonderMove) {
        startPonder(fenWithPonderMove, 0, 0, 0, 0);
    }

    @JavascriptInterface
    public void ponderHit() {
        // v1.2.3 round-46 (PR53 CR#17): snapshot the submission counter BEFORE
        //   the _isPondering guard. The snapshot exists so a queued startPonder
        //   detects a ponderhit that raced ahead of its "go ponder" — but in
        //   exactly that race _isPondering is still false, so the old order
        //   returned early and startPonder's compensation branch was
        //   unreachable (the ponderhit was silently dropped). _cmdSeq is
        //   monotonic, so a snapshot from a stale/duplicate call can never
        //   exceed a future startPonder's enqSeq — moving this up is safe.
        // v1.2.3 round-44 (A3/A4): a queued startPonder with seq <= this
        //   snapshot re-applies ponderhit after its "go ponder" (see _cmdSeq).
        _lastPonderHitSeq = _cmdSeq.get();
        boolean _wasPondering;
        synchronized (_discardFlagLock) {
            _wasPondering = _isPondering;
            if (_wasPondering) _isPondering = false;
        }
        if (!_wasPondering) return;
        Log.i(TAG, "ponderhit — opponent played expected move");
        // FIX: Set state to STATE_GO so that the resulting bestmove is processed
        // correctly as the AI's move response, not dropped. Previously STATE_NONE
        // caused the bestmove handler to skip execution, missing the ponder result.
        synchronized (stateLock) {
            currentState = STATE_GO;
        }
        // v1.2.4 round-154 (B35): a resumed ponder has no JS request id — say "unknown" instead
        //   of stamping the move with the PREVIOUS request and letting JS drop a live move.
        synchronized (_goStartAckLock) { _goJsRequestId = 0L; }
        sendUciCommand("ponderhit");
    }

    @JavascriptInterface
    public void stopPonder() {
        // v1.2.4 round-84 (R77 BUG-08/P2): snapshot the stop sequence BEFORE the
        //   _isPondering guard. A startPonder task can still sit in the executor
        //   queue (enqueued, not yet executed → _isPondering=false); with the
        //   old order this early return skipped the _lastStopSeq snapshot, so
        //   the queued startPonder never saw _lastStopSeq >= its enqueue seq
        //   and started a ponder nobody asked to stop — burning CPU and
        //   desynchronizing ponder state until the next player move.
        //   Recording the snapshot first makes the queued startPonder skip
        //   itself (see the _cmdSeq contract above compensateRacedStop); for
        //   an already-idle engine a compensating "stop" is a UCI no-op.
        // v1.2.4 round-124 (CR-6 / B23): the epoch snapshot, the decision and the
        //   "stop" write are one atomic step against the go writer (see engineStop).
        synchronized (_writerLock) {
        _lastStopSeq = _cmdSeq.get();
        // v1.2.4 round-163 (C3-2): check/clear under the ownership lock; the same lock still
        //   guards the discard-flag decision below (writerLock -> discardFlagLock order).
        boolean _wasPondering;
        synchronized (_discardFlagLock) {
            _wasPondering = _isPondering;
            if (_wasPondering) _isPondering = false;
        }
        if (!_wasPondering) return;
        Log.i(TAG, "Stopping ponder — opponent played unexpected move");
        // v1.2.4 round-117 (R117-19): mirror engineStop()'s round-95 C9 /
        //   round-103 T-10 decision. startPonder() sets _isPondering BEFORE its
        //   late stopArrivedDuringSetup() re-check and BEFORE "go ponder" is
        //   written, so a stopPonder() landing in that window used to arm
        //   _discardingPonderBestmove although the task then abandons itself: no
        //   bestmove ever consumes the flag, and the NEXT legitimate search's
        //   bestmove was silently discarded — the AI stalled until its safety
        //   timer. Only a ponder whose "go ponder" was actually written may arm
        //   it. The flag is never CLEARED here: it may still belong to an older
        //   search whose late bestmove is in flight. _stopRequestedSeq is
        //   deliberately NOT bumped — that counter makes sendUciCommand() arm the
        //   flag for a LATER go, while this path abandons queued go tasks instead
        //   (see _lastStopSeq / compensateRacedStop).
        //   v1.2.1 round-10 (review-D P2): decided under _discardFlagLock — see
        //   stopAndWaitForBestmove for the rationale.
        boolean _armDiscard;
        synchronized (_discardFlagLock) {
            // v1.2.4 round-118 (R118-02): bumping _stopRequestedSeq makes the
            //   write-side check in sendUciCommand() (which compares it against
            //   _stopSeqAtDispatch) arm the discard flag and re-issue "stop" when a
            //   stopPonder() lands while "go ponder" is being WRITTEN — the window
            //   between stopArrivedDuringSetup() and the commit-marker publication,
            //   where _goIssuedForCurrentState is still false. A stop that arrives
            //   BEFORE the go is dispatched is harmless: the queued task abandons
            //   itself via _lastStopSeq, and any later go captures the new value as
            //   its own baseline.
            _stopRequestedSeq++;
            _armDiscard = _goIssuedForCurrentState && _goClaimSeq < _goDispatchSeq;
            if (_armDiscard) {
                _pendingBestmoveDiscards++; // Discard the ponder's bestmove when it arrives
                // v1.2.4 round-171 (#36): account the dispatch so a later stop path cannot arm
                //   a second discard for the same ponder bestmove.
                _goClaimSeq = _goDispatchSeq;
            }
        }
        synchronized (stateLock) {
            currentState = STATE_NONE;
        }
        if (_armDiscard) {
            // v1.2.4 round-115 (P2-14): drop the MultiPV rows the stopped ponder
            //   accumulated. handleBestMove() clears them only on the consumed
            //   path, so a ponder that is stopped (its bestmove discarded) used to
            //   leave rows behind — a later search with a smaller MultiPV then
            //   published stale lines through buildMultiPVJson(). An uncommitted
            //   ponder has no rows of its own, so whatever is still there may
            //   belong to an in-flight earlier search and must stay.
            _multiPVData.clear();
            // v1.2.4 round-124 (CR-6): raw write — this thread already holds
            //   _writerLock (see engineStop for the lock order).
            clearPendingMultiPvJs();
            writeUciLineLocked("stop");
        }
        } // end synchronized (_writerLock)
    }

    /**
     * v1.0.4 Rev35: Force-stop any in-flight engine search immediately.
     * Used by the JS layer when:
     *   - The game clock expires (timed-game flag-fall) — the engine must stop
     *     NOW, not when its internal wtime estimate says to. Without this, the
     *     engine continues searching after the clock hits 0, appearing
     *     "unresponsive" and wasting battery.
     *   - The user resigns / starts a new game / enters review mode mid-search.
     *
     * This is a "hard stop": sends "stop" and marks the bestmove as discarded
     * so it doesn't get processed as a real move. The engine's bestmove
     * response (when it arrives) is silently consumed and dropped.
     *
     * Unlike stopPonder() (which only handles ponder state), this method works
     * for ANY engine state (STATE_GO, STATE_HINT, STATE_EVAL, STATE_PONDER).
     */
    @JavascriptInterface
    public void engineStop() {
        Log.i(TAG, "engineStop — forcing engine to stop immediately");
        // v1.2.3 round-44 (A3/A4): snapshot the submission counter BEFORE the
        //   direct "stop" below — every go-task enqueued up to this point
        //   re-issues stop before its go (see compensateRacedStop).
        // v1.2.4 round-124 (CR-6 / B23): the stop epoch, the "is a go outstanding?"
        //   decision and the compensating "stop" write are ONE atomic step against the
        //   go writer. A go task used to take its stop baseline when its write started,
        //   so a stop that had already bumped the epoch but decided not to write "stop"
        //   (no go outstanding yet) was invisible to it — the go was then issued with
        //   nobody able to stop it. Holding _writerLock across the decision makes the
        //   two mutually exclusive: either the go is written first (this stop then sees
        //   _goIssuedForCurrentState and writes "stop") or this stop lands first (the
        //   go's in-boundary check cancels it).
        final int stateBefore;
        synchronized (_writerLock) {
        _lastStopSeq = _cmdSeq.get();
        // v1.2.4 round-115 (P2-11): any stop invalidates a concurrent batch-begin
        //   option application. The begin task re-checks this epoch before it
        //   publishes _evalOptionsApplied, so a stop landing inside its apply
        //   window can no longer leave the flag true over gameplay options.
        synchronized (_evalOptionLock) {
            _evalOptionEpoch.incrementAndGet();
        }
        // v1.0.4 Rev36 FIX: Only set _discardingPonderBestmove when the engine
        // is actually in an active state (GO/HINT/EVAL/PONDER). If the engine
        // is idle (STATE_NONE), setting this flag would cause the NEXT game's
        // first bestmove to be silently discarded — manifesting as a 15s
        // safety-timer delay on the AI's first move of the new game.
        synchronized (stateLock) {
            stateBefore = currentState;
            currentState = STATE_NONE;
        }
        // v1.2.4 round-95 (C9 / CodeRabbit Major): stateBefore != NONE is
        //   NOT sufficient. A go-task sets STATE_EVAL during setup BEFORE the
        //   "go" is sent; stopping in that window produces no bestmove, so an
        //   armed discard flag would silently swallow the NEXT search's
        //   result. Only an actually submitted search may arm it. We do NOT
        //   clear the flag here — it may legitimately belong to an older
        //   search whose late bestmove is still in flight.
        // v1.2.4 round-103 (T-10): "was a go outstanding?" and "arm the discard flag"
        //   must be ONE decision. The reader clears _goIssuedForCurrentState in the
        //   same _discardFlagLock block where it decides to consume a bestmove, so
        //   reading it outside the lock let a stop observe a stale true.
        boolean _armDiscard;
        synchronized (_discardFlagLock) {
          _stopRequestedSeq++;
          _isPondering = false;
          // v1.2.4 round-171 (#36): the unclaimed ledger replaces the state/goIssued guess —
          //   an unclaimed dispatched search owes a bestmove even when a concurrent wait already
          //   cleared _goIssuedForCurrentState or a hard stop already set STATE_NONE.
          _armDiscard = _goClaimSeq < _goDispatchSeq;
          if (_armDiscard) {
            _pendingBestmoveDiscards++;
            _goClaimSeq = _goDispatchSeq;
          }
        }
        if (_armDiscard) {
            try {
                // v1.2.4 round-124 (CR-6): the raw write — this thread already holds
                //   _writerLock and sendUciCommand() would take the instance monitor
                //   in the opposite order.
                clearPendingMultiPvJs();
                writeUciLineLocked("stop");
            } catch (Exception e) {
                Log.w(TAG, "engineStop: stop write failed", e);
            }
            // v1.2.3 round-44 (A5): drop MultiPV rows accumulated by the stopped
            //   search so the next search never displays stale lines.
            _multiPVData.clear();
        }
        } // end synchronized (_writerLock) — the eval-option restore below must not hold it
        // v1.2.1: 若被打断的是 STATE_EVAL，需要主动恢复 gameplay 选项 ——
        //   applyEvalModeOptions() 设置的 Contempt=0/MultiPV=1/UCI_AnalyseMode=true
        //   否则会泄漏到下一次 gameplay 搜索（handleBestMove 的 STATE_EVAL 分支
        //   才会调用 restoreGameplayOptions()，但 discard 路径不会进入该分支）。
        // v1.2.4 round-104 (T-08): this restore used to sit INSIDE `if (_armDiscard)`,
        //   which left a hole. Interleaving: engineStop() reads STATE_EVAL and sets
        //   STATE_NONE -> the reader consumes the bestmove and clears
        //   _goIssuedForCurrentState -> handleBestMove() now reads STATE_NONE, skips the
        //   STATE_EVAL branch (no restore) -> engineStop() reads the already-cleared flag,
        //   _armDiscard is false (no restore). BOTH paths missed, so UCI_AnalyseMode=true
        //   and the eval-mode MultiPV leaked into the next gameplay search — and
        //   restoreGameplayOptions() is the ONLY place that sets UCI_AnalyseMode=false.
        //   The restore is now driven by stateBefore, captured in the SAME stateLock
        //   block as the state transition, so consume + transition + restore hang off
        //   one decision and no longer depend on _goIssuedForCurrentState alone.
        //   restoreGameplayOptions() only sends three fixed setoption commands, so a
        //   double restore in the narrow window where handleBestMove() also restores
        //   is idempotent and harmless.
        // v1.2.4 round-86 (P0-13): mirror handleBestMove()'s guard — an analyze-all
        //   batch deliberately holds Contempt=0 / MultiPV=1 / UCI_AnalyseMode=true for
        //   objective analysis. engineStop() is exactly how a user aborts a batch
        //   (ui.js _prioritizeReviewStep -> _engineStopHard), and without this guard the
        //   remaining batch steps silently inherited the gameplay options -- the very
        //   distortion the batch design exists to prevent. Batch skip behaviour is
        //   therefore UNCHANGED.
        synchronized (_evalOptionLock) {
            // v1.2.4 round-105 (T-02): check and restore are now ONE atomic decision
            //   against the batch begin task -- see _evalOptionLock.
            if (stateBefore == STATE_EVAL && !_evalDeepBatchActive) {
                try { restoreGameplayOptions(); }
                catch (Exception t) { Log.w(TAG, "engineStop: restoreGameplayOptions failed", t); }
            }
        }
    }

    /**
     * v1.0.4 Rev35: Send a raw UCI command to the engine. Use sparingly —
     * prefer the typed methods (engineGo, engineEval, etc.) when available.
     * Currently used by the JS layer's resign/game-over path as a fallback
     * when engineStop() isn't sufficient.
     */
    @JavascriptInterface
    public void sendToEngine(final String command) {
        if (command == null || command.isEmpty()) return;
        if (!_jsBridgeGateway.isUciCommandAllowed(command)) {
            // v1.2.3 round-41: sanitize CR/LF before logging — consistent with
            //   JsBridgeGateway's round-19 sanitization. An embedded newline in
            //   a rejected command would otherwise reach logcat and allow
            //   forged log lines.
            Log.w(TAG, "sendToEngine: blocked non-whitelisted command: "
                    + command.trim().replace("\r", "\\r").replace("\n", "\\n")); // mobsf-ignore: android_logging
            return;
        }
        safeExecute(new Runnable() {
            public void run() {
                if (!engineReady) return;
                try {
                    sendUciCommand(command);
                } catch (Throwable e) { // round-47: 有意兜底 —— 执行器任务 run() 的最外层捕获，防止 UCI 命令任务线程因 Error 死亡
                    Log.w(TAG, "sendToEngine failed: " + command, e); // mobsf-ignore: android_logging
                }
            }
        }, "sendToEngine");
    }

    @JavascriptInterface
    public String getLastPonderMove() {
        // One-shot read: clear after returning to prevent stale data from leaking
        // through on subsequent calls. The JS side should consume this value
        // immediately and store it in its own variable.
        String move = _lastPonderMove;
        _lastPonderMove = null;
        return move;
    }

    @JavascriptInterface
    public boolean isPondering() {
        return _isPondering;
    }

    // ===================== NOTIFICATION UPDATE =====================

    /**
     * Update the foreground service notification with engine status info.
     * v1.0.1: The notification now shows ONLY ready/analyzing/error states
     * (no depth/speed). Detailed depth/nps/score data is still shown in the
     * in-app eval bar; the notification is intentionally minimal to avoid
     * distracting the user. Keeping the notification actively updated (even
     * with a static "ready" string) still prevents the OS from killing the
     * service on aggressive memory managers like Xiaomi HyperOS 3.
     *
     * @param info Status string to display in the notification
     */
    @JavascriptInterface
    public boolean updateEngineNotification(String info) {
        if (info == null || info.isEmpty()) return false;
        try {
            // v1.2.4 round-122 (R122-08): 返回是否真的投递成功，JS 侧据此决定是否提交去重缓存
            return EngineService.updateNotification(context, info);
        } catch (Exception e) {
            Log.w(TAG, "updateEngineNotification failed", e);
            return false;
        }
    }

    /**
     * Save language preference to SharedPreferences so that the foreground
     * service notification can display text in the correct language.
     */
    @JavascriptInterface
    public void saveLangPref(String lang) {
        if (lang == null) return;
        try {
            // v1.0.2 FIX: Use the SAME SharedPreferences file as isEnglishMode() reads from.
            // Previously this used "Regalia_prefs" while isEnglishMode() reads from "RegaliaEngine"
            // (PREFS_NAME) — a mismatch that caused the language preference to be lost,
            // manifesting as "正在应用引擎配置..." appearing in Chinese even when the user
            // had previously switched to English mode.
            SharedPreferences.Editor editor = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit();
            editor.putString("lang", lang);
            editor.apply();
        } catch (Throwable e) {
            Log.w(TAG, "saveLangPref failed", e);
        }
    }

    // ===================== PERSISTENT CACHE (HyperOS 3 FIX) =====================
    // v1.0.4 Round-5 Rev16: WebView localStorage on Xiaomi HyperOS 3 is aggressively
    // cleared by the system memory manager / cache cleaner — sometimes within minutes
    // of the app going to background, sometimes on the next launch. This loses the
    // engine eval cache (Regalia_reviewEvalCache), the language preference
    // (Regalia_lang), and the recovery state (Regalia_recovery).
    //
    // Fix: provide a Java-side persistent key-value store backed by SharedPreferences
    // (MODE_PRIVATE). SharedPreferences files live in /data/data/com.Regalia/files/...
    // and are NEVER cleared by HyperOS cache management. The JS layer dual-writes to
    // both localStorage (fast in-memory reads) and these SharedPreferences-backed
    // methods (persistence). On cache miss in localStorage, the JS layer falls back
    // to persistentGet() and rehydrates localStorage.
    //
    // All values are stored as String. JSON encoding/decoding is the caller's
    // responsibility (JS side). The keys are prefixed with "kv_" in SharedPreferences
    // to avoid collision with engine settings keys ("lang", "engineThreads", etc.).
    private static final String KV_PREFIX = "kv_";
    // v1.2.4 round-179 (B-12 / M-34): bounds for the JS-reachable KV store.
    //   The eval cache is the largest legitimate value (~800KB JSON at the
    //   2000-entry LRU cap), so the value cap is 2M chars — comfortably above
    //   it — while a hostile or buggy caller can no longer grow the
    //   SharedPreferences XML without limit. Existing keys can still be
    //   updated when the key count is at the cap; only NEW keys are refused.
    private static final int MAX_PERSISTENT_KEYS = 200;
    private static final int MAX_PERSISTENT_KEY_LENGTH = 128;
    private static final int MAX_PERSISTENT_VALUE_CHARS = 2 * 1024 * 1024;

    private boolean persistentKeyRejected(String key, String value) {
        if (key.length() > MAX_PERSISTENT_KEY_LENGTH) return true;
        if (value != null && value.length() > MAX_PERSISTENT_VALUE_CHARS) return true;
        if (value != null && !prefs.contains(KV_PREFIX + key)
                && prefs.getAll().size() >= MAX_PERSISTENT_KEYS) return true;
        return false;
    }

    @JavascriptInterface
    public String persistentGet(String key) {
        if (key == null) return null;
        try {
            // Return null if the key doesn't exist (SharedPreferences.getString returns
            // the default value, which we set to null). JS side treats null as "no
            // cached value" and falls back to computing the value fresh.
            return prefs.getString(KV_PREFIX + key, null);
        } catch (Throwable e) {
            Log.w(TAG, "persistentGet failed for key=" + key, e); // mobsf-ignore: android_logging
            return null;
        }
    }

    @JavascriptInterface
    public void persistentSet(String key, String value) {
        if (key == null) return;
        // v1.2.4 round-179 (B-12 / M-34): key-count / key-length / value-size gate.
        if (persistentKeyRejected(key, value)) {
            Log.w(TAG, "persistentSet rejected oversized key or value"); // mobsf-ignore: android_logging
            return;
        }
        try {
            SharedPreferences.Editor editor = prefs.edit();
            if (value == null) {
                editor.remove(KV_PREFIX + key);
            } else {
                editor.putString(KV_PREFIX + key, value);
            }
            editor.apply();
        } catch (Throwable e) {
            Log.w(TAG, "persistentSet failed for key=" + key, e); // mobsf-ignore: android_logging
        }
    }

    @JavascriptInterface
    public void persistentRemove(String key) {
        if (key == null) return;
        try {
            prefs.edit().remove(KV_PREFIX + key).apply();
        } catch (Throwable e) {
            Log.w(TAG, "persistentRemove failed for key=" + key, e); // mobsf-ignore: android_logging
        }
    }

    // v1.0.4 Round-5 Rev20: Synchronous variants — use commit() instead of apply()
    // to guarantee the write hits disk before returning. This is CRITICAL for
    // HyperOS 3 compatibility: HyperOS 3 can SIGKILL the app within milliseconds
    // of it going to background, and apply()'s in-memory write queue is lost.
    // commit() blocks until fsync completes — slightly slower but durable.
    //
    // Use these for any data the user would notice losing (eval cache, current
    // PGN). Use the async persistentSet() for non-critical writes (e.g., UI
    // preferences that can be recomputed).
    @JavascriptInterface
    public boolean persistentSetSync(String key, String value) {
        if (key == null) return false;
        // v1.2.4 round-179 (B-12 / M-34): same bounds as persistentSet.
        if (persistentKeyRejected(key, value)) {
            Log.w(TAG, "persistentSetSync rejected oversized key or value"); // mobsf-ignore: android_logging
            return false;
        }
        try {
            SharedPreferences.Editor editor = prefs.edit();
            if (value == null) {
                editor.remove(KV_PREFIX + key);
            } else {
                editor.putString(KV_PREFIX + key, value);
            }
            return editor.commit();
        } catch (Throwable e) {
            Log.w(TAG, "persistentSetSync failed for key=" + key, e); // mobsf-ignore: android_logging
            return false;
        }
    }

    /**
     * Flush any pending apply() writes to disk synchronously.
     * Call from onPause/onStop/onUserLeaveHint to ensure all queued writes
     * hit disk before the OS can kill the app.
     *
     * v1.2.4 round-84 (R77 ROB-11): returns the underlying commit() result so
     *   the JS layer can distinguish a flushed write queue from a failed one
     *   (previously the boolean was silently discarded, making every flush
     *   "look" successful even when SharedPreferences reported failure).
     */
    @JavascriptInterface
    public boolean persistentFlush() {
        try {
            // An empty commit() forces SharedPreferences to flush its in-memory
            // write queue (any pending apply() calls) to disk before returning.
            return prefs.edit().commit();
        } catch (Throwable e) {
            Log.w(TAG, "persistentFlush failed", e);
            return false;
        }
    }

    // v1.0.4 Round-5 Rev20: Dedicated eval cache file storage.
    // SharedPreferences is optimized for small primitive values; storing a
    // 1-12 MB JSON blob in it slows down app startup (loads ALL keys into
    // memory at construction) and burns memory. We use a dedicated file
    // /data/data/com.Regalia/files/eval_cache.json instead, with atomic
    // write (tmp + rename) for crash safety.
    private static final String EVAL_CACHE_FILE = "eval_cache.json";

    // v1.2.3 round-79 (ROB-03): eval 缓存读写上限。名义规模 ~100KB-12MB（JSON
    //   以 ASCII 为主）；16M chars / 16MB 分别覆盖读取与写入的正常上界并
    //   阻止无界读入（旧实现对文件长度零检查，被指向超大文件时直接 OOM）。
    private static final int MAX_EVAL_CACHE_READ_CHARS = 16 * 1024 * 1024;
    private static final long MAX_EVAL_CACHE_WRITE_BYTES = 16L * 1024 * 1024;

    /**
     * Synchronously read the eval cache file. Returns the raw JSON string,
     * or null if the file doesn't exist / can't be read.
     * Called at JS module construction — must be fast. Reads ~100KB-12MB.
     *
     * v1.2.3 round-79 (ROB-03): 读取上限 —— 循环内追加前检查（
     *   sw.getBuffer().length()；java.io.StringWriter 没有 size() 方法，
     *   round-78 曾误用该不存在的方法，属编译阻断级错误，CodeRabbit PR#60
     *   已指出）。超限 Log.w 并返回 null（与"无法读取"同语义：调用方重建
     *   缓存，不会加载被拒内容）。
     */
    @JavascriptInterface
    public String loadEvalCacheSync() {
        try {
            File file = new File(context.getFilesDir(), EVAL_CACHE_FILE);
            if (!file.exists() || !file.isFile()) return null;
            if (file.length() > MAX_EVAL_CACHE_WRITE_BYTES) {
                Log.w(TAG, "loadEvalCacheSync refused: file exceeds per-file cap (" + file.length() + " bytes)"); // mobsf-ignore: android_logging
                return null;
            } // mobsf-ignore: android_logging
            try (java.io.FileInputStream fis = new java.io.FileInputStream(file);
                 java.io.InputStreamReader reader = new java.io.InputStreamReader(fis, "UTF-8");
                 java.io.StringWriter sw = new java.io.StringWriter()) {
                char[] buf = new char[16384];
                int n;
                while ((n = reader.read(buf)) > 0) {
                    if (sw.getBuffer().length() + n > MAX_EVAL_CACHE_READ_CHARS) {
                        Log.w(TAG, "loadEvalCacheSync refused: content exceeds read cap"); // mobsf-ignore: android_logging
                        return null;
                    } // mobsf-ignore: android_logging
                    sw.write(buf, 0, n);
                }
                return sw.toString();
            }
        } catch (Throwable e) {
            Log.w(TAG, "loadEvalCacheSync failed", e);
            return null;
        }
    }

    /**
     * Synchronously replace the eval cache through the shared atomic writer.
     * Returns true only after the complete write, fsync and rename succeed —
     * v1.2.4 round-84 (R77 ROB-03/RED-01⑦): now literally true. AtomicFileStore
     *   fsyncs the file data before the rename AND fsyncs the parent directory
     *   after it (best-effort), so the durability this comment always promised
     *   ("complete write, fsync and rename succeed") actually holds instead of
     *   contradicting the implementation.
     *   v1.2.4 round-134: true means the file DATA is synced and the replace completed; it does
     *   NOT guarantee the parent directory entry survives a crash (that fsync stays best-effort).
     *
     * v1.2.3 round-79 (ROB-03): 写入上限 —— 写前检查 UTF-8 字节数，超限拒绝
     *   （旧正式缓存保持原样）。JS 侧 2000-entry 上限之外的纵深防御。
     */
    @JavascriptInterface
    public boolean saveEvalCacheSync(String json) {
        if (json == null) return false;
        try {
            // v1.2.4 round-112 (O-02): the cap check itself used to CREATE the
            //   peak it was meant to prevent — getBytes() materialises a full
            //   UTF-8 copy of the payload (up to 3 bytes per char) before the
            //   comparison runs, so an oversized payload was allocated in
            //   full just to be rejected. The cheap check comes FIRST: the
            //   UTF-8 byte count is always >= the UTF-16 code-unit count
            //   (1 char = 1-3 bytes; a surrogate pair = 2 chars = 4 bytes),
            //   so a length above the cap implies a byte count above the cap
            //   and the refusal is conservative. The exact byte check stays
            //   below it, so the ACCEPT/REJECT boundary and the atomic
            //   publish are unchanged — only the wasted allocation is gone.
            if (json.length() > MAX_EVAL_CACHE_WRITE_BYTES) {
                Log.w(TAG, "saveEvalCacheSync refused: payload exceeds per-file cap (" + json.length() + " chars)"); // mobsf-ignore: android_logging
                return false;
            } // mobsf-ignore: android_logging
            // v1.2.4 round-116 (P2-32): the exact byte cap is now enforced by the
            //   streaming writer itself, so the payload is no longer materialised
            //   as a full UTF-8 byte[] just to be measured. The cheap char-count
            //   pre-check above stays as the fast refusal path; the ACCEPT/REJECT
            //   boundary is unchanged.
            AtomicFileStore.writeUtf8(
                new File(context.getFilesDir(), EVAL_CACHE_FILE), json,
                    MAX_EVAL_CACHE_WRITE_BYTES);
            return true;
        } catch (Throwable e) {
            Log.w(TAG, "saveEvalCacheSync failed", e);
            return false;
        }
    }

    // ===================== PGN CACHE MANAGER (v1.0.4 Round-5 Rev18) =====================
    // The user can save the current PGN to a named cache entry and later re-import it
    // from the 📚 button in the review toolbar. Each entry is a separate file in
    // /data/data/com.Regalia/files/pgn_cache/<name>.pgn — the directory is app-private
    // and is NEVER cleared by HyperOS 3 cache management (same as SharedPreferences).
    //
    // The list returned by listPGNCaches() is a JSON array of {name, size, mtime} objects.
    // getPGNCache(name) returns the raw PGN text. deletePGNCache(name) removes one entry.
    // deletePGNCaches([names]) removes multiple entries atomically (best-effort).

    private static final String PGN_CACHE_DIR = "pgn_cache";

    // v1.2.3 round-13 (P3): removed dead _pgnCacheDir() and _sanitizeCacheName()
    //   private wrappers. Both were leftover scaffolding from the v1.2.0 Phase
    //   73 extraction — all PGN cache @JavascriptInterface methods below
    //   delegate directly to _pgnCacheManager and never called these wrappers.
    //   R8 confirmed they were stripped as unused (proguard usage.txt).

    // v1.2.0 Phase 73: PGN cache methods delegate to PgnCacheManager.
    // The @JavascriptInterface signatures are preserved for JS compatibility.

    @JavascriptInterface
    public String listPGNCaches() {
        return _pgnCacheManager.listCaches();
    }

    @JavascriptInterface
    public boolean savePGNCache(String name, String pgn) {
        return _pgnCacheManager.save(name, pgn);
    }

    @JavascriptInterface
    public String getPGNCache(String name) {
        return _pgnCacheManager.get(name);
    }

    @JavascriptInterface
    public boolean deletePGNCache(String name) {
        return _pgnCacheManager.delete(name);
    }

    @JavascriptInterface
    public int deletePGNCaches(String namesJson) {
        return _pgnCacheManager.deleteBatch(namesJson);
    }

    @JavascriptInterface
    public String renamePGNCache(String oldName, String newName) {
        // v1.2.4 round-84 (R77 BUG-10/FUNC-04): structured status —
        //   "OK" | "PARTIAL" (renamed but tags lost) | "FAILED". The old
        //   boolean collapsed PARTIAL into the same false as a total failure,
        //   so JS could only show "rename failed" while the NEW name was
        //   already on disk. The JS side (_pgnCacheRename in ui.js) matches
        //   on the exact strings; treat anything else as failure.
        return _pgnCacheManager.renameWithStatus(oldName, newName);
    }

    @JavascriptInterface
    public boolean setPGNCacheTags(String name, String tagsJson) {
        return _pgnCacheManager.setTags(name, tagsJson);
    }

    @JavascriptInterface
    public String getPGNCacheTags(String name) {
        return _pgnCacheManager.getTags(name);
    }

    // ===================== MULTIPV / WDL / SKILL =====================

    @JavascriptInterface
    public String getMultiPVResult() {
        return _lastMultiPVJson;
    }

    @JavascriptInterface
    public void setEngineShowWDL(boolean enabled) {
        _engineConfigHelper.setEngineShowWDL(enabled);
    }

    /**
     * v18.5.0: Alias for setEngineShowWDL — no JS caller, kept for v18.5.0 compat.
     */
    @JavascriptInterface
    public void setShowWDL(boolean enabled) {
        _engineConfigHelper.setShowWDL(enabled);
    }

    @JavascriptInterface
    public int setEngineSkillLevel(int level) {
        return _engineConfigHelper == null ? -1 : _engineConfigHelper.setEngineSkillLevel(level);
    }

    // v1.0.6 NEW: JS-side getter for the current Skill Level value.
    // Used by _aiOpponentNameWithLevel() to render "SL<N>" in the AI opponent
    // bar and in PGN [White]/[Black] tags when the AI is in SL mode.
    @JavascriptInterface
    public int getEngineSkillLevel() {
        return _engineConfigHelper.getEngineSkillLevel();
    }

    @JavascriptInterface
    public int setEngineLimitElo(boolean enabled, int elo) {
        return _engineConfigHelper == null ? -1 : _engineConfigHelper.setEngineLimitElo(enabled, elo);
    }

    /**
     * v18.5.0: Convenience alias — no JS caller, kept for v18.5.0 compat.
     */
    @JavascriptInterface
    public void setLimitStrength(boolean enabled, int elo) {
        _engineConfigHelper.setLimitStrength(enabled, elo);
    }

    /**
     * v18.5.0: Set the engine ELO independently (only effective when UCI_LimitStrength is true).
     */
    @JavascriptInterface
    public void setElo(int elo) {
        _engineConfigHelper.setElo(elo);
    }

    // ===================== SETTINGS QUERY / EXPORT / IMPORT =====================
    // v1.2.0 Phase 73+: Delegated to EngineSettingsHelper

    @JavascriptInterface
    public String getEngineSettings() {
        return _engineSettingsHelper.getEngineSettings();
    }

    @JavascriptInterface
    public String exportSettings() {
        return _engineSettingsHelper.exportSettings();
    }

    /** v18.5.0: Alias for exportSettings — matches the JS API contract. */
    @JavascriptInterface
    public String exportEngineSettings() {
        return _engineSettingsHelper.exportSettings();
    }

    @JavascriptInterface
    public void importSettings(String txtContent) {
        _engineSettingsHelper.importSettings(txtContent);
    }

    /** v18.5.0: Alias for importSettings — matches the JS API contract. */
    @JavascriptInterface
    public void importEngineSettings(String txtContent) {
        _engineSettingsHelper.importSettings(txtContent);
    }

    // ===================== HAPTIC FEEDBACK =====================

    @JavascriptInterface
    public int getApiLevel() {
        return Build.VERSION.SDK_INT;
    }

    @JavascriptInterface
    public boolean hasVibrator() {
        return _permissionHelper.hasVibrator();
    }

    @JavascriptInterface
    public boolean isHapticEnabled() {
        // v1.2.3 (God Class round-17): delegate to HapticManager — JS API unchanged.
        return _hapticManager.isHapticEnabled();
    }

    @JavascriptInterface
    public void performHaptic(String type) {
        // v1.2.3 (God Class round-17): delegate to HapticManager — JS API unchanged.
        _hapticManager.performHaptic(type);
    }


    @JavascriptInterface
    public void setHapticEnabled(boolean enabled) {
        saveBoolSetting("hapticFeedbackEnabled", enabled);
        Log.i(TAG, "Haptic feedback preference set to: " + enabled); // mobsf-ignore: android_logging
    }



    // ===================== ASSET LOADING =====================
    // v1.2.0 Phase 73+: Delegated to FileIoHelper

    @JavascriptInterface
    public String loadAssetAsBase64(String assetPath) {
        return _fileIoHelper.loadAssetAsBase64(assetPath);
    }

    // ===================== EXTERNAL URL LAUNCHER =====================

    /**
     * v1.0.4 Round-5 Rev27: Open an external http(s) URL in the system default browser.
     *
     * Called from JavaScript when the user taps any hyperlink (About page GitHub
     * link, AGPL/GPL license links, etc.). The URL is strictly validated to be
     * http/https — any other scheme is silently rejected (defense against
     * intent-scheme injection attacks).
     *
     * The Intent is started with FLAG_ACTIVITY_NEW_TASK because the caller is
     * the Application context (StockfishNative holds the app context, not an
     * Activity context). Without this flag, startActivity() would throw
     * "Calling startActivity() from outside of an Activity context requires
     * the FLAG_ACTIVITY_NEW_TASK flag".
     *
     * @param url The http(s) URL to open.
     */
    @JavascriptInterface
    public void openUrlInBrowser(String url) {
        if (url == null) return;
        String trimmed = url.trim();
        // v1.2.1 round-10 (review-E P2): Use case-insensitive scheme check.
        //   Uri.parse + equalsIgnoreCase accepts "HTTP://...", "Https://..."
        //   which are valid per RFC 3986 §3.1 (scheme is case-insensitive).
        //   The previous case-sensitive startsWith() rejected these URLs.
        if (!isHttpUrl(trimmed)) {
            Log.w(TAG, "openUrlInBrowser rejected non-http(s) URL: " + trimmed); // mobsf-ignore: android_logging
            return;
        } // mobsf-ignore: android_logging
        try {
            Uri uri = Uri.parse(trimmed);
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            // Only allow browsers to handle this intent (no implicit app-component
            // hijacking). Note: chooser is intentionally NOT used — we want the
            // system default browser, and a chooser would add an extra tap.
            // v1.2.4 round-179 (B-08 / M-24): the previous wording implied a
            //   browser-only package filter that the code never applied. The
            //   intent now carries CATEGORY_BROWSABLE (the standard browser
            //   contract) and the comment states what the platform actually
            //   guarantees: an implicit ACTION_VIEW restricted to browsable
            //   handlers — not a hard package allow-list.
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            context.startActivity(intent);
            Log.i(TAG, "Opened external URL in browser: " + trimmed); // mobsf-ignore: android_logging
        } catch (Throwable e) {
            Log.e(TAG, "openUrlInBrowser failed for: " + trimmed, e); // mobsf-ignore: android_logging
        } // mobsf-ignore: android_logging
    }

    // v1.2.1 round-10 (review-E P2): case-insensitive http(s) scheme check.
    //   Used by StockfishNative.openUrlInBrowser; mirrored in StatsActivity
    //   and ChessWebViewClient via the same Uri.parse + equalsIgnoreCase idiom.
    private static boolean isHttpUrl(String url) {
        // v1.2.3 round-44 (A13): regionMatches prefix check instead of Uri.parse
        //   scheme extraction — no Uri allocation per call, and exotic forms
        //   like "http:example" (no "//", which Uri.parse resolves to a scheme)
        //   are now rejected. Case-insensitive; null-safe (regionMatches
        //   returns false for short/empty strings).
        if (url == null) return false;
        return url.regionMatches(true, 0, "http://", 0, 7)
                || url.regionMatches(true, 0, "https://", 0, 8);
    }

    // ===================== ENGINE BINARY EXTRACTION HELPERS =====================

    /**
     * v1.2.3 round-56 (SEC-01①): SHA-256 integrity check of an extracted engine
     * binary against {@link #EXPECTED_ENGINE_SHA256}. minSdk 23 has no
     * HexFormat, so the digest is hex-encoded manually; comparison goes through
     * MessageDigest.isEqual (constant-time) on the ASCII hex bytes.
     *
     * @return true iff the file's SHA-256 matches the pinned hash
     */
    private boolean verifyEngineSha256(File file) {
        java.security.MessageDigest md;
        try {
            md = java.security.MessageDigest.getInstance("SHA-256");
        } catch (java.security.NoSuchAlgorithmException e) {
            // SHA-256 is guaranteed on every Android runtime — unreachable in
            // practice; fail CLOSED here (the fresh-extract caller treats false
            // as reject), because a runtime without SHA-256 is not a supported
            // environment anyway.
            Log.e(TAG, "SHA-256 unavailable", e);
            return false;
        }
        try (FileInputStream in = new FileInputStream(file)) {
            byte[] buffer = new byte[262144];
            int len;
            while ((len = in.read(buffer)) > 0) {
                md.update(buffer, 0, len);
            }
        } catch (Throwable e) {
            Log.e(TAG, "Engine hash read failed: " + file.getAbsolutePath(), e); // mobsf-ignore: android_logging
            return false;
        }
        byte[] digest = md.digest();
        StringBuilder hex = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
            hex.append(Character.forDigit((b >> 4) & 0xF, 16));
            hex.append(Character.forDigit(b & 0xF, 16));
        }
        boolean match = java.security.MessageDigest.isEqual(
                hex.toString().getBytes(java.nio.charset.StandardCharsets.US_ASCII),
                EXPECTED_ENGINE_SHA256.getBytes(java.nio.charset.StandardCharsets.US_ASCII));
        if (!match) {
            Log.e(TAG, "Engine SHA-256 mismatch: " + file.getAbsolutePath()
                    + " actual=" + hex);
        } // mobsf-ignore: android_logging
        return match;
    }

    /**
     * v1.2.3 round-56 (SEC-09): cached engine copies live in the app-private
     * filesDir, which is only writable by our own process or by root. Hash-
     * verifying the cached copy therefore only adds value on rooted devices;
     * elsewhere the exact-size+ELF gate (round-66, F-1) is sufficient and the
     * ~100MB hash is wasted work on every cold start. RootDetector caches its
     * result process-wide.
     * Fail-open on detector errors — consistent with the app's documented
     * advisory-only root posture (the fresh-extract path still always verifies).
     *
     * v1.2.4 round-179 (A-02 / M-05): fail-CLOSED instead. A detector exception
     * made the cached engine skip its SHA-256 check entirely; the cost of the
     * opposite default is one ~100MB hash on a cold start after a detector
     * failure (rare), which is the safe side of this boundary.
     */
    private boolean shouldVerifyCachedEngine() {
        try {
            return RootDetector.isDeviceRooted(context);
        } catch (Throwable t) {
            Log.w(TAG, "Root detection failed; verifying cached engine hash", t);
            return true;
        }
    }

    /**
     * Extract engine binary from APK's lib/ directory to filesDir.
     * Fallback for OEM ROMs that skip extraction of large native libraries during install.
     */
    private File extractEngineFromApk() {
        File destFile = new File(context.getFilesDir(), ENGINE_LIB_NAME);
        // v1.2.3 round-66 (F-7): extraction writes to a .tmp sibling and is
        //   fully verified THERE; only a verified file is atomically renamed
        //   onto the cache path (File.renameTo on Android/Linux is rename(2),
        //   which atomically replaces the target). A process kill mid-write
        //   can now only leave a .tmp behind — the cached-copy gate above
        //   never sees a partial file, and a previously good cache is never
        //   clobbered by a failed re-extraction.
        File tmpFile = new File(context.getFilesDir(), ENGINE_LIB_NAME + ".tmp");

        // FIX: Also verify ELF header on cached file to prevent using corrupted extraction
        // v1.2.3 round-66 (F-1): cached-copy identity gate upgraded from
        //   "> MIN_ENGINE_BINARY_SIZE" to exact size equality against
        //   EXPECTED_ENGINE_SIZE_BYTES — an older release's cache (e.g. the
        //   sf_18 binary) or any truncated file is deterministically
        //   rejected here, without re-opening the ~100MB hash on non-rooted
        //   cold starts. Rooted devices keep the SHA-256 gate on top (SEC-09).
        // v1.2.3 round-67 (T1): the whole check-delete-reuse cascade moved
        //   into the shared cachedEngineAcceptable() helper — this path and
        //   the assets path carried two byte-identical copies (PR #57
        //   new-code duplication 13.2% > 3% gate). Semantics unchanged.
        File cached = cachedEngineAcceptable(destFile, "extracted");
        if (cached != null) {
            return cached;
        }

        // Try extracting from assets first (universal APK compatibility)
        File assetExtracted = extractEngineFromAssets();
        if (assetExtracted != null) {
            return assetExtracted;
        }

        try {
            ApplicationInfo appInfo = context.getApplicationInfo();
            String apkPath = appInfo.sourceDir;
            if (apkPath == null) {
                Log.w(TAG, "Cannot extract: sourceDir is null");
                return null;
            }

            postJsCallback("onInitProgress(12, " + escapeJsString(isEnglishMode() ? "Extracting engine from APK..." : "\u6b63\u5728\u4ece\u5b89\u88c5\u5305\u63d0\u53d6\u5f15\u64ce...") + ")");
            String[] apkEntryPaths = {
                "lib/arm64-v8a/" + ENGINE_LIB_NAME,
                "lib/armeabi-v7a/" + ENGINE_LIB_NAME,
                ENGINE_LIB_NAME
            };

            try (ZipFile zip = new ZipFile(apkPath)) {
                ZipEntry entry = null;
                for (String path : apkEntryPaths) {
                    entry = zip.getEntry(path);
                    if (entry != null) {
                        break;
                    }
                }
                if (entry == null) {
                    Log.w(TAG, "Engine entry not found in APK");
                    return null;
                }
                Log.i(TAG, "Extracting engine from APK: " + entry.getName()); // mobsf-ignore: android_logging

                try (java.io.InputStream in = zip.getInputStream(entry);
                     java.io.FileOutputStream out = new java.io.FileOutputStream(tmpFile)) {
                    byte[] buffer = new byte[262144];
                    int len;
                    long total = 0;
                    long lastProgress = 0;
                    while ((len = in.read(buffer)) > 0) {
                        out.write(buffer, 0, len);
                        total += len;
                        if (total - lastProgress > 10485760) {
                            lastProgress = total;
                            // v1.2.1 (round-4 bugfix): ZipEntry.getSize() may return -1
                            //   (unknown size) — direct division yields a negative pct and
                            //   a misleading "MB/-1MB" suffix. Fall back to a flat 25%.
                            long entrySize = entry.getSize();
                            int pct = (entrySize > 0)
                                    ? 12 + (int) (total * 13 / entrySize)
                                    : 25;
                            String sizeStr = (entrySize > 0)
                                    ? (total / 1048576) + "MB/" + (entrySize / 1048576) + "MB"
                                    : (total / 1048576) + "MB";
                            postJsCallback("onInitProgress(" + pct + ", " + escapeJsString((isEnglishMode() ? "Extracting engine... " : "\u6b63\u5728\u63d0\u53d6\u5f15\u64ce... ") + sizeStr) + ")");
                        }
                    }
                    out.flush();
                    Log.i(TAG, "Extracted engine: " + total + " bytes"); // mobsf-ignore: android_logging
                }
            }

            // v1.2.3 round-67 (T2): shared verify-then-commit cascade — see
            //   commitExtractedEngine()'s javadoc for the gate ordering (the
            //   ordering spec lives in exactly one place; round-68 T10 also
            //   removed the code-like punctuation this comment carried, which
            //   Sonar S125 misread as commented-out code).
            return commitExtractedEngine(tmpFile, destFile, "APK");
        } catch (Throwable e) {
            Log.e(TAG, "Failed to extract engine from APK", e);
            // v1.2.3 round-49 (review-4 P2-2): best-effort delete of the partially
            //   written file. v1.2.3 round-66 (F-7): extraction now targets the
            //   .tmp sibling, so a kill mid-write can no longer poison the
            //   cached copy at all — this delete is pure leftover hygiene.
            try {
                if (tmpFile.exists() && !tmpFile.delete()) {
                    Log.w(TAG, "Failed to delete partial engine file: " + tmpFile.getAbsolutePath()); // mobsf-ignore: android_logging
                }
            } catch (Throwable delErr) {
                Log.w(TAG, "delete of partial engine file threw", delErr);
            }
        } // mobsf-ignore: android_logging
        return null;
    }

    /**
     * Extract engine binary from assets/engines/ directory.
     * Used when APK has no jniLibs (universal APK without ABI restriction).
     */
    private File extractEngineFromAssets() {
        File destFile = new File(context.getFilesDir(), ENGINE_LIB_NAME);
        // v1.2.3 round-66 (F-7): same atomic-commit protocol as
        //   extractEngineFromApk — write .tmp, verify, then rename.
        File tmpFile = new File(context.getFilesDir(), ENGINE_LIB_NAME + ".tmp");

        // v1.2.4 round-152 (D04): the APK path already gated on
        //   cachedEngineAcceptable(destFile) before calling this method,
        //   and extraction runs under _startEngineLock, so no concurrent
        //   writer can invalidate the gate. Skip the redundant second check.
        String assetPath = "engines/" + ENGINE_LIB_NAME;
        Log.i(TAG, "Attempting to extract engine from assets: " + assetPath); // mobsf-ignore: android_logging

        try (java.io.InputStream in = context.getAssets().open(assetPath);
             java.io.FileOutputStream out = new java.io.FileOutputStream(tmpFile)) {
            byte[] buffer = new byte[262144];
            int len;
            long total = 0;
            long lastProgress = 0;
            while ((len = in.read(buffer)) > 0) {
                out.write(buffer, 0, len);
                total += len;
                if (total - lastProgress > 10485760) {
                    lastProgress = total;
                    // v1.0.5 Round-6 Rev61 (2026.6.27): FIX integer-division truncation.
                    // Original `total / 114115752L * 13` evaluated left-to-right:
                    //   total / 114115752L  → 0 for any total < 114 MB (integer truncation)
                    //   0 * 13              → 0
                    // So progress stayed at 12% until extraction completed, then jumped
                    // to 25%. Reordered so the multiply happens first (no precision
                    // loss for total < 8.8 GB).
                    // v1.2.3 round-65: denominator updated from 114115752L (sf_18
                    //   armv8-dotprod) to 100695968L (sf_19 arm64-universal) — the
                    //   extraction-progress scale must track the bundled engine size.
                    // v1.2.3 round-66 (O-2): literal replaced by the shared
                    //   EXPECTED_ENGINE_SIZE_BYTES constant (V3-40 pins the
                    //   constant == NOTICE == BUILDING declarations); scale itself
                    //   (12%→25%) unchanged.
                    int pct = 12 + (int) (total * 13L / EXPECTED_ENGINE_SIZE_BYTES);
                    postJsCallback("onInitProgress(" + pct + ", " + escapeJsString((isEnglishMode() ? "Extracting engine... " : "\u6b63\u5728\u63d0\u53d6\u5f15\u64ce... ") + (total / 1048576) + "MB") + ")");
                }
            }
            out.flush();
            Log.i(TAG, "Extracted engine from assets: " + total + " bytes"); // mobsf-ignore: android_logging
        } catch (java.io.FileNotFoundException e) {
            Log.d(TAG, "Engine not found in assets (expected for jniLibs-based APK)");
            return null;
        } catch (Throwable e) {
            Log.w(TAG, "Failed to extract engine from assets", e);
            // v1.2.3 round-49 (review-4 P2-2): best-effort delete of the
            //   partially written file (same rationale as extractEngineFromApk).
            //   v1.2.3 round-66 (F-7): the partial file is now the .tmp sibling.
            try {
                if (tmpFile.exists() && !tmpFile.delete()) {
                    Log.w(TAG, "Failed to delete partial engine file: " + tmpFile.getAbsolutePath()); // mobsf-ignore: android_logging
                }
            } catch (Throwable delErr) {
                Log.w(TAG, "delete of partial engine file threw", delErr);
            }
            return null;
        } // mobsf-ignore: android_logging

        // v1.2.3 round-67 (T2): shared commitExtractedEngine() — see the APK
        //   path; the two cascades were byte-identical.
        return commitExtractedEngine(tmpFile, destFile, "assets");
    }

    /**
     * v1.2.3 round-67 (T1): the shared cached-copy gate for both extraction
     * paths (extractEngineFromApk / extractEngineFromAssets) — round-66 left
     * two byte-identical copies of this check-delete-reuse cascade, which
     * pushed PR #57's new-code duplication above the 3% gate. Semantics are
     * the round-66 F-1/SEC-09 gate, unchanged: the exact-size + ELF identity
     * gate (EXPECTED_ENGINE_SIZE_BYTES) rejects an older release's cache
     * (e.g. the sf_18 binary) or any truncated file without re-opening the
     * ~100MB hash on non-rooted cold starts; on rooted devices the pinned
     * SHA-256 gate runs on top and a mismatch deletes the poisoned cache and
     * falls through to a fresh, always-verified extraction. Returns the
     * accepted cache file (makeExecutable run, currentEnginePath set), or
     * null when the caller must (re-)extract.
     */
    private File cachedEngineAcceptable(File destFile, String label) {
        if (!destFile.exists() || destFile.length() != EXPECTED_ENGINE_SIZE_BYTES || !isElfFile(destFile)) {
            return null;
        }
        // v1.2.3 round-56 (SEC-01①/SEC-09): on rooted devices the cached copy
        //   must additionally pass the pinned SHA-256 check; a mismatch
        //   deletes the poisoned file and falls through to a fresh,
        //   always-verified extraction.
        if (shouldVerifyCachedEngine() && !verifyEngineSha256(destFile)) {
            Log.e(TAG, "Cached " + label + " engine failed SHA-256 on rooted device — re-extracting"); // mobsf-ignore: android_logging
            if (!destFile.delete()) Log.w(TAG, "Failed to delete tampered engine: " + destFile.getAbsolutePath()); // mobsf-ignore: android_logging
            return null;
        }
        Log.i(TAG, "Using previously " + label + " engine: " + destFile.getAbsolutePath()
                + " size=" + destFile.length());
        makeExecutable(destFile);
        currentEnginePath = destFile.getAbsolutePath();
        return destFile;
    }

    /**
     * v1.2.3 round-67 (T2): the shared verify-then-commit cascade for both
     * extraction paths (round-66 left two near-identical copies; see
     * cachedEngineAcceptable). The order is load-bearing and pinned by V3-41:
     * size gate → ELF gate → pinned SHA-256 on the .tmp file → atomic
     * renameTo onto the cache path → makeExecutable. Any failed gate deletes
     * the .tmp and returns null — an unverified file is never renamed onto
     * the cache path (round-66 F-7 atomic-commit protocol, unchanged).
     */
    private File commitExtractedEngine(File tmpFile, File destFile, String label) {
        if (tmpFile.exists() && tmpFile.canRead() && tmpFile.length() > MIN_ENGINE_BINARY_SIZE) {
            if (isElfFile(tmpFile)) {
                // v1.2.3 round-56 (SEC-01①): fresh extractions ALWAYS pass the
                //   pinned SHA-256 gate — a truncated write keeps the ELF magic
                //   (file head) and can exceed MIN_ENGINE_BINARY_SIZE, so
                //   length+ELF alone cannot prove integrity.
                // v1.2.3 round-66 (F-7): verification runs on the .tmp file;
                //   only a verified file is renamed onto the cache path.
                if (verifyEngineSha256(tmpFile)) {
                    if (!tmpFile.renameTo(destFile)) {
                        // Fail-closed: without the atomic commit the cache path
                        //   still holds whatever it held before — retry next
                        //   start rather than execute an unverified file.
                        Log.e(TAG, "Engine (" + label + ") atomic commit failed (renameTo)"); // mobsf-ignore: android_logging
                        if (!tmpFile.delete()) Log.w(TAG, LOG_DELETE_FAILED + tmpFile.getAbsolutePath()); // mobsf-ignore: android_logging
                        return null;
                    }
                    makeExecutable(destFile);
                    Log.i(TAG, "Engine extracted successfully (" + label + "), size=" + destFile.length()
                            + ", SHA-256 verified (atomic commit)"); // mobsf-ignore: android_logging
                    currentEnginePath = destFile.getAbsolutePath();
                    return destFile;
                }
                // v1.2.3 round-68 (T10, Sonar S3776/S1192): the three reject
                //   arms share rejectExtractedEngine() — the inline copies put
                //   this method's cognitive complexity at 28 and repeated
                //   the Extracted-engine prefix literal three times.
                return rejectExtractedEngine(tmpFile, label, "failed SHA-256 verification — deleting");
            }
            return rejectExtractedEngine(tmpFile, label, "failed ELF header verification — deleting");
        }
        return rejectExtractedEngine(tmpFile, label,
                "is invalid (size=" + (tmpFile.exists() ? tmpFile.length() : 0) + ") — deleting");
    }

    /**
     * v1.2.3 round-68 (T10, Sonar S3776/S1192): the shared reject path for
     * every commitExtractedEngine failure gate — log the reason, delete the
     * partial .tmp (best effort; LOG_DELETE_FAILED constant per round-67 T3),
     * return null. One implementation, one Extracted-engine prefix literal.
     */
    private File rejectExtractedEngine(File tmpFile, String label, String reason) {
        Log.e(TAG, "Extracted engine (" + label + ") " + reason);
        if (!tmpFile.delete()) Log.w(TAG, LOG_DELETE_FAILED + tmpFile.getAbsolutePath()); // mobsf-ignore: android_logging
        return null;
    }

    /**
     * Make a file executable using multiple methods for maximum compatibility.
     * v1.2.1: 委派给 EngineProcessManager.makeExecutable —— 该方法已封装相同的多级
     *   fallback 逻辑（nativeChmod → setExecutable → /system/bin/chmod → sh -c），
     *   并通过 ChmodProvider 回调使用本类的 nativeChmod 实现。消除重复代码。
     */
    private void makeExecutable(File file) {
        _engineProcessManager.makeExecutable(file);
    }

    // (v18.5.0: copyFile() removed — dead code after engine-import removal; extract* uses inline streams.)

    // ===================== FILE I/O FOR SETTINGS EXPORT/IMPORT =====================

    // ===================== PERMISSIONS =====================
    // v1.2.0 Phase 73+: Delegated to PermissionHelper

    @JavascriptInterface
    public boolean hasStoragePermission() {
        // v1.2.4 round-108 (C-16): kept as a pure query. No JS caller today
        //   (src/main/assets greps zero hits), but removing it would change the
        //   JS-visible bridge method set and whether verifier/ asserts on that
        //   set is UNVERIFIED. The dangerous sibling requestStoragePermission()
        //   is gone — see PermissionHelper.
        return _permissionHelper.hasStoragePermission();
    }

    // v1.2.4 round-108 (C-16): the @JavascriptInterface requestStoragePermission()
    //   wrapper is removed together with PermissionHelper.requestStoragePermission().

    // (MANAGE_EXTERNAL_STORAGE methods removed — SAF handles all public-dir I/O, no special permission needed, API 19+.)

    // v1.2.0 Phase 73+: SAF request codes — retained as constants for MainActivity compatibility
    static final int REQUEST_CODE_EXPORT_SETTINGS = SafPickerHelper.REQUEST_CODE_EXPORT_SETTINGS;
    static final int REQUEST_CODE_EXPORT_PGN = SafPickerHelper.REQUEST_CODE_EXPORT_PGN;
    static final int REQUEST_CODE_IMPORT_SETTINGS = SafPickerHelper.REQUEST_CODE_IMPORT_SETTINGS;
    static final int REQUEST_CODE_IMPORT_PGN = SafPickerHelper.REQUEST_CODE_IMPORT_PGN;

    // ===================== SAF FILE PICKER (EXPORT) =====================
    // v1.2.0 Phase 73+: Delegated to SafPickerHelper

    /**
     * v1.0.8 PHASE 24: Cancel a pending export (user dismissed the SAF picker).
     *
     * v1.2.4 round-100 (T-51): this NO-ARG form cancels EVERY pending export
     *   (all request codes) — the historical global-cancel semantics. Prefer
     *   the request-code-scoped overload below when the cancelled request
     *   code is known: the global form also destroys the pending content of
     *   an export of a DIFFERENT kind that is still in flight.
     */
    public void cancelPendingExport() {
        _safPickerHelper.cancelPendingExport();
    }

    /**
     * v1.2.4 round-100 (T-51): cancel ONLY the pending export that owns this
     *   request code; every other in-flight export keeps its content.
     */
    public void cancelPendingExport(int requestCode) {
        _safPickerHelper.cancelPendingExport(requestCode);
    }

    /**
     * v1.2.4 round-108 (B-09): drop this request code's pending export record
     * WITHOUT a cancel receipt — for the onActivityResult early returns that
     * already report their own error to JS. See SafPickerHelper.
     */
    public void releasePendingExport(int requestCode) {
        _safPickerHelper.releasePendingExport(requestCode);
    }

    /** Open SAF export picker for settings (TXT) */
    @JavascriptInterface
    public void openExportFilePicker(String content) {
        _safPickerHelper.openExportFilePicker(content);
    }

    /** Open SAF export picker for PGN */
    @JavascriptInterface
    public void openPGNExportFilePicker(String content) {
        _safPickerHelper.openPGNExportFilePicker(content);
    }

    // v1.2.4 round-85 (SonarCloud S1192, PR #64): the JS failure-receipt
    //   callback was duplicated at three openStatsPage failure sites — one
    //   constant is the single point of change for the JS contract.
    private static final String STATS_OPEN_FAILED_JS =
            "if(typeof onStatsOpenFailed==='function')onStatsOpenFailed();";

    /**
     * v1.0.2 NEW FEATURE: Open the stats page (📊统计) in a new fullscreen WebView activity.
     * The payload contains {pgn, evals, playerColor, lang} — StatsActivity reads it
     * via its OWN AndroidBridge.getStatsPayload() (registered on StatsActivity's
     * WebView, not this one). The payload is passed as an Intent extra.
     */
    @android.webkit.JavascriptInterface
    public void openStatsPage(String payload) {
        if (payload == null || payload.isEmpty()) {
            Log.w(TAG, "openStatsPage: empty payload, skipping");
            return;
        }
        try {
            Activity activity = activityRef.get();
            if (activity == null) {
                Log.w(TAG, "openStatsPage: no valid Activity reference");
                // v1.2.4 round-84 (R77 FUNC-02/BUG-04): route failures through
                //   the JS receipt so the web layer shows its localized failure
                //   toast (round-179 A-04: no automatic clipboard write; copying
                //   remains an explicit user action).
                postJsCallback(STATS_OPEN_FAILED_JS);
                return;
            }
            // Pass the payload as an Intent extra so StatsActivity can inject it
            // into its own WebView without needing a reference to this engine instance.
            android.content.Intent intent = new android.content.Intent(activity, com.Regalia.StatsActivity.class);
            intent.putExtra("statsPayload", payload);
            // v1.2.4 round-84 (R77 BUG-11/P2): startActivity must run on the UI
            //   thread — StockfishNative bridge methods are invoked on the
            //   WebView's JavaBridge background thread, and an off-UI-thread
            //   startActivity can throw or misbehave depending on ROM.
            final Activity uiActivity = activity;
            uiActivity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        // v1.2.4 round-179 (B-04 / #10): the Activity may have started
                        //   finishing or been destroyed between the bridge call and this
                        //   posted runnable (user pressed BACK, rotation, app exit). Starting
                        //   an Activity from a dead owner throws or silently loses the page;
                        //   route the failure through the JS receipt instead.
                        if (uiActivity.isFinishing()
                                || MainActivity.isActivityDestroyed(uiActivity)) {
                            Log.w(TAG, "openStatsPage: activity finished before start");
                            postJsCallback(STATS_OPEN_FAILED_JS);
                            return;
                        }
                        uiActivity.startActivity(intent);
                        Log.i(TAG, "Stats page opened");
                    } catch (Throwable t) {
                        Log.e(TAG, "openStatsPage failed on UI thread", t);
                        postJsCallback(STATS_OPEN_FAILED_JS);
                    }
                }
            });
        } catch (Throwable e) {
            Log.e(TAG, "openStatsPage failed", e);
            postJsCallback(STATS_OPEN_FAILED_JS);
        }
    }

    // (v1.0.2: stats bridge methods removed — getStatsPayload, closeStatsPage,
    //  exportStatsHTML, statsRequestReview. StatsActivity has its own bridge;
    //  activityRef points to MainActivity so these were unreachable.)

    /** Handle SAF export result — writes pending content to user-chosen URI */
    public void handleExportFilePickerResult(android.content.Intent data, int requestCode) {
        // v1.2.4 round-87 (T-20): the request code selects the pending export
        //   slot — a second export no longer takes the first one's content.
        _safPickerHelper.handleExportResult(data, requestCode);
    }

    // v1.2.0 Phase 73+: Notification permission delegated to PermissionHelper

    @JavascriptInterface
    public void requestNotificationPermission() {
        _permissionHelper.requestNotificationPermission();
    }

    @JavascriptInterface
    public boolean hasNotificationPermission() {
        return _permissionHelper.hasNotificationPermission();
    }

    // ===================== FILE I/O =====================
    // v1.2.0 Phase 73+: Delegated to FileIoHelper to reduce God Module size.

    @JavascriptInterface
    public String getExportPath() {
        return _fileIoHelper.getExportPath();
    }

    @JavascriptInterface
    public boolean writeTextFile(String path, String content) {
        // v1.2.4 round-179 (A-01 / M-04): the write gate is now the NARROWER
        //   resolveWritablePathInSandbox() — writes are limited to the export
        //   directory and can never target a .so file or another filesDir
        //   subdirectory. The round-169 canonical hand-off is preserved.
        String canonicalPath = _jsBridgeGateway.resolveWritablePathInSandbox(path);
        if (canonicalPath == null) {
            Log.w(TAG, "writeTextFile: path rejected by sandbox check");
            return false;
        }
        return _fileIoHelper.writeTextFile(canonicalPath, content);
    }

    @JavascriptInterface
    public String readTextFile(String path) {
        // v1.2.4 round-179 (B-07 / M-23): pass the canonical target that passed
        //   the sandbox check (same rule writeTextFile already followed), so an
        //   in-sandbox symlink cannot make the read leave the validated path.
        String canonicalPath = _jsBridgeGateway.resolvePathInSandbox(path);
        if (canonicalPath == null) {
            Log.w(TAG, "readTextFile: path rejected by sandbox check");
            return null;
        }
        return _fileIoHelper.readTextFile(canonicalPath);
    }

    @JavascriptInterface
    public String getDefaultPaths() {
        return _fileIoHelper.getDefaultPaths();
    }

    @JavascriptInterface
    public String listFiles(String dirPath) {
        // v1.2.3 round-49 (review-4 P3-6): sandbox gate — without it JS could
        //   enumerate names/sizes of any process-readable directory. Returns
        //   the helper's failure-mode value ("[]") so the JS file browser
        //   renders an empty listing instead of throwing on JSON.parse(null).
        // v1.2.3 round-54 (PR56 CR#12): isPathInSandbox → isPathBrowsable.
        //   getDefaultPaths() hands the JS browser external-files/Download/
        //   Documents as roots — outside the strict sandbox on API 29+, so the
        //   browser always showed "[]" there. Browsing (name/size listing) is
        //   widened to those whitelisted roots; read/write stay sandbox-gated
        //   (settings import from public dirs routes through the SAF picker).
        if (!_jsBridgeGateway.isPathBrowsable(dirPath)) {
            Log.w(TAG, "listFiles: path rejected by browse gate");
            return "[]";
        }
        return _fileIoHelper.listFiles(dirPath);
    }

    @JavascriptInterface
    public String scanEngines() {
        return _fileIoHelper.scanEngines();
    }

    @JavascriptInterface
    public String getParentPath(String path) {
        // v1.2.3 round-49 (review-4 P3-6): sandbox gate (see listFiles above).
        //   Returns the helper's failure-mode value ("") on rejection.
        // v1.2.3 round-54 (PR56 CR#12): same isPathBrowsable widening as
        //   listFiles — navigating UP from a browsable root must work too.
        if (!_jsBridgeGateway.isPathBrowsable(path)) {
            Log.w(TAG, "getParentPath: path rejected by browse gate");
            return "";
        }
        String parent = _fileIoHelper.getParentPath(path);
        // v1.2.3 round-55 (PR56 CR follow-up): gate the RESOLVED parent too.
        //   At a whitelisted root (files dir / external-files / Download /
        //   Documents) the raw parent escapes the browsable set (e.g.
        //   /storage/emulated/0), so handing it out made the JS browser
        //   navigate into a guaranteed-"[]" listing. Returning "" makes the
        //   JS hide the ".." button / close the dialog instead (all three
        //   call sites already treat "" as "no parent").
        if (!parent.isEmpty() && !_jsBridgeGateway.isPathBrowsable(parent)) {
            return "";
        }
        return parent;
    }

    // ===================== SAF FILE PICKER (IMPORT) =====================
    // v1.2.0 Phase 73+: Delegated to SafPickerHelper

    /** Open SAF import picker for settings (TXT) */
    @JavascriptInterface
    public void openSystemFilePicker() {
        _safPickerHelper.openSystemFilePicker();
    }

    /** Handle SAF import result — reads file and imports settings */
    public void handleFilePickerResult(android.content.Intent data) {
        _safPickerHelper.handleImportResult(data);
    }

    /** Open SAF import picker for PGN */
    @JavascriptInterface
    public void openPGNFilePicker() {
        _safPickerHelper.openPGNFilePicker();
    }

    /**
     * v1.2.4 round-120 (R120-11): same picker, carrying the JS request id that
     *   must come back on onPGNFileRead(). A String (not int) on purpose: the
     *   WebView JS bridge hands numbers over as doubles and an int parameter
     *   would reject them.
     */
    @JavascriptInterface
    public boolean openPGNFilePicker(String requestId) {
        // v1.2.4 round-123 (R123-21): the return value tells JS whether the
        //   picker was actually started (false = a picker is already pending
        //   or the Activity is gone). SafPickerHelper owns the decision.
        return _safPickerHelper.openPGNFilePicker(requestId);
    }

    /**
     * v1.0.5 Round-6 Rev49 NEW: Toggle the board anti-shake stabilization on/off.
     * Called from the JS long-press handler on any board square.
     * Delegates to MainActivity.toggleStabilization() which handles sensor
     * registration and Toast notification (zh/en).
     */
    @JavascriptInterface
    public void toggleStabilization() {
        try {
            Activity activity = activityRef.get();
            if (activity instanceof MainActivity mainActivity) {
                mainActivity.toggleStabilization();
            } else {
                Log.w(TAG, "toggleStabilization: no MainActivity reference");
            }
        } catch (Throwable e) {
            Log.e(TAG, "toggleStabilization failed", e);
        }
    }

    /** Handle SAF PGN import result — reads file and calls onPGNFileRead JS callback */
    public void handlePGNFilePickerResult(android.content.Intent data) {
        _safPickerHelper.handlePGNImportResult(data);
    }

    /** v1.2.4 round-124 (B7-06): the id of the pending PGN pick (for a cancel receipt). */
    public String peekPendingPgnRequestId() {
        return _safPickerHelper.peekPendingPgnRequestId();
    }
}
