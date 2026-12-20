package com.Regalia;

/*
 * Regalia - Engine Config Helper
 * Copyright (C) 2026 Regalia
 *
 * Engine configuration patterns derived from DroidFish (EngineOptionsDialog.java)
 * Copyright (C) Peter Österlund (original DroidFish logic)
 * Modifications Copyright (C) 2026 Regalia
 *
 * AI-GEN: AI assisted + DroidFish source code logic reference
 * This code was AI-assisted and has been reviewed for GPL v3 compliance.
 *
 * v1.2.0 Phase 81: Extracted from StockfishNative.java to reduce God Module size.
 *                   Encapsulates engine configuration: setAutoConfig, hardware detection
 *                   (big.LITTLE aware), applySettings, UCI option setters (Threads/Hash/
 *                   Move Overhead/MultiPV/Ponder/ShowWDL/Skill Level/UCI_LimitStrength/
 *                   UCI_Elo), game difficulty mapping (1-7 → ELO), and forceFullStrength
 *                   for evaluation/hint searches. All @JavascriptInterface signatures are
 *                   preserved as thin delegates on StockfishNative.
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
import android.util.Log;

/**
 * EngineConfigHelper — 引擎配置辅助类 (v1.2.0 Phase 81)
 *
 * 职责:
 *   - 自动/手动配置切换 (setAutoConfig)
 *   - 硬件检测与配置 (detectHardwareAndConfigure — big.LITTLE 感知)
 *   - 应用所有引擎设置到 UCI (applySettings)
 *   - UCI 选项设置器 (Threads/Hash/MoveOverhead/MultiPV/Ponder/ShowWDL/
 *     SkillLevel/UCI_LimitStrength/UCI_Elo)
 *   - 游戏难度映射 (setGameDifficulty — 1-7 级 → ELO_MAP)
 *   - 强制全强度 (forceFullStrength — 用于评估/提示搜索)
 *
 * 设计原则:
 *   - 所有 @JavascriptInterface 方法签名在 StockfishNative 中保持不变（薄委托）
 *   - 通过 Callbacks 接口访问 StockfishNative 的引擎状态、字段写入器和 UCI 操作
 *   - 字段写入器（setThreadsField 等）仅更新字段 + 持久化，不发送 UCI 命令
 *     （UCI 命令由本类的业务逻辑负责发送，避免双重发送）
 *
 * 安全设计:
 *   - threads 上限 2×CPU 核心（v1.1.2 Phase 69 UCI 指南 §1.1）
 *   - hash 上限 50% JVM 堆（v1.1.2 Phase 69 UCI 指南 §1.2）
 *   - moveOverhead 上限 1000ms（v1.1.2 Phase 69 UCI 指南 §2.2）
 *   - multiPV 上限 8（v1.1.2 Phase 69 UCI 指南 §2.1）
 *   - skillLevel 0-20, elo 1320-3190 (UI strength-slider domain; UCI engine capability domain)
 *   - detectBigCoreCount 结果缓存（CPU 拓扑在设备生命周期内不变）
 */
public class EngineConfigHelper {
    /** round-98 (Sonar #24): UCI option name, previously duplicated 5x. */
    private static final String OPT_THREADS = "Threads";
    /** v1.2.4 round-168 (B07c): one prefix for the three UCI_Elo writes. */
    private static final String UCI_SETOPTION_ELO_PREFIX = "setoption name UCI_Elo value ";
    private static final String TAG = "EngineConfigHelper";

    private final Context context;
    private final Callbacks callbacks;

    /**
     * v18.4.0: ELO_MAP synced with JS ELO_MATCH for consistent level display.
     * Moved from StockfishNative.java in v1.2.0 Phase 81 — only used by
     * setGameDifficulty(), so co-locating reduces StockfishNative's footprint.
     * Index 0 unused (1-based level alignment placeholder); indices 1-6 map to
     * ELO 1320/1694/2068/2442/2816/3190 (round-129: level 1 = the engine's declared
 * UCI_Elo minimum, level 6 = its maximum, evenly divided in between).
     *
     * v1.2.3 round-44 (C10): removed dead index 7 (2800). Level 7 semantics are
     * "full strength" — setGameDifficulty's else branch disables
     * UCI_LimitStrength and never looks up ELO_MAP[7] (the outer guard restricts
     * lookups to [1,6]). grep confirmed no index-7 references. Index 0 is kept
     * as a placeholder so level numbers align 1:1 with array indices.
     */
    // v1.2.4 round-129: levels 1-6 span Stockfish's declared UCI_Elo range
    //   (1320..3190) evenly — step = (3190-1320)/5 = 374. Kept byte-identical to the JS
    //   ELO_MATCH in game-logic.js.
    private static final int[] ELO_MAP = {0, 1320, 1694, 2068, 2442, 2816, 3190};

    /**
     * v1.0.2 PERF (audit): cache detectBigCoreCount() result — CPU topology
     * is fixed for the device's lifetime, no need to re-parse /proc/cpuinfo
     * every time detectHardwareAndConfigure() is called.
     */
    private volatile int _cachedBigCoreCount = -1;

    // v1.2.4 round-184 (F-08): the (limitElo, elo, skillLevel) triple most recently
    //   persisted AND dispatched by setGameDifficulty(). Guarded by _engineOptionSendLock.
    //   _difficultyApplied=false means unknown/stale so the next call always re-sends.
    //   Invalidated by clearLastApplied(), applySettings() and every explicit strength
    //   setter (skills / limitElo / elo / import) so a new engine process or a changed
    //   option always receives a fresh setoption pair before the next AI move.
    private boolean _difficultyApplied = false;
    private boolean _lastDifficultyLimitElo = false;
    private int _lastDifficultyElo = -1;
    private int _lastDifficultySkill = -1;

    /** round-184 (F-08): caller holds _engineOptionSendLock. Checks the stored pair under
     *  _limitEloPairLock (same lock order as the send path) and the last dispatched triple. */
    private boolean difficultyMatchesLocked(boolean targetLimit, int targetElo, int targetSkill) {
        if (!_difficultyApplied) return false;
        if (_lastDifficultyLimitElo != targetLimit || _lastDifficultyElo != targetElo
                || _lastDifficultySkill != targetSkill) return false;
        synchronized (_limitEloPairLock) {
            return callbacks.getEngineLimitElo() == targetLimit && callbacks.getEngineElo() == targetElo;
        }
    }

    /** round-184 (F-08): caller holds _engineOptionSendLock. Records a dispatched triple. */
    private void recordDifficultyLocked(boolean limitElo, int elo, int skillLevel) {
        _difficultyApplied = true;
        _lastDifficultyLimitElo = limitElo;
        _lastDifficultyElo = elo;
        _lastDifficultySkill = skillLevel;
    }

    /** round-184 (F-08): caller holds _engineOptionSendLock. Any explicit write or failed
     *  send invalidates the record so the next setGameDifficulty() re-dispatches. */
    private void invalidateDifficultyLocked() {
        _difficultyApplied = false;
    }

    /**
     * v1.2.3 round-44 (C8): hardware-detection in-flight dedup guard.
     * After detectHardwareAndConfigure was made asynchronous, rapid repeated
     * setAutoConfig(true) calls only need one detection run (the result is
     * idempotent); duplicate triggers are dropped.
     */
    private final java.util.concurrent.atomic.AtomicBoolean _detectInFlight =
            new java.util.concurrent.atomic.AtomicBoolean(false);
    /** Single synchronisation boundary shared by setAutoConfig and the
     *  detection publish step.
     *
     *  v1.2.4 round-100 (T-13): the generation counter that used to sit next
     *  to this lock is GONE — it was DEAD code. round-97 (A05) had already
     *  proved the counter can never identify a superseded detection (a
     *  second setAutoConfig(true) bumps it but is de-duplicated by
     *  _detectInFlight, so the ONLY in-flight detection would be discarded
     *  as "superseded" while the switch was still ON). The property that
     *  actually matters — "an in-flight detection must not write back after
     *  the user turned autoConfig OFF" — is enforced by the publish step
     *  re-reading isAutoConfigEnabled() UNDER THIS LOCK (see
     *  doDetectHardwareAndConfigure). */
    private final Object _autoConfigLock = new Object();
    // v1.2.4 round-105 (T-03): every Threads/Hash SEND is serialised here, and
    //   every read-then-send site reads INSIDE this lock. CodeRabbit PR#68 Minor:
    //   the background autoConfig-OFF restore read callbacks.getEngineThreads()
    //   and then called sendSetOptionAndWait, while setEngineThreads() /
    //   setEngineHash() take NO lock -- so the restore could read 2, an explicit
    //   write could persist and send 4, and the restore would then still send its
    //   already-read 2. Manual field 4, live engine 2, until the next apply.
    //   Rule: persist OUTSIDE the lock (so a reader that wins the lock already
    //   sees the new value), read + send INSIDE it (so a setter that persists
    //   later blocks until the reader has sent, and its own send lands last).
    //   All four interleavings therefore end on the explicit value.
    //   Lock order: _autoConfigLock -> _engineOptionSendLock -> _readyOkLock.
    //   One direction only: no site takes _autoConfigLock while holding this.
    //   _engineOptionSendLock is deliberately NOT _autoConfigLock -- taking that
    //   in the setters would make the JS bridge thread wait for the whole restore
    //   task (all sendSetOptionAndWait calls), which is exactly the blocking the
    //   background restore was introduced to avoid.
    private final Object _engineOptionSendLock = new Object();
    // v1.2.4 round-138: the LimitStrength/Elo PAIR — a reader must never see the new switch with
    //   the old Elo. Lock order: _engineOptionSendLock -> _limitEloPairLock.
    private final Object _limitEloPairLock = new Object();

    /**
     * v1.2.4 round-138: a replaced batch must stop accepting late confirmations — a readyok that
     *   arrives after a newer batch took over may only confirm the CURRENT one.
     */
    private void replaceLastBatch(OptionBatchResult next) {
        final OptionBatchResult prev = _lastBatch;
        _lastBatch = next;
        if (prev != null) prev.markReplaced();
    }

    // v1.2.4 round-123 (R123-09): the Threads/Hash values that were LAST
    //   actually written to the live engine. The manual preference fields
    //   (engineThreads / engineHash) are NOT a mirror of the engine: with
    //   autoConfig on, the engine runs the DETECTED values while the
    //   preferences still hold the manual ones (round-94 P1-11 forbids
    //   writing the detected values back), so the page showed a number the
    //   engine was not using. These two fields are the honest mirror; 0
    //   means "nothing applied yet" (a valid Threads/Hash value is >= 1).
    private volatile int _lastAppliedThreads = 0;
    private volatile int _lastAppliedHash = 0;
    // v1.2.4 round-124 (B4): "last actually written" and "last confirmed" are kept
    //   apart. _lastApplied* stays the CONFIRMED value (what the page may report as
    //   in effect); _dispatched* is the value of the latest batch that was written
    //   but whose readyok has not arrived yet.
    private volatile int _dispatchedThreads = 0;
    private volatile int _dispatchedHash = 0;
    private volatile OptionBatchResult _lastBatch = null;
    private volatile int _lastBatchThreadsIdx = -1;
    private volatile int _lastBatchHashIdx = -1;

    /** 回调接口 — 由 StockfishNative 实现 */
    public interface Callbacks {
        // ----- 引擎状态查询 -----
        boolean isEngineReady();
        boolean isAutoConfigEnabled();
        int getEngineThreads();
        int getEngineHash();
        int getEngineMoveOverhead();
        int getEngineMultiPV();
        boolean getEnginePonder();
        boolean getEngineShowWDL();
        int getEngineSkillLevel();
        boolean getEngineLimitElo();
        int getEngineElo();

        // ----- 字段写入器（更新字段 + 持久化，不发送 UCI 命令） -----
        // v1.2.4 round-87 (T-28): the field writers now REPORT whether the
        //   value was accepted for persistence. They used to return void, so a
        //   failed write was indistinguishable from a successful one and the
        //   user was told nothing. `true` means "accepted for persistence"
        //   (the SharedPreferences apply() is asynchronous, so a later disk
        //   failure is not observable here) -- `false` means the write was
        //   rejected outright.
        boolean setThreadsField(int v);
        // v1.2.4 round-87 (T-28): the field writers now REPORT whether the
        //   value was accepted for persistence. They used to return void, so a
        //   failed write was indistinguishable from a successful one and the
        //   user was told nothing. `true` means "accepted for persistence"
        //   (the SharedPreferences apply() is asynchronous, so a later disk
        //   failure is not observable here) -- `false` means the write was
        //   rejected outright.
        boolean setHashField(int v);
        // v1.2.4 round-87 (T-28): the field writers now REPORT whether the
        //   value was accepted for persistence. They used to return void, so a
        //   failed write was indistinguishable from a successful one and the
        //   user was told nothing. `true` means "accepted for persistence"
        //   (the SharedPreferences apply() is asynchronous, so a later disk
        //   failure is not observable here) -- `false` means the write was
        //   rejected outright.
        boolean setMoveOverheadField(int v);
        // v1.2.4 round-87 (T-28): the field writers now REPORT whether the
        //   value was accepted for persistence. They used to return void, so a
        //   failed write was indistinguishable from a successful one and the
        //   user was told nothing. `true` means "accepted for persistence"
        //   (the SharedPreferences apply() is asynchronous, so a later disk
        //   failure is not observable here) -- `false` means the write was
        //   rejected outright.
        boolean setMultiPVField(int v);
        // v1.2.4 round-87 (T-28): the field writers now REPORT whether the
        //   value was accepted for persistence. They used to return void, so a
        //   failed write was indistinguishable from a successful one and the
        //   user was told nothing. `true` means "accepted for persistence"
        //   (the SharedPreferences apply() is asynchronous, so a later disk
        //   failure is not observable here) -- `false` means the write was
        //   rejected outright.
        boolean setPonderField(boolean v);
        // v1.2.4 round-87 (T-28): the field writers now REPORT whether the
        //   value was accepted for persistence. They used to return void, so a
        //   failed write was indistinguishable from a successful one and the
        //   user was told nothing. `true` means "accepted for persistence"
        //   (the SharedPreferences apply() is asynchronous, so a later disk
        //   failure is not observable here) -- `false` means the write was
        //   rejected outright.
        boolean setShowWDLField(boolean v);
        // v1.2.4 round-87 (T-28): the field writers now REPORT whether the
        //   value was accepted for persistence. They used to return void, so a
        //   failed write was indistinguishable from a successful one and the
        //   user was told nothing. `true` means "accepted for persistence"
        //   (the SharedPreferences apply() is asynchronous, so a later disk
        //   failure is not observable here) -- `false` means the write was
        //   rejected outright.
        boolean setSkillLevelField(int v);
        // v1.2.4 round-87 (T-28): the field writers now REPORT whether the
        //   value was accepted for persistence. They used to return void, so a
        //   failed write was indistinguishable from a successful one and the
        //   user was told nothing. `true` means "accepted for persistence"
        //   (the SharedPreferences apply() is asynchronous, so a later disk
        //   failure is not observable here) -- `false` means the write was
        //   rejected outright.
        boolean setLimitEloField(boolean v);
        // v1.2.4 round-87 (T-28): the field writers now REPORT whether the
        //   value was accepted for persistence. They used to return void, so a
        //   failed write was indistinguishable from a successful one and the
        //   user was told nothing. `true` means "accepted for persistence"
        //   (the SharedPreferences apply() is asynchronous, so a later disk
        //   failure is not observable here) -- `false` means the write was
        //   rejected outright.
        boolean setEloField(int v);
        // v1.2.4 round-87 (T-28): the field writers now REPORT whether the
        //   value was accepted for persistence. They used to return void, so a
        //   failed write was indistinguishable from a successful one and the
        //   user was told nothing. `true` means "accepted for persistence"
        //   (the SharedPreferences apply() is asynchronous, so a later disk
        //   failure is not observable here) -- `false` means the write was
        //   rejected outright.
        boolean setAutoConfigField(boolean v);

        // ----- 引擎操作 -----
        boolean engineSupportsOption(String name);
        // v1.2.4 round-124 (B4): the blocking handshake now REPORTS whether the
        //   readyok confirmed the write (true = ACKNOWLEDGED). A caller must not
        //   record a value the engine never took.
        boolean sendSetOptionAndWait(String name, String value);
        /**
         * v1.2.4 round-112 (O-03): send a BATCH of options with ONE
         * isready/readyok round-trip.
         *
         * The call does NOT wait for the readyok: blocking on the engine
         * while a search is running is what parks the caller until its
         * deadline expires while the running search starves for its own
         * readyok. The returned result carries the per-option outcome, so a
         * failed option can still be named instead of the whole batch
         * degrading into one opaque failure.
         */
        OptionBatchResult sendSetOptionBatch(java.util.List<OptionRequest> options);
        void sendUciCommand(String command);
        void notifyEngineInfo();
        void postJsCallback(String jsExpression);
        // v1.2.3: structured postJsCallback overload — JSON-encodes args via
        //   JSONArray so callers don't need to manually escape/concatenate.
        //   Matches StockfishNative.postJsCallback(String, Object...).
        void postJsCallback(String eventName, Object... args);
    }

    /**
     * v1.2.4 round-112 (O-03): one option of a batched setoption write.
     *
     * The batch replaces one "setoption + isready + wait for readyok" round
     * trip PER OPTION with a single round trip for the whole list, so the
     * options are collected first and written in one go. Name and value are
     * exactly what the per-option write used to send.
     */
    public static final class OptionRequest {
        public final String name;
        public final String value;

        public OptionRequest(String name, String value) {
            this.name = name;
            this.value = value;
        }
    }

    /**
     * v1.2.4 round-112 (O-03): the per-option outcome of a batched
     * setoption write.
     *
     * A batch must stay as diagnosable as the per-option writes it replaces:
     * a failure has to name the option that failed, not degrade into one
     * opaque "the batch failed". Every option therefore carries its own
     * status plus its name and value.
     */
    public static final class OptionBatchResult {
        /** The option was written to the engine. */
        public static final int SENT = 0;
        /** The write of this option failed (the engine was gone). */
        public static final int WRITE_FAILED = 1;
        /** The option was not written — the batch was aborted before it. */
        public static final int NOT_SENT = 2;

        public final int count;
        private final int[] status;
        private final String[] names;
        private final String[] values;
        private volatile boolean confirmed = false;
        private volatile boolean replaced = false;

        OptionBatchResult(java.util.List<OptionRequest> options) {
            this.count = options.size();
            this.status = new int[this.count];
            this.names = new String[this.count];
            this.values = new String[this.count];
            for (int i = 0; i < this.count; i++) {
                this.status[i] = NOT_SENT;
                this.names[i] = options.get(i).name;
                this.values[i] = options.get(i).value;
            }
        }

        void markSent(int index) {
            if (index >= 0 && index < count) status[index] = SENT;
        }

        void markWriteFailed(int index) {
            if (index >= 0 && index < count) status[index] = WRITE_FAILED;
        }

        /** Index of the option whose write failed, or -1 when there was none. */
        public int failedIndex() {
            for (int i = 0; i < count; i++) {
                if (status[i] == WRITE_FAILED) return i;
            }
            return -1;
        }

        /** Name of the option whose write failed, or null. */
        public String failedName() {
            final int i = failedIndex();
            return i < 0 ? null : names[i];
        }

        /** Value of the option whose write failed, or null. */
        public String failedValue() {
            final int i = failedIndex();
            return i < 0 ? null : values[i];
        }

        /**
         * v1.2.4 round-124 (B4): the distinguishable per-option outcome — a written
         * option is only DISPATCHED until the batch's readyok arrives.
         */
        public enum OptionState { NOT_SENT, WRITE_FAILED, SENT_UNCONFIRMED, ACKNOWLEDGED }

        public OptionState stateOf(int index) {
            if (index < 0 || index >= count) return OptionState.NOT_SENT;
            final int s = status[index];
            if (s == WRITE_FAILED) return OptionState.WRITE_FAILED;
            if (s == NOT_SENT) return OptionState.NOT_SENT;
            return confirmed ? OptionState.ACKNOWLEDGED : OptionState.SENT_UNCONFIRMED;
        }

        /** v1.2.4 round-124 (B3): whether the option at {@code index} reached the engine. */
        public boolean isSent(int index) {
            return index >= 0 && index < count && status[index] == SENT;
        }

        /** How many options actually reached the engine. */
        public int sentCount() {
            int sent = 0;
            for (int i = 0; i < count; i++) {
                if (status[i] == SENT) sent++;
            }
            return sent;
        }

        /** True once the engine confirmed the whole batch with its readyok. */
        public boolean isConfirmed() {
            return confirmed;
        }

        void setConfirmed(boolean value) {
            this.confirmed = value;
        }

        /** v1.2.4 round-138: a newer batch took over — a late readyok must not confirm this one. */
        synchronized void markReplaced() {
            this.replaced = true;
        }

        public boolean isReplaced() {
            return replaced;
        }

        /** Name of the last option of the batch (the failure boundary). */
        public String lastName() {
            return count == 0 ? null : names[count - 1];
        }

        /** Value of the last option of the batch (the failure boundary). */
        public String lastValue() {
            return count == 0 ? null : values[count - 1];
        }

        /** The per-option ledger, e.g. "Threads=4 | Hash=64 (WRITE FAILED)". */
        public String describe() {
            final StringBuilder sb = new StringBuilder();
            for (int i = 0; i < count; i++) {
                if (i > 0) sb.append(" | ");
                sb.append(names[i]).append('=').append(values[i]);
                if (status[i] == WRITE_FAILED) sb.append(" (WRITE FAILED)");
                else if (status[i] == NOT_SENT) sb.append(" (NOT SENT)");
            }
            return sb.toString();
        }
    }

    /**
     * v1.2.4 round-169 (#28/#55): the per-call outcome of applySettings().
     *   The boolean return value cannot tell "autoConfig dispatched the detected
     *   pair" from "autoConfig ran but the publish wrote nothing", nor "manual
     *   Threads/Hash were sent" from "nothing was sent because the engine died".
     *   The import receipt needs exactly that distinction, so every applySettings()
     *   call records one immutable ApplyDispatch for its caller.
     */
    public static final class ApplyDispatch {
        /** Neither the manual nor the autoConfig branch dispatched Threads/Hash. */
        public static final int MODE_NONE = 0;
        /** The manual Threads/Hash branch ran (autoConfig was off at the send boundary). */
        public static final int MODE_MANUAL = 1;
        /** The autoConfig detection branch owned Threads/Hash for this call. */
        public static final int MODE_AUTO = 2;

        /** The branch this call took for Threads/Hash: NONE, MANUAL or AUTO. */
        public final int mode;
        /** At least one option (any kind) was written to the engine by this call. */
        public final boolean dispatched;
        /** Threads was written by this call (manual batch or detected publish). */
        public final boolean threadsDispatched;
        /** Hash was written by this call (manual batch or detected publish). */
        public final boolean hashDispatched;
        /** autoConfig owned Threads for this call (the AUTO branch ran). */
        public final boolean autoConfigOwnedThreads;
        /** autoConfig owned Hash for this call (the AUTO branch ran). */
        public final boolean autoConfigOwnedHash;

        public static final ApplyDispatch NONE =
                new ApplyDispatch(MODE_NONE, false, false, false, false, false);

        public ApplyDispatch(int mode, boolean dispatched, boolean threadsDispatched,
                             boolean hashDispatched, boolean autoConfigOwnedThreads,
                             boolean autoConfigOwnedHash) {
            this.mode = mode;
            this.dispatched = dispatched;
            this.threadsDispatched = threadsDispatched;
            this.hashDispatched = hashDispatched;
            this.autoConfigOwnedThreads = autoConfigOwnedThreads;
            this.autoConfigOwnedHash = autoConfigOwnedHash;
        }

        /** How many of the autoConfig pair were actually written (0..2); -1 when autoConfig did not own them. */
        public int autoDispatchedCount() {
            if (!autoConfigOwnedThreads && !autoConfigOwnedHash) return -1;
            int n = 0;
            if (threadsDispatched) n++;
            if (hashDispatched) n++;
            return n;
        }
    }

    /** Per-call detection outcome bits (returned to THIS caller, never a shared field). */
    private static final int DETECT_THREADS_SENT = 1;
    private static final int DETECT_HASH_SENT = 2;
    private static final int DETECT_PAIR_SENT = DETECT_THREADS_SENT | DETECT_HASH_SENT;

    public EngineConfigHelper(Context context, Callbacks callbacks) {
        this.context = context.getApplicationContext();
        this.callbacks = callbacks;
    }

    // ===================== AUTO / MANUAL CONFIG =====================

    /**
     * v1.2.4 round-87 (T-28): report a failed persistence to the user.
     * The field writers return whether the value was accepted; when they did
     * not, the setting would silently not stick, so the user is told through
     * the existing toast path instead of finding the old value on the next
     * launch.
     */
    private boolean persistField(boolean accepted, String field) {
        if (accepted) return true;
        Log.w(TAG, "engine setting not persisted: " + field); // mobsf-ignore: android_logging
        callbacks.postJsCallback(
            "if(typeof showToast==='function'){showToast("
            + "typeof T==='function'?T('engine_config_save_failed')"
            + ":'Failed to save engine settings');}");
        return false;
    }

    /**
     * v1.2.4 round-139b: the settings import writes the PAIR once, under the same boundary as the
     *   panel entry. A null side is the field the file did not carry and is left untouched.
     *   Only the persisted values change here — the engine parameters are sent by the
     *   applySettings() that follows.
     */
    public boolean[] setLimitEloPairFromImport(Boolean enabled, Integer elo) {
        synchronized (_limitEloPairLock) {
            // v1.2.4 round-139d: write ONLY the sides the file carried — reading the missing
            //   side here and writing it back clobbered a concurrent panel setElo(), which
            //   does not take this lock.
            // v1.2.4 round-139g: return each side's save result so the import receipt can stop
            //   reporting a refused preference write as applied. A side the file did not
            //   carry reports true (nothing was written).
            boolean limitSaved = true;
            boolean eloSaved = true;
            if (enabled != null) limitSaved = persistField(callbacks.setLimitEloField(enabled.booleanValue()), PREF_LIMIT_ELO);
            if (elo != null) {
                int value = elo.intValue();
                if (value < ELO_MIN) value = ELO_MIN;
                if (value > ELO_MAX) value = ELO_MAX;
                eloSaved = persistField(callbacks.setEloField(value), "elo");
            }
            return new boolean[] { limitSaved, eloSaved };
        }
    }

    /**
     * v1.2.4 round-138: the settings import must flip the switch under the SAME boundary as
     *   setAutoConfig() — a detection that already read ON must not publish after the import
     *   turned it OFF. Only the switch is written here; the import applies its own batch.
     */
    public boolean setAutoConfigFromImport(boolean enabled) {
        synchronized (_autoConfigLock) {
            return persistField(callbacks.setAutoConfigField(enabled), "autoConfig");
        }
    }

    /**
     * Enable or disable auto-config. When enabled and engine is ready, triggers
     * hardware detection to set optimal Threads/Hash values.
     */
    public void setAutoConfig(boolean enabled) {
        // v1.2.4 round-95 (C5 / CodeRabbit Minor): the switch change and
        //   the manual-value restore happen under ONE lock that the detection
        //   publish step also holds. _detectInFlight only de-duplicates
        //   launches; it never CANCELS a running task, so the in-flight
        //   detection could still send auto-detected Threads/Hash after
        //   autoConfig was disabled.
        // v1.2.4 round-100 (T-13): the generation bump is gone together with
        //   the dead _detectGeneration field it fed. The ON -> OFF guard is
        //   the publish step's isAutoConfigEnabled() re-read UNDER THIS LOCK,
        //   not a counter.
        // v1.2.4 round-103 (T-19): the manual-value restore no longer runs on the
        //   CALLER's thread. Each sendSetOptionAndWait waits for its own readyok
        //   (up to 3s), so turning autoConfig OFF held _autoConfigLock AND the JS
        //   bridge thread for ~6s - a search already in progress could not get its
        //   readyok back in time. The switch state is still flipped under the lock
        //   (the detection publish step re-reads isAutoConfigEnabled() under the
        //   same lock, so an in-flight detection still cannot publish after the
        //   switch went OFF); only the UCI restore moves to a background thread.
        final boolean _restoreManual;
        synchronized (_autoConfigLock) {
            // v1.2.4 round-184 (F-01): a refused persist aborts the whole switch change —
            //   no "Auto config enabled/disabled" success log, no detection launch, no
            //   manual-restore thread for a state that was never saved.
            if (!persistField(callbacks.setAutoConfigField(enabled), "autoConfig")) return;
            Log.i(TAG, "Auto config " + (enabled ? "enabled" : "disabled"));
            _restoreManual = !enabled && callbacks.isEngineReady();
            if (enabled && callbacks.isEngineReady()) {
                detectHardwareAndConfigureAsync();
            }
        }
        if (_restoreManual) {
            // v1.2.4 round-94 (P1-11): turning autoConfig OFF must restore the
            //   user's MANUAL Threads/Hash to the LIVE engine, not just persist a
            //   flag. It still runs UNDER _autoConfigLock so it cannot interleave
            //   with the detection publish step (round-95 C5 invariant preserved).
            Thread t = new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        synchronized (_autoConfigLock) {
                            // v1.2.4 round-104 (T-07): re-read the switch UNDER THIS LOCK.
                            //   The user may have turned autoConfig back ON while this
                            //   restore was still queued; the old code only checked engine
                            //   readiness, so a stale restore could push MANUAL
                            //   Threads/Hash AFTER a fresh detection had already published
                            //   the auto values — leaving the live engine on manual values
                            //   while the switch says ON. Still OFF -> restore proceeds.
                            if (callbacks.isAutoConfigEnabled()) return;
                            if (!callbacks.isEngineReady()) return;
                            // v1.2.4 round-105 (T-03): read + send atomically w.r.t. the
                            //   explicit setters -- see _engineOptionSendLock.
                            synchronized (_engineOptionSendLock) {
                                // v1.2.4 round-112 (O-03): ONE batch, ONE round
                                //   trip. The restore used to wait for two
                                //   readyoks (up to 6s) on this background
                                //   thread; it now only writes the options.
                                final int restoreThreads = callbacks.getEngineThreads();
                                final int restoreHash = callbacks.getEngineHash();
                                final java.util.List<OptionRequest> restore =
                                        new java.util.ArrayList<OptionRequest>();
                                restore.add(new OptionRequest(OPT_THREADS,
                                        String.valueOf(restoreThreads)));
                                restore.add(new OptionRequest("Hash",
                                        String.valueOf(restoreHash)));
                                final OptionBatchResult restored = callbacks.sendSetOptionBatch(restore);
                                // v1.2.4 round-124 (B3): record PER OPTION. The
                                //   all-or-nothing test dropped a Threads value
                                //   that DID reach the engine when Hash failed,
                                //   and the reverse case recorded a Hash that was
                                //   never sent.
                                // v1.2.4 round-124 (B4): dispatched, confirmed on readyok.
                                replaceLastBatch(restored);
                                // v1.2.4 round-126: keep each option's ORIGINAL index even when the
                                //   write failed — the index is what lets optionState() report
                                //   WRITE_FAILED; only the dispatched value depends on isSent().
                                _lastBatchThreadsIdx = 0;
                                _lastBatchHashIdx = 1;
                                if (restored != null && restored.isSent(0)) _dispatchedThreads = restoreThreads;
                                if (restored != null && restored.isSent(1)) _dispatchedHash = restoreHash;
                            }
                            // v1.2.4 round-125: at least one option reached the engine — refresh an
                            //   already-open engine-info panel. The send lock is released here.
                            if (_lastBatchThreadsIdx >= 0 || _lastBatchHashIdx >= 0) {
                                callbacks.notifyEngineInfo();
                            }
                        }
                    // v1.2.4 round-104 (T-19): catch Exception, not Throwable — the
                    //   project's standing convention (ChessWebViewClient:117,
                    //   HapticManager:117): Errors (OOM / StackOverflow) must NOT be
                    //   swallowed. This is a daemon thread, so an escaping Error only
                    //   ends this one restore task. SonarCloud java:S1181 flagged it;
                    //   the two pre-existing catch (Throwable) sites in this file
                    //   (:342 thread run() with a finally, :438 method level) are NOT
                    //   reported because the PR view lists new code only, and they
                    //   carry a documented round-47 rationale — left untouched here.
                    } catch (Exception e) {
                        Log.w(TAG, "autoConfig OFF manual restore failed", e); // mobsf-ignore: android_logging
                    }
                }
            }, "Regalia-AutoConfigRestore");
            t.setDaemon(true);
            try {
                t.start();
            } catch (RuntimeException | OutOfMemoryError startError) {
                // v1.2.4 round-184 (F-02): a failed launch must not escape into the JS
                //   bridge thread; the switch stays OFF and the manual values remain
                //   persisted for the next applySettings() / engine start.
                Log.w(TAG, "autoConfig OFF manual restore thread failed to start", startError);
            }
        }
    }

    /**
     * v1.2.3 round-44 (C8): run detectHardwareAndConfigure() on a background
     * thread. AtomicBoolean in-flight guard: duplicate calls while a detection
     * is running are dropped (detection is idempotent, reruns add no value);
     * the flag resets on completion so a later call can detect again.
     * Note: the applySettings() call site intentionally stays synchronous —
     * its subsequent option writes depend on Threads/Hash already being set.
     * v1.2.4 round-100 (T-13): the `gen` parameter is gone — it fed the
     * dead _detectGeneration counter, which round-97 (A05) proved could
     * never identify a superseded detection. The publish step's
     * isAutoConfigEnabled() re-read under _autoConfigLock is the only
     * ON -> OFF guard.
     */
    private void detectHardwareAndConfigureAsync() {
        if (!_detectInFlight.compareAndSet(false, true)) {
            Log.d(TAG, "hardware detection already in flight — skipping duplicate request");
            return;
        }
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    doDetectHardwareAndConfigure();
                // round-47: 有意兜底，防止 Error 逃逸导致组件死亡（线程最外层 run() 的保命 catch）
                } catch (Throwable e) {
                    Log.e(TAG, "async hardware detection failed", e);
                } finally {
                    _detectInFlight.set(false);
                }
            }
        }, "Regalia-HwDetect");
        t.setDaemon(true);
        try {
            t.start();
        } catch (RuntimeException | OutOfMemoryError startError) {
            // v1.2.4 round-184 (F-02): reset the in-flight guard so a later request can
            //   retry; the switch stays ON and the next applySettings() / engine start
            //   re-runs detection. Static log only (no path/URI/content).
            _detectInFlight.set(false);
            Log.w(TAG, "hardware detection thread failed to start", startError);
        }
    }

    /**
     * Detect hardware capabilities and configure engine accordingly.
     * Sets optimal Threads and Hash values based on CPU cores and available memory.
     *
     * Stockfish 18 best practice: keep hashfull < 30% for optimal strength.
     * v1.2.3 round-44 (C4): Hash = 50% of the JVM heap, clamped to [16, 128]MB
     * and rounded down to a 16MB multiple — consistent with setEngineHash()'s
     * 50%-of-heap cap (v1.1.2 Phase 69 UCI guide section 1.2); the 128MB
     * ceiling avoids OOM on low-RAM devices.
     */
    public boolean detectHardwareAndConfigure() {
        // round-99 (Sonar S1172): the old private overload took a `gen`
        //   parameter that round-97 (A05) stopped using when it replaced the
        //   generation check with isAutoConfigEnabled() under _autoConfigLock.
        //   The dead parameter is removed; behaviour is byte-for-byte the same.
        // v1.2.4 round-100 (T-13): the async overload's `gen` parameter and
        //   the _detectGeneration counter it fed are removed as well — same
        //   reason (dead code), same behaviour.
        // round-167 (K63): the dispatch result is returned to THIS caller; the old shared field
        //   let a concurrent background detection report success for a call that sent nothing.
        // round-169 (#28/#55): the mask also reports a PARTIAL publish (one of the pair), which
        //   the import receipt distinguishes from zero and both.
        return doDetectHardwareAndConfigure() == DETECT_PAIR_SENT;
    }

    /** round-95 (C5) / round-99 (S1172): detection body, no dead parameter.
     *  round-169 (#28/#55): returns a per-call bit mask (DETECT_THREADS_SENT / DETECT_HASH_SENT). */
    private int doDetectHardwareAndConfigure() {
        int dispatchedMask = 0;
        try {
            int availableProcessors = Runtime.getRuntime().availableProcessors();

            int bigCoreCount = detectBigCoreCount();
            int effectiveCores;
            if (bigCoreCount > 0) {
                effectiveCores = bigCoreCount;
                Log.i(TAG, "big.LITTLE detected: " + bigCoreCount + " big cores out of "
                        + availableProcessors + " total"); // mobsf-ignore: android_logging
            } else {
                effectiveCores = availableProcessors / 2;
            } // mobsf-ignore: android_logging

            int optimalThreads = Math.max(1, effectiveCores);
            optimalThreads = Math.min(optimalThreads, 16);

            long maxMemory = Runtime.getRuntime().maxMemory();
            // v1.2.3 round-44 (C4): the old formula maxMemory/16 yielded only
            //   32MB on a 512MB-heap device — far below a useful size. New
            //   formula: half the heap, clamped to [16,128], then rounded down
            //   to a 16MB multiple (the Math.max(16,...) above guarantees >=16).
            long halfHeapMB = maxMemory / 2 / (1024 * 1024);
            long optimalHashMB = Math.max(16, Math.min(128, halfHeapMB));
            optimalHashMB = (optimalHashMB / 16) * 16;

            Log.i(TAG, "Hardware detection: processors=" + availableProcessors
                    + " (bigCores=" + bigCoreCount + ")"
                    + " -> threads=" + optimalThreads
                    + ", maxMemory=" + (maxMemory / 1024 / 1024) + "MB"
                    + " -> hash=" + optimalHashMB + "MB"); // mobsf-ignore: android_logging

            // v1.2.4 round-95 (C5): publish UNDER the same lock as
            //   setAutoConfig. Checking the switch once before starting the
            //   detection is not enough — the user can disable autoConfig
            //   while detection runs, so the switch is re-read HERE, under
            //   the same lock, before anything is published (no setoption,
            //   no notifyEngineInfo).
            synchronized (_autoConfigLock) {
                // round-97 (A05): the generation counter was WRONG as a
                //   guard. A second setAutoConfig(true) bumped the counter
                //   but was de-duplicated by _detectInFlight, so the ONLY
                //   in-flight detection was discarded as "superseded" while
                //   the switch was ON — leaving Threads/Hash at their
                //   defaults. The detected values depend only on CPU count
                //   and maxMemory(), never on a generation;
                //   isAutoConfigEnabled() under this lock is the correct and
                //   sufficient guard for ON -> OFF.
                // v1.2.4 round-100 (T-13): the counter itself is gone (it
                //   was dead code); this switch re-read is the ONLY guard.
                if (!callbacks.isAutoConfigEnabled()) {
                    Log.i(TAG, "Hardware detection discarded (autoConfig OFF)");
                    return dispatchedMask;
                }
                if (callbacks.isEngineReady()) {
                    // v1.2.4 round-108 (B-02): 探测发布也必须走
                    //   _engineOptionSendLock。round-105 T-03 声明的不变量是
                    //   "every Threads/Hash SEND is serialised here, and every
                    //   read-then-send site reads INSIDE this lock"，但探测发布
                    //   路径只持 _autoConfigLock，与 setEngineThreads() /
                    //   setEngineHash() 之间没有任何互斥 —— 开着 autoConfig 改
                    //   一次线程数就可能让探测值覆盖显式值（终态：偏好=4 /
                    //   活引擎=2，正是 T-03 注释里描述的失败形态）。
                    //   applySettings() 的自动分支（:606）也走本方法，所以引擎
                    //   启动时的 Step-6 配置同样暴露在这个窗口里。
                    //   锁序 _autoConfigLock → _engineOptionSendLock → _readyOkLock
                    //   与 :128 的声明一致，不产生环。notifyEngineInfo() 留在
                    //   锁外 —— 它会 post 到主线程。
                    synchronized (_engineOptionSendLock) {
                        // v1.2.4 round-112 (O-03): ONE batch, ONE round trip —
                        //   the publish used to wait for two readyoks.
                        final java.util.List<OptionRequest> publish =
                                new java.util.ArrayList<OptionRequest>();
                        publish.add(new OptionRequest(OPT_THREADS, String.valueOf(optimalThreads)));
                        publish.add(new OptionRequest("Hash", String.valueOf(optimalHashMB)));
                        final OptionBatchResult published = callbacks.sendSetOptionBatch(publish);
                        // v1.2.4 round-124 (B3): per-option recording — see the
                        //   restore task above for why the all-or-nothing test
                        //   both lost a sent value and recorded an unsent one.
                        // v1.2.4 round-124 (B4): dispatched, confirmed on readyok.
                        // v1.2.4 round-131: promote what the PREVIOUS batch already confirmed
                        //   before it is replaced, and keep each option's ORIGINAL index even when
                        //   its write failed so optionState() can report WRITE_FAILED.
                        resolveApplied();
                        replaceLastBatch(published);
                        _lastBatchThreadsIdx = 0;
                        _lastBatchHashIdx = 1;
                        // v1.2.4 round-169 (#28/#55): record EACH option's real outcome (0/1/2) for
                        //   this call. The old single boolean lost the partial publish, so the import
                        //   receipt could not tell one written option from none or both.
                        if (published != null && published.isSent(0)) {
                            _dispatchedThreads = optimalThreads;
                            dispatchedMask |= DETECT_THREADS_SENT;
                        }
                        if (published != null && published.isSent(1)) {
                            _dispatchedHash = (int) optimalHashMB;
                            dispatchedMask |= DETECT_HASH_SENT;
                        }
                    }
                    // v1.2.4 round-94 (P1-11): NEVER persist detected values
                    //   into the MANUAL preference fields. Auto-detected
                    //   values are transient live-engine state only.
                    callbacks.notifyEngineInfo();
                }
            }
        } catch (Throwable e) {
            Log.e(TAG, "Hardware detection failed", e);
        }
        return dispatchedMask;
    }

    /**
     * Detect the number of "big" cores on big.LITTLE ARM architectures.
     * Reads /proc/cpuinfo, extracts per-core max frequency, and counts cores
     * whose frequency is >= 90% of the highest observed frequency (when the
     * highest is at least 20% above the MINIMUM — indicating asymmetric topology).
     *
     * v1.2.3 round-44 (C1): baseline changed from median to minimum. On common
     * topologies where big cores are fewer than half the total (1+3+4, 2+6),
     * the median lands in the little/mid cluster and the highest>median*1.2
     * test is destabilised by mid cores. Using the lowest-frequency cluster as
     * the baseline directly captures "highest cluster clearly above lowest
     * cluster". The MHz/BogoMIPS precedence logic and result caching are
     * unchanged.
     *
     * Result is cached for the lifetime of the helper instance (CPU topology
     * does not change at runtime).
     */
    private int detectBigCoreCount() {
        if (_cachedBigCoreCount >= 0) return _cachedBigCoreCount;
        int bigCores = 0;
        try {
            java.util.List<Long> frequencies = new java.util.ArrayList<>();

            try (java.io.BufferedReader reader = new java.io.BufferedReader(
                    new java.io.InputStreamReader(new java.io.FileInputStream("/proc/cpuinfo")))) {
                String line;
                long currentFreq = 0;
                while ((line = reader.readLine()) != null) {
                    if (line.startsWith("processor")) {
                        if (currentFreq > 0) {
                            frequencies.add(currentFreq);
                        }
                        currentFreq = 0;
                    } else if (line.contains("CPU max MHz")) {
                        // v1.2.3 round-30 (bug fix): split the previous combined
                        //   `|| line.contains("BogoMIPS")` branch. The old code
                        //   unconditionally set currentFreq, so on ARM64 kernels
                        //   that emit BOTH "CPU max MHz" and "BogoMIPS" for the
                        //   same core, the LAST one wins — often BogoMIPS, which
                        //   is a rough proxy not actual MHz. Now "CPU max MHz"
                        //   (authoritative) always wins, and BogoMIPS only fills
                        //   in when no MHz reading was seen for this core.
                        try {
                            String[] parts = line.split(":");
                            if (parts.length >= 2) {
                                double freq = Double.parseDouble(parts[1].trim());
                                currentFreq = (long) (freq * 1000);
                            }
                        } catch (NumberFormatException ignored) {}
                    } else if (line.contains("BogoMIPS")) {
                        // Fallback only — don't overwrite a real MHz reading.
                        try {
                            String[] parts = line.split(":");
                            if (parts.length >= 2 && currentFreq == 0) {
                                double freq = Double.parseDouble(parts[1].trim());
                                currentFreq = (long) (freq * 1000);
                            }
                        } catch (NumberFormatException ignored) {}
                    } else if (line.contains("cpu MHz")) {
                        try {
                            String[] parts = line.split(":");
                            if (parts.length >= 2) {
                                double freq = Double.parseDouble(parts[1].trim());
                                if (currentFreq == 0) {
                                    currentFreq = (long) (freq * 1000);
                                }
                            }
                        } catch (NumberFormatException ignored) {}
                    }
                }
                if (currentFreq > 0) {
                    frequencies.add(currentFreq);
                }
            }

            if (frequencies.size() >= 2) {
                java.util.Collections.sort(frequencies);
                // v1.2.3 round-44 (C1): baseline = minimum frequency (lowest
                //   cluster), not the median.
                long minFreq = frequencies.get(0);
                long highestFreq = frequencies.get(frequencies.size() - 1);

                if (highestFreq > minFreq * 1.2) {
                    for (long freq : frequencies) {
                        if (freq >= highestFreq * 0.9) {
                            bigCores++;
                        }
                    }
                }
            }
        } catch (Exception e) {
            Log.d(TAG, "big.LITTLE detection failed (non-fatal): " + e.getMessage()); // mobsf-ignore: android_logging
            // v1.2.1 round-10 (review-E P2): Do NOT cache the failure result.
            //   The catch block leaves bigCores=0, but the failure may be
            //   transient (e.g. /proc/cpuinfo briefly unreadable due to a
            //   SELinux denials flush). Caching 0 would prevent retries and
            //   permanently degrade thread autoconfig. Keep _cachedBigCoreCount
            //   at -1 so the next call attempts detection again.
            return 0;
        }
        _cachedBigCoreCount = bigCores; // v1.0.2 PERF: cache result (only on success)
        return bigCores;
    }

    // ===================== LAST APPLIED VALUES =====================

    /**
     * v1.2.4 round-123 (R123-09): the Threads value that was last actually
     * written to the live engine, or 0 when nothing has been applied yet.
     * StockfishNative.notifyEngineInfo() reports THIS instead of the manual
     * preference field, so the page shows what the engine really runs.
     */
    public int getLastAppliedThreads() {
        resolveApplied();
        return _lastAppliedThreads;
    }

    /**
     * v1.2.4 round-124 (B4): promote a dispatched value to confirmed once the batch's
     * readyok arrived. A batch that was written but never confirmed leaves the last
     * confirmed value in place and is reported as "unconfirmed".
     */
    private void resolveApplied() {
        // v1.2.4 round-126: the receipt, the indices and the dispatched values are published
        //   under _engineOptionSendLock, so they are read under it too — batch A's receipt can
        //   no longer be paired with batch B's value.
        synchronized (_engineOptionSendLock) {
        final OptionBatchResult r = _lastBatch;
        if (r == null) return;
        if (_lastBatchThreadsIdx >= 0
                && r.stateOf(_lastBatchThreadsIdx) == OptionBatchResult.OptionState.ACKNOWLEDGED) {
            _lastAppliedThreads = _dispatchedThreads;
            // v1.2.4 round-125: a promoted batch must not re-promote over an explicit
            //   setting later. optionState() still reports "confirmed" for a positive
            //   confirmed value once the index is cleared.
            _lastBatchThreadsIdx = -1;
        }
        if (_lastBatchHashIdx >= 0
                && r.stateOf(_lastBatchHashIdx) == OptionBatchResult.OptionState.ACKNOWLEDGED) {
            _lastAppliedHash = _dispatchedHash;
            _lastBatchHashIdx = -1;
        }
        }
    }

    /** v1.2.4 round-124 (B4): "confirmed" / "unconfirmed" / "failed" / "unknown" for the page. */
    public String getThreadsState() {
        resolveApplied();
        synchronized (_engineOptionSendLock) {
            return optionState(_lastBatch, _lastBatchThreadsIdx, _lastAppliedThreads);
        }
    }

    /** v1.2.4 round-124 (B4): see getThreadsState(). */
    public String getHashState() {
        resolveApplied();
        synchronized (_engineOptionSendLock) {
            return optionState(_lastBatch, _lastBatchHashIdx, _lastAppliedHash);
        }
    }

    private static String optionState(OptionBatchResult batch, int index, int confirmedValue) {
        if (batch == null || index < 0) return confirmedValue > 0 ? "confirmed" : "unknown";
        switch (batch.stateOf(index)) {
            case ACKNOWLEDGED: return "confirmed";
            case SENT_UNCONFIRMED: return "unconfirmed";
            case WRITE_FAILED: return "failed";
            default: return "unknown";
        }
    }

    /**
     * v1.2.4 round-123 (R123-09): the Hash value (MB) that was last actually
     * written to the live engine, or 0 when nothing has been applied yet.
     */
    public int getLastAppliedHash() {
        // v1.2.4 round-125: same promotion as getLastAppliedThreads().
        resolveApplied();
        return _lastAppliedHash;
    }

    /** v1.2.4 round-139h: bumped by every clearLastApplied(); a receipt carries the value it saw
     *  before its write so a clear that lands in between retires it. */
    public long getAppliedRecordGeneration() { return _appliedRecordGeneration; }

    /**
     * v1.2.4 round-124 (B8-05): an explicit re-assert (settings import) sends the UCI
     * option directly, bypassing this helper — record it here so the "last actually
     * applied" mirror stays truthful. Unknown names and non-positive / non-integer
     * values are ignored (a valid Threads/Hash value is &gt;= 1).
     */
    public void recordExplicitlyApplied(long generationAtConfirm, String name, String value) {
        final int v;
        try {
            v = Integer.parseInt(value);
        } catch (NumberFormatException e) {
            return;
        }
        if (v <= 0) return;
        // v1.2.4 round-134: record under the SAME lock resolveApplied() reads with and
        //   clearLastApplied() writes under, so a concurrent receipt cannot pair this value with
        //   another observation's state.
        // v1.2.4 round-139h: the generation check sits INSIDE that lock — a receipt confirmed
        //   before clearLastApplied() (new engine process) must not write into the new record.
        synchronized (_engineOptionSendLock) {
            if (generationAtConfirm != _appliedRecordGeneration) return;
            if (OPT_THREADS.equals(name)) { _lastAppliedThreads = v; _lastBatchThreadsIdx = -1; }
            else if ("Hash".equals(name)) { _lastAppliedHash = v; _lastBatchHashIdx = -1; }
        }
    }

    /**
     * v1.2.4 round-124 (B8-11): a new engine process has applied nothing yet — clear
     * the records so a first auto-config write that fails does not keep reporting the
     * previous process's Threads/Hash. 0 means "unknown" for the page.
     */
    public void clearLastApplied() {
        // v1.2.4 round-133: clear under the SAME lock resolveApplied() reads with, so a
        //   concurrent receipt cannot write an old value back after the reset.
        // v1.2.4 round-139h: bumping the generation retires every receipt that was confirmed
        //   before this clear.
        synchronized (_engineOptionSendLock) {
            _appliedRecordGeneration++;
            _lastAppliedThreads = 0;
            _lastAppliedHash = 0;
            _dispatchedThreads = 0;
            _dispatchedHash = 0;
            replaceLastBatch(null);
            _lastBatchThreadsIdx = -1;
            _lastBatchHashIdx = -1;
            // v1.2.4 round-184 (F-08): a new engine process has applied no difficulty yet.
            invalidateDifficultyLocked();
        }
    }

    private volatile long _appliedRecordGeneration = 0L;

    // v1.2.4 round-169 (#28/#55): the dispatch record of the applySettings() call made on
    //   THIS thread. ThreadLocal so a concurrent applySettings() on another path (engine start,
    //   batch end) cannot make an import receipt read a different call's outcome.
    private final ThreadLocal<ApplyDispatch> _lastApplyDispatch = new ThreadLocal<ApplyDispatch>();

    /** v1.2.4 round-169: the dispatch record of the last applySettings() call on this thread. */
    public ApplyDispatch getLastApplyDispatch() {
        final ApplyDispatch d = _lastApplyDispatch.get();
        return d != null ? d : ApplyDispatch.NONE;
    }

    // ===================== APPLY ALL SETTINGS =====================

    /**
     * Apply all current settings to the engine in the correct order.
     *
     * v1.0.2 SIMPLIFY (audit): consolidated the two near-identical branches
     * (autoConfig on/off) into one. The ONLY difference was how Threads/Hash
     * are determined: autoConfig calls detectHardwareAndConfigure() (which
     * sets Threads/Hash from device hardware); the else branch applies the
     * user-specified Threads/Hash directly. All other options (Move Overhead,
     * MultiPV, Ponder, UCI_ShowWDL, Skill Level, UCI_LimitStrength, UCI_Elo)
     * were applied identically in both branches — duplicated ~50 lines.
     *
     * v1.2.4 round-161 (N26): returns whether THIS call actually dispatched the AUTO
     *   configuration (the detected Threads/Hash branch). The caller samples the switch
     *   before its stop wait and cannot see the branch this method itself re-reads inside
     *   the send lock; the import report must follow what was really sent, or it claims a
     *   deferral that never happened (N27).
     */
    public boolean applySettings() {
        // v1.2.4 round-112 (O-03): the options are sent as ONE BATCH now.
        //   The old code called sendSetOptionAndWait() once per option, and
        //   each of those calls wrote its own "isready" and then WAITED for
        //   its own "readyok" — nine options meant nine round trips on a
        //   path that runs on the JS bridge thread (round-44 C9 design
        //   debt). The batch writes every setoption back to back and
        //   confirms the whole batch with ONE isready/readyok; the options
        //   themselves, their order and their values are unchanged.
        //   The batched write does NOT wait for the readyok (see
        //   StockfishNative.sendSetOptionBatch): a blocking wait there is
        //   what parks the caller until its deadline expires while a
        //   running search starves for its own readyok.
        // v1.2.4 round-169 (#28/#55): this call's dispatch record starts as NONE, so every
        //   early return below leaves an accurate record for the caller to read.
        _lastApplyDispatch.set(ApplyDispatch.NONE);
        if (!callbacks.isEngineReady()) {
            Log.w(TAG, "Cannot apply settings - engine not ready");
            return false;
        }

        final boolean autoConfig = callbacks.isAutoConfigEnabled();
        Log.i(TAG, "Applying engine settings (autoConfig=" + autoConfig + ")");

        // Threads + Hash: source depends on autoConfig
        int detectMask = 0;
        if (autoConfig) {
            // The detection publishes Threads/Hash itself — it MUST publish
            //   under _autoConfigLock (round-95 C5) — and it now does that
            //   with a batch of its own, so this path costs ONE round trip
            //   instead of two.
            detectMask = doDetectHardwareAndConfigure();
            if (!callbacks.isEngineReady()) {
                // v1.2.4 round-169: the detection publish may already have written Threads
                //   and/or Hash before the engine went away — record exactly which.
                _lastApplyDispatch.set(new ApplyDispatch(ApplyDispatch.MODE_AUTO,
                        detectMask != 0,
                        (detectMask & DETECT_THREADS_SENT) != 0,
                        (detectMask & DETECT_HASH_SENT) != 0,
                        true, true));
                return false;
            }
        }
        final boolean detectDispatched = detectMask == DETECT_PAIR_SENT;
        //
        // v1.2.4 round-161 (N26): true only when the AUTO branch is the one that really ran.
        //   The detection ran iff the entry snapshot was on; the in-lock re-read below can
        //   still switch to the manual branch (round-123 window), in which case the detected
        //   values are NOT live and the caller must not report a deferral.
        // v1.2.4 round-162 (N17): the auto branch reports dispatch only when the detection
        //   publish ACTUALLY wrote Threads+Hash (not when the switch was merely ON).
        boolean autoConfigDispatched = autoConfig && detectDispatched;
        // v1.2.4 round-108 (B-03): every option's read-then-send is atomic
        //   against its explicit setter. round-105 T-03 gave Threads/Hash that
        //   treatment and left these seven bare, on the assumption that "manual
        //   fields never fight each other". That assumption does not hold:
        //   applySettings() runs on three paths that are NOT free of concurrent
        //   writers — StockfishNative:2415 (Step-6 engine start),
        //   EngineSettingsHelper:292 (import) and StockfishNative:1907
        //   (engineEvalDeepEndBatch) — while setEngineMultiPV / setEngineSkillLevel
        //   / setEngineLimitElo / setEngineMoveOverhead are @JavascriptInterface
        //   methods on the JS bridge thread. Interleaving: applySettings reads 1,
        //   the setter persists 4 and sends 4, applySettings then sends 1 — the
        //   user's change is silently rolled back on the live engine until the
        //   next applySettings().
        //
        //   round-112 (O-03): the whole read+send sequence is now ONE
        //   critical section. B-03 took the lock SEPARATELY per option to
        //   keep the worst-case hold at one sendSetOptionAndWait deadline
        //   (3s) instead of 7 x 3s = 21s; the batched write does not wait
        //   for anything, so the hold is the write time (milliseconds) and a
        //   single section is both cheaper and stricter than seven.
        //   The explicit setters keep their own read+send section, so the
        //   latest-wins property is unchanged: a setter that lands after
        //   the batch still sends last. The difficulty write deliberately
        //   stays OUT of this atomic domain (R-02) — pulling it in here
        //   would mean taking _autoConfigLock on the difficulty path.
        //   callbacks.isEngineReady() stays OUTSIDE the lock — it must not hold
        //   the send lock while probing engine state.
        final OptionBatchResult result;
        int manualThreads = 0;
        int manualHash = 0;
        // v1.2.4 round-169 (#28/#55): per-call outcome of the branch that really ran.
        boolean manualBranch = false;
        boolean manualThreadsSent = false;
        boolean manualHashSent = false;
        synchronized (_engineOptionSendLock) {
            final java.util.List<OptionRequest> batch = new java.util.ArrayList<OptionRequest>();
            // v1.2.4 round-124 (B3): remember WHERE Threads/Hash sit in the batch
            //   so the record can be updated per option after the send.
            int threadsIdx = -1;
            int hashIdx = -1;
            // v1.2.4 round-123 (R123-08): the switch is re-read HERE, inside the
            //   send lock — the snapshot taken at the top of the method was read
            //   OUTSIDE any lock, so a switch flipped in between decided from a
            //   stale value. With autoConfig turned OFF in that window the
            //   detection publish was discarded (its own guard reads the switch
            //   under _autoConfigLock) and nothing replaced the detected
            //   Threads/Hash, because this branch still skipped the manual
            //   values on the strength of the stale snapshot — the manual values
            //   only arrived at the NEXT applySettings(). The reverse window
            //   pushed manual values into an engine that was running detected
            //   ones. isAutoConfigEnabled() is a plain volatile read, so reading
            //   it under the send lock cannot invert the lock order
            //   (_autoConfigLock -> _engineOptionSendLock -> _readyOkLock).
            if (!callbacks.isAutoConfigEnabled()) {
                autoConfigDispatched = false;
                manualBranch = true;
                // v1.2.4 round-105 (T-03): same read-then-send shape as the restore
                //   task, and importSettings() runs it on a BACKGROUND thread while
                //   setEngineThreads() is reachable from the JS bridge thread.
                if (callbacks.engineSupportsOption(OPT_THREADS)) {
                    manualThreads = callbacks.getEngineThreads();
                    threadsIdx = batch.size();
                    batch.add(new OptionRequest(OPT_THREADS, String.valueOf(manualThreads)));
                }
                if (callbacks.engineSupportsOption("Hash")) {
                    manualHash = callbacks.getEngineHash();
                    hashIdx = batch.size();
                    batch.add(new OptionRequest("Hash", String.valueOf(manualHash)));
                }
            }
            // Common options (applied identically regardless of autoConfig)
            if (callbacks.engineSupportsOption("Move Overhead")) {
                batch.add(new OptionRequest("Move Overhead", String.valueOf(callbacks.getEngineMoveOverhead())));
            }
            if (callbacks.engineSupportsOption("MultiPV")) {
                batch.add(new OptionRequest("MultiPV", String.valueOf(callbacks.getEngineMultiPV())));
            }
            if (callbacks.engineSupportsOption("Ponder")) {
                batch.add(new OptionRequest("Ponder", String.valueOf(callbacks.getEnginePonder())));
            }
            if (callbacks.engineSupportsOption("UCI_ShowWDL")) {
                batch.add(new OptionRequest("UCI_ShowWDL", String.valueOf(callbacks.getEngineShowWDL())));
            }
            if (callbacks.engineSupportsOption("Skill Level")) {
                batch.add(new OptionRequest("Skill Level", String.valueOf(callbacks.getEngineSkillLevel())));
            }
            if (callbacks.engineSupportsOption("UCI_LimitStrength")) {
                // round-108 (B-03): getEngineLimitElo() used to be read TWICE here —
                //   once for the UCI_LimitStrength value and once for the UCI_Elo
                //   gate — so a setter landing between the two reads could leave the
                //   engine with UCI_LimitStrength=false and UCI_Elo still sent (or
                //   vice versa). One read inside the lock now feeds both.
                final boolean limitElo;
                final int limitEloValue;
                synchronized (_limitEloPairLock) {
                    limitElo = callbacks.getEngineLimitElo();
                    limitEloValue = callbacks.getEngineElo();
                }
                batch.add(new OptionRequest("UCI_LimitStrength", String.valueOf(limitElo)));
                if (limitElo && callbacks.engineSupportsOption("UCI_Elo")) {
                    batch.add(new OptionRequest("UCI_Elo", String.valueOf(limitEloValue)));
                }
            }
            result = callbacks.sendSetOptionBatch(batch);
            // v1.2.4 round-184 (F-08): the batch re-asserts Skill Level / LimitStrength / Elo,
            //   so any previous setGameDifficulty() record is no longer a faithful mirror of
            //   what the live engine holds.
            invalidateDifficultyLocked();
            // v1.2.4 round-124 (B3): only an option that actually reached the
            //   engine may update the record. The old "failed name" test recorded
            //   a Hash that was never sent (the batch aborted on Threads) and
            //   recorded options that were not in the batch at all (autoConfig on).
            // v1.2.4 round-124 (B4): a written option is only DISPATCHED — it becomes
            //   the confirmed value once the batch's readyok arrives (resolveApplied()).
            // v1.2.4 round-125: only a batch that actually CONTAINS Threads or Hash may
            //   replace the recorded batch — with autoConfig ON neither is in it, and
            //   overwriting _lastBatch made resolveApplied() lose the detection values.
            if (threadsIdx >= 0 || hashIdx >= 0) {
                replaceLastBatch(result);
                // v1.2.4 round-126: see the restore path — the index survives a failed write.
                _lastBatchThreadsIdx = (manualThreads > 0) ? threadsIdx : -1;
                _lastBatchHashIdx = (manualHash > 0) ? hashIdx : -1;
                if (_lastBatchThreadsIdx >= 0 && result != null && result.isSent(threadsIdx)) {
                    _dispatchedThreads = manualThreads;
                    manualThreadsSent = true;
                }
                if (_lastBatchHashIdx >= 0 && result != null && result.isSent(hashIdx)) {
                    _dispatchedHash = manualHash;
                    manualHashSent = true;
                }
            }
        }
        // v1.2.4 round-169 (#28/#55): record what THIS call really dispatched — the mode
        //   (MANUAL / AUTO / NONE) and each of Threads/Hash, including a partial publish.
        final boolean anyOptionSent = result != null && result.sentCount() > 0;
        if (manualBranch) {
            _lastApplyDispatch.set(new ApplyDispatch(ApplyDispatch.MODE_MANUAL,
                    manualThreadsSent || manualHashSent || anyOptionSent,
                    manualThreadsSent, manualHashSent, false, false));
        } else if (autoConfig) {
            final boolean detectThreads = (detectMask & DETECT_THREADS_SENT) != 0;
            final boolean detectHash = (detectMask & DETECT_HASH_SENT) != 0;
            _lastApplyDispatch.set(new ApplyDispatch(ApplyDispatch.MODE_AUTO,
                    detectThreads || detectHash || anyOptionSent,
                    detectThreads, detectHash, true, true));
        } else {
            // The switch turned ON between the entry snapshot and the send boundary: no
            // detection ran for this call and the manual pair was skipped.
            _lastApplyDispatch.set(new ApplyDispatch(ApplyDispatch.MODE_NONE,
                    anyOptionSent, false, false, false, false));
        }
        if (!callbacks.isEngineReady()) return autoConfigDispatched;
        if (result != null && result.sentCount() < result.count) {
            // v1.2.4 round-112 (O-03): a failed option is still NAMED — the
            //   batch never degrades into one opaque "the batch failed". The
            //   ledger names every option and marks the ones that never went
            //   out, so the failure stays attributable.
            final String where = result.failedIndex() >= 0
                    ? ("option '" + result.failedName() + "' (value " + result.failedValue()
                       + ", position " + (result.failedIndex() + 1) + "/" + result.count + ")")
                    : ("no named failure (" + result.sentCount() + "/" + result.count + " sent)");
            Log.w(TAG, "Engine option batch failed at " + where + ": " + result.describe()); // mobsf-ignore: android_logging
        }

        Log.i(TAG, "Engine settings dispatched (awaiting readyok confirmation)");
        return autoConfigDispatched;
    }

    // ===================== UCI OPTION SETTERS =====================

    /** v1.2.4 round-181 (C11): shared Threads cap used by setters and import validation. */
    public static int getThreadsCap() {
        return Math.max(1, Runtime.getRuntime().availableProcessors() * 2);
    }

    /** v1.2.4 round-181 (C11): shared Hash cap (50% of JVM heap, min 16MB). */
    public static int getHashCapMB() {
        long maxMemoryMB = Runtime.getRuntime().maxMemory() / (1024 * 1024);
        return (int) Math.max(16, maxMemoryMB / 2);
    }

    /**
     * v1.2.4 round-158 (N59/N60): write one setoption through the non-blocking batch path.
     * Callers hold _engineOptionSendLock only for the write; the batch's readyok is observed
     * asynchronously (resolveApplied / optionState), so setGameDifficulty() and
     * forceFullStrength() no longer wait behind a single setting's confirmation.
     */
    private OptionBatchResult sendSingleOptionNoWait(String name, String value) {
        return callbacks.sendSetOptionBatch(
                java.util.Collections.singletonList(new OptionRequest(name, value)));
    }

    /**
     * Set engine Threads count.
     * v1.1.2 Phase 69 (UCI guide §1.1): cap Threads at 2x available processors.
     * The UCI guide warns that exceeding physical core count causes thread
     * contention, reducing NPS. We allow up to 2x for hyperthreading benefit
     * but no higher. The old cap of 512 was a spec ceiling.
     *
     * v1.2.4 round-94 (P1-11/12): the value is persisted AND sent to the
     * live engine even when autoConfig is enabled. autoConfig only owns the
     * TRANSIENT detected values; it must never silently drop an explicit
     * write or overwrite the persisted manual preference.
     */
    public int setEngineThreads(int threads) {
        if (threads < 1) threads = 1;
        int threadsCap = getThreadsCap();
        if (threads > threadsCap) {
            Log.w(TAG, "setEngineThreads: " + threads + " exceeds 2x CPU cores (" + threadsCap + "), capping"); // mobsf-ignore: android_logging
            threads = threadsCap;
        } // mobsf-ignore: android_logging
        // v1.2.4 round-169 (J56/J57): a refused save ends this setter — the engine must not
        //   be given a value the preference editor rejected (it could not survive a restart).
        if (!persistField(callbacks.setThreadsField(threads), "threads")) return -1;
        // v1.2.4 round-94 (P1-11/12): an EXPLICIT setter (config dialog /
        //   settings import) must always reach the live engine, even while
        //   autoConfig is on. autoConfig's detect pass is re-run on the next
        //   applySettings(); it must not silently swallow an explicit write.
        if (callbacks.isEngineReady()) {
            // v1.2.4 round-105 (T-03): persist stays OUTSIDE the lock, the send goes
            //   INSIDE it -- see _engineOptionSendLock.
            // v1.2.4 round-158 (N59/N60): the one-option batch writes without waiting for
            //   readyok; the record is promoted only when that batch is CONFIRMED
            //   (resolveApplied), preserving round-124's confirmed-write contract.
            synchronized (_engineOptionSendLock) {
                resolveApplied();
                final OptionBatchResult result =
                        sendSingleOptionNoWait(OPT_THREADS, String.valueOf(threads));
                replaceLastBatch(result);
                _lastBatchThreadsIdx = 0;
                _lastBatchHashIdx = -1; // this batch carries no Hash
                if (result != null && result.isSent(0)) {
                    _dispatchedThreads = threads;
                }
            }
        }
        return threads;
    }

    /**
     * Set engine Hash size in MB.
     * v1.1.2 Phase 69 (UCI guide §1.2): cap Hash at 50% of available JVM heap
     * memory. The UCI guide warns that exceeding 50% of physical RAM causes
     * virtual memory swapping, drastically slowing the engine. On Android,
     * the JVM heap is the relevant limit (not total device RAM). The old cap
     * of 33554432 MB (32TB) was a spec ceiling with no practical use.
     */
    public int setEngineHash(int hashMB) {
        if (hashMB < 1) hashMB = 1;
        int hashCap = getHashCapMB(); // 50% of heap, min 16MB
        if (hashMB > hashCap) {
            Log.w(TAG, "setEngineHash: " + hashMB + "MB exceeds 50% of heap (" + hashCap + "MB), capping"); // mobsf-ignore: android_logging
            hashMB = hashCap;
        } // mobsf-ignore: android_logging
        // v1.2.4 round-169 (J56/J57): see setEngineThreads — skip the send when the save is refused.
        if (!persistField(callbacks.setHashField(hashMB), "hash")) return -1;
        // v1.2.4 round-94 (P1-11/12): see setEngineThreads above.
        if (callbacks.isEngineReady()) {
            // v1.2.4 round-158 (N59/N60): see setEngineThreads — same non-blocking batch
            //   write, promoted to _lastAppliedHash only once the batch is confirmed.
            synchronized (_engineOptionSendLock) {
                resolveApplied();
                final OptionBatchResult result =
                        sendSingleOptionNoWait("Hash", String.valueOf(hashMB));
                replaceLastBatch(result);
                _lastBatchHashIdx = 0;
                _lastBatchThreadsIdx = -1; // this batch carries no Threads
                if (result != null && result.isSent(0)) {
                    _dispatchedHash = hashMB;
                }
            }
        }
        return hashMB;
    }

    /**
     * Set engine Move Overhead in milliseconds.
     * v1.1.2 Phase 69 (UCI guide §2.2): cap Move Overhead at 1000ms. The UCI
     * guide recommends 10-30ms for local play, 50-150ms for network play.
     * Values above 1000ms waste thinking time with no benefit. The old cap
     * of 5000ms was excessive.
     */
    public int setEngineMoveOverhead(int ms) {
        if (ms < 0) ms = 0;
        if (ms > 1000) ms = 1000;
        if (!persistField(callbacks.setMoveOverheadField(ms), "moveOverhead")) return -1; // round-169 (J56/J57)
        if (callbacks.isEngineReady()) {
            // round-108 (B-03): the send is serialised against applySettings()'s
            //   read-then-send of the same option. persistField stays OUTSIDE the
            //   lock, per the round-105 T-03 protocol (persist outside, send inside).
            synchronized (_engineOptionSendLock) {
                sendSingleOptionNoWait("Move Overhead", String.valueOf(ms));
            }
        }
        return ms;
    }

    /**
     * Set engine MultiPV count.
     * v1.1.2 Phase 69 (UCI guide §2.1): cap MultiPV at 8. The UCI optimization
     * guide recommends 3-5 for review analysis; values above 8 severely
     * reduce search depth with diminishing returns. The old cap of 500 was
     * a spec ceiling, not a practical limit.
     */
    public int setEngineMultiPV(int multiPV) {
        if (multiPV < 1) multiPV = 1;
        if (multiPV > 8) multiPV = 8;
        if (!persistField(callbacks.setMultiPVField(multiPV), "multiPV")) return -1; // round-169 (J56/J57)
        if (callbacks.isEngineReady()) {
            // round-108 (B-03): the send is serialised against applySettings()'s
            //   read-then-send of the same option. persistField stays OUTSIDE the
            //   lock, per the round-105 T-03 protocol (persist outside, send inside).
            synchronized (_engineOptionSendLock) {
                sendSingleOptionNoWait("MultiPV", String.valueOf(multiPV));
            }
        }
        return multiPV;
    }

    /** Set engine Ponder flag (thinking on opponent's time). */
    public void setEnginePonder(boolean enabled) {
        if (!persistField(callbacks.setPonderField(enabled), "ponder")) return; // round-169 (J56/J57)
        if (callbacks.isEngineReady()) {
            // round-108 (B-03): the send is serialised against applySettings()'s
            //   read-then-send of the same option. persistField stays OUTSIDE the
            //   lock, per the round-105 T-03 protocol (persist outside, send inside).
            synchronized (_engineOptionSendLock) {
                sendSingleOptionNoWait("Ponder", String.valueOf(enabled));
            }
        }
    }

    /** Set engine UCI_ShowWDL flag (Win/Draw/Loss probability display). */
    public void setEngineShowWDL(boolean enabled) {
        if (!persistField(callbacks.setShowWDLField(enabled), "showWDL")) return; // round-169 (J56/J57)
        if (callbacks.isEngineReady()) {
            // round-108 (B-03): the send is serialised against applySettings()'s
            //   read-then-send of the same option. persistField stays OUTSIDE the
            //   lock, per the round-105 T-03 protocol (persist outside, send inside).
            synchronized (_engineOptionSendLock) {
                sendSingleOptionNoWait("UCI_ShowWDL", String.valueOf(enabled));
            }
        }
    }

    /**
     * v18.5.0: Alias for setEngineShowWDL — matches the JS API contract.
     * Preserved for backward compatibility with JS callers.
     */
    public void setShowWDL(boolean enabled) {
        setEngineShowWDL(enabled);
    }

    /**
     * Set engine Skill Level (0-20). Lower values weaken the engine by
     * intentionally playing suboptimal moves.
     */
    public int setEngineSkillLevel(int level) {
        // v1.2.1: Inline Skill Level range (0-20). Previously referenced
        //   EngineConfigManager.MIN/MAX_SKILL_LEVEL, but that class was deleted
        //   in round-4 (its only external callers were these two constants).
        //   Stockfish's UCI "Skill Level" option accepts 0..20.
        if (level < 0) level = 0;
        if (level > 20) level = 20;
        if (!persistField(callbacks.setSkillLevelField(level), "skillLevel")) return -1; // round-169 (J56/J57)
        if (callbacks.isEngineReady()) {
            // round-108 (B-03): the send is serialised against applySettings()'s
            //   read-then-send of the same option. persistField stays OUTSIDE the
            //   lock, per the round-105 T-03 protocol (persist outside, send inside).
            synchronized (_engineOptionSendLock) {
                sendSingleOptionNoWait("Skill Level", String.valueOf(level));
                // v1.2.4 round-184 (F-08): the difficulty dedup record must not claim the
                //   old skill is still live after an explicit Skill Level write.
                invalidateDifficultyLocked();
            }
        }
        return level;
    }

    /**
     * v1.0.6 NEW: JS-side getter for the current Skill Level value.
     * Used by _aiOpponentNameWithLevel() to render "SL<N>" in the AI opponent
     * bar and in PGN [White]/[Black] tags when the AI is in SL mode.
     */
    public int getEngineSkillLevel() {
        return callbacks.getEngineSkillLevel();
    }

    // v1.2.4 round-165 (B03): the UI strength-slider domain and the engine's
    //   declared UCI_Elo capability domain are ONE range: Stockfish declares
    //   `option name UCI_Elo type spin default 1320 min 1320 max 3190`.
    private static final int ELO_MIN = 1320;
    private static final int ELO_MAX = 3190;

    /**
     * Set engine UCI_LimitStrength flag and UCI_Elo value together.
     * When enabled, the engine plays at the specified ELO (1320-3190).
     * When disabled, the engine plays at full strength (modified only by
     * Skill Level).
     */
    // v1.2.4 round-91 (Sonar #15, PR#68): the preference key literal was
    //   repeated three times; a single constant removes the duplication.
    private static final String PREF_LIMIT_ELO = "limitElo";

    public int setEngineLimitElo(boolean enabled, int elo) {
        if (elo < ELO_MIN) elo = ELO_MIN;
        if (elo > ELO_MAX) elo = ELO_MAX;
        // v1.2.4 round-138: the PAIR is written under one boundary — a level-8 read must never
        //   see the new switch with the old Elo.
        synchronized (_limitEloPairLock) {
            // v1.2.4 round-169 (J56): a refused side ends the setter before any UCI send.
            // v1.2.4 round-171 (#43): a refused SECOND side must not leave the switch committed
            //   without its Elo — snapshot the old switch value under the lock and roll the first
            //   write back (best-effort) before returning.
            final boolean prevLimit = callbacks.getEngineLimitElo();
            if (!persistField(callbacks.setLimitEloField(enabled), PREF_LIMIT_ELO)) return -1;
            if (!persistField(callbacks.setEloField(elo), "elo")) {
                if (prevLimit != enabled && !callbacks.setLimitEloField(prevLimit)) {
                    Log.w(TAG, "failed to roll back limitElo switch after elo save refusal");
                }
                return -1;
            }
        }
        if (callbacks.isEngineReady()) {
            // round-108 (B-03): UCI_LimitStrength and UCI_Elo go out under ONE
            //   lock hold. Splitting them would let applySettings() interleave
            //   between the two sends and leave the engine with a LimitStrength
            //   flag and an Elo that disagree.
            synchronized (_engineOptionSendLock) {
                // v1.2.4 round-175 (P1-03): a later setter/import that persisted
                //   while we waited for the send lock owns the live pair now — send
                //   the CURRENT stored pair, never this call's stale arguments.
                final boolean currentLimit;
                final int currentElo;
                synchronized (_limitEloPairLock) {
                    currentLimit = callbacks.getEngineLimitElo();
                    currentElo = callbacks.getEngineElo();
                }
                callbacks.sendUciCommand("setoption name UCI_LimitStrength value " + currentLimit);
                if (currentLimit) {
                    callbacks.sendUciCommand(UCI_SETOPTION_ELO_PREFIX + currentElo);
                }
                // v1.2.4 round-184 (F-08): explicit pair write invalidates the difficulty dedup.
                invalidateDifficultyLocked();
            }
        }
        // v1.2.4 round-181 (D01): report the value that actually survived persistence
        //   (another concurrent setter may have won before the send lock was acquired).
        return callbacks.getEngineElo();
    }

    /**
     * v18.5.0: Convenience alias matching the JS API contract.
     */
    public void setLimitStrength(boolean enabled, int elo) {
        setEngineLimitElo(enabled, elo);
    }

    /**
     * v18.5.0: Set the engine ELO independently.
     * Only effective when UCI_LimitStrength is true.
     */
    public void setElo(int elo) {
        if (elo < ELO_MIN) elo = ELO_MIN;
        if (elo > ELO_MAX) elo = ELO_MAX;
        if (!persistField(callbacks.setEloField(elo), "elo")) return; // round-169 (J56)
        // round-108 (B-03): the getEngineLimitElo() gate used to be evaluated
        //   OUTSIDE any lock, so applySettings() could flip UCI_LimitStrength
        //   between the gate read and this send — leaving the engine with an Elo
        //   it was not supposed to receive, or missing one it was. Gate + send
        //   now share the lock; isEngineReady() stays outside it.
        if (callbacks.isEngineReady()) {
            synchronized (_engineOptionSendLock) {
                // v1.2.4 round-156 (N36): send the CURRENT stored pair, not this call's
                //   argument — a later import/setter that persisted while we waited for the
                //   send lock has already applied its value and must win.
                final boolean limitElo;
                final int currentElo;
                synchronized (_limitEloPairLock) {
                    limitElo = callbacks.getEngineLimitElo();
                    currentElo = callbacks.getEngineElo();
                }
                if (limitElo) {
                    sendSingleOptionNoWait("UCI_Elo", String.valueOf(currentElo));
                }
                // v1.2.4 round-184 (F-08): explicit Elo write invalidates the difficulty dedup.
                invalidateDifficultyLocked();
            }
        }
    }

    // ===================== GAME DIFFICULTY =====================

    /**
     * Set game difficulty level (1-7). Controls UCI_LimitStrength + UCI_Elo only.
     *
     * Levels 1-6: enable UCI_LimitStrength and set UCI_Elo to ELO_MAP[level].
     * Level 7 (or any other value): disable UCI_LimitStrength, fall back to
     * Skill Level for strength control.
     *
     * The current engineElo field is preserved when falling back to Skill Level
     * (so the UI can still display the last-set ELO), but UCI_LimitStrength is
     * set to false so the engine ignores it.
     *
     * Notifies JS via onGameDifficultyChanged(limitElo, elo) callback so the
     * UI can update the difficulty selector display.
     */
    public void setGameDifficulty(int level) {
        // v1.2.1 round-10 (review-E P2): mid-search context note.
        //   This method is invoked from JS both before a search starts AND
        //   mid-search (e.g. when the user changes difficulty while the AI
        //   is thinking). For that reason we use sendUciCommand (fire-and-
        //   forget) and NOT sendSetOptionAndWait — the latter would block
        //   on the engine's readyok handshake, which cannot complete while
        //   a search is in progress, causing a 10s timeout deadlock. The
        //   engine applies setoption immediately even mid-search per UCI
        //   spec §3.4 ("must be applied as soon as possible"). The peer
        //   setters (setEngineThreads/setEngineHash) also write without
        //   waiting now: round-158 (N59/N60) sends them as one-option
        //   batches confirmed asynchronously via resolveApplied().
        // v1.2.3 round-44 (C5/C6): the JS callback now uses local snapshot
        //   values instead of re-reading the callbacks fields. setLimitEloField
        //   and setEloField are two independent volatile writes; re-reading
        //   the fields after them could observe a torn (limitElo, elo) pair
        //   if another thread mutates the fields in between. The locals below
        //   capture exactly the pair this invocation committed.
        //   Residual risk (C5, design debt): the underlying fields are still
        //   written in two steps, so UI code that polls the fields directly
        //   keeps its pre-existing read-ordering tolerance issue. The real fix
        //   is a StockfishNative.setStrengthPair(limitElo, elo) single-write
        //   API — StockfishNative is out of scope for this wave, so only the
        //   callback side is fixed here and the debt is annotated.
        final boolean limitEloForJs;
        final int eloForJs;
        // v1.2.4 round-184 (F-08): each branch compares the stored (limitElo, elo) pair AND
        //   the last dispatched (limitElo, elo, skillLevel) triple under _engineOptionSendLock
        //   before writing preferences / sending UCI / posting the receipt. A per-move AI
        //   difficulty call that changes nothing now returns immediately; clearLastApplied(),
        //   applySettings() and every explicit strength setter invalidate the record so a
        //   new engine process or a changed option always re-dispatches.
        if (level >= 1 && level <= 6) {
            // v1.2.3 round-13 (P3): removed dead `: 1500` ternary fallback.
            //   The outer guard restricts level to [1, 6] and ELO_MAP has
            //   length 7 (indices 0-6), so `level < ELO_MAP.length` is always
            //   true here — the fallback was unreachable.
            int elo = ELO_MAP[level];
            // v1.2.4 round-175 (P1-03): the JS receipt values are assigned from the
            //   stored pair after acquiring the send lock (see below).
            // v1.2.4 round-138b: the preset pair is written under the SAME boundary as the
            //   settings-panel entry — a level-8 read must never see `true` with the old Elo.
            // v1.2.4 round-172 (B5): a refused pair save must ABORT the preset — the round-171
            //   rollback restored the stored switch but still sent UCI_LimitStrength true /
            //   UCI_Elo and the JS receipt, leaving the runtime at true while disk said false.
            //   Same return semantics as setEngineLimitElo().
            synchronized (_engineOptionSendLock) {
                // v1.2.4 round-184 (F-08): dedup check + persistence share the send lock so
                //   a repeat difficulty call cannot race a concurrent explicit setter.
                final int skillForLevel = callbacks.getEngineSkillLevel();
                if (difficultyMatchesLocked(true, elo, skillForLevel)) {
                    // v1.2.4 round-186 (F-02): a deduplicated preset still acknowledges JS.
                    //   Without this receipt _pendingDifficultyLevel stayed pinned forever,
                    //   and a later custom Elo save was overridden by the stale preset on the
                    //   next move. No UCI is sent here; the receipt stays inside the send lock.
                    callbacks.postJsCallback("onGameDifficultyChanged", true, elo);
                    return;
                }
                boolean pairSaved = false;
                synchronized (_limitEloPairLock) {
                    // v1.2.4 round-171 (#43): same pair rollback as setEngineLimitElo — a refused Elo
                    //   write must not leave the switch turned on with the old Elo.
                    final boolean prevLimit = callbacks.getEngineLimitElo();
                    if (persistField(callbacks.setLimitEloField(true), PREF_LIMIT_ELO)) {
                        pairSaved = persistField(callbacks.setEloField(elo), "elo");
                        if (!pairSaved && !prevLimit && !callbacks.setLimitEloField(prevLimit)) {
                            Log.w(TAG, "failed to roll back limitElo switch after preset elo save refusal");
                        }
                    }
                }
                if (!pairSaved) {
                    invalidateDifficultyLocked();
                    return;
                }
                // v1.2.4 round-175 (P1-03): send the pair that is CURRENTLY stored
                //   under the send lock; a concurrent setElo/setEngineLimitElo that
                //   persisted while this call waited must win consistently with the
                //   live engine and the JS receipt.
                final boolean storedLimit;
                final int storedElo;
                synchronized (_limitEloPairLock) {
                    storedLimit = callbacks.getEngineLimitElo();
                    storedElo = callbacks.getEngineElo();
                }
                if (callbacks.engineSupportsOption("UCI_LimitStrength")) {
                    callbacks.sendUciCommand("setoption name UCI_LimitStrength value " + storedLimit);
                }
                if (storedLimit && callbacks.engineSupportsOption("UCI_Elo")) {
                    callbacks.sendUciCommand(UCI_SETOPTION_ELO_PREFIX + storedElo);
                }
                limitEloForJs = storedLimit;
                eloForJs = storedElo;
                recordDifficultyLocked(storedLimit, storedElo, skillForLevel);
                // v1.2.4 round-169 (J58): receipt enqueued under the same lock as the commands.
                callbacks.postJsCallback("onGameDifficultyChanged", limitEloForJs, eloForJs);
            }
        } else if (level == 8) {
            // v1.2.4 round-127: a MANUAL strength profile — the page shows ⚙️ because the
            //   stored Elo matches no preset. Re-assert the STORED pair: the 1-6 branch
            //   overwrote a manually set Elo, and the else branch turned "Limit Elo" off.
            // v1.2.4 round-131: the stored pair is read INSIDE the send lock, so the values
            //   this branch sends are the ones it also reports to JS.
            synchronized (_engineOptionSendLock) {
                final boolean storedLimit;
                final int storedElo;
                synchronized (_limitEloPairLock) {
                    storedLimit = callbacks.getEngineLimitElo();
                    storedElo = callbacks.getEngineElo();
                }
                final int skillForLevel = callbacks.getEngineSkillLevel();
                if (difficultyMatchesLocked(storedLimit, storedElo, skillForLevel)) {
                    // v1.2.4 round-186 (F-02): deduplicated manual profile still sends ACK.
                    callbacks.postJsCallback("onGameDifficultyChanged", storedLimit, storedElo);
                    return;
                }
                if (callbacks.engineSupportsOption("UCI_LimitStrength")) {
                    callbacks.sendUciCommand("setoption name UCI_LimitStrength value " + storedLimit);
                }
                if (storedLimit) {
                    if (callbacks.engineSupportsOption("UCI_Elo")) {
                        callbacks.sendUciCommand(UCI_SETOPTION_ELO_PREFIX + storedElo);
                    }
                } else if (callbacks.engineSupportsOption("Skill Level")) {
                    callbacks.sendUciCommand("setoption name Skill Level value " + skillForLevel);
                }
                // v1.2.4 round-169 (J58): the reported pair is the one this section sent, and the
                //   receipt is enqueued here, under the same lock.
                limitEloForJs = storedLimit;
                eloForJs = storedElo;
                recordDifficultyLocked(storedLimit, storedElo, skillForLevel);
                callbacks.postJsCallback("onGameDifficultyChanged", limitEloForJs, eloForJs);
            }
        } else {
            limitEloForJs = false;
            // v1.2.4 round-169 (J58): the retained Elo is read in the SAME ordered section
            //   that commits the off switch (and sends the commands), like the level-8 branch
            //   above — a pre-lock snapshot could report an Elo a concurrent
            //   setEngineLimitElo() had already replaced, so the panel showed the old value.
            synchronized (_engineOptionSendLock) {
                final int skillForLevel = callbacks.getEngineSkillLevel();
                final boolean storedLimitBefore;
                final int retainedEloBefore;
                synchronized (_limitEloPairLock) {
                    storedLimitBefore = callbacks.getEngineLimitElo();
                    retainedEloBefore = callbacks.getEngineElo();
                }
                if (difficultyMatchesLocked(false, retainedEloBefore, skillForLevel)) {
                    // v1.2.4 round-186 (F-02): deduplicated off-state still sends ACK.
                    callbacks.postJsCallback("onGameDifficultyChanged", false, retainedEloBefore);
                    return;
                }
                synchronized (_limitEloPairLock) {
                    // v1.2.4 round-184 (F-01): a refused limitElo-off save aborts the branch —
                    //   no UCI_LimitStrength false / Skill Level send and no JS receipt.
                    if (!persistField(callbacks.setLimitEloField(false), PREF_LIMIT_ELO)) {
                        invalidateDifficultyLocked();
                        return;
                    }
                    eloForJs = callbacks.getEngineElo(); // field preserved for UI display
                }
                if (callbacks.engineSupportsOption("UCI_LimitStrength")) {
                    callbacks.sendUciCommand("setoption name UCI_LimitStrength value false");
                }
                if (callbacks.engineSupportsOption("Skill Level")) {
                    callbacks.sendUciCommand("setoption name Skill Level value " + skillForLevel);
                }
                recordDifficultyLocked(false, eloForJs, skillForLevel);
                // v1.2.4 round-169 (J58): the off-branch's receipt (limit=false + the retained
                //   Elo read above) is enqueued under the same send lock as its commands.
                callbacks.postJsCallback("onGameDifficultyChanged", limitEloForJs, eloForJs);
            }
        }
        // v1.2.3 first-principles: use the structured postJsCallback(eventName, args...)
        //   overload instead of the raw string-concat overload. The structured
        //   overload JSON-encodes args via JSONArray, guaranteeing correct
        //   type serialization (boolean as true/false, int as number) and
        //   eliminating any theoretical injection via the elo field. The raw
        //   overload was safe here because the values are a boolean and an int
        //   (no quotes to escape), but the structured overload is the
        //   recommended pattern for all non-hardcoded-literal callbacks (per
        //   StockfishNative.postJsCallback Javadoc, v1.2.1 round-7 R3).
        // v1.2.4 round-169 (J58): note there is deliberately no receipt call here — each branch
        //   enqueues onGameDifficultyChanged INSIDE its own _engineOptionSendLock section (see
        //   above), so two concurrent calls cannot deliver their receipts in the opposite order
        //   of their commands (panel showing the loser of the pair).
    }

    /**
     * Force full-strength engine play for evaluation and hint searches.
     *
     * Temporarily overrides Skill Level (set to 20) and UCI_LimitStrength
     * (set to false) so that evaluation/hint searches run at maximum strength.
     * The caller is responsible for restoring the user's settings afterwards
     * (typically by calling applySettings()).
     */
    public void forceFullStrength() {
        // v1.2.1 round-10 (review-E P2): mid-search context note.
        //   Called from engineGoDepth (eval/hint paths) DURING an active
        //   search — using sendUciCommand (fire-and-forget) is intentional
        //   for the same reason as setGameDifficulty above. The caller
        //   (typically ai-bridge.js) is responsible for restoring gameplay
        //   settings via applySettings() once the eval/hint search ends.
        synchronized (_engineOptionSendLock) {
            if (callbacks.engineSupportsOption("Skill Level")) {
                callbacks.sendUciCommand("setoption name Skill Level value 20");
            }
            if (callbacks.engineSupportsOption("UCI_LimitStrength")) {
                callbacks.sendUciCommand("setoption name UCI_LimitStrength value false");
            }
            // v1.2.4 round-186 (F-01): forcing full strength overwrites Skill Level and
            //   UCI_LimitStrength, so the cached difficulty triple is no longer true.
            //   Invalidate it inside the send lock; the next setGameDifficulty() must
            //   re-send two UCI options + receipt even for the same level.
            invalidateDifficultyLocked();
        }
    }

    /**
     * Sync game difficulty level from JS-side difficulty selector to engine.
     * Thin wrapper around setGameDifficulty with logging for debugging.
     */
    public void syncGameDifficulty(int level) {
        Log.i(TAG, "syncGameDifficulty: level=" + level); // mobsf-ignore: android_logging
        setGameDifficulty(level);
    }
}
