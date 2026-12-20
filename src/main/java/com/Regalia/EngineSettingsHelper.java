package com.Regalia;

/*
 * Regalia - Engine Settings Helper
 * Copyright (C) 2026 Regalia
 *
 * Engine settings patterns derived from DroidFish (EngineOptionsDialog.java)
 * Copyright (C) Peter Österlund (original DroidFish logic)
 * Modifications Copyright (C) 2026 Regalia
 *
 * AI-GEN: AI assisted + DroidFish source code logic reference
 * This code was AI-assisted and has been reviewed for GPL v3 compliance.
 *
 * v1.2.0 Phase 73+: Extracted from StockfishNative.java to reduce God Module size.
 *                   Encapsulates engine settings query, export (TXT format), and
 *                   import (TXT format parsing with range capping).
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

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * EngineSettingsHelper — 引擎设置辅助类 (v1.2.0 Phase 73+)
 *
 * 职责:
 *   - 查询引擎信息 (getEngineInfo)
 *   - 查询引擎设置 JSON (getEngineSettings)
 *   - 导出设置为 TXT 格式 (exportSettings / exportEngineSettings)
 *   - 导入 TXT 格式设置 (importSettings / importEngineSettings)
 *
 * 安全设计:
 *   - 导入时对 threads/hash/moveOverhead/multiPV/skillLevel/elo 应用范围钳制
 *   - v1.1.2 Phase 71 上限: threads ≤ 2×CPU核心, hash ≤ 50% JVM堆, moveOverhead ≤ 1000ms
 *   - 导入显式 threads/hash 时自动禁用 autoConfig 以尊重用户意图
 *
 * 回调接口:
 *   导入方法通过 Callbacks 接口访问 StockfishNative 的引擎状态和方法，
 *   避免暴露内部字段。
 */
public class EngineSettingsHelper {
    private static final String TAG = "EngineSettingsHelper";

    // v1.2.3 round-79 (ROB-04, SonarCloud S1192/S2447): import diagnostics and
    //   key names are extracted to constants — the literal fragments were
    //   previously duplicated up to 11 times across the import paths.
    private static final String LINE_PREFIX = "line ";
    private static final String MSG_NOT_AN_INTEGER = "' is not an integer";
    private static final String MSG_NOT_A_BOOLEAN = "' is not a boolean (expected true/false)";
    private static final String MSG_HAS_NO_VALUE = "' has no value";
    // v1.2.3 round-80 (SonarCloud S1192): the import diagnostics prefix was
    //   duplicated across the validateSetting clamping warnings (three times
    //   over, four once the round-80 threads lower bound lands).
    private static final String IMPORT_LOG_PREFIX = "importSettings: ";

    private static final String KEY_ENGINE_NAME = "engine.name";
    private static final String KEY_ENGINE_PATH = "engine.path";
    private static final String KEY_THREADS = "engine.threads";
    private static final String KEY_HASH = "engine.hash";
    private static final String KEY_MOVE_OVERHEAD = "engine.moveOverhead";
    private static final String KEY_MULTI_PV = "engine.multiPV";
    private static final String KEY_PONDER = "engine.ponder";
    private static final String KEY_SHOW_WDL = "engine.showWDL";
    private static final String KEY_SKILL_LEVEL = "engine.skillLevel";
    private static final String KEY_LIMIT_STRENGTH = "engine.limitStrength";
    private static final String KEY_ELO = "engine.elo";
    private static final String KEY_AUTO_CONFIG = "engine.autoConfig";

    private final Context context;
    private final Callbacks callbacks;

    /** 回调接口 — 由 StockfishNative 实现 */
    public interface Callbacks {
        // 引擎状态查询
        String getEngineName();
        String getEngineAuthor();
        String getCurrentEnginePath();
        String getEngineVersion();
        int getEngineThreads();
        int getEngineHash();
        int getEngineMoveOverhead();
        int getEngineMultiPV();
        boolean getEnginePonder();
        boolean getEngineShowWDL();
        int getEngineSkillLevel();
        boolean getEngineLimitElo();
        int getEngineElo();
        boolean isAutoConfigEnabled();
        boolean isEngineReady();

        // 设置写入（带持久化）
        void setEngineThreads(int v);
        void setEngineHash(int v);
        void setEngineMoveOverhead(int v);
        void setEngineMultiPV(int v);
        void setEnginePonder(boolean v);
        void setEngineShowWDL(boolean v);
        void setEngineSkillLevel(int v);
        void setEngineLimitElo(boolean v);
        void setEngineElo(int v);
        /** v1.2.4 round-139b: the LimitStrength/Elo PAIR is written once, under the config
         *  helper's pair lock; a null side is the field the file did not carry.
         *  v1.2.4 round-139g: returns {limitSaved, eloSaved} so the receipt can report a
         *  refused preference write instead of claiming it was applied. */
        boolean[] setEngineLimitEloPair(Boolean enabled, Integer elo);
        /** v1.2.4 round-139h: returns whether the preference write was accepted. */
        boolean setAutoConfigEnabled(boolean v);

        // 引擎操作
        void stopAndWaitForBestmove(String callerTag);
        /** v1.2.4 round-161 (N26): returns whether THIS call actually dispatched the AUTO
         *  configuration (detected Threads/Hash). The import report must follow what was
         *  really sent, not the caller's earlier snapshot of the switch. */
        boolean applySettings();
        /** v1.2.4 round-169 (#28/#55): the dispatch record of the applySettings() call that
         *  just returned (mode MANUAL/AUTO/NONE + per-key Threads/Hash). Implementers that
         *  predate the record return null; the importer then falls back to the boolean. */
        default EngineConfigHelper.ApplyDispatch lastApplyDispatch() { return null; }
        void notifyEngineInfo();
        void postJsCallback(String jsExpression);
        void safeExecute(Runnable r, String tag);
        /** v1.2.4 round-94 (P1-12): re-send one UCI option to the LIVE engine
         *  after applySettings(). Needed because applySettings() runs the
         *  hardware-detect pass when autoConfig=true, which overwrites the
         *  just-imported explicit Threads/Hash in the engine (not in prefs). */
        void reassertEngineOption(String name, String value);
    }

    public EngineSettingsHelper(Context context, Callbacks callbacks) {
        this.context = context.getApplicationContext();
        this.callbacks = callbacks;
    }

    // ===================== 查询方法 =====================

    /** 构建引擎信息 JSON（名称、作者、路径、线程、哈希、自动配置） */
    public String getEngineInfo() {
        try {
            JSONObject info = new JSONObject();
            info.put("name", callbacks.getEngineName());
            info.put("author", callbacks.getEngineAuthor());
            info.put("path", callbacks.getCurrentEnginePath() != null ? callbacks.getCurrentEnginePath() : "");
            info.put("threads", callbacks.getEngineThreads());
            info.put("hash", callbacks.getEngineHash());
            info.put("autoConfig", callbacks.isAutoConfigEnabled());
            return info.toString();
        } catch (Throwable e) {
            Log.e(TAG, "Error building engine info", e);
            return "{}";
        }
    }

    /** 构建引擎设置 JSON（所有可配置参数） */
    public String getEngineSettings() {
        try {
            JSONObject settings = new JSONObject();
            settings.put("threads", callbacks.getEngineThreads());
            settings.put("hash", callbacks.getEngineHash());
            settings.put("moveOverhead", callbacks.getEngineMoveOverhead());
            settings.put("multiPV", callbacks.getEngineMultiPV());
            settings.put("ponder", callbacks.getEnginePonder());
            settings.put("showWDL", callbacks.getEngineShowWDL());
            settings.put("skillLevel", callbacks.getEngineSkillLevel());
            settings.put("limitStrength", callbacks.getEngineLimitElo());
            settings.put("elo", callbacks.getEngineElo());
            // v1.2.4 round-181 (C11): expose the same caps the setters enforce so the
            // UI does not offer values Java will silently clamp.
            settings.put("threadsMax", EngineConfigHelper.getThreadsCap());
            settings.put("hashMaxMB", EngineConfigHelper.getHashCapMB());
            settings.put("autoConfig", callbacks.isAutoConfigEnabled());
            return settings.toString();
        } catch (Throwable e) {
            Log.e(TAG, "Error building engine settings JSON", e);
            return "{}";
        }
    }

    // ===================== 导出方法 =====================

    /** 导出所有引擎设置为 TXT 格式（键值对 + 注释头） */
    public String exportSettings() {
        try {
            SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.getDefault());
            String timestamp = sdf.format(new Date());

            StringBuilder sb = new StringBuilder();
            sb.append("# Regalia Engine Configuration\n");
            sb.append("# Version: ").append(callbacks.getEngineVersion()).append("\n");
            sb.append("# Export Time: ").append(timestamp).append("\n");
            sb.append("#\n");
            sb.append(KEY_ENGINE_NAME + "=").append(callbacks.getEngineName()).append("\n");
            sb.append(KEY_ENGINE_PATH + "=").append(callbacks.getCurrentEnginePath() != null ? callbacks.getCurrentEnginePath() : "").append("\n");
            sb.append(KEY_THREADS + "=").append(callbacks.getEngineThreads()).append("\n");
            sb.append(KEY_HASH + "=").append(callbacks.getEngineHash()).append("\n");
            sb.append(KEY_MOVE_OVERHEAD + "=").append(callbacks.getEngineMoveOverhead()).append("\n");
            sb.append(KEY_MULTI_PV + "=").append(callbacks.getEngineMultiPV()).append("\n");
            sb.append(KEY_PONDER + "=").append(callbacks.getEnginePonder()).append("\n");
            sb.append(KEY_SHOW_WDL + "=").append(callbacks.getEngineShowWDL()).append("\n");
            sb.append(KEY_SKILL_LEVEL + "=").append(callbacks.getEngineSkillLevel()).append("\n");
            sb.append(KEY_LIMIT_STRENGTH + "=").append(callbacks.getEngineLimitElo()).append("\n");
            sb.append(KEY_ELO + "=").append(callbacks.getEngineElo()).append("\n");
            sb.append(KEY_AUTO_CONFIG + "=").append(callbacks.isAutoConfigEnabled()).append("\n");

            return sb.toString();
        } catch (Exception e) {
            Log.e(TAG, "Error exporting settings", e);
            return "# Error exporting settings\n";
        }
    }

    // ===================== 导入方法 =====================

    /**
     * 从 TXT 格式导入引擎设置。
     *
     * v1.2.3 round-79 (ROB-04, two-phase validate→apply):
     *   旧实现逐行"先应用后计数"，未知键静默跳过（返回 0），NumberFormatException
     *   仅记日志继续，末尾无条件 success=true —— 无效输入一律报成功。
     *   本实现分两阶段：
     *     ① 校验阶段逐行解析全部键值（未知键 / 非法整数 / 非法布尔 / 空值
     *        均以"行号 + 原因"拒绝整份文件，不应用任何设置，保持原子性）；
     *     ② 全部通过后才统一应用（值已在校验阶段解析并按 Phase 71 上限钳制）。
     *   只读元数据键 engine.name / engine.path（exportSettings() 输出）被显式
     *   识别并跳过 —— 应用自身导出的配置必须能原样恢复导入（round-78 严格化
     *   曾误伤这两个键，CodeRabbit PR#60 已指出）。其余未知键仍然拒绝。
     *   布尔仅接受显式 true/false（大小写不敏感）—— 旧 Boolean.parseBoolean
     *   把任意文本静默转为 false。0 个有效键不报成功。
     *
     * v1.0.2 FIX: 若用户显式导入 threads/hash 且 autoConfig 开启，
     *   自动禁用 autoConfig 以尊重用户显式意图（否则 detectHardwareAndConfigure
     *   会静默覆盖）。
     * v1.0.2 FIX: 引擎就绪时先 stopAndWaitForBestmove 再 applySettings，
     *   避免引擎忙于搜索时 setoption 超时。
     */
    public void importSettings(String txtContent) {
        callbacks.safeExecute(new Runnable() {
            public void run() {
                boolean success = false;
                String message = "";
                // v1.2.4 round-84 (R77 FUNC-03): per-key structured results. The
                //   summary message ("Imported N settings …") hides WHICH keys
                //   were applied/clamped; the JS layer gets the exact list now
                //   ({success, message, keys:[{key,applied,clamped}]}) so it can
                //   surface per-key detail (e.g. which values were clamped)
                //   instead of a bare count.
                org.json.JSONArray perKeyResults = null;

                try {
                    if (txtContent == null || txtContent.trim().isEmpty()) {
                        throw new IllegalArgumentException("Empty settings content");
                    }

                    // ① 校验阶段：任何一行失败即整份拒绝（ImportRejectException 携带行号与原因）
                    List<PendingSetting> pending = validateSettings(txtContent);

                    if (pending.isEmpty()) {
                        // v1.2.3 round-79 (ROB-04): 0 个有效键不得报 "Imported 0 … successfully"
                        success = false;
                        message = "No applicable settings found (only comments, blank lines and read-only metadata)";
                    } else {
                        // ② 应用阶段：全部值已在校验时解析与钳制
                        int appliedCount = 0;
                        int clampedCount = 0;
                        int notSavedCount = 0;
                        Set<String> explicitlySet = new HashSet<>();
                        boolean autoConfigRequestedOn = false;
                        boolean autoConfigSaveFailed = false;
                        org.json.JSONArray perKey = new org.json.JSONArray();
                        // v1.2.4 round-155 (N45): publish the reference BEFORE applySettings() — a throw
                        //   from there still returns the per-key results already recorded.
                        perKeyResults = perKey;
                        PairStaging staging = new PairStaging();
                        for (PendingSetting setting : pending) {
                            boolean saved = applySetting(setting, explicitlySet, staging);
                            if (KEY_AUTO_CONFIG.equals(setting.key)) {
                                // round-159 (N63): keep the file's requested value and whether it was saved.
                                autoConfigRequestedOn = setting.boolValue;
                                autoConfigSaveFailed = !saved;
                            }
                            appliedCount++;
                            if (!saved) notSavedCount++;
                            if (setting.clamped) {
                                clampedCount++;
                            }
                            // v1.2.4 round-85 (SonarCloud S1141): the per-key JSON
                            //   build lives in its own method (was a nested try).
                            appendPerKeyResult(perKey, setting, saved);
                        }

                        // v1.2.4 round-139b: write the PAIR once, under the config helper's pair
                        //   lock; a side the file did not carry is left untouched (round-139d).
                        boolean[] pairSaved = null;
                        if (staging.limitSet || staging.eloSet) {
                            try {
                                pairSaved = callbacks.setEngineLimitEloPair(staging.limitSet ? Boolean.valueOf(staging.limit) : null,
                                        staging.eloSet ? Integer.valueOf(staging.elo) : null);
                            } catch (Exception e) {
                                // round-158 (N66): a throwing pair callback is a refused save for the
                                // staged sides — it must not abort the import and drop the per-key report.
                                Log.w(TAG, "LimitStrength/Elo pair write failed", e);
                                pairSaved = new boolean[] { false, false };
                            }
                        }
                        // v1.2.4 round-139g: a refused write must not be reported as applied.
                        if (pairSaved != null) {
                            if (staging.limitSet && pairSaved.length > 0 && !pairSaved[0]) notSavedCount++;
                            if (staging.eloSet && pairSaved.length > 1 && !pairSaved[1]) notSavedCount++;
                            if (notSavedCount > 0) markPairSaveResult(perKey, staging, pairSaved);
                        }

                        // 若显式导入 threads/hash 且 autoConfig 开启，禁用 autoConfig
                        // v1.2.4 round-154 (N80): -1 = the override write was REFUSED. The imported
                        //   threads/hash were saved, but the switch stays on and the next start's
                        //   detection can overwrite them — that is not a full success.
                        final int autoConfigOverride = handleAutoConfigOverride(explicitlySet);
                        final int skippedAutoConfigCount = Math.max(0, autoConfigOverride);

                        // v1.2.4 round-108 (F-04): an import file that sets BOTH
                        //   engine.autoConfig=true AND engine.threads/hash used to
                        //   contradict itself. handleAutoConfigOverride honours the
                        //   explicit autoConfig (the file is the user's final intent),
                        //   so applySettings() ran the AUTO branch and the live engine
                        //   got DETECTED Threads/Hash — and then the round-94 P1-12
                        //   re-assert pushed the imported values back on top. The two
                        //   intents cancelled each other: the live engine matched the
                        //   import only until the next applySettings() (engine restart,
                        //   batch end, any later import), after which the detected
                        //   values won again while the UI still showed the imported
                        //   ones. Exporting then produced a file that could not be
                        //   re-imported to the same live state — the export/import
                        //   round-trip invariant was broken.
                        //   Decision: when autoConfig is EXPLICITLY on, the detected
                        //   values win and Threads/Hash are reported as deferred. That
                        //   keeps autoConfig meaningful, makes the report truthful, and
                        //   preserves the round-trip. (The alternative — rejecting an
                        //   import that sets both — would make the app unable to
                        //   re-import its own export.)
                        // round-158 (N67): only threads/hash actually requested by this file can be deferred.
                        // round-159 (N63): only a file that requested autoConfig=ON and had it saved is deferred.
                        // round-160 (N30): the mode is sampled AFTER the stop wait — autoConfig can be
                        //   turned off while it blocks, and applySettings() then runs the manual branch —
                        //   and no push attempted (engine not ready) means no deferral.
                        boolean deferredToAutoConfig = false;
                        // v1.2.4 round-169 (#28/#55): how many of the autoConfig pair this call
                        //   really wrote (0..2) when the AUTO branch owned Threads/Hash; -1 otherwise.
                        int autoDispatchItems = -1;
                        // v1.2.4 round-171 (#41): whether this applySettings() produced a dispatch
                        //   record. The legacy else-if in buildImportMessage may only use the later
                        //   switch state when no record exists (dispatch == null).
                        boolean dispatchRecordPresent = false;
                        // v1.2.4 round-164: remember whether an explicitly imported autoConfig=ON
                        //   owns the imported Threads/Hash values even when the engine is not ready.
                        //   The not-ready message must not promise that those manual values will be
                        //   applied on next start — autoConfig will choose the live values then.
                        final boolean importedThreadsHash = explicitlySet.contains(KEY_THREADS)
                                || explicitlySet.contains(KEY_HASH);
                        final boolean autoConfigOwnsImportedThreadsHash = autoConfigRequestedOn
                                && !autoConfigSaveFailed
                                && importedThreadsHash;

                        // 引擎就绪时下发 UCI 命令
                        if (callbacks.isEngineReady()) {
                            try {
                                callbacks.stopAndWaitForBestmove("importSettings");
                            } catch (Exception t) {
                                Log.w(TAG, "stopAndWaitForBestmove during import failed", t);
                            }
                            // v1.2.4 round-161 (N26/N27): the deferral decision follows what
                            //   applySettings() ACTUALLY dispatched.
                            final boolean autoConfigTookOver = callbacks.applySettings();
                            // v1.2.4 round-169 (#28/#55): use the dispatch record of THIS call —
                            //   its mode (manual / auto / none) and whether each of Threads/Hash
                            //   was written. The import file's requested mode, a later switch
                            //   value or the later engine-readiness state no longer infer it.
                            final EngineConfigHelper.ApplyDispatch dispatch = callbacks.lastApplyDispatch();
                            if (dispatch != null) {
                                dispatchRecordPresent = true;
                                if (dispatch.mode == EngineConfigHelper.ApplyDispatch.MODE_AUTO
                                        && importedThreadsHash) {
                                    // autoConfig owned the live pair: the imported values were NOT
                                    // applied, whether the detection wrote 0, 1 or 2 of them.
                                    deferredToAutoConfig = true;
                                    autoDispatchItems = dispatch.autoDispatchedCount();
                                    markDeferredToAutoConfig(perKey);
                                }
                                // MODE_MANUAL: the manual branch sent the imported values — no
                                // deferral. MODE_NONE: nothing was dispatched — no deferral either.
                            } else {
                                // Legacy fallback for implementers without the dispatch record.
                                deferredToAutoConfig = autoConfigRequestedOn && !autoConfigSaveFailed
                                        && autoConfigTookOver && importedThreadsHash;
                                // v1.2.4 round-168 (B04): report the deferral ONLY while autoConfig really
                                //   owns Threads/Hash at dispatch time. The file-based flag alone also matches
                                //   the window where the switch was turned OFF between the save and
                                //   applySettings(): the manual branch then dispatched the imported values and
                                //   marking them "deferred" was false. A detection dispatch that wrote only
                                //   part of the pair still counts — the switch is on, so autoConfig owns them.
                                if (defersToAutoConfig(deferredToAutoConfig, autoConfigOwnsImportedThreadsHash,
                                        callbacks.isAutoConfigEnabled())) {
                                    markDeferredToAutoConfig(perKey);
                                }
                            }
                            // v1.2.4 round-139g: re-assert ONLY when the AUTO branch ran and
                            //   overwrote the live Threads/Hash. In manual mode applySettings()
                            //   already sent the CURRENT values, so replaying the imported
                            //   ones would undo a change the player made during the import.
                            // round-167 (K66): a file that explicitly chose autoConfig never re-sends its
                            //   manual Threads/Hash — not even when applySettings() dispatched only one of them.
                            if (!deferredToAutoConfig && !autoConfigOwnsImportedThreadsHash
                                    && callbacks.isAutoConfigEnabled()) {
                                // v1.2.4 round-94 (P1-12): applySettings() with
                                //   autoConfig=true calls detectHardwareAndConfigure(),
                                //   which overwrites the LIVE Threads/Hash with
                                //   detected values. Re-assert any explicitly
                                //   imported value afterwards so the per-key
                                //   "applied:true" report stays truthful.
                                //   (round-108 F-04: skipped entirely when autoConfig
                                //   was explicitly imported as ON — see above.)
                                for (PendingSetting s2 : pending) {
                                    if (KEY_THREADS.equals(s2.key)) {
                                        callbacks.reassertEngineOption("Threads", String.valueOf(s2.intValue));
                                    } else if (KEY_HASH.equals(s2.key)) {
                                        callbacks.reassertEngineOption("Hash", String.valueOf(s2.intValue));
                                    }
                                }
                            } else if (deferredToAutoConfig) {
                                Log.i(TAG, "autoConfig explicitly imported as ON — imported threads/hash "
                                        + "deferred to hardware detection; live engine keeps detected values");
                            }
                            callbacks.notifyEngineInfo();
                        } else {
                            Log.i(TAG, "Engine not ready — settings saved, will apply on next engineReady");
                            // v1.2.4 round-169 (J62): the summary below already says autoConfig
                            //   will choose the live Threads/Hash on the next start; the per-key
                            //   entries must use the SAME fact, otherwise JS shows engine.hash as
                            //   applied:true while the summary calls it deferred.
                            if (autoConfigOwnsImportedThreadsHash) {
                                markDeferredToAutoConfig(perKey);
                            }
                        }

                        // v1.2.4 round-139h: full success only when every setting the file asked for was
                        //   actually saved, and the summary counts the saved ones only.
                        int savedCount = appliedCount - notSavedCount;
                        success = notSavedCount == 0 && autoConfigOverride >= 0;
                        if (savedCount == 0) {
                            // v1.2.4 round-155 (N46): nothing persisted — never claim an import success.
                            message = "Import failed: none of the " + appliedCount + " setting(s) could be saved";
                        } else {
                            message = buildImportMessage(savedCount, skippedAutoConfigCount, clampedCount,
                                    deferredToAutoConfig, autoConfigOwnsImportedThreadsHash, autoDispatchItems,
                                    dispatchRecordPresent)
                                    + (notSavedCount > 0 ? " (partial: " + notSavedCount + " setting(s) not saved)" : "");
                        }
                        // round-159 (N63): a refused autoConfig=false leaves the old mode on — say so.
                        if (autoConfigOverride < 0
                                || (autoConfigSaveFailed && !autoConfigRequestedOn && callbacks.isAutoConfigEnabled())) {
                            message += " (autoConfig could not be disabled — it may overwrite threads/hash on the next start)";
                        }
                        Log.i(TAG, message); // mobsf-ignore: android_logging
                    }
                } catch (ImportRejectException e) {
                    // 校验失败：不应用任何设置（原子性），消息含首个错误的行号与原因
                    success = false;
                    message = e.getMessage();
                } catch (Throwable e) {
                    Log.e(TAG, "Error importing settings", e);
                    message = e.getMessage() != null ? e.getMessage() : "Import failed";
                } // mobsf-ignore: android_logging

                notifyImportResult(success, message, perKeyResults);
            }
        }, "importSettings");
    }

    /**
     * v1.2.4 round-85 (SonarCloud S1141, PR #64): extracted from the import
     *   loop (was a try nested inside the outer import try). The per-key
     *   JSON detail is best-effort — a failure drops just that entry; the
     *   summary message and counters remain authoritative.
     */
    private void appendPerKeyResult(org.json.JSONArray perKey, PendingSetting setting, boolean applied) {
        try {
            org.json.JSONObject entry = new org.json.JSONObject();
            entry.put(JSON_KEY, setting.key);
            entry.put(JSON_APPLIED, applied);
            entry.put("clamped", setting.clamped);
            if (setting.intSetting) {
                entry.put("raw", setting.rawIntValue);
                // Existing API keeps "applied" boolean (deferred/save-success contract);
                // the post-clamp numeric value is exposed separately.
                entry.put("appliedValue", setting.intValue);
            }
            perKey.put(entry);
        } catch (Throwable ignored) {
            // Per-key detail is best-effort; the summary message and
            // counters remain authoritative.
        }
    }

    /** v1.2.4 round-139g: flip the limitStrength/elo per-key entries to applied=false when the
     *  preference editor refused that side's write. */
    private void markPairSaveResult(org.json.JSONArray perKey, PairStaging staging, boolean[] saved) {
        try {
            for (int i = 0; i < perKey.length(); i++) {
                org.json.JSONObject entry = perKey.getJSONObject(i);
                String key = entry.optString(JSON_KEY, "");
                if (KEY_LIMIT_STRENGTH.equals(key) && staging.limitSet && saved.length > 0 && !saved[0]) {
                    entry.put(JSON_APPLIED, false);
                } else if (KEY_ELO.equals(key) && staging.eloSet && saved.length > 1 && !saved[1]) {
                    entry.put(JSON_APPLIED, false);
                }
            }
        } catch (Throwable ignored) {
            // Per-key detail is best-effort, same as appendPerKeyResult.
        }
    }

    /**
     * v1.2.4 round-108 (F-04): flip the Threads/Hash per-key entries to
     * applied=false + deferred="autoConfig" when the import explicitly turned
     * autoConfig on. The preference fields DO hold the imported values (that is
     * what makes the export/import round-trip work); what did not happen is the
     * push to the live engine, because autoConfig owns that. Reporting
     * applied=true there would be a lie the user could see through the moment
     * the UI showed threads=4 while the engine ran 2.
     */
    private void markDeferredToAutoConfig(org.json.JSONArray perKey) {
        try {
            for (int i = 0; i < perKey.length(); i++) {
                org.json.JSONObject entry = perKey.optJSONObject(i);
                if (entry == null) continue;
                String key = entry.optString("key", "");
                if (KEY_THREADS.equals(key) || KEY_HASH.equals(key)) {
                    entry.put(JSON_APPLIED, false);
                    entry.put("deferred", "autoConfig");
                }
            }
        } catch (Throwable ignored) {
            // Per-key detail is best-effort; the summary message and counters
            // remain authoritative (same contract as appendPerKeyResult).
        }
    }

    /**
     * v1.2.3 round-79 (ROB-04): 校验阶段。逐行解析并返回待应用设置列表（值已
     * 解析与钳制）。任何无效输入抛出 {@link ImportRejectException}（含行号与
     * 原因），调用方不应用任何设置。
     */
    private List<PendingSetting> validateSettings(String txtContent) {
        List<PendingSetting> pending = new ArrayList<>();
        // v1.2.4 round-184 (F-03): a UTF-8 BOM makes the first key unparseable
        //   ("\uFEFFengine.threads" != "engine.threads") and rejected the whole import.
        //   Strip ONE leading BOM before splitting so line numbers and every non-BOM
        //   file stay byte-for-byte identical (mirrors tablebase.js's 0xFEFF handling).
        if (!txtContent.isEmpty() && txtContent.charAt(0) == '\uFEFF') {
            txtContent = txtContent.substring(1);
        }
        // v1.2.3 round-80 (CodeRabbit PR#60 re-review): the parser accepts bare
        //   CR, LF and CRLF. Round-79's chunked readTextFile returns \r faithfully
        //   and the old split("\\r?\\n") did not split a bare-CR file —
        //   "engine.threads=2\rengine.hash=64\r" stayed one line, failed integer
        //   parsing and rejected the whole import, while the pre-round-79
        //   readLine-based reader normalized those newlines and imported fine.
        String[] lines = txtContent.split("\\r\\n|\\r|\\n");
        for (int index = 0; index < lines.length; index++) {
            String line = lines[index].trim();
            if (line.isEmpty() || line.startsWith("#")) continue;

            int eqIndex = line.indexOf('=');
            if (eqIndex <= 0) {
                throw new ImportRejectException(
                        LINE_PREFIX + (index + 1) + ": malformed line (expected key=value): '" + abbreviate(line) + "'");
            }
            if (eqIndex >= line.length() - 1) {
                String key = line.substring(0, eqIndex).trim();
                throw new ImportRejectException(
                        LINE_PREFIX + (index + 1) + ": setting '" + key + MSG_HAS_NO_VALUE);
            }

            String key = line.substring(0, eqIndex).trim();
            String value = line.substring(eqIndex + 1).trim();

            if (KEY_ENGINE_NAME.equals(key) || KEY_ENGINE_PATH.equals(key)) {
                // v1.2.3 round-79 (ROB-04, CodeRabbit PR#60): read-only metadata keys
                //   produced by exportSettings() — recognized and skipped (not counted
                //   as applicable settings, never rejected) so the app can re-import
                //   its own exports. All other unknown keys are still rejected below.
                // v1.2.3 round-80 (SonarCloud S135): single continue per loop — the
                //   skip is an if/else branch instead of a second continue.
                Log.i(TAG, "importSettings: skipping read-only metadata key " + key); // mobsf-ignore: android_logging
            } else {
                pending.add(validateSetting(key, value, index + 1));
            }
        }
        return pending;
    }

    /** 校验单个键值并产出待应用设置（值已解析与钳制）。抛 {@link ImportRejectException} 表示拒绝。 */
    private PendingSetting validateSetting(String key, String value, int lineNumber) {
        switch (key) {
            case KEY_THREADS: {
                int rawThreads = parseInteger(key, value, lineNumber);
                int t = rawThreads;
                int threadsCap = EngineConfigHelper.getThreadsCap();
                boolean clamped = false;
                // v1.2.3 round-80 (CodeRabbit PR#60 re-review): the round-79 refactor
                //   dropped the lower bound — an imported engine.threads=0 or negative
                //   value passed the upper-bound check only and was saved verbatim
                //   (applySetting's raw field callback never goes through the clamping
                //   setter). The Math.max(1, ...) floor is restored and lower clamping
                //   counts into the clamped summary; the CPU cap and legitimate-value
                //   handling are unchanged.
                if (t < 1) {
                    Log.w(TAG, IMPORT_LOG_PREFIX + KEY_THREADS + "=" + t + " below minimum 1, raising to 1"); // mobsf-ignore: android_logging
                    t = 1;
                    clamped = true;
                } else if (t > threadsCap) {
                    Log.w(TAG, IMPORT_LOG_PREFIX + KEY_THREADS + "=" + t + " exceeds 2x CPU cores (" + threadsCap + "), capping"); // mobsf-ignore: android_logging
                    t = threadsCap;
                    clamped = true;
                } // mobsf-ignore: android_logging
                return new PendingSetting(KEY_THREADS, rawThreads, t, clamped);
            }
            case KEY_HASH: {
                int rawHash = parseInteger(key, value, lineNumber);
                int h = rawHash;
                int hashCap = EngineConfigHelper.getHashCapMB();
                boolean clamped = false;
                // v1.2.4 round-91 (P0-6): validateSetting only checked the
                //   UPPER bound and applySetting writes through the raw field
                //   callback, bypassing setEngineHash's "if (hashMB < 1)".
                //   An imported engine.hash=-1 was persisted verbatim.
                if (h < 1) {
                    Log.w(TAG, IMPORT_LOG_PREFIX + KEY_HASH + "=" + h + "MB below minimum 1, raising to 1"); // mobsf-ignore: android_logging
                    h = 1;
                    clamped = true;
                } else if (h > hashCap) {
                    Log.w(TAG, IMPORT_LOG_PREFIX + KEY_HASH + "=" + h + "MB exceeds 50% of heap (" + hashCap + "MB), capping"); // mobsf-ignore: android_logging
                    h = (int) hashCap;
                    clamped = true;
                } // mobsf-ignore: android_logging
                return new PendingSetting(KEY_HASH, rawHash, h, clamped);
            }
            case KEY_MOVE_OVERHEAD: {
                int rawMs = parseInteger(key, value, lineNumber);
                int ms = rawMs;
                boolean clamped = false;
                // v1.2.4 round-91 (P0-6): mirror setEngineMoveOverhead's
                //   "if (ms < 0) ms = 0" lower clamp on the import path.
                if (ms < 0) {
                    Log.w(TAG, IMPORT_LOG_PREFIX + KEY_MOVE_OVERHEAD + "=" + ms + "ms below minimum 0, raising to 0"); // mobsf-ignore: android_logging
                    ms = 0;
                    clamped = true;
                } else if (ms > 1000) {
                    Log.w(TAG, IMPORT_LOG_PREFIX + KEY_MOVE_OVERHEAD + "=" + ms + "ms exceeds 1000ms, capping"); // mobsf-ignore: android_logging
                    ms = 1000;
                    clamped = true;
                } // mobsf-ignore: android_logging
                return new PendingSetting(KEY_MOVE_OVERHEAD, rawMs, ms, clamped);
            }
            case KEY_MULTI_PV: {
                // v1.2.4 round-85 (PR #64 review): report the clamp — the old form
                //   passed `false` unconditionally, so engine.multiPV=99
                //   (clamped to 8) told the user "applied, not clamped".
                int v = parseInteger(key, value, lineNumber);
                int clampedValue = Math.max(1, Math.min(8, v));
                boolean clamped = clampedValue != v;
                if (clamped) {
                    Log.w(TAG, IMPORT_LOG_PREFIX + KEY_MULTI_PV + "=" + v + " outside 1-8, clamping to " + clampedValue); // mobsf-ignore: android_logging
                } // mobsf-ignore: android_logging
                return new PendingSetting(KEY_MULTI_PV, v, clampedValue, clamped);
            }
            case KEY_SKILL_LEVEL: {
                // v1.2.4 round-85 (PR #64 review): same clamp reporting as
                //   multiPV — engine.skillLevel=-1 clamped to 0 must report
                //   clamped:true, in-range values keep false.
                int v = parseInteger(key, value, lineNumber);
                int clampedValue = Math.max(0, Math.min(20, v));
                boolean clamped = clampedValue != v;
                if (clamped) {
                    Log.w(TAG, IMPORT_LOG_PREFIX + KEY_SKILL_LEVEL + "=" + v + " outside 0-20, clamping to " + clampedValue); // mobsf-ignore: android_logging
                } // mobsf-ignore: android_logging
                return new PendingSetting(KEY_SKILL_LEVEL, v, clampedValue, clamped);
            }
            case KEY_ELO: {
                // v1.2.4 round-165 (B03): align with EngineConfigHelper's 1320-3190 range
                // (previously 1-3200 — inconsistent with the canonical setter, allowing
                // out-of-range values to slip through import and later be silently
                // re-clamped on the next setEngineLimitElo call).
                // v1.2.4 round-85 (PR #64 review): same clamp reporting as
                //   multiPV — engine.elo=400 clamped to 1320 must report
                //   clamped:true, in-range values keep false.
                int v = parseInteger(key, value, lineNumber);
                int clampedValue = Math.max(1320, Math.min(3190, v));
                boolean clamped = clampedValue != v;
                if (clamped) {
                    Log.w(TAG, IMPORT_LOG_PREFIX + KEY_ELO + "=" + v + " outside 1320-3190, clamping to " + clampedValue); // mobsf-ignore: android_logging
                } // mobsf-ignore: android_logging
                return new PendingSetting(KEY_ELO, v, clampedValue, clamped);
            }
            case KEY_PONDER:
                return new PendingSetting(KEY_PONDER, parseBoolean(key, value, lineNumber), false);
            case KEY_SHOW_WDL:
                return new PendingSetting(KEY_SHOW_WDL, parseBoolean(key, value, lineNumber), false);
            case KEY_LIMIT_STRENGTH:
                return new PendingSetting(KEY_LIMIT_STRENGTH, parseBoolean(key, value, lineNumber), false);
            case KEY_AUTO_CONFIG:
                return new PendingSetting(KEY_AUTO_CONFIG, parseBoolean(key, value, lineNumber), false);
            default:
                // v1.2.3 round-79 (ROB-04): unknown keys used to be silently skipped
                // (applySettingLine returned 0). A misspelled key ("engine.thread"…)
                // now fails the whole import instead of being accepted as "success"
                // with the setting ignored.
                throw new ImportRejectException(
                        LINE_PREFIX + lineNumber + ": unknown setting key '" + key + "'");
        }
    }

    /** 解析整数；非法值抛含行号与原因的 {@link ImportRejectException}。 */
    private int parseInteger(String key, String value, int lineNumber) {
        try {
            return Integer.parseInt(value);
        } catch (NumberFormatException e) {
            throw new ImportRejectException(
                    LINE_PREFIX + lineNumber + ": setting '" + key + "' value '" + value + "'" + MSG_NOT_AN_INTEGER);
        }
    }

    /**
     * v1.2.3 round-79 (ROB-04): 布尔仅接受显式 true/false（大小写不敏感）。
     * 旧 Boolean.parseBoolean 把任意非 "true" 文本静默转为 false。
     */
    private boolean parseBoolean(String key, String value, int lineNumber) {
        if ("true".equalsIgnoreCase(value)) return true;
        if ("false".equalsIgnoreCase(value)) return false;
        throw new ImportRejectException(
                LINE_PREFIX + lineNumber + ": setting '" + key + "' value '" + value + "'" + MSG_NOT_A_BOOLEAN);
    }

    // v1.2.4 round-139b: the pair is DEFERRED — the importer applies keys one by one in file
    //   order, so writing them as they arrive lets a level-8 read see the new switch with the old
    //   Elo. They are collected in a PER-IMPORT staging object and written once after the loop.
    // v1.2.4 round-139f: the staging is per import, not instance state — _engineExecutor is
    //   recreated on shutdown/restart, so an import still running on the old executor can
    //   overlap one on the new one and would otherwise clear the other's staged pair.
    private static final String JSON_KEY = "key";
    private static final String JSON_APPLIED = "applied";

    private static final class PairStaging {
        boolean limitSet;
        boolean limit;
        boolean eloSet;
        int elo;
    }

    /** 应用阶段：将校验产物写入引擎设置（带持久化）并记录显式键。 */
    private boolean applySetting(PendingSetting setting, Set<String> explicitlySet, PairStaging staging) {
        boolean saved = true;
        switch (setting.key) {
            case KEY_THREADS:
                callbacks.setEngineThreads(setting.intValue);
                explicitlySet.add(KEY_THREADS);
                break;
            case KEY_HASH:
                callbacks.setEngineHash(setting.intValue);
                explicitlySet.add(KEY_HASH);
                break;
            case KEY_MOVE_OVERHEAD:
                callbacks.setEngineMoveOverhead(setting.intValue);
                explicitlySet.add(KEY_MOVE_OVERHEAD);
                break;
            case KEY_MULTI_PV:
                callbacks.setEngineMultiPV(setting.intValue);
                break;
            case KEY_SKILL_LEVEL:
                callbacks.setEngineSkillLevel(setting.intValue);
                break;
            case KEY_ELO:
                staging.elo = setting.intValue;
                staging.eloSet = true;
                break;
            case KEY_PONDER:
                callbacks.setEnginePonder(setting.boolValue);
                break;
            case KEY_SHOW_WDL:
                callbacks.setEngineShowWDL(setting.boolValue);
                break;
            case KEY_LIMIT_STRENGTH:
                staging.limit = setting.boolValue;
                staging.limitSet = true;
                break;
            case KEY_AUTO_CONFIG:
                saved = callbacks.setAutoConfigEnabled(setting.boolValue);
                // v1.2.3 round-46 (PR53 CR#13): record the explicit key —
                //   without this, handleAutoConfigOverride's
                //   explicitlySet.contains(KEY_AUTO_CONFIG) was always
                //   false, so a file combining autoConfig=true with
                //   threads/hash had the user's explicit choice overridden
                //   (round-44 C11's stated goal was defeated).
                explicitlySet.add(KEY_AUTO_CONFIG);
                break;
            default:
                // validateSetting 的 default 分支已拒绝一切未知键；此处不可达。
                Log.w(TAG, "applySetting: unexpected key " + setting.key); // mobsf-ignore: android_logging
        }
        return saved;
    }

    /** 若显式导入 threads/hash 且 autoConfig 开启，禁用 autoConfig。返回 1 已禁用，0 无需关闭，
     *  -1 关闭被拒绝（round-154 N80：拒绝不能报告成成功） */
    private int handleAutoConfigOverride(Set<String> explicitlySet) {
        if (!callbacks.isAutoConfigEnabled()) return 0;
        // v1.2.3 round-44 (C11): 若用户在同一份导入文件里显式设置了
        //   engine.autoConfig，尊重其显式选择 —— 不因 threads/hash 的存在而
        //   覆盖它（导入文件即用户意图的最终来源）。
        if (explicitlySet.contains(KEY_AUTO_CONFIG)) {
            Log.w(TAG, "Import explicitly sets engine.autoConfig — keeping user's choice, not overriding");
            return 0;
        }
        if (!explicitlySet.contains(KEY_THREADS) && !explicitlySet.contains(KEY_HASH)) return 0;
        Log.i(TAG, "User explicitly imported threads/hash — disabling autoConfig for this apply cycle");
        // v1.2.4 round-139h: report the override only when the preference write was accepted.
        if (!callbacks.setAutoConfigEnabled(false)) {
            Log.w(TAG, "autoConfig override refused by the preference editor — not reporting it as disabled");
            return -1;
        }
        return 1;
    }

    /**
     * v1.2.4 round-168 (B04): report Threads/Hash as deferred to autoConfig ONLY while
     * autoConfig really owns them at dispatch time. deferredToAutoConfig already reflects what
     * applySettings() ACTUALLY dispatched; autoConfigOwnsImportedThreadsHash additionally covers
     * a detection dispatch that wrote only part of the pair while the switch is still ON. When
     * the switch was turned off between the save and applySettings(), the manual branch sent the
     * imported values, so nothing may be reported as deferred.
     */
    static boolean defersToAutoConfig(boolean deferredToAutoConfig,
                                      boolean autoConfigOwnsImportedThreadsHash,
                                      boolean autoConfigEnabled) {
        return deferredToAutoConfig || (autoConfigOwnsImportedThreadsHash && autoConfigEnabled);
    }

    /** 构建导入结果消息 */
    private String buildImportMessage(int appliedCount, int skippedAutoConfigCount, int clampedCount,
                                      boolean deferredToAutoConfig,
                                      boolean autoConfigOwnsImportedThreadsHash,
                                      int autoDispatchItems,
                                      boolean dispatchRecordPresent) {
        String message = "Imported " + appliedCount + " settings successfully";
        if (clampedCount > 0) {
            message += " (" + clampedCount + " clamped to safe ranges)";
        }
        if (skippedAutoConfigCount > 0) {
            message += " (autoConfig disabled to honor explicit threads/hash)";
        }
        if (deferredToAutoConfig) {
            // round-108 (F-04): the user imported autoConfig=true together with
            //   threads/hash, so the values are stored but the live engine keeps
            //   the detected ones. Say so instead of reporting a plain success.
            // v1.2.4 round-169 (#55): distinguish 0, 1 and 2 dispatched detection options —
            //   the dispatch record reports the real count, not an inferred mode.
            if (autoDispatchItems == 1) {
                message += " (threads/hash deferred to autoConfig — detection dispatched only partially)";
            } else if (autoDispatchItems == 0) {
                message += " (threads/hash deferred to autoConfig — detection dispatched neither Threads nor Hash)";
            } else {
                message += " (threads/hash deferred to autoConfig — live engine uses detected values)";
            }
        } else if (!dispatchRecordPresent && autoConfigOwnsImportedThreadsHash && callbacks.isEngineReady()
                && defersToAutoConfig(deferredToAutoConfig, autoConfigOwnsImportedThreadsHash,
                        callbacks.isAutoConfigEnabled())) {
            // v1.2.4 round-168 (B04): only claim a partial detection dispatch while autoConfig is
            //   really on; when the switch was turned off before applySettings() the manual branch
            //   sent the imported values and they were NOT deferred.
            message += " (threads/hash deferred to autoConfig — detection dispatched only partially)";
        }
        if (!callbacks.isEngineReady()) {
            if (autoConfigOwnsImportedThreadsHash) {
                // v1.2.4 round-164: the values are saved, but the live engine is not running and
                //   autoConfig remains responsible for choosing Threads/Hash when it starts.
                message += " (engine not ready — threads/hash saved; autoConfig will choose live values on next start)";
            } else {
                message += " (engine not ready — will apply on next start)";
            }
        }
        return message;
    }

    // v1.2.4 round-108 (C-05): the two-arg notifyImportResult(boolean, String)
    //   overload is removed — it had no caller. The rejection / exception paths
    //   DO notify JS: :316-323 only set success/message, and :325 then calls the
    //   three-arg form unconditionally with perKeyResults == null, which the
    //   `perKey != null && perKey.length() > 0` guard in the three-arg body
    //   turns into the legacy {success, message} shape. Keeping a dead overload
    //   whose comment claimed to own those paths invited the misreading that
    //   rejection was silent.

    /**
     * v1.2.4 round-84 (R77 FUNC-03): notify with STRUCTURED per-key results.
     *   The JS callback payload becomes
     *   {success, message, keys:[{key,applied,clamped},…]} — the per-key
     *   array is present only on the success path (rejection/exception
     *   paths keep the legacy shape, and JS guards with Array.isArray).
     */
    private void notifyImportResult(boolean success, String message, org.json.JSONArray perKey) {
        try {
            JSONObject result = new JSONObject();
            result.put("success", success);
            result.put("message", message);
            if (perKey != null && perKey.length() > 0) {
                result.put("keys", perKey);
            }
            callbacks.postJsCallback("onSettingsImported(" + result.toString() + ")");
        } catch (Throwable e) {
            Log.w(TAG, "Error posting settings imported callback", e);
        }
    }

    /** 校验阶段的待应用设置（值已解析与钳制）。 */
    private static final class PendingSetting {
        final String key;
        final int rawIntValue;
        final int intValue;
        final boolean boolValue;
        final boolean clamped;
        final boolean intSetting;

        PendingSetting(String key, int rawIntValue, int intValue, boolean clamped) {
            this.key = key;
            this.rawIntValue = rawIntValue;
            this.intValue = intValue;
            this.boolValue = false;
            this.clamped = clamped;
            this.intSetting = true;
        }

        PendingSetting(String key, boolean boolValue, boolean clamped) {
            this.key = key;
            this.rawIntValue = boolValue ? 1 : 0;
            this.intValue = 0;
            this.boolValue = boolValue;
            this.clamped = clamped;
            this.intSetting = false;
        }
    }

    /** 校验失败（含行号与原因）。v1.2.3 round-79 (ROB-04)。 */
    private static final class ImportRejectException extends IllegalArgumentException {
        ImportRejectException(String message) {
            super(message);
        }
    }

    /** 行内容过长时截断（避免错误消息复制整行长文本）。 */
    private static String abbreviate(String line) {
        return line.length() <= 64 ? line : line.substring(0, 64) + "…";
    }
}
