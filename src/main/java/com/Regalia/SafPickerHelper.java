package com.Regalia;

/*
 * Regalia - SAF Picker Helper
 * Copyright (C) 2026 Regalia
 *
 * SAF file picker patterns derived from DroidFish (EngineOptionsDialog.java)
 * Copyright (C) Peter Österlund (original DroidFish logic)
 * Modifications Copyright (C) 2026 Regalia
 *
 * AI-GEN: AI assisted + DroidFish source code logic reference
 * This code was AI-assisted and has been reviewed for GPL v3 compliance.
 *
 * v1.2.0 Phase 73+: Extracted from StockfishNative.java to reduce God Module size.
 *                   Encapsulates all Storage Access Framework (SAF) file picker
 *                   operations: export (settings/PGN) and import (settings/PGN).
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

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Log;

import org.json.JSONObject;

import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.lang.ref.WeakReference;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * SafPickerHelper — SAF 文件选择器辅助类 (v1.2.0 Phase 73+)
 *
 * 职责:
 *   - 导出文件选择器: openExportFilePicker (设置) / openPGNExportFilePicker (PGN)
 *   - 导入文件选择器: openSystemFilePicker (设置) / openPGNFilePicker (PGN)
 *   - 导出结果处理: handleExportResult — 写入内容到用户选择的 URI
 *   - 导入结果处理: handleImportResult (设置) / handlePGNImportResult (PGN)
 *   - 取消挂起的导出: cancelPendingExport
 *
 * 安全设计:
 *   - PGN 导入上限 200,000 行 / 10,000,000 字符（见 FileIoHelper）；
 *     字符上限才是内存上界，行数上限只做截断并提示 (v1.2.3 round-86)
 *   - 设置导入有 1,000,000 字符上限（SETTINGS_MAX_CHARS），超限快速失败 (v1.2.3 round-41)
 *   - PGN 内容经过控制字符过滤，防止破坏 JS 字符串解析
 *   - 导出内容通过 JSON 编码安全传递到 JS
 *
 * 线程安全: 挂起内容字段使用 volatile，确保跨线程可见性。
 */
public class SafPickerHelper {
    private static final String TAG = "SafPickerHelper";

    // v1.2.4 round-112 (L-01): the i18n keys of the two picker failure
    //   notices that used to be hardcoded English. They are looked up in the
    //   shared i18n table (chess.src/game-logic.js) through the existing T()
    //   bridge, so the wording follows the app language.
    private static final String I18N_ACTIVITY_UNAVAILABLE = "activity_unavailable";
    private static final String I18N_FILE_PICKER_UNAVAILABLE = "file_picker_unavailable";

    // SAF 请求码（与 StockfishNative 中的常量保持一致）
    public static final int REQUEST_CODE_IMPORT_SETTINGS = 1001;
    public static final int REQUEST_CODE_EXPORT_SETTINGS = 1002;
    public static final int REQUEST_CODE_IMPORT_PGN = 1003;
    public static final int REQUEST_CODE_EXPORT_PGN = 1004;

    // v1.2.4 round-86 (P0-26): PGN 导入行数上限。
    //   Previously 5000 lines -- which silently truncated a perfectly ordinary
    //   PGN collection (one month of casual play is ~2000-5000 lines) and told
    //   the user NOTHING. The character cap (PGN_MAX_CHARS, 10 MB) is the real
    //   memory bound: readCappedText reads in 8 KB chunks and throws when the
    //   character cap is hit, so the line cap adds no memory protection at
    //   all -- it only caused silent data loss.
    //   The new value is consistent with the character cap at a conservative
    //   ~50 characters per line: 200000 lines * 50 chars ~= 10 MB.
    //   Truncation is now REPORTED to the user (toast) instead of being hidden
    //   behind a comment injected into the PGN payload.
    // v1.2.4 round-87 (T-10): the value now lives in FileIoHelper, the helper
    //   that performs the bounded read, so the main app and the statistics
    //   page cannot drift apart again.
    private static final int PGN_MAX_LINES = FileIoHelper.PGN_MAX_LINES;

    // v1.2.3 round-49 (review-4 P2-1): PGN 导入字符数硬上限（10MB）。
    //   行数上限（PGN_MAX_LINES）挡不住「单行超大」文件 —— readLine() 会在
    //   行数检查执行前把整行物化进内存。分块读 + 字符硬上限后内存占用严格
    //   不超过 PGN_MAX_CHARS + 一个 8KB 块缓冲（同 readTextFromUri 的
    //   round-46 CR#15 修法）。超限直接 IOException → 既有 catch → toast。
    private static final int PGN_MAX_CHARS = FileIoHelper.PGN_MAX_CHARS;

    // v1.2.3 round-41: 设置导入字符数上限（1MB），防止 OOM。
    //   与 PGN 导入的行数截断不同，设置文件是 JSON，截断会破坏解析，
    //   因此超限直接快速失败（抛 IOException → 既有 catch → toast）。
    private static final int SETTINGS_MAX_CHARS = 1_000_000;

    private final Context context;
    private final WeakReference<Activity> activityRef;
    private final Callbacks callbacks;
    // v1.2.4 round-155 (N49): URIs whose persistable write grant belongs to a writer still
    //   running in this process — the startup sweep must leave those alone.
    // v1.2.4 round-181 (R4): stale-grant sweep is deferred out of the constructor to
    //   the first background worker entry, guarded once by an AtomicBoolean.
    private final AtomicBoolean _staleGrantSweepStarted = new AtomicBoolean(false);
    private volatile boolean _staleGrantSweepPending = false;
    private static final java.util.Set<Uri> _activeExportGrants =
            java.util.Collections.newSetFromMap(
                    new java.util.concurrent.ConcurrentHashMap<Uri, Boolean>());

    /** 挂起的导出内容 — SAF 选择器返回前临时存储 */
    // v1.2.4 round-87 (T-20): the pending export is bound to the REQUEST CODE
    //   that opened the picker. Before that, the content lived in ONE slot
    //   that a second export OVERWROTE, so the first export wrote the SECOND
    //   export's content into the first file the user picked.
    // v1.2.4 round-100 (T-50): the per-request-code map ISOLATES the request
    //   codes from each other (a settings export and a PGN export may be in
    //   flight at the same time), but it does NOT isolate two exports of the
    //   SAME kind: REQUEST_CODE_EXPORT_SETTINGS / REQUEST_CODE_EXPORT_PGN are
    //   fixed constants, so a second export of the same kind overwrote the
    //   first one's record — the first picker result then read the SECOND
    //   export's content and wrote it into the file the user picked for the
    //   FIRST export. openCreateDocumentPicker now REFUSES to start a second
    //   export of the same request code while the first one is in flight, so
    //   at most ONE pending record exists per request code at any time. The
    //   legacy single slot below is only a fallback for the request-code-less
    //   paths; it is never consulted while a matching record exists.
    // v1.2.4 round-94 (P1-25): ONE record, ONE concurrent map. The old pair
    //   of plain HashMaps published the content entry one statement BEFORE
    //   the type entry, so a result landing in that gap saw exportType==null
    //   and NPE'd in queryDisplayName/notifyExport*, which in turn NPE'd in
    //   the failure handler — the JS side never got ANY export callback.
    //   Plain HashMap resize under concurrent put/remove can also spin on
    //   API 23. A single ConcurrentHashMap entry makes the pair atomic.
    private static final class PendingExport {
        final String content;
        final String type;
        // v1.2.4 round-155 (N12/N13): identity of this export request, echoed on the receipt.
        final String requestId;
        PendingExport(String content, String type, String requestId) {
            this.content = content;
            this.type = type;
            this.requestId = requestId;
        }
    }
    // v1.2.4 round-155 (N12/N13): monotonically increasing identity of PGN export requests.
    private final java.util.concurrent.atomic.AtomicLong _pgnExportSeq =
            new java.util.concurrent.atomic.AtomicLong(0);
    // v1.2.4 round-160 (N15): identity of each settings export request, echoed on its receipt.
    private final java.util.concurrent.atomic.AtomicLong _settingsExportSeq =
            new java.util.concurrent.atomic.AtomicLong(0);
    private final java.util.Map<Integer,PendingExport> _pendingExportByCode =
            new java.util.concurrent.ConcurrentHashMap<>();

    // v1.2.4 round-108 (C-13): the legacy single slot is GONE.
    //   _pendingExportContent / _pendingExportType / _pendingExportContentCode
    //   (and the NO_PENDING_EXPORT_CODE sentinel) are removed, together with the
    //   seven places that had to keep them in lockstep with the per-request-code
    //   map. round-97 (RED-05) already documented that the slot could never
    //   rescue a result — it lives on the SafPickerHelper INSTANCE, so an
    //   Activity recreate that empties the map also creates a fresh instance
    //   with a null slot — and handleExportResult(Intent, int) requires a
    //   request code, so there is no request-code-less caller for it to serve.
    //   It was pure dead state that still had to be maintained in 7 places, and
    //   round-104 (T-09) had to add an owner field to make cancelling it
    //   S4973-clean. Deleting it removes both the maintenance burden and the
    //   java:S4973 surface that made this file the Quality Gate's only red item.
    //   _pendingExportByCode is now the single source of truth.

    /** 回调接口 — 由 StockfishNative 实现 */
    public interface Callbacks {
        /** 在主线程执行 JS 表达式 */
        void postJsCallback(String jsExpression);
        /** 转义 JS 字符串字面量 */
        String escapeJsString(String s);
        /** 导入设置内容（由设置导入处理器调用） */
        void importSettings(String content);
        /**
         * v1.2.4 round-169 (J65): a PGN export receipt (success / failure / cancel) has just
         * been queued for the page, so the page's save-busy check is about to be released.
         * Default no-op keeps every existing implementer source-compatible.
         */
        default void onPgnExportSettled() { }
    }

    public SafPickerHelper(Context context, WeakReference<Activity> activityRef, Callbacks callbacks) {
        this.context = context.getApplicationContext();
        this.activityRef = activityRef;
        this.callbacks = callbacks;
        // v1.2.4 round-181 (R4): constructor only marks the sweep pending; no
        //   ContentResolver IPC may run on the main thread during cold start.
        _staleGrantSweepPending = true;
    }

    // ===================== 导出选择器 =====================

    /** 打开 SAF 导出选择器（设置文件） */
    public void openExportFilePicker(String content) {
        // v1.2.3 round-62 (dedup): thin wrapper — the launch logic lives in
        //   openCreateDocumentPicker (was a line-for-line duplicate pair).
        // v1.2.4 round-160 (N15): per-request id (allocated here so the JS-facing bridge
        //   signature stays unchanged) lets a late receipt report ITS clipboard result.
        final String requestId = "settings-export-" + _settingsExportSeq.incrementAndGet();
        openCreateDocumentPicker(content, "settings", "text/plain",
                "Regalia_engine_settings.txt", REQUEST_CODE_EXPORT_SETTINGS, "openExportFilePicker", requestId);
    }

    /** 打开 SAF 导出选择器（PGN 文件） */
    public void openPGNExportFilePicker(String content) {
        // v1.2.3 round-62 (dedup): thin wrapper — see openExportFilePicker.
        // v1.2.4 round-155 (N12/N13): each PGN export gets its own request id, announced to
        //   the page before any receipt so a late receipt of an abandoned export cannot settle
        //   a newer one. Allocated here because the JS-facing bridge method in StockfishNative
        //   keeps its single-argument signature (old APK / old JS stay compatible).
        final String requestId = "pgn-export-" + _pgnExportSeq.incrementAndGet();
        openCreateDocumentPicker(content, "pgn", "application/x-chess-pgn",
                "Regalia_game.pgn", REQUEST_CODE_EXPORT_PGN, "openPGNExportFilePicker", requestId);
    }

    /**
     * v1.2.3 round-62 (dedup, guide §5.1 item 3): single CREATE_DOCUMENT
     * launch path for both export flavors (settings / PGN). The two public
     * pickers were line-for-line Sonar duplicate blocks differing only in
     * export type, MIME type, suggested file name, request code and log
     * label. Behavior preserved verbatim: empty-content guard, pending
     * export state, Activity-null guard with JS toast, and the catch path
     * that drops the pending content and resets the type to the default
     * ("settings").
     */
    private void openCreateDocumentPicker(String content, String exportType, String mimeType,
                                           String suggestedName, int requestCode, String logLabel,
                                           String requestId) {
        if (content == null || content.isEmpty()) {
            Log.w(TAG, logLabel + ": empty content, skipping"); // mobsf-ignore: android_logging
            return;
        }
        // v1.2.4 round-100 (T-50): refuse a SECOND export of the SAME kind
        //   while the first one is still in flight.
        //   REQUEST_CODE_EXPORT_SETTINGS / REQUEST_CODE_EXPORT_PGN are FIXED
        //   constants, so the per-request-code map does NOT isolate two
        //   same-kind exports: the second launch overwrote the first one's
        //   pending record, and when the FIRST picker returned
        //   handleExportResult() read the SECOND export's content and wrote
        //   it into the file the user picked for the FIRST export.
        //   Rejecting the second launch keeps the mapping one-to-one:
        //   one picker result -> one pending record -> one content.
        if (_pendingExportByCode.containsKey(requestCode)) {
            Log.w(TAG, logLabel + ": an export of this kind is already in progress — refusing a second one"); // mobsf-ignore: android_logging
            // v1.2.4 round-166 (CR#01): a native refusal is a CANCELLED request for
            //   THIS requestId — announce it and settle through the cancel receipt so
            //   the page's queued attempt / save promise settles immediately and the
            //   pending slot of the request that is actually running stays untouched.
            if (requestId != null) {
                if ("pgn".equals(exportType)) postPgnExportStarted(requestId);
                else postSettingsExportStarted(requestId);
                notifyExportCancelled(exportType, requestId);
            }
            showExportAlreadyInProgressToast();
            return;
        }
        // v1.2.4 round-87 (T-20): bind the pending content to this request
        //   code so a second export cannot take the first one's slot.
        _pendingExportByCode.put(requestCode, new PendingExport(content, exportType, requestId));
        // v1.2.4 round-155 (N12/N13): announce the identity before the picker can report back.
        if (requestId != null) {
            if ("pgn".equals(exportType)) postPgnExportStarted(requestId);
            else postSettingsExportStarted(requestId);
        }
        Activity activity = activityRef.get();
        if (activity == null) {
            Log.w(TAG, logLabel + ": no valid Activity reference"); // mobsf-ignore: android_logging
            // v1.2.3 round-66 (F-10): this path never launches the picker, so
            //   leaving _pendingExport* set would keep the state machine in
            //   "picker in flight" with a possibly large PGN string pinned in
            //   memory — and it diverged from the catch-path cleanup below.
            //   Mirror the catch path exactly.
            _pendingExportByCode.remove(requestCode);
            // v1.2.4 round-112 (L-01): bilingual through the T() bridge
            //   instead of the hardcoded English literal.
            showActivityUnavailableToast();
            if (requestId != null) notifyExportCancelled(exportType, requestId);
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(mimeType);
            intent.putExtra(Intent.EXTRA_TITLE, suggestedName);
            // v1.2.4 round-84 (R77 BUG-11/P2): startActivityForResult must run
            //   on the UI thread — SafPickerHelper bridge methods are invoked
            //   on the WebView's JavaBridge background thread, and an
            //   off-UI-thread startActivityForResult can throw or misbehave
            //   depending on ROM (same contract as StockfishNative.
            //   openStatsPage's runOnUiThread wrapper).
            final Activity uiActivity = activity;
            final Intent intentToLaunch = intent;
            final int requestCodeToUse = requestCode;
            final String exportTypeForLog = exportType;
            final String requestIdForFailure = requestId;
            uiActivity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        uiActivity.startActivityForResult(intentToLaunch, requestCodeToUse);
                        Log.i(TAG, "SAF export file picker opened: " + exportTypeForLog); // mobsf-ignore: android_logging
                    } catch (Throwable t) {
                        Log.e(TAG, "SAF export picker failed on UI thread", t); // mobsf-ignore: android_logging
                        _pendingExportByCode.remove(requestCodeToUse);
                        showFilePickerUnavailableToast();
                        if (requestIdForFailure != null) notifyExportCancelled(exportTypeForLog, requestIdForFailure);
                    }
                }
            });
            // v1.2.4 round-85 (SonarCloud S3626, PR #64): redundant jump
            //   removed — the try block ends here and the method has no code
            //   after the try/catch, so control reaches the same endpoint
            //   without the explicit return.
        } catch (Throwable e) {
            Log.e(TAG, logLabel + " failed", e); // mobsf-ignore: android_logging
            _pendingExportByCode.remove(requestCode);
            showFilePickerUnavailableToast();
            if (requestId != null) notifyExportCancelled(exportType, requestId);
        }
    }

    /** v1.2.4 round-155 (N12/N13): announce a PGN export's request id to the page. */
    private void postPgnExportStarted(String requestId) {
        callbacks.postJsCallback(
                "if(typeof onPGNExportStarted==='function'){"
                + "try{onPGNExportStarted(" + jsRequestIdLiteral(requestId) + ");}"
                + "catch(e){console.error('PGN export started callback error:',e);}}");
    }

    /** v1.2.4 round-160 (N15): announce a settings export's request id; null = launch refused. */
    private void postSettingsExportStarted(String requestId) {
        callbacks.postJsCallback(
                "if(typeof onSettingsExportStarted==='function')onSettingsExportStarted("
                + jsRequestIdLiteral(requestId) + ")");
    }

    // v1.2.4 round-85 (SonarCloud S1192, PR #64): the file-picker-unavailable
    //   toast was duplicated at four failure sites — one helper is the single
    //   point of change for the JS contract.
    // v1.2.4 round-112 (L-01): the wording no longer lives in this Java
    //   file — it goes through the EXISTING T() bilingual bridge, exactly
    //   like showExportAlreadyInProgressToast() below. The key is looked up
    //   in the shared i18n table (chess.src/game-logic.js) and registered IN
    //   that table when it is missing (see showLocalizedToast), so the user
    //   sees the app language, not a hardcoded English string.
    private void showFilePickerUnavailableToast() {
        showLocalizedToast(I18N_FILE_PICKER_UNAVAILABLE,
                "\u6587\u4ef6\u9009\u62e9\u5668\u4e0d\u53ef\u7528",
                "File picker unavailable");
    }

    /**
     * v1.2.4 round-112 (L-01): the bilingual toast helper. It follows the
     *   established pattern of showExportAlreadyInProgressToast() (the JS
     *   side's T() mechanism decides the language) and of
     *   StatsActivity.showStatsExportAlreadyInProgressToast() (a literal
     *   fallback when the key cannot be resolved).
     *
     *   The page-side i18n table is the single source of truth for the
     *   wording. This round may not touch the JS sources, so the helper
     *   REGISTERS the key in the EXISTING table (_i18n) when it is absent
     *   — the table is the dictionary, no new i18n framework is introduced,
     *   and a real dictionary entry always wins over the runtime
     *   registration. When even that is impossible (no T() / no table) the
     *   bilingual literal is used.
     *
     *   @param key    the i18n key registered in the shared table
     *   @param zhText the Chinese fallback (used when the key cannot be
     *                resolved at all)
     *   @param enText the English fallback
     */
    private void showLocalizedToast(String key, String zhText, String enText) {
        callbacks.postJsCallback(
                "if(typeof showToast==='function'){"
                + "try{if(typeof _i18n==='object'&&_i18n&&!_i18n[" + escapeKey(key) + "]){_i18n[" + escapeKey(key)
                + "]={zh:" + escapeKey(zhText) + ",en:" + escapeKey(enText) + "};}}catch(e){}"
                + "var _m=(typeof T==='function')?T(" + escapeKey(key) + "):'';"
                + "if(!_m||_m===" + escapeKey(key) + "){_m=(typeof _lang!=='undefined'&&_lang==='zh')?"
                + escapeKey(zhText) + ":" + escapeKey(enText) + ";}"
                + "showToast(_m);}");
    }

    /**
     * v1.2.4 round-112 (L-01): quote a JS string literal. The keys and the
     *   fallback texts are compile-time constants of this class, so a plain
     *   escape of quote/backslash/control characters is enough — the same
     *   escaping the JS-side literals need. (This is NOT a content filter:
     *   it only prevents a broken string literal.)
     */
    private static String escapeKey(String s) {
        if (s == null) return "''";
        StringBuilder sb = new StringBuilder("'");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '\\': sb.append("\\\\"); break;
                case '\'': sb.append("\\'"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
                    break;
            }
        }
        sb.append("'");
        return sb.toString();
    }

    /**
     * v1.2.4 round-112 (L-01): the bilingual "the Activity is gone" notice.
     *   Same T() bridge as the other picker messages; the hardcoded English
     *   literal is gone.
     */
    private void showActivityUnavailableToast() {
        showLocalizedToast(I18N_ACTIVITY_UNAVAILABLE,
                "\u6d3b\u52a8\u4e0d\u53ef\u7528",
                "Activity unavailable");
    }

    /**
     * v1.2.4 round-100 (T-50): the bilingual "an export of this kind is
     *   already running" notice. It goes through the JS side's T()
     *   mechanism so the text follows the app language; the key lives in
     *   the shared i18n table (chess.src/game-logic.js).
     */
    private void showExportAlreadyInProgressToast() {
        callbacks.postJsCallback(
                "if(typeof showToast==='function')showToast(T('export_already_in_progress'));");
    }

    /**
     * v1.2.4 round-123 (R123-21): the bilingual "a PGN import picker is
     *   already open" notice. Same T() bridge as
     *   showExportAlreadyInProgressToast() — the export side refuses a
     *   second export of the same kind for the very same reason, so the
     *   import side follows the established pattern.
     */
    private void showPgnImportPickerBusyToast() {
        callbacks.postJsCallback(
                "if(typeof showToast==='function')showToast(T('pgn_import_picker_busy'));");
    }

    /**
     * v1.2.4 round-100 (T-51): cancel ONLY the pending export that owns this
     *   request code. An export of a DIFFERENT kind that is still in flight
     *   keeps its pending content — the old global cancel destroyed it, so
     *   cancelling the settings export silently emptied the PGN export's slot
     *   (and vice versa).
     *
     *   @param requestCode the SAF request code whose export was cancelled.
     *   @return true when a pending export for this request code was dropped.
     */
    public boolean cancelPendingExport(int requestCode) {
        PendingExport dropped = _pendingExportByCode.remove(requestCode);
        if (dropped == null) {
            // Nothing was pending for this request code — do not emit a cancel
            //   receipt (no export of this kind was in flight).
            return false;
        }
        // round-108 (C-13): the legacy-slot owner check that used to sit here is
        //   gone with the slot. The map remove above is the whole operation, and
        //   it is already scoped to this request code — an export of a different
        //   kind keeps its record.
        // v1.2.4 round-156 (N45): the user dismissed the picker — settle the PGN page now
        //   with this export's request id instead of leaving its 60s timer to do it.
        //   v1.2.4 round-158 (N85): a cancel must not show the "export failed" toast, so it
        //   settles through onPGNExportCancelled. Settings exports keep their silent cancel.
        notifyExportCancelled(dropped.type, dropped.requestId);
        return true;
    }

    /**
     * 取消挂起的导出（用户取消了 SAF 选择器）
     *
     * v1.2.4 round-100 (T-51): this NO-ARG form cancels EVERY pending export
     *   (all request codes) — it is the historical "global cancel"
     *   semantics. It is kept for the callers that do not know which request
     *   code was cancelled. Prefer cancelPendingExport(int requestCode) when
     *   the request code is known: the global form also destroys the pending
     *   content of an export of a DIFFERENT kind that is still in flight.
     */
    public void cancelPendingExport() {
        // v1.2.4 round-87 (T-20): a cancel is global — every pending export
        //   record is dropped.
        _pendingExportByCode.clear();
    }

    /**
     * v1.2.4 round-108 (B-09): drop this request code's pending export record
     * WITHOUT emitting a cancel receipt.
     *
     * cancelPendingExport(int) is the right call when the user dismissed the
     * picker — it must tell JS the export was cancelled. But MainActivity's two
     * early returns in onActivityResult (engine gone; RESULT_OK with null data)
     * already post their own error to JS (onFilePickerError), so a cancel receipt
     * on top would double-report. They still have to release the record: the
     * guard in openCreateDocumentPicker refuses a second export of the same kind
     * while a record exists, so a leaked record permanently disables that export
     * until the process restarts — and a PGN record pins up to 10 MB.
     *
     * @param requestCode the SAF request code whose record must be dropped.
     */
    public void releasePendingExport(int requestCode) {
        PendingExport dropped = _pendingExportByCode.remove(requestCode);
        if (dropped != null) {
            // v1.2.4 round-158 (N81): both exports have their own request identity and the
            //   page waits for a receipt; dropping the record silently left the parked
            //   save-then-continue action / settings attempt waiting. N85 + round-162 (N20):
            //   settle without the failure toast — the caller already posted onFilePickerError.
            notifyExportCancelled(dropped.type, dropped.requestId);
        }
    }

    // v1.2.4 round-108 (C-14): notifyExportCancelled() removed.
    //   It posted "if(typeof onExportCancelled==='function')onExportCancelled()"
    //   and onExportCancelled does not exist anywhere in the bundle — grep over
    //   src/main/assets hits exactly one line, and that line is a COMMENT claiming
    //   the callback exists (corrected in ai-bridge.js in the same round). So this
    //   receipt was a permanent no-op behind its typeof guard: it never threw, so
    //   the failure was completely silent, and the comment in ai-bridge.js gave
    //   the next reader a false fact to rely on.
    //   The export flow has no pending UI state to clear on cancel (ai-bridge.js
    //   exportEngineSettings only calls openExportFilePicker + safeCopyToClipboard),
    //   so nothing is lost by removing it. A dead hook that reads as a live
    //   contract is worse than no hook. The IMPORT side keeps its real
    //   onImportCancelled callback (MainActivity:1643).

    /** 处理 SAF 导出结果 — 写入内容到用户选择的 URI */
    public void handleExportResult(Intent data, int requestCode) {
        // v1.2.4 round-87 (T-20): take the content bound to THIS request code.
        // round-97 (RED-05 / BUG-04): the legacy single slot below is a DEAD
        //   fallback. It lives on this SafPickerHelper INSTANCE, so an Activity
        //   recreate that empties _pendingExportByCode also creates a fresh
        //   instance with a null single slot — it can never rescue the result.
        //   Kept only for the request-code-less callers; the missing-pending
        //   path now emits an explicit failure receipt instead of relying on it.
        // v1.2.4 round-108 (B-09/C-13): this still REMOVES the record — the
        //   normal path consumes it exactly once. What changed is that the two
        //   early returns in MainActivity.onActivityResult (stockfishEngine ==
        //   null, and RESULT_OK with data == null) now release the record
        //   themselves via releasePendingExport(requestCode), so no path can
        //   leave it behind. Previously those returns only posted a JS error and
        //   the record stayed forever: the guard at openCreateDocumentPicker
        //   then refused EVERY later export of that kind with
        //   "export_already_in_progress" until the process restarted, and a PGN
        //   record pins up to 10 MB (FileIoHelper.PGN_MAX_CHARS) in memory.
        //   The legacy-slot fallback is gone with the slot (C-13): a missing
        //   record now yields content == null and falls into the failure
        //   receipt below, whose channel is decided by requestCode — the
        //   authoritative source per round-98 C-05.
        PendingExport pending = _pendingExportByCode.remove(requestCode);
        String content = (pending != null) ? pending.content : null;
        String exportType = (pending != null) ? pending.type : null;
        final String pendingRequestId = (pending != null) ? pending.requestId : null;
        if (data == null || data.getData() == null || content == null) {
            // round-97 (BUG-04): DocumentsUI may already have created a 0-byte
            //   document. A silent `return` left the JS "Exporting..." dialog
            //   hanging with no receipt at all. Always report a failure back
            //   on the matching channel so the web layer can close the dialog
            //   and offer a retry / clipboard fallback.
            Log.w(TAG, "handleExportResult: invalid data or no pending content");
            // round-98 C-05 (CodeRabbit): after an Activity recreate the
            //   pending record is gone and exportType falls back to "settings".
            //   A PGN request (code 1004) would then wrongly report failure on
            //   onSettingsExported. The request code is the authoritative
            //   channel; exportType is only a fallback for unknown codes.
            // v1.2.4 round-104 (T-20): the three-level nested ternary is split
            //   (SonarCloud java:S3358). Same precedence and same values.
            final String failedType;
            if (requestCode == REQUEST_CODE_EXPORT_PGN) {
                failedType = "pgn";
            } else if (requestCode == REQUEST_CODE_EXPORT_SETTINGS) {
                failedType = "settings";
            } else {
                failedType = (exportType != null) ? exportType : "settings";
            }
            // v1.2.4 round-162 (N20): an EMPTY Intent means the user dismissed the picker —
            //   settle the page request as a CANCELLED one carrying this export's id (no
            //   failure toast). Only a missing pending record is a real failure.
            // round-167 (K68/K69): a RESULT_OK Intent with no target URI wrote NOTHING —
            //   that is a failure receipt (with the request id), not a cancellation; a real
            //   cancel never reaches here (MainActivity handles the non-RESULT_OK branch).
            if (content != null && data == null) {
                notifyExportCancelled(failedType, pendingRequestId);
            } else {
                notifyExportFailure(failedType, pendingRequestId);
            }
            return;
        }
        // v1.2.4 round-96 (ROB-02 / Kimi K3.1 Pro): openOutputStream,
        //   write/flush/close and the DISPLAY_NAME query used to run on the
        //   UI thread inside onActivityResult. A large PGN/HTML or a slow /
        //   remote DocumentsProvider blocked drawing and input. The pending
        //   content was already removed from _pendingExportByCode on the UI
        //   thread above, so the one-shot consumption contract is preserved.
        //   Only the success/failure notification hops back to the main
        //   thread. Single bounded thread per export — no unbounded pool,
        //   no second copy of the content through a Binder intent.
        final Uri uri = data.getData();
        // v1.2.4 round-154 (N88): the transient write grant is revoked with the Activity,
        //   but the writer below may not have opened the stream yet (the user leaves the
        //   page right after picking). A persistable grant outlives that window; it is
        //   released as soon as the write settles. Providers that offer none keep today's
        //   transient-grant behaviour.
        boolean tookGrant = false;
        if ((data.getFlags() & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0) {
            try {
                context.getContentResolver().takePersistableUriPermission(
                        uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                // v1.2.4 round-155 (N49): register the grant as live so a startup sweep in a
                //   rebuilt helper will not revoke a writer that is still running.
                _activeExportGrants.add(uri);
                tookGrant = true;
            } catch (Throwable t) { Log.w(TAG, "export URI grant is not persistable", t); } // mobsf-ignore: android_logging
        }
        final boolean holdsGrant = tookGrant;
        final String contentToWrite = content;
        final String exportTypeToNotify = exportType;
        final String requestIdToNotify = pendingRequestId;
        final android.os.Handler mainHandler =
                new android.os.Handler(android.os.Looper.getMainLooper());
        // v1.2.4 round-158 (N86): the persistable grant is taken above, so the writer's
        //   construction (OOM/SecurityException) must be inside the same protected block as
        //   start() — otherwise a failed construction leaks the grant and never settles JS.
        try {
        final Thread writer = new Thread(new Runnable() {
            @Override public void run() {
                maybeReleaseStaleWriteGrants();
                try {
                    // v1.2.4 round-154 (N88): 授权只在写入期间持有 —— 写入结束（成功或失败）
                    //   即释放，因此不会像 v1.2.1 拒绝的那样长期占用 SAF 512 上限。
                    //   没有持久授权时退回 ACTION_CREATE_DOCUMENT 的 transient 授权。
                    writeContentToUri(uri, contentToWrite);
                    final String displayName = queryDisplayName(uri, exportTypeToNotify);
                    mainHandler.post(new Runnable() {
                        @Override public void run() {
                            notifyExportSuccess(exportTypeToNotify, displayName, requestIdToNotify);
                        }
                    });
                } catch (final Throwable e) {
                    Log.e(TAG, "handleExportResult failed", e);
                    mainHandler.post(new Runnable() {
                        @Override public void run() {
                            notifyExportFailure(exportTypeToNotify, requestIdToNotify);
                        }
                    });
                } finally {
                    if (holdsGrant) {
                        _activeExportGrants.remove(uri);
                        try {
                            context.getContentResolver().releasePersistableUriPermission(
                                    uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                        } catch (Throwable ignored) {
                            // v1.2.4 round-169 (J70): this is a best-effort release only. A failed
                            //   releasePersistableUriPermission() leaves the PERSISTABLE grant held
                            //   across process exit and reboot (unlike the transient grant, which
                            //   does die with the Activity); the next helper construction's
                            //   releaseStalePersistedWriteGrants() sweep retries it.
                        }
                    }
                }
            }
        }, "regalia-saf-export");
        writer.setDaemon(true);
            writer.start();
        } catch (Throwable startError) {
            // v1.2.4 round-155 (N49): the writer never ran, so its finally never releases the
            //   persistable grant (which outlives the process). Release it here and report the
            //   export failed instead of leaving the page waiting for the timeout.
            Log.e(TAG, "export writer failed to start", startError); // mobsf-ignore: android_logging
            if (holdsGrant) {
                _activeExportGrants.remove(uri);
                try {
                    context.getContentResolver().releasePersistableUriPermission(
                            uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                } catch (Throwable ignored) {
                    // v1.2.4 round-169 (J70): best-effort only — on failure the persistable
                    //   grant survives process exit/reboot and is retried by the startup sweep
                    //   (releaseStalePersistedWriteGrants), which runs on the next helper build.
                }
            }
            notifyExportFailure(exportTypeToNotify, requestIdToNotify);
        }
    }

    // v1.2.4 round-181 (R4): run the stale-grant sweep once on the first worker entry.
    private void maybeReleaseStaleWriteGrants() {
        if (!_staleGrantSweepPending) return;
        if (!_staleGrantSweepStarted.compareAndSet(false, true)) return;
        _staleGrantSweepPending = false;
        releaseStalePersistedWriteGrants();
    }

    /** v1.2.4 round-155 (N49): release persistable WRITE grants left behind by a killed export. */
    private void releaseStalePersistedWriteGrants() {
        try {
            for (android.content.UriPermission perm :
                    context.getContentResolver().getPersistedUriPermissions()) {
                try {
                    Uri held = perm.getUri();
                    if (held == null || !perm.isWritePermission() || _activeExportGrants.contains(held)) {
                        continue;
                    }
                    context.getContentResolver().releasePersistableUriPermission(
                            held, Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                } catch (Throwable perGrant) {
                    // v1.2.4 round-158 (N87): one un-releaseable grant must not abort the sweep
                    //   for the remaining stale grants.
                    Log.w(TAG, "stale export grant release failed", perGrant); // mobsf-ignore: android_logging
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "stale export grant cleanup failed", t); // mobsf-ignore: android_logging
        }
    }

    // v1.2.4 round-154 (N88): a persistable WRITE grant is taken for the duration of ONE
    //   export and released as soon as the write settles (see handleExportResult) — never kept.

    /** 将内容写入 URI */
    private void writeContentToUri(Uri uri, String content) throws Throwable {
        // v1.2.1 round-9: openOutputStream can return null per Android docs
        //   (e.g. if the URI provider is unavailable). Without this check,
        //   the OutputStreamWriter constructor would throw NPE.
        OutputStream os = context.getContentResolver().openOutputStream(uri);
        if (os == null) {
            throw new java.io.IOException("openOutputStream returned null for " + uri);
        }
        try (OutputStream autoClose = os;
             OutputStreamWriter writer = new OutputStreamWriter(autoClose, "UTF-8")) {
            writer.write(content);
            writer.flush();
            // v1.2.4 round-184 (F-10): log only scheme://authority, never the document path.
            Log.i(TAG, "Exported via SAF to: " + FileIoHelper.redactUrlForLog(uri.toString())); // mobsf-ignore: android_logging
        }
    }

    /** 查询 URI 的显示名称 */
    private String queryDisplayName(Uri uri, String exportType) {
        String displayName = exportType.equals("pgn") ? "Regalia_game.pgn" : "Regalia_engine_settings.txt";
        try {
            android.database.Cursor cursor = context.getContentResolver().query(uri, null, null, null, null);
            if (cursor != null) {
                try {
                    int nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (nameIdx >= 0 && cursor.moveToFirst()) {
                        displayName = cursor.getString(nameIdx);
                    }
                } finally {
                    cursor.close();
                }
            }
        } catch (Throwable ignored) {
            // 查询显示名称失败不影响导出成功
        }
        return displayName;
    }

    /** 通知 JS 导出成功 */
    private void notifyExportSuccess(String exportType, String displayName, String requestId) {
        if (exportType.equals("pgn")) {
            callbacks.postJsCallback("if(typeof onPGNExported==='function')onPGNExported(true,"
                    + callbacks.escapeJsString(displayName) + "," + jsRequestIdLiteral(requestId) + ")");
            callbacks.onPgnExportSettled();
        } else {
            callbacks.postJsCallback("if(typeof onSettingsExported==='function')onSettingsExported(true,"
                    + callbacks.escapeJsString(displayName) + "," + jsRequestIdLiteral(requestId) + ")");
        }
    }

    /** 通知 JS 导出失败 */
    private void notifyExportFailure(String exportType, String requestId) {
        if (exportType.equals("pgn")) {
            callbacks.postJsCallback("if(typeof onPGNExported==='function')onPGNExported(false,'',"
                    + jsRequestIdLiteral(requestId) + ")");
            callbacks.onPgnExportSettled();
        } else {
            callbacks.postJsCallback("if(typeof onSettingsExported==='function')onSettingsExported(false,'',"
                    + jsRequestIdLiteral(requestId) + ")");
        }
    }

    /**
     * v1.2.4 round-158 (N85): a dismissed picker / a dropped record is not a failure — settle
     * the page's pending export without the "export failed" toast (the page keeps the current
     * game). Settings exports stay silent: no page is waiting on their receipt.
     */
    private void notifyExportCancelled(String exportType, String requestId) {
        if (exportType.equals("pgn")) {
            callbacks.postJsCallback("if(typeof onPGNExportCancelled==='function')onPGNExportCancelled("
                    + jsRequestIdLiteral(requestId) + ")");
            callbacks.onPgnExportSettled();
        } else {
            // v1.2.4 round-162 (N20): settle the settings page request by id (silent release).
            callbacks.postJsCallback("if(typeof onSettingsExportCancelled==='function')onSettingsExportCancelled("
                    + jsRequestIdLiteral(requestId) + ")");
        }
    }

    // ===================== 导入选择器 =====================

    /** 打开 SAF 导入选择器（设置文件） */
    public void openSystemFilePicker() {
        // v1.2.3 round-62 (dedup): thin wrapper — the launch logic lives in
        //   openOpenDocumentPicker (was a line-for-line duplicate pair).
        // v1.2.4 round-123 (R123-21): the settings import has no pending slot
        //   to release, so it passes no cleanup.
        openOpenDocumentPicker(new String[]{"text/plain", "application/octet-stream"},
                REQUEST_CODE_IMPORT_SETTINGS, "openSystemFilePicker", null);
    }

    // v1.2.4 round-120 (R120-11): identity of the PGN pick that is currently
    //   outstanding. JS allocates it when it opens the picker and expects it
    //   back on onPGNFileRead(); a read that finishes after the user started a
    //   new game / picked another file carries an id JS no longer accepts, so
    //   the late file can no longer overwrite the newer game. volatile: written
    //   on the JS-bridge thread, read on the UI thread in handlePGNImportResult.
    private volatile String _pendingPgnRequestId = null;
    // v1.2.4 round-122 (R122-14): the id slot is CLAIMED, not emptied. With a
    //   single slot the SECOND picker result got a null id, and JS skips its
    //   staleness check for a null id (onPGNFileRead) — the superseded file was
    //   then imported over the current game. The claim flag and the id move
    //   together under one lock, so a result can never take the id of a pick
    //   that started after it.
    private final Object _pgnRequestLock = new Object();
    private boolean _pendingPgnRequestClaimed = false;
    // v1.2.4 round-166 (B18): track the newest PGN read worker so an explicit
    //   cancellation can interrupt it. v1.2.4 round-169 (finding 49): a newer
    //   selection no longer interrupts an earlier read — the page confirms the
    //   replacement before the earlier result is dropped.
    private volatile Thread _pgnReadThread = null;
    // v1.2.4 round-166 (B18): generation of the PGN reads. v1.2.4 round-169
    //   (finding 49): only cancelPendingPgnRead() bumps it. A worker whose
    //   generation no longer matches discards both its success and its failure
    //   receipt. A new selection leaves the generation alone: the page decides
    //   whether the replacement is valid and otherwise replays the earlier read.
    private final java.util.concurrent.atomic.AtomicLong _pgnReadGeneration =
            new java.util.concurrent.atomic.AtomicLong(0);

    /** 打开 SAF 导入选择器（PGN 文件） */
    public void openPGNFilePicker() {
        openPGNFilePicker(null);
    }

    /**
     * v1.2.4 round-120 (R120-11): open the PGN picker and remember which JS
     * request it belongs to. A null id (older JS / no-arg bridge call) keeps
     * the previous behaviour: the callback simply carries no identity.
     *
     * v1.2.4 round-123 (R123-21): at most ONE pending PGN picker at a time.
     * The second open used to OVERWRITE the id slot, so the first pick's
     * result came back under the SECOND pick's identity and the file the
     * user actually chose was dropped without any user-visible feedback.
     * A refused open keeps the pending slot untouched, tells the user and
     * reports the refusal to the caller, so the page can restore the
     * request id it had before.
     *
     * @return true when the picker was launched; false when the open was
     *         refused (a PGN pick is still pending) or the launch failed.
     */
    public boolean openPGNFilePicker(String requestId) {
        // v1.2.4 round-122 (R122-14): every pick re-arms the slot — the claim
        //   belongs to the PREVIOUS pick's result, not to this one.
        final boolean busy;
        synchronized (_pgnRequestLock) {
            busy = (_pendingPgnRequestId != null && !_pendingPgnRequestClaimed);
            if (!busy) {
                _pendingPgnRequestId = requestId;
                _pendingPgnRequestClaimed = false;
            }
        }
        if (busy) {
            Log.w(TAG, "openPGNFilePicker: a PGN import picker is already pending — refusing a second one"); // mobsf-ignore: android_logging
            showPgnImportPickerBusyToast();
            return false;
        }
        // v1.2.3 round-62 (dedup): thin wrapper — see openSystemFilePicker.
        // v1.2.4 round-123 (R123-21): the cleanup releases the pending pick
        //   when the picker never opened — a slot left armed would refuse
        //   every later import as "busy" forever.
        return openOpenDocumentPicker(new String[]{"application/x-chess-pgn", "text/plain", "application/octet-stream"},
                REQUEST_CODE_IMPORT_PGN, "openPGNFilePicker",
                new Runnable() {
                    @Override public void run() {
                        // v1.2.4 round-124 (B10-02): a launch that fails AFTER this method
                        //   returned (UI-thread failure) must tell the page WHICH pick never
                        //   opened — otherwise the page keeps the failed id active and an
                        //   earlier read that is still running is discarded. The page restores
                        //   the previous request only for the id that is still active.
                        final String failedId = _takePendingPgnRequestId();
                        if (callbacks != null) {
                            callbacks.postJsCallback(
                                    "if(typeof onPGNFilePickerStartFailed==='function'){"
                                    + "try{onPGNFilePickerStartFailed(" + jsRequestIdLiteral(failedId) + ");}"
                                    + "catch(e){console.error('PGN picker start failed callback error:',e);}}");
                        }
                    }
                });
    }

    /**
     * v1.2.4 round-124 (B10-02 / B10-09): read AND release the pending pick id in one
     * step, so a receipt can name the pick that never opened / produced no file.
     * v1.2.4 round-168 (B07f): the orphaned round-123 Javadoc that used to sit above
     * this comment (describing the same slot release) is folded into this one.
     */
    private String _takePendingPgnRequestId() {
        synchronized (_pgnRequestLock) {
            final String id = _pendingPgnRequestId;
            _pendingPgnRequestId = null;
            _pendingPgnRequestClaimed = false;
            return id;
        }
    }

    /**
     * v1.2.4 round-124 (B7-06): the id of the pending pick, read BEFORE it is
     * released, so a cancel receipt can name the pick that was cancelled.
     */
    public String peekPendingPgnRequestId() {
        synchronized (_pgnRequestLock) {
            return _pendingPgnRequestId;
        }
    }

    /**
     * v1.2.3 round-62 (dedup, guide §5.1 item 3): single OPEN_DOCUMENT launch
     * path for both import flavors (settings / PGN). The two public pickers
     * were line-for-line Sonar duplicate blocks differing only in
     * EXTRA_MIME_TYPES and the request code. Behavior preserved verbatim:
     * Activity-null guard with JS toast, the all-files primary MIME type
     * (v18.6.0 FIX kept: some OEM pickers — Xiaomi HyperOS — hide .txt
     * files when the primary type is "text/plain"), and the catch path
     * with its JS toast.
     *
     * v1.2.4 round-123 (R123-21): the launch result is reported to the
     *   caller, and the cleanup runs on EVERY failure path (no Activity, the
     *   outer catch, and the UI-thread launch failure) — the last one happens
     *   after this method returned, so only the callback can release the
     *   pending state then.
     *
     * @param onLaunchFailed run when the picker could not be started; may be
     *                       null (the settings import keeps no pending slot).
     * @return true when the launch was scheduled, false when it failed.
     */
    private boolean openOpenDocumentPicker(String[] mimeTypes, int requestCode, String logLabel,
                                           final Runnable onLaunchFailed) {
        Activity activity = activityRef.get();
        if (activity == null) {
            Log.w(TAG, logLabel + ": no valid Activity reference"); // mobsf-ignore: android_logging
            // v1.2.4 round-112 (L-01): bilingual through the T() bridge
            //   instead of the hardcoded English literal.
            showActivityUnavailableToast();
            if (onLaunchFailed != null) onLaunchFailed.run();
            return false;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            intent.putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes);
            // v1.2.4 round-84 (R77 BUG-11/P2): same UI-thread contract as the
            //   export picker above — startActivityForResult off the main
            //   thread is not a valid call site on strict ROMs.
            final Activity uiActivity = activity;
            final Intent intentToLaunch = intent;
            final int requestCodeToUse = requestCode;
            uiActivity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        uiActivity.startActivityForResult(intentToLaunch, requestCodeToUse);
                    } catch (Throwable t) {
                        Log.e(TAG, "SAF import picker failed on UI thread", t); // mobsf-ignore: android_logging
                        showFilePickerUnavailableToast();
                        if (onLaunchFailed != null) onLaunchFailed.run();
                    }
                }
            });
        } catch (Throwable e) {
            Log.e(TAG, logLabel + " failed", e); // mobsf-ignore: android_logging
            showFilePickerUnavailableToast();
            if (onLaunchFailed != null) onLaunchFailed.run();
            return false;
        }
        return true;
    }

    // v1.2.4 round-125: only an ACTUAL new selection advances the generation, so a
    //   cancelled second pick never invalidates the first read.
    private final java.util.concurrent.atomic.AtomicInteger _settingsImportGen =
            new java.util.concurrent.atomic.AtomicInteger(0);
    // v1.2.4 round-154 (N89): the generation check and the commit must not be separable —
    //   otherwise an older read that already passed the check can still submit after a
    //   newer selection. The lock also orders the submissions themselves (single executor).
    private final Object _settingsImportLock = new Object();

    /** 处理 SAF 设置导入结果 */
    public void handleImportResult(final Intent data) {
        if (data == null || data.getData() == null) return;
        final int gen;
        synchronized (_settingsImportLock) {
            gen = _settingsImportGen.incrementAndGet();
        }
        // v1.2.4 round-155 (N50/N51): publish this read's identity to the page, so the failure
        //   receipt can be checked there as well if it is delivered late.
        if (callbacks != null) {
            callbacks.postJsCallback("if(typeof onSettingsImportReadStarted==='function'){"
                    + "try{onSettingsImportReadStarted(" + gen + ");}catch(e){}}");
            // v1.2.4 round-158 (N88): the dialog teardown is ordered with THIS pick on the
            //   UI thread — posted from the worker it could run after a newer pick opened
            //   its own dialog and close that one instead.
            // v1.2.4 round-163 (C3-5): remove ONLY this feature's overlay by id; the old
            //   first-dialog selector could delete an unrelated modal (setup-start confirm).
            callbacks.postJsCallback("try{showEngineConfig=false;var d=document.getElementById('_engineConfigOverlay');if(d)d.remove();var fb=document.getElementById('_fileBrowserOverlay');if(fb)fb.remove();}catch(e){}");
        }
        // v1.2.4 round-94 (P1-23): this method is called from
        //   MainActivity.onActivityResult (UI thread). Reading a cloud-backed
        //   SAF provider can take seconds — doing it inline caused ANRs.
        //   postJsCallback() marshals back to the main handler, so dispatching
        //   from a worker is safe.
        Thread settingsReadThread = new Thread(new Runnable() {
            @Override public void run() {
                maybeReleaseStaleWriteGrants();
                try {
                    Uri uri = data.getData();
                    String content = readTextFromUri(uri);
                    // v1.2.4 round-125: a slower earlier read must not overwrite the settings
                    //   of the file the user picked last.
                    synchronized (_settingsImportLock) {
                        if (gen != _settingsImportGen.get()) {
                            Log.i(TAG, "settings import superseded — dropping a stale read");
                            return;
                        }
                        // 导入设置 — JS 端 onSettingsImported 回调会显示 toast
                        if (callbacks == null) {
                            Log.w(TAG, "settings import succeeded with null callbacks"); // mobsf-ignore: android_logging
                            return;
                        }
                        callbacks.importSettings(content);
                    }
                } catch (Throwable e) {
                    Log.e(TAG, "handleImportResult failed", e);
                    // v1.2.4 round-133: a superseded read must not overwrite the CURRENT import's
                    //   feedback — only a failure of the current generation is announced.
                    if (gen != _settingsImportGen.get()) return;
                    // v1.2.4 round-181 (B02): callbacks may be null when the helper outlives its
                    //   Activity; fail quietly instead of throwing inside the worker thread.
                    if (callbacks == null) {
                        Log.w(TAG, "settings import failed with null callbacks"); // mobsf-ignore: android_logging
                        return;
                    }
                    // v1.2.4 round-155 (N50/N51): the receipt carries the import identity and the
                    //   page re-checks it before showing the toast — the check above can be
                    //   stale by the time the posted callback runs.
                    final String failedMsg = isEnglishMode()
                            ? "Failed to read settings file"
                            : "\u8bbe\u7f6e\u6587\u4ef6\u8bfb\u53d6\u5931\u8d25";
                    final String failedMsgJs = callbacks.escapeJsString(failedMsg);
                    callbacks.postJsCallback(
                            "if(typeof onSettingsImportReadFailed==='function'){"
                            + "try{onSettingsImportReadFailed(" + gen + "," + failedMsgJs + ");}"
                            + "catch(e){}}"
                            + "else if(typeof showToast==='function'){showToast(" + failedMsgJs + ");}");
                }
            }
        }, "regalia-saf-settings-read");
        settingsReadThread.setDaemon(true);
        try {
            settingsReadThread.start();
        } catch (RuntimeException | OutOfMemoryError startError) {
            // v1.2.4 round-184 (F-02): a failed thread launch must not leave the page
            //   loading forever — reuse the worker's onSettingsImportReadFailed receipt.
            Log.e(TAG, "handleImportResult failed to start", startError);
            if (gen != _settingsImportGen.get()) return;
            if (callbacks == null) {
                Log.w(TAG, "settings import failed to start with null callbacks"); // mobsf-ignore: android_logging
                return;
            }
            final String failedMsg = isEnglishMode()
                    ? "Failed to read settings file"
                    : "\u8bbe\u7f6e\u6587\u4ef6\u8bfb\u53d6\u5931\u8d25";
            final String failedMsgJs = callbacks.escapeJsString(failedMsg);
            callbacks.postJsCallback(
                    "if(typeof onSettingsImportReadFailed==='function'){"
                    + "try{onSettingsImportReadFailed(" + gen + "," + failedMsgJs + ");}"
                    + "catch(e){}}"
                    + "else if(typeof showToast==='function'){showToast(" + failedMsgJs + ");}");
        }
    }

    /** 处理 SAF PGN 导入结果 */
    public void handlePGNImportResult(final Intent data) {
        if (data == null || data.getData() == null) {
            // v1.2.4 round-168 (B06): an empty result only releases the NEW picker slot. It must
            //   NOT cancel the read of an EARLIER picked PGN: cancelPendingPgnRead() bumps the
            //   generation and interrupts the in-flight worker, so cancelling the new picker used
            //   to discard a file the user had already selected. A valid pick below keeps the
            //   earlier read alive as well (round-169 finding 49) until the page confirms it.
            // v1.2.4 round-123 (R123-21): the pick produced no file — the
            //   pending pick must be released, or every later import would be
            //   refused as "a picker is already open".
            // v1.2.4 round-124 (B10-09): a RESULT_OK Intent WITHOUT a URI used to end
            //   here silently. MainActivity already reports the null-Intent case
            //   (no_data + cancel receipt); only the null-URI case reaches this branch
            //   alone, so the page kept treating pick B as current and a still-running
            //   earlier read (A) was discarded. Take B's id before the slot is released
            //   and send the same two receipts.
            final String cancelledId = _takePendingPgnRequestId();
            if (data != null && callbacks != null) {
                callbacks.postJsCallback(
                        "try{if(typeof onFilePickerError==='function')onFilePickerError('no_data');"
                        + "if(typeof onImportCancelled==='function')onImportCancelled('pgn',"
                        + jsRequestIdLiteral(cancelledId) + ");}catch(e){}");
            }
            return;
        }
        // v1.2.4 round-120 (R120-11): claim the identity ONCE, on the UI thread,
        //   before the worker starts — a second pick that lands while this read
        //   is still running must not be able to steal or clear this id.
        // v1.2.4 round-122 (R122-14): the slot is claimed, NOT emptied. A
        //   result that finds the slot already claimed belongs to a pick that
        //   JS has superseded, so it carries an id that can never equal the
        //   active request and JS discards it instead of importing the file.
        final String requestId;
        synchronized (_pgnRequestLock) {
            if (_pendingPgnRequestClaimed) {
                requestId = (_pendingPgnRequestId != null ? _pendingPgnRequestId : "") + "#stale";
            } else {
                requestId = _pendingPgnRequestId;
                _pendingPgnRequestClaimed = true;
            }
        }
        // v1.2.4 round-169 (finding 49): a new selection must NOT invalidate an
        //   earlier read. A URI does not prove the replacement is importable — an
        //   empty, unreadable or unparseable B rolls back on the page, which then
        //   replays the earlier read from its stash. Every read therefore keeps
        //   running and delivers under its own request id; only the explicit
        //   cancelPendingPgnRead() bumps the generation and makes in-flight reads
        //   stale. The page owns the choice between the replacement and the stash.
        final long readGeneration = _pgnReadGeneration.get();
        // v1.2.4 round-94 (P1-23): the whole read + sanitize + JSON-encode
        //   pipeline (up to 10MB / 200k lines) used to run on the UI thread.
        //   StatsActivity already solved this with a worker thread; mirror it.
        Thread readWorker = new Thread(new Runnable() {
            @Override public void run() {
                maybeReleaseStaleWriteGrants();
                try {
                    Uri uri = data.getData();
                    String content = readPgnFromUri(uri, requestId);
                    content = sanitizePgnContent(content);
                    String jsonContent = encodePgnAsJson(content, requestId);
                    if (readGeneration != _pgnReadGeneration.get()) {
                        Log.i(TAG, "discarding a superseded PGN read (success)"); // mobsf-ignore: android_logging
                        return;
                    }
                    callbacks.postJsCallback("if(typeof onPGNFileRead==='function'){try{var _d=" + jsonContent + ";onPGNFileRead(_d.content,_d.requestId);}catch(e){console.error('PGN file read callback error:',e);}}");
                } catch (Throwable e) {
                    Log.e(TAG, "handlePGNImportResult failed", e);
                    // v1.2.4 round-123 (R123-20): the failure is reported WITH
                    //   the request id, so the page can drop the notice of a
                    //   read that a newer action already superseded. The old
                    //   direct showToast() bypassed that check and overwrote
                    //   the current import's own feedback (showToast is one
                    //   slot). The page owns the wording (i18n key
                    //   pgn_read_failed).
                    // v1.2.4 round-166 (B18): the generation is checked BEFORE the
                    //   callback and travels with the receipt, so a stale failure can
                    //   neither toast over nor displace the newer request.
                    if (readGeneration != _pgnReadGeneration.get()) {
                        Log.i(TAG, "discarding a superseded PGN read (failure)"); // mobsf-ignore: android_logging
                        return;
                    }
                    notifyPgnReadFailed(requestId, readGeneration);
                } finally {
                    // round-167 (K70): the check and the clear share the registration lock, so a
                    //   pause between them can no longer let this thread wipe a newer read's handle.
                    synchronized (_pgnRequestLock) {
                        if (Thread.currentThread() == _pgnReadThread) _pgnReadThread = null;
                    }
                }
            }
        }, "regalia-saf-pgn-read");
        synchronized (_pgnRequestLock) {
            _pgnReadThread = readWorker;
        }
        readWorker.setDaemon(true);
        try {
            readWorker.start();
        } catch (RuntimeException | OutOfMemoryError startError) {
            // v1.2.4 round-184 (F-02): OutOfMemoryError used to escape onActivityResult's
            //   catch(Exception); clear the registration and deliver the usual failure receipt.
            Log.e(TAG, "handlePGNImportResult thread failed to start", startError);
            synchronized (_pgnRequestLock) {
                if (_pgnReadThread == readWorker) _pgnReadThread = null;
            }
            if (callbacks != null) notifyPgnReadFailed(requestId, readGeneration);
        }
    }

    /**
     * v1.2.4 round-166 (B18): explicit cancellation of main-app PGN reads.
     * v1.2.4 round-169 (finding 49): the generation bump makes EVERY in-flight read
     * stale (selection no longer bumps it); the tracked newest worker is also
     * interrupted as the cooperative early-stop signal.
     */
    public void cancelPendingPgnRead() {
        _pgnReadGeneration.incrementAndGet();
        Thread inflight;
        synchronized (_pgnRequestLock) {
            inflight = _pgnReadThread;
            _pgnReadThread = null;
        }
        if (inflight != null && inflight.isAlive()) inflight.interrupt();
    }

    /**
     * v1.2.4 round-123 (R123-20): report a failed PGN read to the page WITH
     * the request id. The page compares the id with its active request and
     * only then shows the notice (i18n key pgn_read_failed) — a read that a
     * newer action superseded must not overwrite the current feedback.
     */
    private void notifyPgnReadFailed(String requestId, long generation) {
        callbacks.postJsCallback(
                "if(typeof onPGNFileReadFailed==='function'){"
                + "try{onPGNFileReadFailed(" + jsRequestIdLiteral(requestId) + "," + generation + ");}"
                + "catch(e){console.error('PGN file read failed callback error:',e);}}");
    }

    /**
     * v1.2.4 round-123 (R123-20): the request id as a JSON literal for the
     * JS callbacks. A null id stays a JSON null (the page treats it as "no
     * identity" and shows the notice), a real id is quoted and escaped.
     */
    private static String jsRequestIdLiteral(String requestId) {
        return (requestId == null) ? "null" : JSONObject.quote(requestId);
    }

    // v1.2.1: takePersistableReadPermission 已删除 —— 一次性读取不需要持久授权。

    /** R-21: use the in-app language choice, not the device locale. */
    private boolean isEnglishMode() {
        return StockfishNative.isEnglishModeFor(
                context.getSharedPreferences("RegaliaEngine", Context.MODE_PRIVATE));
    }

    /** 从 URI 读取文本内容（设置文件） */
    private String readTextFromUri(Uri uri) throws Throwable {
        // v1.2.3 round-62 (dedup): the bounded chunked read loop moved to
        //   FileIoHelper.readCappedText — shared with readPgnFromUri and
        //   StatsActivity's PGN import (was a 3-way Sonar duplicate block).
        //   Settings semantics: char cap only (no line cap), same too-large
        //   message as before.
        return FileIoHelper.readCappedText(context.getContentResolver(), uri,
                SETTINGS_MAX_CHARS, 0, "Settings file", null);
    }

    /**
     * 从 URI 读取 PGN 内容（含截断保护）
     *
     * v1.2.4 round-123 (R123-20): the request id rides along, so the
     *   truncation notice can be attributed to the pick it belongs to.
     */
    private String readPgnFromUri(Uri uri, String requestId) throws Throwable {
        // v1.2.3 round-62 (dedup): the chunked read + line-cap loop moved to
        //   FileIoHelper.readCappedText (3-way duplicate collapsed: this
        //   method, readTextFromUri, StatsActivity's PGN import). The PGN
        //   truncation warning comment stays HERE — it is PGN content, not
        //   generic I/O. All round-46/49/54 semantics preserved verbatim by
        //   the shared helper (char cap throws, 8KB chunks, readLine()-
        //   compatible CR/LF/CRLF folding, stop-at-line-cap).
        boolean[] truncated = new boolean[1];
        String content = FileIoHelper.readCappedText(context.getContentResolver(), uri,
                PGN_MAX_CHARS, PGN_MAX_LINES, "PGN file", truncated);
        if (truncated[0]) {
            Log.w(TAG, "PGN file truncated at " + PGN_MAX_LINES + " lines");
            // v1.2.4 round-86 (P0-26): the truncation marker used to be a
            //   COMMENT APPENDED TO THE PGN PAYLOAD. That was invisible to the
            //   user (the JS import path never looked for it), it corrupted
            //   the imported game record with a bogus annotation, and it was
            //   re-exported into every saved PGN afterwards. Report it to the
            //   user instead; the payload stays clean.
            // v1.2.4 round-123 (R123-20): the notice carries the request id,
            //   so the page can drop the notice of a read that a newer action
            //   already superseded. The old direct showToast() bypassed that
            //   check and overwrote the current import's own feedback
            //   (showToast is one slot). The page owns the wording (i18n key
            //   pgn_truncated_notice).
            if (callbacks != null) {
                callbacks.postJsCallback(
                    "if(typeof onPGNFileReadTruncated==='function'){"
                    + "try{onPGNFileReadTruncated(" + jsRequestIdLiteral(requestId) + ");}"
                    + "catch(e){console.error('PGN file truncated callback error:',e);}}");
            }
        }
        return content;
    }

    /** 过滤控制字符（保留换行、制表符、回车）。round-108 (P-05): 收口到 FileIoHelper。 */
    private String sanitizePgnContent(String content) {
        return FileIoHelper.stripPgnControlChars(content);
    }

    /**
     * 将 PGN 内容编码为 JSON，安全传递到 JS。
     * v1.2.4 round-120 (R120-11): the pick's request id rides along so JS can
     *   tell a current read from one that a newer action already superseded.
     */
    private String encodePgnAsJson(String content, String requestId) {
        try {
            JSONObject json = new JSONObject().put("content", content);
            if (requestId != null) json.put("requestId", requestId);
            return json.toString();
        } catch (Throwable je) {
            Log.e(TAG, "JSON encoding failed for PGN content", je);
            return "{\"content\":\"\"}";
        }
    }
}
