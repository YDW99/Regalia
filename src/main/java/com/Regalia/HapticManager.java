package com.Regalia;

/*
 * Regalia - Haptic Feedback Manager
 * Copyright (C) 2026 Regalia
 *
 * Haptic/vibration patterns derived from DroidFish
 * (Copyright (C) Peter Österlund, GPL v3)
 * Modified by Regalia on 2026-06-15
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
 */

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Log;

/**
 * HapticManager - haptic (vibration) feedback for all interactive elements.
 *
 * v1.2.3 (God Class refactor round-17): extracted from StockfishNative.java
 *   (~420 lines: isHapticEnabled / performHaptic / performHapticInternal /
 *   tryWaveformVibrate / fallbackVibrate). StockfishNative keeps thin
 *   {@code @JavascriptInterface} delegate wrappers so the JS API surface is
 *   unchanged. Piece-specific haptic "personalities" (pawn quiver, queen
 *   impact, king regal, knight jump-land, bishop glide, rook charge) are
 *   preserved verbatim from the inline implementation.
 */
public class HapticManager {
    private static final String TAG = "Regalia";

    private final Context context;
    private final SharedPreferences prefs;
    // v1.2.4 round-108 (C-15): the mainHandler field and its constructor
    //   parameter are removed. round-44 (E8) moved vibration to the calling
    //   thread, so the field had zero readers — only the assignment. The
    //   @SuppressWarnings("unused") was itself the marker for "known dead,
    //   kept only to avoid touching callers". Both callers now pass the
    //   two-arg form. StockfishNative keeps its OWN mainHandler field (4 other
    //   call sites: :1856, :3765, :3789, :4466) — only the argument is dropped.
    public HapticManager(Context context, SharedPreferences prefs) {
        // v1.2.3 round-33 (PR52 v3 #4.2.8): normalize to Application Context
        //   to avoid leaking an Activity reference. StatsActivity passes `this`
        //   (an Activity); retaining it for the manager's lifetime would pin
        //   the Activity in memory. StockfishNative already normalizes via
        //   context.getApplicationContext() (line 434) before passing here;
        //   this defensive normalization ensures ALL callers (including future
        //   ones) are safe. (v1.2.3 round-44 (E8): performHaptic no longer
        //   posts a Runnable to mainHandler — it vibrates on the calling
        //   thread — so the original Runnable-retention scenario is gone, but
        //   the normalization stays as cheap defense-in-depth.)
        this.context = context != null ? context.getApplicationContext() : null;
        this.prefs = prefs;
    }

    public boolean isHapticEnabled() {
        try {
            // v1.2.3 round-30 (perf): cache the system-side setting for 5s.
            //   Settings.System.getInt does a Binder IPC to the system Settings
            //   provider on every call — called on every performHaptic()
            //   invocation (every button press / piece move / slider drag).
            //   At 5-10 haptic events/sec during active use, this was non-
            //   trivial overhead. The app-side preference is read on every
            //   call (prefs.getBoolean below) — SharedPreferences has an
            //   in-memory map, but that is platform behaviour, not a cache
            //   owned by this class. v1.2.4 round-108 (C-15) corrected this
            //   wording, which previously claimed the preference was cached.
            // v1.2.3 round-31 (PR52 CodeRabbit stability): use
            //   SystemClock.elapsedRealtime() instead of currentTimeMillis().
            //   The wall clock can jump backward (user manually changes date/
            //   time, NTP sync) — backward jumps make `now - ts` go negative,
            //   so the 5s TTL check `> 5000` is false forever and the cache
            //   never refreshes. Forward jumps cause unnecessary IPC storms.
            //   elapsedRealtime() is monotonic from boot, immune to wall-clock
            //   adjustments, and the standard Android idiom for interval
            //   measurement.
            long now = SystemClock.elapsedRealtime();
            boolean systemEnabled;
            // v1.2.3 round-33 (PR52 v3 #4.2.7): "never cached" must force a
            //   refresh on the first call — previously encoded as ts == 0.
            // v1.2.3 round-44 (E6): the ts==0 sentinel is replaced by a null
            //   AtomicReference (unambiguous "never cached"). On refresh we
            //   CAS in a fresh immutable Cache; even if the CAS loses a race
            //   with a concurrent refresher, using our own just-read value is
            //   safe under the 5s TTL semantics.
            Cache c = _systemHapticCache.get();
            if (c == null || (now - c.ts) > 5000) {
                boolean fresh = android.provider.Settings.System.getInt(
                    context.getContentResolver(),
                    android.provider.Settings.System.HAPTIC_FEEDBACK_ENABLED, 1
                ) != 0;
                c = new Cache(now, fresh);
                _systemHapticCache.compareAndSet(_systemHapticCache.get(), c);
            }
            systemEnabled = c.value;
            boolean appEnabled = prefs.getBoolean("hapticFeedbackEnabled", true);
            // FIX: Both system AND app must be enabled. Previously used OR (||)
            // which meant disabling haptic in app settings had no effect.
            return systemEnabled && appEnabled;
        } catch (Exception e) {
            // v1.2.3 (S1181): Settings.System.getInt / getBoolean throw
            //   SettingNotFoundException / ClassCastException (Exception
            //   subtypes). Fail-open to true (haptic enabled) on lookup
            //   failure; Errors (OOM etc.) must propagate.
            return true;
        }
    }
    // v1.2.3 round-30 (perf): system-haptic-setting cache (5s TTL).
    //   volatile for cross-thread visibility (performHaptic is called from
    //   the main Handler thread; isHapticEnabled may also be queried from
    //   the JS binder thread).
    // v1.2.3 round-31: timestamp source is SystemClock.elapsedRealtime()
    //   (monotonic, immune to wall-clock changes) — see isHapticEnabled()
    //   comment for the rationale.
    // v1.2.3 round-44 (E6): 两个独立 volatile 字段（值 + 时间戳）合并为一个
    //   不可变 Cache 对，由 AtomicReference 持有、CAS 写回。旧实现的两步写
    //   （先 value 后 ts）存在竞态窗口：另一线程可能读到「新 value + 旧 ts」
    //   的组合，把刚刷新的缓存误判为过期（或反之）。
    private static final class Cache {
        final long ts;      // SystemClock.elapsedRealtime() 采集时刻
        final boolean value; // 系统 haptic 开关缓存值
        Cache(long ts, boolean value) { this.ts = ts; this.value = value; }
    }
    private final java.util.concurrent.atomic.AtomicReference<Cache> _systemHapticCache =
            new java.util.concurrent.atomic.AtomicReference<>(null);

    // v1.2.4 round-184 (F-09): cache the resolved Vibrator instance AND the
    //   hasVibrator() capability result. performHaptic() used to call
    //   getSystemService() + getDefaultVibrator() + hasVibrator() on every tap;
    //   the service handle is a process-wide Binder proxy and hasVibrator() is
    //   a synchronous IPC, so the capability is resolved once and reused.
    //   volatile: performHaptic arrives on the main thread, JS bridge threads
    //   may probe concurrently; resolution is idempotent so a benign race can
    //   at worst resolve twice.
    private volatile android.os.Vibrator _cachedVibrator = null;
    private volatile boolean _vibratorChecked = false;
    private volatile boolean _vibratorAvailable = false;

    /** v1.2.4 round-184 (F-09): lazily resolve and cache the Vibrator + capability. */
    private android.os.Vibrator resolveVibrator() {
        if (_vibratorChecked) {
            return _vibratorAvailable ? _cachedVibrator : null;
        }
        if (context == null) return null;
        try {
            // v1.2.3 round-44 (D8): API 31+ 弃用了 VIBRATOR_SERVICE 直接返回的
            //   Vibrator，改走 VibratorManager.getDefaultVibrator()；旧分支
            //   保留给 API 23-30。
            android.os.Vibrator vibrator;
            if (Build.VERSION.SDK_INT >= 31) {
                android.os.VibratorManager vm = (android.os.VibratorManager)
                        context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                vibrator = (vm != null) ? vm.getDefaultVibrator() : null;
            } else {
                vibrator = (android.os.Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
            }
            boolean available = vibrator != null && vibrator.hasVibrator();
            _cachedVibrator = available ? vibrator : null;
            _vibratorAvailable = available;
            _vibratorChecked = true;
            return _cachedVibrator;
        } catch (Exception e) {
            // v1.2.3 (S1181): getSystemService / hasVibrator throw RuntimeException
            //   subtypes at most — log and retry on the next call.
            Log.w(TAG, "resolveVibrator failed: " + e.getMessage()); // mobsf-ignore: android_logging
            return null;
        }
    }

    public void performHaptic(String type) {
        try {
            // v1.2.4 round-184 (F-09): one cached lookup instead of per-tap IPC.
            android.os.Vibrator vibrator = resolveVibrator();
            if (vibrator == null) return;

            if (!isHapticEnabled()) return;

            // v1.2.4 round-113 (B-02): read SDK_INT directly at each guarded
            //   branch. Passing it through an ordinary int parameter hid the
            //   guard from lint's interprocedural API analysis even though the
            //   runtime branches were present. Direct reads make the API 26/29
            //   boundaries both executable and statically verifiable.

            // v1.2.3 round-44 (E8): 直接在当前线程调用，移除 mainHandler.post。
            //   Vibrator 是 Binder 代理、线程安全，且 vibrate() 本身非阻塞
            //   （命令交给系统振动服务后立即返回，不存在 IPC 等待）。旧实现把
            //   每次震动排队到主线程 Looper，徒增一帧以内的输入延迟并占用主
            //   线程消息队列。performHapticInternal 内部各分支已自行捕获
            //   vibrate() 的 RuntimeException。
            performHapticInternal(vibrator, type);
        } catch (Exception e) {
            // v1.2.3 (S1181): getSystemService / hasVibrator throw
            //   RuntimeException subtypes at most — log and continue.
            Log.w(TAG, "performHaptic failed: " + e.getMessage()); // mobsf-ignore: android_logging
        }
    }

    // v1.2.3 round-44 (E7, 设计债): 本方法的 ~300 行 switch 可重构为
    //   「haptic 类型 -> (timings, amplitudes, fallbackMs)」表驱动 + 统一
    //   派发，收益是纯简化。但每个 case 的分支链（PWLE 优先 -> 31+ 预定义 ->
    //   26+ 波形 -> 一锤子 fallback）细节各异，表驱动化回归面大、本类无
    //   自动化测试覆盖，本轮决定不做，在此标注设计债。
    private void performHapticInternal(android.os.Vibrator vibrator, String type) {
        switch (type) {
                case "BUTTON_PRESS":
                    if (Build.VERSION.SDK_INT >= 31) {
                        try {
                            android.os.VibrationEffect effect = android.os.VibrationEffect.createPredefined(
                                android.os.VibrationEffect.EFFECT_CLICK);
                            vibrator.vibrate(effect);
                        } catch (Exception e) { // v1.2.3 (S1181): vibrate() throws RuntimeException subtypes
                            fallbackVibrate(vibrator, 15);
                        }
                    } else {
                        fallbackVibrate(vibrator, 15);
                    }
                    break;

                case "PIECE_SELECT":
                    if (Build.VERSION.SDK_INT >= 26 && tryWaveformVibrate(vibrator, new float[]{0.0f, 0.3f, 0.0f}, new long[]{0, 30, 20})) {
                        // waveform sent
                    } else if (Build.VERSION.SDK_INT >= 31) {
                        try {
                            android.os.VibrationEffect effect = android.os.VibrationEffect.createPredefined(
                                android.os.VibrationEffect.EFFECT_TICK);
                            vibrator.vibrate(effect);
                        } catch (Exception e) { // v1.2.3 (S1181): vibrate() throws RuntimeException subtypes
                            fallbackVibrate(vibrator, 10);
                        }
                    } else {
                        fallbackVibrate(vibrator, 10);
                    }
                    break;

                case "PIECE_MOVE":
                    if (Build.VERSION.SDK_INT >= 26 && tryWaveformVibrate(vibrator, new float[]{0.0f, 0.5f, 0.0f}, new long[]{0, 40, 25})) {
                        // waveform sent
                    } else if (Build.VERSION.SDK_INT >= 31) {
                        try {
                            android.os.VibrationEffect effect = android.os.VibrationEffect.createPredefined(
                                android.os.VibrationEffect.EFFECT_HEAVY_CLICK);
                            vibrator.vibrate(effect);
                        } catch (Exception e) { // v1.2.3 (S1181): vibrate() throws RuntimeException subtypes
                            fallbackVibrate(vibrator, 25);
                        }
                    } else {
                        fallbackVibrate(vibrator, 25);
                    }
                    break;

                // v1.0.8 PHASE 26: piece-specific haptics for pawn (light quiver),
                //   queen (massive impact), king (heavy regal).
                // v1.0.8 PHASE 27: added knight (jump + crisp landing),
                //   bishop (smooth glide), rook (charge + impact) haptics so all
                //   six piece types have distinct, personality-matched feedback.
                case "PAWN_MOVE":
                    // Light quiver — three tiny ticks (the "瑟瑟发抖" shiver)
                    if (Build.VERSION.SDK_INT >= 26 && tryWaveformVibrate(vibrator, new float[]{0.0f, 0.15f, 0.05f, 0.15f, 0.05f, 0.15f, 0.0f}, new long[]{0, 12, 8, 12, 8, 12, 8})) {
                        // waveform sent
                    } else if (Build.VERSION.SDK_INT >= 26) {
                        try {
                            long[] timings = {0, 12, 8, 12, 8, 12};
                            int[] amplitudes = {0, 60, 20, 60, 20, 60};
                            vibrator.vibrate(android.os.VibrationEffect.createWaveform(timings, amplitudes, -1));
                        } catch (Exception e) { // v1.2.3 (S1181): vibrate() throws RuntimeException subtypes
                            fallbackVibrate(vibrator, 20);
                        }
                    } else {
                        fallbackVibrate(vibrator, 20);
                    }
                    break;

                case "KNIGHT_MOVE":
                    // Agile jump + crisp landing — a gentle lift-off ramp, a brief
                    // mid-air gap, then a sharp crisp "ding" tick (the L-shape
                    // parabolic jump + crisp ding landing from the sound/animation).
                    if (Build.VERSION.SDK_INT >= 26 && tryWaveformVibrate(vibrator, new float[]{0.0f, 0.35f, 0.1f, 0.7f, 0.0f}, new long[]{0, 30, 40, 25, 15})) {
                        // PWLE: ramp up (lift-off) → gap (mid-air) → sharp peak (landing ding)
                    } else if (Build.VERSION.SDK_INT >= 26) {
                        try {
                            long[] timings = {0, 30, 40, 25};
                            int[] amplitudes = {0, 100, 30, 200};
                            vibrator.vibrate(android.os.VibrationEffect.createWaveform(timings, amplitudes, -1));
                        } catch (Exception e) { // v1.2.3 (S1181): vibrate() throws RuntimeException subtypes
                            fallbackVibrate(vibrator, 60);
                        }
                    } else {
                        fallbackVibrate(vibrator, 60);
                    }
                    break;

                case "BISHOP_MOVE":
                    // Sharp smooth glide — a single smooth swell (no hard peak);
                    // the bishop slides swiftly and cleanly along the diagonal.
                    // Matches the sawtooth-glide + filter-sweep sound (270ms).
                    if (Build.VERSION.SDK_INT >= 26 && tryWaveformVibrate(vibrator, new float[]{0.0f, 0.4f, 0.45f, 0.2f, 0.0f}, new long[]{0, 40, 50, 40, 20})) {
                        // PWLE: smooth ramp up → smooth ramp down (bell-curve, no tick)
                    } else if (Build.VERSION.SDK_INT >= 26) {
                        try {
                            long[] timings = {0, 40, 50, 40};
                            int[] amplitudes = {0, 120, 140, 60};
                            vibrator.vibrate(android.os.VibrationEffect.createWaveform(timings, amplitudes, -1));
                        } catch (Exception e) { // v1.2.3 (S1181): vibrate() throws RuntimeException subtypes
                            fallbackVibrate(vibrator, 70);
                        }
                    } else {
                        fallbackVibrate(vibrator, 70);
                    }
                    break;

                case "ROOK_MOVE":
                    // Fierce charge-dash-impact — a low charge rumble, a brief dash
                    // gap, then a heavy impact thud (matches the 3-stage rook sound
                    // and the light board shake on landing).
                    if (Build.VERSION.SDK_INT >= 26 && tryWaveformVibrate(vibrator, new float[]{0.0f, 0.5f, 0.15f, 0.85f, 0.3f, 0.5f, 0.0f}, new long[]{0, 25, 35, 60, 25, 40, 20})) {
                        // PWLE: low charge → gap (dash whoosh) → heavy impact thud
                    } else if (Build.VERSION.SDK_INT >= 26) {
                        try {
                            long[] timings = {0, 25, 35, 60, 25, 40};
                            int[] amplitudes = {0, 150, 40, 255, 80, 150};
                            vibrator.vibrate(android.os.VibrationEffect.createWaveform(timings, amplitudes, -1));
                        } catch (Exception e) { // v1.2.3 (S1181): vibrate() throws RuntimeException subtypes
                            fallbackVibrate(vibrator, 120);
                        }
                    } else {
                        fallbackVibrate(vibrator, 120);
                    }
                    break;

                case "QUEEN_MOVE":
                    // Massive impact — the "铿锵有声、掷地有声" resounding slam
                    if (Build.VERSION.SDK_INT >= 26 && tryWaveformVibrate(vibrator, new float[]{0.0f, 0.8f, 0.3f, 1.0f, 0.2f, 0.7f, 0.0f}, new long[]{0, 60, 40, 120, 50, 80, 40})) {
                        // waveform sent
                    } else if (Build.VERSION.SDK_INT >= 26) {
                        try {
                            long[] timings = {0, 60, 40, 120, 50, 80};
                            int[] amplitudes = {0, 200, 80, 255, 130, 180};
                            vibrator.vibrate(android.os.VibrationEffect.createWaveform(timings, amplitudes, -1));
                        } catch (Exception e) { // v1.2.3 (S1181): vibrate() throws RuntimeException subtypes
                            fallbackVibrate(vibrator, 300);
                        }
                    } else {
                        fallbackVibrate(vibrator, 300);
                    }
                    break;

                case "KING_MOVE":
                    // Heavy regal — four measured thuds (the "威严庄重" solemn steps)
                    if (Build.VERSION.SDK_INT >= 26 && tryWaveformVibrate(vibrator, new float[]{0.0f, 0.6f, 0.2f, 0.6f, 0.2f, 0.6f, 0.2f, 0.6f, 0.0f}, new long[]{0, 50, 60, 50, 60, 50, 60, 50, 40})) {
                        // waveform sent
                    } else if (Build.VERSION.SDK_INT >= 26) {
                        try {
                            long[] timings = {0, 50, 60, 50, 60, 50, 60, 50};
                            int[] amplitudes = {0, 180, 60, 180, 60, 180, 60, 180};
                            vibrator.vibrate(android.os.VibrationEffect.createWaveform(timings, amplitudes, -1));
                        } catch (Exception e) { // v1.2.3 (S1181): vibrate() throws RuntimeException subtypes
                            fallbackVibrate(vibrator, 250);
                        }
                    } else {
                        fallbackVibrate(vibrator, 250);
                    }
                    break;

                case "PIECE_CAPTURE":
                    if (Build.VERSION.SDK_INT >= 26 && tryWaveformVibrate(vibrator, new float[]{0.0f, 0.6f, 0.2f, 0.6f, 0.0f}, new long[]{0, 30, 20, 30, 20})) {
                        // waveform sent
                    } else if (Build.VERSION.SDK_INT >= 31) {
                        try {
                            vibrator.vibrate(android.os.VibrationEffect.createPredefined(
                                android.os.VibrationEffect.EFFECT_DOUBLE_CLICK));
                        } catch (Exception e) { // v1.2.3 (S1181): vibrate() throws RuntimeException subtypes
                            fallbackVibrate(vibrator, 40);
                        }
                    } else {
                        fallbackVibrate(vibrator, 40);
                    }
                    break;

                case "SLIDER_DRAG":
                    if (Build.VERSION.SDK_INT >= 26 && tryWaveformVibrate(vibrator, new float[]{0.0f, 0.15f, 0.0f}, new long[]{0, 15, 10})) {
                        // waveform sent
                    } else {
                        fallbackVibrate(vibrator, 8);
                    }
                    break;

                case "TAB_SWITCH":
                    if (Build.VERSION.SDK_INT >= 31) {
                        try {
                            vibrator.vibrate(android.os.VibrationEffect.createPredefined(
                                android.os.VibrationEffect.EFFECT_CLICK));
                        } catch (Exception e) { // v1.2.3 (S1181): vibrate() throws RuntimeException subtypes
                            fallbackVibrate(vibrator, 20);
                        }
                    } else {
                        fallbackVibrate(vibrator, 20);
                    }
                    break;

                case "TOGGLE_ON":
                    if (Build.VERSION.SDK_INT >= 26 && tryWaveformVibrate(vibrator, new float[]{0.0f, 0.2f, 0.5f, 0.0f}, new long[]{0, 30, 30, 20})) {
                        // waveform sent
                    } else {
                        fallbackVibrate(vibrator, 30);
                    }
                    break;

                case "TOGGLE_OFF":
                    if (Build.VERSION.SDK_INT >= 26 && tryWaveformVibrate(vibrator, new float[]{0.0f, 0.5f, 0.2f, 0.0f}, new long[]{0, 30, 30, 20})) {
                        // waveform sent
                    } else {
                        fallbackVibrate(vibrator, 20);
                    }
                    break;

                case "CHECK_ALERT":
                    if (Build.VERSION.SDK_INT >= 26 && tryWaveformVibrate(vibrator, new float[]{0.0f, 0.8f, 0.3f, 0.8f, 0.3f, 0.8f, 0.0f}, new long[]{0, 50, 30, 50, 30, 50, 30})) {
                        // waveform sent
                    } else if (Build.VERSION.SDK_INT >= 26) {
                        try {
                            long[] timings = {0, 50, 30, 50, 30, 50};
                            int[] amplitudes = {0, 255, 100, 255, 100, 255};
                            vibrator.vibrate(android.os.VibrationEffect.createWaveform(timings, amplitudes, -1));
                        } catch (Exception e) { // v1.2.3 (S1181): vibrate() throws RuntimeException subtypes
                            fallbackVibrate(vibrator, 200);
                        }
                    } else {
                        fallbackVibrate(vibrator, 200);
                    }
                    break;

                case "GAME_OVER":
                    if (Build.VERSION.SDK_INT >= 26 && tryWaveformVibrate(vibrator, new float[]{0.0f, 0.6f, 0.3f, 0.8f, 0.1f, 0.0f}, new long[]{0, 100, 50, 200, 80, 50})) {
                        // waveform sent
                    } else if (Build.VERSION.SDK_INT >= 26) {
                        try {
                            long[] timings = {0, 100, 50, 200, 80};
                            int[] amplitudes = {0, 200, 100, 255, 30};
                            vibrator.vibrate(android.os.VibrationEffect.createWaveform(timings, amplitudes, -1));
                        } catch (Exception e) { // v1.2.3 (S1181): vibrate() throws RuntimeException subtypes
                            fallbackVibrate(vibrator, 400);
                        }
                    } else {
                        fallbackVibrate(vibrator, 400);
                    }
                    break;

                // v1.0.8 PHASE 28: CASTLE and PROMOTION haptics (previously fell to
                //   the 15ms default — castling felt LESS tactile than a normal move,
                //   promotion had no celebratory feedback).
                // v1.0.8 PHASE 29: CASTLE redesigned to match the new rapid "snap +
                //   slam" sound (playCastleRookMove in ui.js). The old pattern
                //   (40-30-50ms, amplitudes 160/50/200) was too gentle and too slow
                //   for the new impactful sound. New pattern mirrors the two-stage
                //   audio design:
                //     Stage 1 (0-35ms): sharp intense snap — amplitude 255 (max),
                //                       matching the 110Hz thump + noise crack
                //     Stage 2 (45-105ms): heavy rumble slam — amplitude 220,
                //                         matching the sawtooth down-sweep + shimmer
                //   Total ~105ms (vs old 120ms) — tighter, more decisive.
                //   The "威严的迅猛" (majestic rapidity) feel: the king commands,
                //   the rook obeys instantly with a heavy thud.
                case "CASTLE":
                    // Two-stage snap + slam — synchronized with playCastleRookMove
                    if (Build.VERSION.SDK_INT >= 26 && tryWaveformVibrate(vibrator, new float[]{0.0f, 1.0f, 0.3f, 0.85f, 0.0f}, new long[]{0, 35, 10, 60, 15})) {
                        // waveform sent
                    } else if (Build.VERSION.SDK_INT >= 26) {
                        try {
                            long[] timings = {0, 35, 10, 60};
                            int[] amplitudes = {0, 255, 80, 220};
                            vibrator.vibrate(android.os.VibrationEffect.createWaveform(timings, amplitudes, -1));
                        } catch (Exception e) { // v1.2.3 (S1181): vibrate() throws RuntimeException subtypes
                            fallbackVibrate(vibrator, 105);
                        }
                    } else {
                        fallbackVibrate(vibrator, 105);
                    }
                    break;

                case "PROMOTION":
                    // Celebratory ascending triad — three rising pulses
                    if (Build.VERSION.SDK_INT >= 26 && tryWaveformVibrate(vibrator, new float[]{0.0f, 0.3f, 0.15f, 0.5f, 0.2f, 0.8f, 0.0f}, new long[]{0, 30, 20, 30, 20, 50, 20})) {
                        // waveform sent
                    } else if (Build.VERSION.SDK_INT >= 26) {
                        try {
                            long[] timings = {0, 30, 20, 30, 20, 50};
                            int[] amplitudes = {0, 80, 30, 140, 50, 220};
                            vibrator.vibrate(android.os.VibrationEffect.createWaveform(timings, amplitudes, -1));
                        } catch (Exception e) { // v1.2.3 (S1181): vibrate() throws RuntimeException subtypes
                            fallbackVibrate(vibrator, 100);
                        }
                    } else {
                        fallbackVibrate(vibrator, 100);
                    }
                    break;

                default:
                    fallbackVibrate(vibrator, 15);
                    break;
            }
    }

    // v1.0.8 PHASE 28 (bug fix): the waveform helper now returns boolean (true
    //   if the multi-stage pattern vibrated, false if the caller should fall
    //   back to a simpler one-shot/predefined effect).
    // v1.2.3 round-20 (known-issue E-3): previously probed hidden PWLE
    //   reflection (VibrationEffect.Composition.startPwle / addPwleRamp);
    //   those methods are NOT in any public Android SDK (Composition only
    //   exposes addPrimitive / compose), so the reflection always failed.
    // v1.2.3 round-23 (Q11+Q17 fix — first-principles): replaced the dead
    //   PWLE reflection with the PUBLIC VibrationEffect.createWaveform(
    //   long[], int[], int) API (available since API 26). The float[]
    //   amplitudes (0..1) are scaled to int[] (0..255) and the long[]
    //   durations are passed through verbatim. This preserves the multi-
    //   stage envelope semantics (lift-off / gap / peak / release) without
    //   depending on hidden APIs and without per-call reflection overhead.
    //   Method is static because it touches no instance state (SonarCloud
    //   java:S2696 — Q17).
    private static boolean tryWaveformVibrate(Vibrator vibrator, float[] amplitudes, long[] durations) {
        if (amplitudes == null || durations == null
                || amplitudes.length != durations.length
                || amplitudes.length == 0) {
            return false;
        }
        if (Build.VERSION.SDK_INT < 26) {
            // createWaveform(int[]) requires API 26+. Caller will fall
            // through to fallbackVibrate(Vibrator, long) which uses
            // the deprecated vibrate(long) on older API levels.
            return false;
        }
        try {
            long[] timings = new long[durations.length];
            int[] amps = new int[durations.length];
            for (int i = 0; i < durations.length; i++) {
                timings[i] = durations[i];
                // Clamp amplitude to [0, 255]. Float input is in [0.0, 1.0]
                // but defensive clamping guards against caller overflow.
                // v1.2.3 round-29 (PR52 S3358): replace nested ternary with
                //   Math.max(0, Math.min(255, a)) — same semantics, clearer intent.
                int a = Math.round(amplitudes[i] * 255f);
                amps[i] = Math.max(0, Math.min(255, a));
            }
            vibrator.vibrate(VibrationEffect.createWaveform(timings, amps, -1));
            return true;
        } catch (Exception e) {
            // v1.2.3 (S1181): vibrate() throws RuntimeException subtypes
            //   (e.g. IllegalStateException when the service is unavailable).
            //   Haptic is best-effort; tell the caller to fall back.
            Log.d(TAG, "Waveform vibrate failed, will fall back: " + e.getMessage()); // mobsf-ignore: android_logging
            return false;
        }
    }

    private static void fallbackVibrate(Vibrator vibrator, long durationMs) {
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                vibrator.vibrate(VibrationEffect.createOneShot(durationMs, 128));
            } else {
                vibrator.vibrate(durationMs);
            }
        } catch (Exception e) {
            // v1.2.3 (S1181 narrowed): vibrate(long) / vibrate(VibrationEffect)
            //   on broken OEM driver stacks throw RuntimeException subtypes;
            //   haptic is best-effort, so stay silent.
        }
    }
}
