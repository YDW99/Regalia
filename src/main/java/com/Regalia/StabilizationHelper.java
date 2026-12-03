/*
 * Regalia - Stabilization Helper (sensor-based anti-shake, translation only)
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
// ============================================================================
// SENSOR STRATEGY — translation only (OIS-style)
// ============================================================================
// Only ONE sensor is used:
//   - TYPE_LINEAR_ACCELERATION (gravity already removed by OS) for translation
//     anti-shake.
//
// The board's .bwrap element gets a CSS transform that counter-shifts the board
// in real time, so it appears "locked" to the world frame — mimicking camera
// optical image stabilization (OIS) for the translation axis.
//
// ============================================================================
// FIRST-PRINCIPLES AUDIT
// ============================================================================
// Design cross-checked against Android sensor best-practices docs (sensor
// reading anti-shake technical report + community article on deprecated
// TYPE_ORIENTATION).
//
// Audit conclusions:
//
// 1. SENSOR CHOICE — VERIFIED CORRECT
//    - TYPE_LINEAR_ACCELERATION (gravity already removed by OS) for translation
//      anti-shake. ✓
//    - Display.getRotation() for screen-orientation remap of translation axes. ✓
//
// 2. ANTI-SHAKE TRANSLATION — KEEP INTEGRATION (OIS principle)
//    Integration with strong decay (0.92/0.95) + clamp (±8px) prevents drift.
//
// 3. SAMPLING RATE — SENSOR_DELAY_GAME (~50 Hz). ✓
// 4. LIFECYCLE — register on start(), unregister on stop()/onPause/onDestroy. ✓
// 5. FALLBACK — graceful degradation when sensor is missing. ✓
// 6. NO ZERO-BIAS CALIBRATION — rely on decay. ✓
//
// SENSORS NOT USED:
//   - TYPE_ACCELEROMETER: includes gravity, error-prone.
//   - TYPE_GYROSCOPE: redundant with linear_acceleration for translation.
//   - TYPE_GRAVITY: no longer needed (linear_acceleration has no gravity).
//   - TYPE_GEOMAGNETIC_ROTATION_VECTOR: lower accuracy than rotation vector.
//   - TYPE_TILT_DETECTOR: not exposed to non-system apps.
//   - TYPE_SIGNIFICANT_MOTION: one-shot trigger, not useful for tracking.
//   - TYPE_DEVICE_ORIENTATION / TYPE_ORIENTATION: deprecated since Android 2.2.

package com.Regalia;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.Surface;
import android.view.WindowManager;
import android.webkit.WebView;

import java.lang.ref.WeakReference;

public class StabilizationHelper implements SensorEventListener {

    private static final String TAG = "Regalia/StabHelper";

    // Max board translation in CSS pixels.
    private static final float MAX_DISPLACEMENT_PX = 8.0f;

    // v1.2.3 round-44 (D4): 逐事件常量衰减（0.92/0.95）改为时间常数指数衰减
    //   Math.exp(-dt/tau)。旧实现在 dt 偏离标称 20ms 的设备上，等效每秒衰减率
    //   随采样率漂移（50Hz 设备与 100Hz 设备手感不同）。
    //   TAU_VELOCITY_S=0.05：速度项快速收敛，抑制低频漂移（较旧的等效值
    //   -0.02/ln(0.92)=0.24s 更激进，取 reviewer 建议值）。
    //   TAU_DISPLACEMENT_S=0.39：由 DISPLACEMENT_DECAY=0.95 @ dt=0.02 等效换算
    //   (-0.02/ln(0.95))，位移回中特性与旧实现一致（~300ms 回中）。
    private static final float TAU_VELOCITY_S = 0.05f;
    private static final float TAU_DISPLACEMENT_S = 0.39f;

    // v1.2.3 round-44 (D12): 节流 16ms -> 33ms（60Hz -> 30Hz）。传感器为
    //   SENSOR_DELAY_GAME(~50Hz)，16ms 节流实际被采样率限在 ~50Hz 而无收益，
    //   却只省少量 evaluateJavascript；33ms 将 JS 调用与主线程 Runnable 开销
    //   减半，30Hz 的视觉平滑度对 ±8px 的微调位移已足够（位移幅度小、变化慢）。
    private static final long JS_CALLBACK_MIN_INTERVAL_MS = 33;

    private final SensorManager sensorManager;
    private final WeakReference<WebView> webViewRef;
    private final Handler mainHandler;
    private final WindowManager windowManager;
    // v1.2.3 round-44 (D9): 保留原始 context 供 API 30+ 的 Context.getDisplay()
    //   取屏幕旋转（WindowManager.getDefaultDisplay() 自 API 30 弃用）。
    private final Context context;

    private Sensor linAccelSensor;

    // Translation integration state (device frame, from linear_acceleration)
    // v1.2.4 round-94 (P1-30): start()/stop() run on the WebView JavaBridge
    //   thread while the integration state is read on the main looper. Plain
    //   float/long fields had NO happens-before, so a stop() reset could be
    //   invisible to the sensor callback (torn / stale displacement).
    // round-99 (Sonar S1659): one declaration per line.
    private volatile float velX = 0;
    private volatile float velY = 0;
    private volatile float dispX = 0;
    private volatile float dispY = 0;

    private volatile long lastJsCallbackTime = 0;

    public StabilizationHelper(Context context, WebView webView) {
        this.context = context;
        this.sensorManager = (SensorManager) context.getSystemService(Context.SENSOR_SERVICE);
        this.webViewRef = new WeakReference<>(webView);
        this.mainHandler = new Handler(Looper.getMainLooper());
        WindowManager wm = null;
        try {
            wm = (WindowManager) context.getSystemService(Context.WINDOW_SERVICE);
        } catch (Throwable e) {
            Log.w(TAG, "WindowManager unavailable", e);
        }
        this.windowManager = wm;
    }

    public boolean start() {
        if (sensorManager == null) {
            Log.w(TAG, "SensorManager unavailable — stabilization disabled");
            return false;
        }
        // v1.2.3 P2 (Round 17 P2-3): Defensive idempotency guard. The
        //   callers (onResume, toggleStabilization) always pair stop() before
        //   start(), but Android's SensorManager.registerListener is not
        //   guaranteed idempotent across OEM ROMs — some HyperOS / MIUI
        //   builds double-deliver events when the same listener is registered
        //   twice without an intervening unregisterListener. Unregister first
        //   so a stray start() (e.g. onResume called without onPause) cannot
        //   double-register.
        try { sensorManager.unregisterListener(this); } catch (Throwable ignored) {}
        // Resolve the only sensor we need (Rev64: rotation sensors removed).
        linAccelSensor = sensorManager.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION);

        if (linAccelSensor == null) {
            Log.w(TAG, "TYPE_LINEAR_ACCELERATION unavailable — cannot do translation anti-shake");
        }

        int rate = SensorManager.SENSOR_DELAY_GAME;
        boolean anyRegistered = false;
        if (linAccelSensor != null) {
            // v1.2.3 round-13 (P1): registerListener returns false on some OEM
            //   ROMs when the sensor is in an error state or already registered
            //   to another listener. Without checking, start() would report
            //   success and the caller would think stabilization is on, but no
            //   onSensorChanged events would ever fire — leaving the user with
            //   a silently-broken feature.
            // v1.2.4 round-84 (R77 BUG-12/P2): use the Handler overload so
            //   onSensorChanged is delivered on the MAIN looper, not on
            //   SensorManager's internal thread. The transform pipeline below
            //   is already main-thread (transformRunnable posts through
            //   mainHandler) — the old thread-crossing delivery meant the
            //   sensor state fields (velX/dispX/lastJsCallbackTime) were
            //   written from the sensor thread while applyTransform read them
            //   on main, with no synchronization (visibility/torn-state risk,
            //   the exact contract R77 charged). Same handler for both sides
            //   closes the cross-thread contract.
            boolean registered = sensorManager.registerListener(this, linAccelSensor, rate, mainHandler);
            if (registered) {
                running = true;
                anyRegistered = true;
            } else {
                Log.w(TAG, "registerListener returned false for TYPE_LINEAR_ACCELERATION — stabilization inactive");
            }
        }

        // Reset state
        velX = velY = dispX = dispY = 0;
        lastJsCallbackTime = 0;
        _lastSensorNanos = 0; // v1.0.8 PHASE 32: reset so first event uses nominal dt

        // v1.2.1 round-10 (review-E P2): one-time clear of any stale
        //   --stab-rot CSS variable from a previous session (Rev64 removed
        //   rotation sensors, so this var is never set anymore, but older
        //   DOM state from a prior app run may still have it). Moved here
        //   from applyTransform() which ran it ~50 times per second.
        try {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    WebView v = webViewRef.get();
                    if (v != null) {
                        v.evaluateJavascript(
                            "(function(){document.documentElement.style.removeProperty('--stab-rot');})();",
                            null);
                    }
                }
            });
        } catch (Throwable e) {
            Log.w(TAG, "one-time --stab-rot clear failed", e);
        }

        Log.i(TAG, "Stabilization started (translation only). Sensors: linAccel=" + (linAccelSensor != null)); // mobsf-ignore: android_logging
        return anyRegistered;
    }

    public void stop() {
        // v1.2.4 round-94 (P1-29): flip the guard FIRST. SensorEvents already
        //   queued on the main looper used to land after unregister,
        //   re-integrate a non-zero displacement and CANCEL the pending
        //   (0,0) reset with removeCallbacks — leaving the board permanently
        //   offset by up to MAX_DISPLACEMENT_PX with no recovery path.
        running = false;
        if (sensorManager != null) {
            try { sensorManager.unregisterListener(this); } catch (Throwable e) { Log.w(TAG, "unregister failed", e); }
        }
        // Marshal the zeroing onto the SAME looper as sensor delivery so it
        // is ordered after any in-flight event (which is now rejected).
        mainHandler.post(new Runnable() {
            @Override public void run() {
                applyTransform(0f, 0f);
            }
        });
        velX = velY = dispX = dispY = 0;
        _lastSensorNanos = 0; // v1.0.8 PHASE 32: reset on stop too
        Log.i(TAG, "Stabilization stopped");
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        // v1.2.4 round-94 (P1-29): ignore events that were already queued
        //   when stop() ran; they must not resurrect a stale offset.
        if (!running) return;
        if (event == null || event.sensor == null) return;
        int type = event.sensor.getType();
        if (type == Sensor.TYPE_LINEAR_ACCELERATION) {
            // v1.0.8 PHASE 32 ROBUSTNESS: pass the event timestamp so dt can be
            //   computed from actual inter-event intervals instead of a hardcoded
            //   0.02f. SENSOR_DELAY_GAME nominally delivers at ~50Hz but actual
            //   rate is device-dependent and varies with load.
            processLinearAcceleration(event.values[0], event.values[1], event.timestamp);
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) { }

    private int getDisplayRotation() {
        // v1.2.3 round-44 (D9): API 30+ 优先用 Context.getDisplay()（
        //   WindowManager.getDefaultDisplay() 已弃用）；取不到（如非可视化
        //   context 返回 null）时回退旧分支。
        if (android.os.Build.VERSION.SDK_INT >= 30 && context != null) {
            try {
                android.view.Display d = context.getDisplay();
                if (d != null) return d.getRotation();
            } catch (Throwable ignored) {}
        }
        if (windowManager == null) return Surface.ROTATION_0;
        try {
            return windowManager.getDefaultDisplay().getRotation();
        } catch (Throwable e) {
            return Surface.ROTATION_0;
        }
    }

    // v1.0.8 PHASE 32 ROBUSTNESS: track last event timestamp for dt computation
    private volatile long _lastSensorNanos = 0;
    /** v1.2.4 round-94 (P1-29): reject in-flight SensorEvents after stop(). */
    private volatile boolean running = false;

    /**
     * Process linear acceleration (gravity already removed) to compute device
     * displacement, then derive the inverse board displacement for OIS.
     * Only X and Y axes are used (Z = toward/away, not visible).
     *
     * v1.0.8 PHASE 32: dt is now computed from the actual inter-event interval
     *   (event.timestamp) instead of a hardcoded 0.02f. This corrects integration
     *   error on devices whose SENSOR_DELAY_GAME rate differs from 50Hz. The dt
     *   is clamped to [0.001, 0.1] seconds to reject outliers (e.g., the first
     *   event after registration which has no prior reference, or a long gap
     *   from a system stall that would cause a huge velocity spike).
     */
    private void processLinearAcceleration(float ax, float ay, long eventNanos) {
        float dt;
        if (_lastSensorNanos == 0) {
            // First event — no reference; use nominal 20ms
            dt = 0.02f;
        } else {
            long deltaNanos = eventNanos - _lastSensorNanos;
            // Clamp to [1ms, 100ms] to reject outliers
            float dtSec = deltaNanos / 1e9f;
            if (dtSec < 0.001f) dtSec = 0.001f;
            else if (dtSec > 0.1f) dtSec = 0.1f;
            dt = dtSec;
        }
        _lastSensorNanos = eventNanos;
        velX += ax * dt;
        velY += ay * dt;
        dispX += velX * dt;
        dispY += velY * dt;
        // v1.2.3 round-44 (D4): 时间常数指数衰减 —— 衰减量只取决于实际流逝
        //   时间 dt（PHASE 32 的 dt 积分保留），与采样率无关。
        float decayVel = (float) Math.exp(-dt / TAU_VELOCITY_S);
        float decayDisp = (float) Math.exp(-dt / TAU_DISPLACEMENT_S);
        velX *= decayVel;
        velY *= decayVel;
        dispX *= decayDisp;
        dispY *= decayDisp;
        dispatchTransform();
    }

    /**
     * Compute the final board transform (translation only) and dispatch to
     * the WebView. Called from the linear-acceleration handler.
     * The per-orientation remap is needed because dispX/dispY are in device
     * frame (linear_acceleration is always in device-natural coordinates).
     */
    private void dispatchTransform() {
        int rot = getDisplayRotation();
        // --- Translation (OIS inverse) ---
        // dispX/dispY are in DEVICE-natural frame (linear_acceleration is always
        // device-natural, regardless of screen rotation). We need to remap them
        // to SCREEN frame and invert (OIS principle: board moves opposite to
        // device movement in the world frame, so the board appears "locked").
        //
        // First-principles derivation (Rev67, 2026.6.27):
        //   Device-natural axes: Dx = device-right, Dy = device-up (in ROTATION_0).
        //   dispX = displacement along Dx; dispY = displacement along Dy.
        //   CSS: +x = screen-right, +y = screen-down.
        //   OIS: if device moves world-right, board moves screen-left (CSS -x).
        //        if device moves world-up,   board moves screen-down (CSS +y).
        //
        //   ROTATION_0  (device upright, top up):
        //     Dx = world-right, Dy = world-up.
        //     device world-right (dispX>0) → board screen-left  → boardPxX = -dispX
        //     device world-up    (dispY>0) → board screen-down  → boardPxY = +dispY
        //
        //   ROTATION_90 (device rotated 90° CCW, top points LEFT):
        //     Dx = world-up,   Dy = world-left.
        //     device world-up   (dispX>0) → board screen-down  → boardPxY = +dispX
        //     device world-left (dispY>0) → board screen-right → boardPxX = +dispY
        //
        //   ROTATION_180 (device upside-down, top DOWN):
        //     Dx = world-left, Dy = world-down.
        //     device world-left  (dispX>0) → board screen-right → boardPxX = +dispX
        //     device world-down  (dispY>0) → board screen-up    → boardPxY = -dispY
        //
        //   ROTATION_270 (device rotated 90° CW, top points RIGHT):
        //     Dx = world-down, Dy = world-right.
        //     device world-down  (dispX>0) → board screen-up   → boardPxY = -dispX
        //     device world-right (dispY>0) → board screen-left → boardPxX = -dispY
        //
        // Rev67 FIX: ROTATION_90 and ROTATION_270 had boardPxX sign INVERTED.
        //   ROTATION_90 was -dispY (amplified shake); corrected to +dispY.
        //   ROTATION_270 was +dispY (amplified shake); corrected to -dispY.
        //   ROTATION_0 and ROTATION_180 were already correct.
        float boardPxX, boardPxY;
        final float SCALE = 2000.0f;
        switch (rot) {
            case Surface.ROTATION_90:
                boardPxX = +dispY * SCALE;
                boardPxY = +dispX * SCALE;
                break;
            case Surface.ROTATION_180:
                boardPxX = +dispX * SCALE;
                boardPxY = -dispY * SCALE;
                break;
            case Surface.ROTATION_270:
                boardPxX = -dispY * SCALE;
                boardPxY = -dispX * SCALE;
                break;
            case Surface.ROTATION_0:
            default:
                boardPxX = -dispX * SCALE;
                boardPxY = +dispY * SCALE;
                break;
        }
        // v1.0.8 PHASE 30: simplified clamp (was 4-line if/else chain)
        boardPxX = Math.max(-MAX_DISPLACEMENT_PX, Math.min(MAX_DISPLACEMENT_PX, boardPxX));
        boardPxY = Math.max(-MAX_DISPLACEMENT_PX, Math.min(MAX_DISPLACEMENT_PX, boardPxY));

        // Throttle JS callback.
        // v1.2.3 round-31 (first-principles): use SystemClock.elapsedRealtime()
        //   instead of System.currentTimeMillis() — the wall clock can jump
        //   backward (user manually changes date/time, NTP sync), which would
        //   make `now - lastJsCallbackTime` go negative. Since the throttle
        //   check is `< JS_CALLBACK_MIN_INTERVAL_MS` (33ms, positive — round-58c
        //   comment fix: D12 raised 16→33ms; this comment missed the update), a
        //   negative delta would always satisfy it → EVERY sensor event
        //   would be skipped → stabilization freezes until the wall clock
        //   catches back up to its previous value (could be hours/days if
        //   the user changed the date significantly). Same fix class as
        //   HapticManager.isHapticEnabled() round-31.
        long now = SystemClock.elapsedRealtime();
        if (now - lastJsCallbackTime < JS_CALLBACK_MIN_INTERVAL_MS) return;
        lastJsCallbackTime = now;

        applyTransform(boardPxX, boardPxY);
    }

    /**
     * Push the transform (translation only) to the WebView.
     * Sets CSS custom properties --stab-x, --stab-y on :root.
     * The .bwrap.stabilized CSS rule consumes them.
     *
     * v1.2.3 round-44 (D11): 复用单个 Runnable 字段 + volatile String 载荷，
     *   removeCallbacks + post —— 旧实现每次调用新建匿名 Runnable 并排队，
     *   传感器 50Hz 下若主线程繁忙会让大量过期 transform 积压在消息队列里
     *   依次执行（画面追赶旧数据）。现在同一时刻最多一个待执行实例，新载荷
     *   直接覆盖旧载荷（transform 是状态量而非事件流，覆盖即最新语义）。
     */
    private volatile String pendingTransformJs;
    private final Runnable transformRunnable = new Runnable() {
        @Override
        public void run() {
            try {
                String js = pendingTransformJs;
                if (js == null) return;
                WebView v = webViewRef.get();
                if (v != null) v.evaluateJavascript(js, null);
            } catch (Throwable e) {
                Log.w(TAG, "evaluateJavascript failed", e);
            }
        }
    };

    private void applyTransform(float x, float y) {
        WebView wv = webViewRef.get();
        if (wv == null) return;
        String sx = String.format(java.util.Locale.US, "%.1f", x);
        String sy = String.format(java.util.Locale.US, "%.1f", y);
        // v1.2.1 round-10 (review-E P2): removed r.removeProperty('--stab-rot')
        //   from this hot path. The --stab-rot CSS variable was never set in
        //   the current codebase (Rev64 removed rotation sensors), so the
        //   removeProperty was a no-op executed ~50 times per second. The
        //   one-time clear is now done in start() (above).
        // v1.2.3 round-44 (D12): .bwrap 元素引用在 JS 侧缓存
        //   (window.__stabBwrap)，避免 30Hz 的 querySelector 全文档查询；
        //   元素失效（被移除出 DOM）时自动重查并更新缓存。
        final String finalJs = "(function(){var r=document.documentElement.style;"
                + "r.setProperty('--stab-x','" + sx + "px');"
                + "r.setProperty('--stab-y','" + sy + "px');"
                + "var b=window.__stabBwrap;"
                + "if(!b||!b.isConnected){b=window.__stabBwrap=document.querySelector('.bwrap');}"
                + "if(b){b.classList.add('stabilized');}"
                + "})();";
        try {
            pendingTransformJs = finalJs;
            mainHandler.removeCallbacks(transformRunnable);
            mainHandler.post(transformRunnable);
        } catch (Throwable e) {
            Log.w(TAG, "applyTransform post failed", e);
        }
    }
}
