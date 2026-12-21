package com.Regalia;

/*
 * Regalia - File I/O Helper
 * Copyright (C) 2026 Regalia
 *
 * File I/O patterns derived from DroidFish (EngineUtil.java, EngineOptionsDialog.java)
 * Copyright (C) Peter Österlund (original DroidFish logic)
 * Modifications Copyright (C) 2026 Regalia
 *
 * AI-GEN: AI assisted + DroidFish source code logic reference
 * This code was AI-assisted and has been reviewed for GPL v3 compliance.
 *
 * v1.2.0 Phase 73+: Extracted from StockfishNative.java to reduce God Module size.
 *                   Encapsulates all file I/O operations invoked from JavaScript:
 *                   writeTextFile, readTextFile, getDefaultPaths, listFiles,
 *                   scanEngines, getParentPath, getExportPath, loadAssetAsBase64.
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
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.InterruptedIOException;
import java.io.OutputStreamWriter;
import java.lang.ref.WeakReference;
import java.net.SocketTimeoutException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.TreeMap;

/**
 * FileIoHelper — 文件 I/O 辅助类 (v1.2.0 Phase 73+)
 *
 * 职责:
 *   - 文本文件读写（writeTextFile / readTextFile）
 *   - 默认路径获取（getExportPath / getDefaultPaths）
 *   - 目录列表（listFiles，含 MediaStore 后备查询）
 *   - 父目录解析（getParentPath）
 *   - Asset 读取为 Base64（loadAssetAsBase64）
 *   - 引擎扫描（scanEngines，v18.5.0 起为空桩，保持 JS API 兼容）
 *
 * 安全设计:
 *   - 写入操作有三重后备：主路径 → 应用私有目录 → 剪贴板
 *   - 读取操作不再申请任何存储运行时权限（round-87 T-29）：SAF 选择器是
 *     受支持的文件入口，读不动的路径由 JS 回退到 SAF
 *   - API 30+ 会尝试 MediaStore 补充查询；按设计不持有 READ_EXTERNAL_STORAGE
 *     (round-87 T-29)，查询结果受所有权与平台过滤限制，缺权限不等于整条查询被拒
 *     （见 addMediaStoreResults）；其它应用的文件仍只能经 SAF 访问
 *   - Asset 读取验证路径不含 ".." 防止目录穿越
 */
public class FileIoHelper {
    private static final String TAG = "FileIoHelper";

    // v1.2.4 round-87 (T-29): the named request code for the legacy storage
    //   runtime permission is GONE together with the permission request
    //   itself. It was a hardcoded `1002` literal whose only consumer asked
    //   for a permission the app does not need: the supported file entry is
    //   the SAF picker, which grants access to the picked document without
    //   any runtime permission, and the permission dialog was ASYNC with no
    //   onRequestPermissionsResult handler — the result was silently dropped,
    //   so the user was stuck in a "grant and retry" loop that could never
    //   complete. A path that cannot be read now simply returns null, and
    //   the JS side falls back to the SAF picker.
    // v1.2.4 round-87 (T-10): the PGN import caps live HERE, in the helper
    //   that actually performs the bounded read, so that every importer uses
    //   the SAME numbers. Before this round SafPickerHelper used 200,000
    //   lines while StatsActivity still used 5,000 -- the statistics page
    //   silently truncated an ordinary PGN collection at 1/40th of the limit
    //   the main app tolerated.
    public static final int PGN_MAX_LINES = 200_000;
    public static final int PGN_MAX_CHARS = 10_000_000;

    // v1.2.3 round-56: readTextFile 上限 1 MiB —— 唯一消费者是设置导入
    //   （KB 级），上限仅防御桥接口被指向超大文件导致的 OOM。见 readTextFile
    //   javadoc 的契约说明。
    // v1.2.3 round-79 (ROB-02): 口径拆分 —— 文件级检查用字节上限（
    //   MAX_READ_TEXT_BYTES，File.length() 是字节数）；读取循环内的累计
    //   检查用字符上限（MAX_READ_TEXT_CHARS，Java String 的 length()/字符
    //   计数是 UTF-16 单元）。UTF-8 解码后字符数 ≤ 字节数，因此两者取同值
    //   时循环级检查保守有效；旧实现用字节常量直接对比字符计数，语义
    //   混用（同名常量实计 char）。
    private static final long MAX_READ_TEXT_BYTES = 1024L * 1024L;
    private static final int MAX_READ_TEXT_CHARS = 1024 * 1024;

    private final Context context;
    private final WeakReference<Activity> activityRef;

    public FileIoHelper(Context context, WeakReference<Activity> activityRef) {
        this.context = context.getApplicationContext();
        this.activityRef = activityRef;
    }

    /**
     * v1.2.4 round-185 (CodeQL js/path-injection): single canonical entry point for
     * user-supplied absolute paths. Relative/empty paths are refused; canonicalization
     * resolves `.`/`..` and symlinks before callers perform any file operation.
     */
    private static File canonicalTarget(String path) throws IOException {
        if (path == null || path.trim().isEmpty()) {
            throw new IOException("Empty file path");
        }
        File candidate = new File(path);
        if (!candidate.isAbsolute()) {
            throw new IOException("Relative file path refused");
        }
        return candidate.getCanonicalFile();
    }

    /** 获取应用私有导出目录路径（确保目录存在） */
    public String getExportPath() {
        // v1.2.4 round-184 (F-12): getFilesDir() is documented as nullable. Returning an
        //   empty path lets the JS caller take its existing falsy fallback instead of an
        //   NPE escaping into the bridge thread. The normal path is unchanged.
        File filesDir = context.getFilesDir();
        if (filesDir == null) {
            Log.w(TAG, "getExportPath: getFilesDir() returned null"); // mobsf-ignore: android_logging
            return "";
        }
        File dir = new File(filesDir, "export");
        // round-159 (N65/N66): same monitor as writeToFileInternal — a writer that sees the
        //   directory already present must not return before its parent entry is fsynced.
        synchronized (context) {
            if (!dir.exists()) {
                if (!dir.mkdirs()) {
                    Log.w(TAG, "getExportPath: mkdirs failed for " + redactPathForLog(dir.getAbsolutePath())); // mobsf-ignore: android_logging
                } else {
                    // v1.2.4 round-139i: same parent-entry fsync as writeToFileInternal — this is
                    //   the directory the exported settings file lands in.
                    final File parent = dir.getParentFile();
                    if (parent != null) AtomicFileStore.fsyncDirectoryBestEffort(parent);
                }
            } // mobsf-ignore: android_logging
        }
        return dir.getAbsolutePath();
    }

    /**
     * v1.2.4 round-184 (F-10): privacy-preserving log label for a URL/URI.
     * Returns "scheme://host" for a well-formed hierarchical URL (path, query,
     * credentials and fragment are dropped; content:// URIs yield
     * "content://<authority>"), "scheme://(redacted;len=N)" when only a scheme
     * is parseable, and "(redacted;len=N)" otherwise. Never throws.
     */
    public static String redactUrlForLog(String raw) {
        if (raw == null) return "null";
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) return "(empty)";
        try {
            java.net.URI uri = new java.net.URI(trimmed);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme != null && host != null && !host.isEmpty()) {
                return scheme + "://" + host;
            }
            if (scheme != null && !scheme.isEmpty()) {
                return scheme + "://(redacted;len=" + trimmed.length() + ")";
            }
        } catch (Throwable ignored) {
            // malformed URL — fall through to the length-only label
        }
        return "(redacted;len=" + trimmed.length() + ")";
    }

    /**
     * v1.2.4 round-186 (P3-2): privacy-preserving log label for a filesystem path.
     * Returns only the last path segment plus "(len=N)" for the raw length; CR/LF
     * and other control characters in the basename are replaced with '_' to block
     * log injection. null -> "null"; empty/blank -> "(empty)"; never throws.
     */
    public static String redactPathForLog(String raw) {
        if (raw == null) return "null";
        final int len = raw.length();
        if (raw.trim().isEmpty()) return "(empty)";
        try {
            int end = raw.length();
            while (end > 0 && (raw.charAt(end - 1) == '/' || raw.charAt(end - 1) == '\\')) end--;
            int start = end;
            while (start > 0 && raw.charAt(start - 1) != '/' && raw.charAt(start - 1) != '\\') start--;
            if (end <= start) return "(redacted;len=" + len + ")";
            StringBuilder base = new StringBuilder(end - start);
            for (int i = start; i < end; i++) {
                char c = raw.charAt(i);
                if (c <= 0x1F || c == 0x7F || c == '\u2028' || c == '\u2029') base.append('_');
                else base.append(c);
            }
            return base + "(len=" + len + ")";
        } catch (Throwable ignored) {
            return "(redacted;len=" + len + ")";
        }
    }

    /**
     * 将文本内容写入文件。
     * v18.6.0: 三重后备——主路径（3 次重试）→ 应用私有目录 → 剪贴板。
     *
     * @param path 目标文件路径
     * @param content 文本内容
     * @return true 表示内容已写入 **path 本身**；false 表示没有（内容可能已落到
     *         应用私有目录或剪贴板，但不在 path 上）。
     *         v1.2.4 round-108 (R-14): 后备路径成功不再返回 true —— 见下方说明。
     */
    public boolean writeTextFile(String path, String content) {
        // v1.2.4 round-115 (P2-22): a null/blank target path must NOT escape as a
        //   NullPointerException. The bridge contract is a boolean, and the
        //   content is still worth keeping, so an unusable path degrades to the
        //   clipboard last resort and reports false — the same honest answer the
        //   app-private fallback already gives. Before this guard the NPE came
        //   from `new File(path)` in the fallback-path computation below, which
        //   sat OUTSIDE the broad catch, so it propagated into the JS binder
        //   thread instead of degrading.
        if (path == null || path.trim().isEmpty()) {
            Log.w(TAG, "writeTextFile: refusing an empty or null target path"); // mobsf-ignore: android_logging
            copyToClipboardAsLastResort(content);
            return false;
        }
        // 主路径：最多 3 次重试
        // v1.2.3 round-44 (D1): 重试循环区分错误类型。确定性错误
        //   （FileNotFoundException=路径无效 / SecurityException=权限拒绝）
        //   重试无意义，立即 break 进入后备路径；其余 IOException 视为瞬时
        //   错误，用 Thread.yield() 让出 CPU 后立刻重试 —— 旧实现无条件
        //   sleep(1000)，把确定性失败也拖成最多 2s 的卡顿。异常类型信息由
        //   writeToFileInternal 重新抛出（原为吞 Throwable 返回 false，
        //   拿不到类型）。
        for (int attempt = 1; attempt <= 3; attempt++) {
            try {
                if (writeToFileInternal(path, content, "attempt " + attempt + "/3")) {
                    return true;
                }
            } catch (java.io.FileNotFoundException | SecurityException e) {
                Log.w(TAG, "writeTextFile: non-retryable error, abandoning primary path: " + e.getMessage()); // mobsf-ignore: android_logging
                break;
            } catch (IOException e) {
                Log.d(TAG, "writeTextFile: transient IOException (attempt " + attempt + "/3)"); // mobsf-ignore: android_logging
            }
            if (attempt < 3) {
                Thread.yield();
            }
        }

        // 后备 1：应用私有导出目录
        //
        // v1.2.4 round-108 (R-14): a successful fallback now returns FALSE.
        //   The old code returned true, and the JS caller (ai-bridge.js
        //   exportEngineSettings) then toasted "settings exported: " + the path
        //   it had ASKED for — e.g. /storage/emulated/0/Download/
        //   Regalia_engine_settings.txt — while the bytes were actually in
        //   /data/data/com.Regalia/files/export/, a directory the user cannot
        //   browse. The user went to Downloads, found nothing, and had no way to
        //   reach the real file.
        //   A boolean cannot express "written somewhere else", so the honest
        //   answer is false: the caller falls through to its clipboard branch
        //   (ai-bridge.js:4610-4612) and the user at least gets the content.
        //   The full fix — returning the actual path — would require changing
        //   the @JavascriptInterface signature AND the JS contract, which moves
        //   this item into the chess.src batch; the boolean contract is kept
        //   here deliberately.
        //   Note the first JS call passes getExportPath() (the private dir) as
        //   `path`, so its primary and fallback paths are the SAME and this
        //   branch is not reached for it. It is the second call, with
        //   /storage/emulated/0/Download/... as `path`, that used to hit this
        //   and mis-report.
        // v1.2.4 round-115 (P2-22): the fallback-path computation used to sit
        //   OUTSIDE any broad catch. `new File(path)` throws NullPointerException
        //   for a null path and `context.getFilesDir()` can be null on a
        //   half-initialised Context; neither is an IOException/SecurityException,
        //   so the failure escaped writeTextFile() entirely. Compute it defensively
        //   and fall through to the clipboard last resort when it is unavailable.
        String fallbackPath = null;
        try {
            File filesDir = context.getFilesDir();
            if (filesDir != null) {
                fallbackPath = new File(filesDir, "export").getAbsolutePath()
                        + "/" + new File(path).getName();
            }
        } catch (Throwable t) {
            Log.w(TAG, "writeTextFile: fallback path unavailable", t); // mobsf-ignore: android_logging
        }
        if (fallbackPath != null) {
            try {
                if (writeToFileInternal(fallbackPath, content, "fallback (app-specific)")) {
                    // v1.2.4 round-131: success is judged by WHERE the content actually landed —
                    //   only the requested path counts as delivered; a different location must
                    //   still report failure so the caller uses its clipboard fallback.
                    // v1.2.4 round-162 (N16): compare NORMALIZED file locations (canonical when
                    //   resolvable, otherwise the normalized path) — the raw strings may differ
                    //   (`//`, `.`, a symlinked /data prefix) while naming the SAME file.
                    boolean _sameNormalized=false;
                    try {
                        _sameNormalized = new java.io.File(fallbackPath).getCanonicalPath()
                                .equals(new java.io.File(path).getCanonicalPath());
                    } catch (Throwable _nt) {
                        // v1.2.4 round-163 (C1-1): java.nio.file.Path#toPath is API 26 on
                        //   Android (minSdk 23, Lint NewApi). Normalize with java.io.File's
                        //   URI (API 1): collapse duplicate separators and a trailing slash,
                        //   keeping the same normalized-location semantics as before.
                        // Inline (no java.util.function / java.nio.file: both are API 24+/26+
                        //   on Android; minSdk is 23) so only java.io/URI APIs are used here.
                        String[] _normPaths = {fallbackPath, path};
                        for (int _k = 0; _k < _normPaths.length; _k++) {
                            String n = new java.io.File(_normPaths[_k]).toURI().normalize().getPath();
                            StringBuilder sb = new StringBuilder(n.length());
                            char last = 0;
                            for (int i = 0; i < n.length(); i++) {
                                char c = n.charAt(i);
                                if (c == '/' && last == '/') continue;
                                sb.append(c);
                                last = c;
                            }
                            String out = sb.toString();
                            while (out.length() > 1 && out.endsWith("/")) {
                                out = out.substring(0, out.length() - 1);
                            }
                            _normPaths[_k] = out;
                        }
                        _sameNormalized = _normPaths[0].equals(_normPaths[1]);
                    }
                    if (_sameNormalized) return true;
                    Log.w(TAG, "writeTextFile: primary path failed, content written to app-private "
                            + "fallback instead — reporting failure so the caller can use its own "
                            + "clipboard fallback rather than announce the wrong path"); // mobsf-ignore: android_logging
                    return false;
                }
            } catch (IOException | SecurityException e) {
                // 已在 writeToFileInternal 内记录；继续走剪贴板后备
            }
        }

        // 后备 2：复制到剪贴板作为最后手段
        copyToClipboardAsLastResort(content);
        return false;
    }

    /**
     * 内部写入方法，返回 true 表示成功。
     * v1.2.3 round-44 (D1): IOException/SecurityException 记录后重新抛出，
     *   让 writeTextFile 的重试循环能按错误类型分类（最小侵入：方法签名加
     *   throws IOException，SecurityException 是运行时异常无需声明）；其余
     *   Throwable 维持原「记录并返回 false」语义。
     */
    private boolean writeToFileInternal(String path, String content, String tag) throws IOException {
        try {
            File file = canonicalTarget(path);
            File parentDir = file.getParentFile();
            if (parentDir != null) {
                // round-159 (N65/N66): check, create and parent fsync share getExportPath's lock,
                //   so no writer can skip the parent entry sync while another is creating it.
                synchronized (context) {
                    if (!parentDir.exists()) {
                        // v1.2.4 round-139i + round-154 (C09) + round-155 (N47/N48): EVERY new level's entry
                        //   lives in its own parent and writeUtf8 only fsyncs the file's own parent. mkdirs()
                        //   returning false can still have created some levels (and a retry skips this block
                        //   once parentDir exists), so create the missing levels one by one and fsync each
                        //   level's parent as soon as that level exists — whatever mkdirs() reports.
                        java.util.List<File> missing = new java.util.ArrayList<>();
                        for (File d = parentDir; d != null && !d.exists(); d = d.getParentFile()) {
                            missing.add(d);
                        }
                        for (int i = missing.size() - 1; i >= 0; i--) {
                            File level = missing.get(i);
                            if (level.mkdir() || level.isDirectory()) {
                                AtomicFileStore.fsyncDirectoryBestEffort(level.getParentFile());
                            }
                        }
                        if (!parentDir.exists()) {
                            Log.w(TAG, "writeToFileInternal: mkdirs failed for " + redactPathForLog(parentDir.getAbsolutePath())); // mobsf-ignore: android_logging
                        }
                    }
                } // mobsf-ignore: android_logging
            } // mobsf-ignore: android_logging
            // v1.2.4 round-94 (P1-24 / I4): writeTextFile() is the fallback
            //   path for "export engine settings" when SAF is unavailable —
            //   the ONE user-visible file the user walks away with. The old
            //   truncating FileOutputStream could leave a half-written file
            //   (and still report success) if the process was killed mid-write
            //   (the HyperOS 3 threat model this repo documents repeatedly).
            //   Use the project's own atomic writer: tmp + fsync data +
            //   Os.rename + fsync parent dir.
            AtomicFileStore.writeUtf8(file, content);
            Log.i(TAG, "File written (" + tag + "): " + new File(path).getName()); // round-176 SEC-004 basename only
            return true;
        } catch (IOException | SecurityException e) {
            Log.w(TAG, "writeTextFile " + tag + " failed: " + new File(path).getName(), e);
            throw e;
        } catch (Throwable e) {
            Log.w(TAG, "writeTextFile " + tag + " failed: " + new File(path).getName(), e);
            return false;
        }
    }

    /** 剪贴板后备：将内容复制到系统剪贴板 */
    private void copyToClipboardAsLastResort(String content) {
        try {
            android.content.ClipboardManager clipboard = (android.content.ClipboardManager)
                    context.getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard != null) {
                android.content.ClipData clip = android.content.ClipData.newPlainText("Regalia Export", content);
                clipboard.setPrimaryClip(clip);
                Log.i(TAG, "writeTextFile: content copied to clipboard as last resort");
            }
        } catch (Throwable e) {
            Log.w(TAG, "writeTextFile: clipboard fallback also failed", e);
        }
    }

    /**
     * 读取文本文件内容。
     * v1.2.4 round-87 (T-29): 该方法不再检查也不再申请存储运行时权限。
     *   Android 10+ scoped storage 下应用私有目录本就不需权限；Android 6-9
     *   需要的那个权限在 SAF 路径上完全用不到，而申请它的对话框是异步的、
     *   且应用没有 onRequestPermissionsResult 处理器——结果被静默丢弃，
     *   用户只能反复重试却永远等不到授权。读不到的路径现在返回 null，
     *   JS 侧据此回退到 SAF 选择器（无路径限制）。
     *
     * v1.2.3 round-56 (robustness): 返回值契约统一为三种形态 ——
     *   ① 文件内容字符串（成功）；
     *   ② null（文件不存在 / 不可读 / 读取异常）；
     *   ③ 结构化哨兵 {"error":"..."}（too_large），JS 端按子串识别。
     *   新增 1 MiB 上限：本方法的唯一消费者是设置文件导入（KB 级），
     *   但桥接口可被 JS 指向沙箱内任意文件；无上限的 readLine 循环会把
     *   超大文件整个读进堆内存，在低端机上直接 OOM。超限返回哨兵而非
     *   静默截断 —— 截断的 JSON 会在 importSettings 里变成难以理解的
     *   解析错误。
     *
     * @param path 文件路径
     * @return 文件内容字符串；失败返回 null；超限返回 {"error":...} 哨兵
     */
    public String readTextFile(String path) {
        try {
            File file = canonicalTarget(path);
            if (!file.exists() || !file.canRead()) return null;
            if (file.length() > MAX_READ_TEXT_BYTES) {
                Log.w(TAG, "readTextFile: file too large (" + file.length() + " bytes): " + redactPathForLog(path)); // mobsf-ignore: android_logging
                return "{\"error\":\"too_large\"}";
            } // mobsf-ignore: android_logging
            try (FileInputStream fis = new FileInputStream(file);
                 InputStreamReader charReader = new InputStreamReader(fis, "UTF-8")) {
                // v1.2.3 round-79 (ROB-02): 弃用 BufferedReader.readLine 逐行物化 ——
                //   readLine 对无换行的超长行会先把整行缓冲进堆，上限检查落在
                //   物化之后（"先物化后检查"）。改为 8KB char[] 流式读：每块
                //   追加前判限，超限立即返回哨兵，任何时刻内存占用不超过
                //   上限+一块。
                // v1.2.3 round-80 (CodeRabbit PR#60 re-review): round-79 声称"流式读
                //   保留原始换行形态（CRLF 不再规范化为 LF）不影响解析"——该论断
                //   对裸 CR 文件不成立（validateSettings 的 split("\\r?\\n") 不拆
                //   裸 CR 行，整份导入被拒绝）。设置解析器已改为同时接受
                //   CR/LF/CRLF（split("\\r\\n|\\r|\\n")，见 EngineSettingsHelper
                //   round-80）；本方法保持字节忠实的流式读不变。
                StringBuilder sb = new StringBuilder();
                char[] buf = new char[8192];
                int n;
                long totalChars = 0;
                while ((n = charReader.read(buf)) > 0) {
                    totalChars += n;
                    // 防御性二次上限：length() 可能被竞态改写（读期间文件增长）。
                    // v1.2.3 round-79 (ROB-02): 字符口径常量对比字符计数（口径统一）。
                    if (totalChars > MAX_READ_TEXT_CHARS) {
                        Log.w(TAG, "readTextFile: content grew past cap while reading: " + redactPathForLog(path)); // mobsf-ignore: android_logging
                        return "{\"error\":\"too_large\"}";
                    }
                    sb.append(buf, 0, n);
                }
                return sb.toString();
            }
        } catch (Exception e) {
            Log.e(TAG, "readTextFile failed: " + redactPathForLog(path), e); // mobsf-ignore: android_logging
            return null;
        }
    }

    /**
     * 获取默认文件系统路径（外部存储、Downloads、Documents）。
     *
     * v1.2.1 round-11 (review P2 fix): On API 29+ (Android 10+), the legacy
     *   {@link Environment#getExternalStorageDirectory()} and
     *   {@link Environment#getExternalStoragePublicDirectory(String)} are
     *   deprecated and, on Android 11+ with targetSdk 30+, point to paths
     *   the app can no longer access directly (scoped storage). Returning
     *   these inaccessible paths misled users into navigating the file
     *   picker to a directory where every selection failed with EACCES.
     *
     *   Fix: return the app's own external files dir
     *   ({@code context.getExternalFilesDir(null)}) — a path the app can
     *   always read/write without any permission — plus the canonical
     *   public Downloads/Documents paths for display purposes. The JS-side
     *   file picker always uses SAF for actual file I/O, so these defaults
     *   are only starting points for navigation, not strict requirements.
     *
     *   On API 23-28, the legacy paths still work for a device that has
     *   already granted the storage permission, so we keep returning them
     *   for compatibility with older devices that don't yet enforce scoped
     *   storage. The app never asks for that permission itself (round-87
     *   T-29); the SAF picker is the supported way in.
     *
     * @return JSON 对象字符串，失败返回硬编码默认值
     */
    public String getDefaultPaths() {
        try {
            JSONObject paths = new JSONObject();
            // round-54 (PR56 CR#12): internal files dir — always inside the
            //   strict sandbox (isPathInSandbox), i.e. always listable by the
            //   JS file browser. This is now the browser's start directory.
            final File filesDir = context.getFilesDir();
            if (filesDir == null) {
                // v1.2.4 round-119 (R119-20): getFilesDir() is documented as
                //   nullable; the old code dereferenced it here AND again in the
                //   outer catch fallback (outside the inner try), so a null made
                //   the exception escape the bridge instead of returning "{}".
                Log.w(TAG, "getDefaultPaths: getFilesDir() returned null"); // mobsf-ignore: android_logging
                return "{}";
            }
            paths.put("filesDir", filesDir.getAbsolutePath());
            // App-private external storage — always accessible, no permission needed.
            // This is the only path on Android 11+ that the app can reliably write to.
            File extFilesDir = context.getExternalFilesDir(null);
            paths.put("externalStorage", extFilesDir != null
                    ? extFilesDir.getAbsolutePath()
                    : filesDir.getAbsolutePath());

            // Public Downloads/Documents — on API 29+ these may not be directly
            // accessible, but the SAF picker (which is what JS actually uses)
            // can navigate there via the system file picker. We surface them as
            // hints; if a path is unreachable the picker will show it but
            // selections will route through SAF content URIs anyway.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                // v1.2.3 round-13 (P3): corrected stale comment. This branch
                //   does NOT use MediaStore and does NOT mark paths as "public".
                //   It returns the canonical absolute paths as navigation hints
                //   for the JS file browser; actual I/O always routes through
                //   SAF content URIs (see SafPickerHelper). Scoped storage on
                //   API 29+ forbids direct File-API access to public
                //   Downloads/Documents, but the path strings are still useful
                //   for display.
                paths.put("downloads", Environment.getExternalStorageDirectory()
                        .getAbsolutePath() + "/Download");
                paths.put("documents", Environment.getExternalStorageDirectory()
                        .getAbsolutePath() + "/Documents");
            } else {
                // API 23-28: legacy paths are directly accessible with permission.
                paths.put("downloads", Environment.getExternalStoragePublicDirectory(
                    Environment.DIRECTORY_DOWNLOADS).getAbsolutePath());
                paths.put("documents", Environment.getExternalStoragePublicDirectory(
                    Environment.DIRECTORY_DOCUMENTS).getAbsolutePath());
            }
            return paths.toString();
        } catch (Throwable e) {
            Log.e(TAG, "getDefaultPaths failed", e);
            // R-22: never fall back to public /sdcard paths. They are outside
            // the sandbox and are not writable under scoped storage. Keep every
            // fallback in internal app-private storage, even if external files
            // storage itself was the operation that failed.
            // v1.2.4 round-124 (M11 / B5-18): this fallback must not call
            // getFilesDir() unprotected a second time — a second failure
            // escaped the bridge instead of returning the agreed JSON.
            final String privateDir;
            try {
                final File fallbackFilesDir = context.getFilesDir();
                privateDir = (fallbackFilesDir != null) ? fallbackFilesDir.getAbsolutePath() : null;
            } catch (Throwable dirFailure) {
                Log.e(TAG, "getDefaultPaths private dir fallback failed", dirFailure);
                return "{}";
            }
            if (privateDir == null) return "{}";
            try {
                JSONObject fallback = new JSONObject();
                fallback.put("filesDir", privateDir);
                fallback.put("externalStorage", privateDir);
                fallback.put("downloads", privateDir);
                fallback.put("documents", privateDir);
                return fallback.toString();
            } catch (Throwable jsonFailure) {
                Log.e(TAG, "getDefaultPaths private fallback failed", jsonFailure);
                return "{}";
            }
        }
    }

    /**
     * 列出目录下的文件和子目录。
     * FIX: Android 11+ (API 30+) 补充 MediaStore 查询，发现被 scoped storage 隐藏的 .txt/.cfg 文件。
     *
     * @param dirPath 目录路径
     * @return JSON 数组字符串，目录在前文件在后，均按名称排序
     */
    public String listFiles(String dirPath) {
        try {
            JSONArray result = new JSONArray();
            File dir = canonicalTarget(dirPath);
            if (!dir.exists() || !dir.isDirectory()) return result.toString();

            // TreeMap 按路径去重 File API + MediaStore 结果
            TreeMap<String, JSONObject> fileMap = new TreeMap<>();

            // 来源 1: java.io.File.listFiles() — 显示目录和部分文件
            addFileApiResults(dir, fileMap);

            // 来源 2: MediaStore 查询 — Android 11+ 发现被隐藏的文件
            if (Build.VERSION.SDK_INT >= 30) {
                // v1.2.4 round-186 (P3-4): dir is already canonicalTarget-verified; use the same
                //   canonical absolute path as the File API so aliases return the same rows.
                addMediaStoreResults(dir.getAbsolutePath(), fileMap);
            }

            // 转换为排序后的 JSONArray：目录在前，文件在后
            return buildSortedListingResult(fileMap);
        } catch (Throwable e) {
            Log.e(TAG, "listFiles failed: " + redactPathForLog(dirPath), e); // mobsf-ignore: android_logging
            return "[]";
        }
    }

    /** 使用 java.io.File.listFiles() 填充文件映射 */
    private void addFileApiResults(File dir, TreeMap<String, JSONObject> fileMap) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            try {
                JSONObject obj = new JSONObject();
                obj.put("name", f.getName());
                obj.put("path", f.getAbsolutePath());
                obj.put("isDirectory", f.isDirectory());
                obj.put("size", f.length());
                fileMap.put(f.getAbsolutePath(), obj);
            } catch (Throwable e) {
                // 跳过有问题的文件
            }
        }
    }

    /** 使用 MediaStore 查询补充文件列表（Android 11+） */
    private void addMediaStoreResults(String dirPath, TreeMap<String, JSONObject> fileMap) {
        try {
            String[] projection = {
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.DATA,
                MediaStore.MediaColumns.SIZE
            };
            // v1.2.3 round-30 (bug fix): escape SQL LIKE wildcards in dirPath.
            //   Without escaping, a path containing `_` (matches any single char)
            //   or `%` (matches any sequence) would over-match — e.g.
            //   /sdcard/my_data_2024 would also match /sdcard/myXdataX2024.
            //   The ESCAPE '\\' clause tells SQLite to treat `\%` and `\_` as
            //   literal characters.
            String escaped = dirPath.replace("\\", "\\\\")
                                     .replace("%", "\\%")
                                     .replace("_", "\\_");
            // The NOT LIKE ? exclusion also needs the ESCAPE clause to apply
            // (SQLite requires ESCAPE on each LIKE expression that uses escapes).
            android.database.Cursor cursor = context.getContentResolver().query(
                MediaStore.Files.getContentUri("external"),
                projection,
                MediaStore.MediaColumns.DATA + " LIKE ? ESCAPE '\\' AND " +
                MediaStore.MediaColumns.DATA + " NOT LIKE ? ESCAPE '\\'",
                new String[]{escaped + "/%", escaped + "/%/%"},
                null
            );
            if (cursor == null) return;
            try {
                int nameIdx = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME);
                int dataIdx = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.DATA);
                int sizeIdx = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE);
                while (cursor.moveToNext()) {
                    addMediaStoreEntry(cursor, nameIdx, dataIdx, sizeIdx, fileMap);
                }
            } finally {
                cursor.close();
            }
        } catch (SecurityException e) {
            // v1.2.4 round-108 (F-05) + round-154 (N81/N82): a SecurityException is
            //   POSSIBLE here, not inevitable. On API 29+ an app may read the MediaStore
            //   rows it OWNS without any storage permission, and MediaProvider can also
            //   restrict a query to the caller's own items instead of refusing it — so
            //   this branch means "this query got no access", not "the supplement never
            //   sees anything". The supplement was added in round-54 (PR56 CR#12) while a
            //   legacy runtime-permission request still existed; round-87 (T-29) deleted
            //   that request path and nothing requests the permission at runtime today
            //   (AndroidManifest declares it with android:maxSdkVersion="32";
            //   src/main/assets greps zero hits for requestStoragePermission). What
            //   listFiles() returns is therefore File API results PLUS whatever rows the
            //   query is allowed to see; files this app does not own stay reachable only
            //   through SAF — do not re-introduce a permission request to "fix" that
            //   (round-87's conclusion).
            //   Logged at INFO with the reason spelled out so the next reader does
            //   not mistake it for a transient failure.
            Log.i(TAG, "MediaStore supplement got no rows for " + redactPathForLog(dirPath)
                    + " — no READ_EXTERNAL_STORAGE grant by design (manifest maxSdkVersion=32, "
                    + "runtime request removed in round-87 T-29); app-owned rows and File API "
                    + "results only, other apps' files are reached through SAF."); // mobsf-ignore: android_logging
        } catch (Throwable e) {
            // Anything else is genuinely unexpected — keep the warning + stack.
            Log.w(TAG, "MediaStore query failed for: " + redactPathForLog(dirPath), e); // mobsf-ignore: android_logging
        }
    }

    /** 添加单个 MediaStore 条目到文件映射（仅 .txt/.cfg） */
    private void addMediaStoreEntry(android.database.Cursor cursor, int nameIdx, int dataIdx,
                                     int sizeIdx, TreeMap<String, JSONObject> fileMap) {
        try {
            String filePath = cursor.getString(dataIdx);
            if (filePath == null || fileMap.containsKey(filePath)) return;
            String fileName = cursor.getString(nameIdx);
            if (fileName == null) return;
            // 仅包含 .txt 和 .cfg 文件（这些通常被 scoped storage 隐藏）
            if (!fileName.endsWith(".txt") && !fileName.endsWith(".cfg")) return;
            long fileSize = sizeIdx >= 0 ? cursor.getLong(sizeIdx) : 0;
            JSONObject obj = new JSONObject();
            obj.put("name", fileName);
            obj.put("path", filePath);
            obj.put("isDirectory", false);
            obj.put("size", fileSize);
            fileMap.put(filePath, obj);
        } catch (Throwable e) {
            // 跳过有问题的条目
        }
    }

    /** 将文件映射转换为排序后的 JSON 数组（目录在前，文件在后） */
    private String buildSortedListingResult(TreeMap<String, JSONObject> fileMap) throws Throwable {
        JSONArray result = new JSONArray();
        List<JSONObject> dirs = new ArrayList<>();
        List<JSONObject> files = new ArrayList<>();
        for (JSONObject obj : fileMap.values()) {
            if (obj.getBoolean("isDirectory")) {
                dirs.add(obj);
            } else {
                files.add(obj);
            }
        }
        sortByName(dirs);
        sortByName(files);
        for (JSONObject obj : dirs) result.put(obj);
        for (JSONObject obj : files) result.put(obj);
        return result.toString();
    }

    /** 按名称排序 JSON 对象列表（忽略大小写） */
    private void sortByName(List<JSONObject> list) {
        Collections.sort(list, (a, b) -> {
            try { return a.getString("name").compareToIgnoreCase(b.getString("name")); }
            catch (Throwable e) { return 0; }
        });
    }

    /**
     * v18.5.0: 扫描引擎——仅支持内置引擎，返回空数组。
     * 保留为桩函数以维持 JS API 兼容性。
     */
    public String scanEngines() {
        return "[]";
    }

    /**
     * 获取规范化的父目录路径。
     * 使用 java.io.File.getParentFile() 而非字符串拼接 "/.."。
     *
     * @param path 目录路径
     * @return 父目录路径，无父目录返回空字符串
     */
    public String getParentPath(String path) {
        try {
            if (path == null || path.isEmpty()) return "";
            File dir = canonicalTarget(path);
            File parent = dir.getParentFile();
            return parent != null ? parent.getAbsolutePath() : "";
        } catch (Exception e) {
            Log.w(TAG, "getParentPath failed: " + redactPathForLog(path), e); // mobsf-ignore: android_logging
            return "";
        }
    }

    /**
     * 将 Asset 文件读取为 Base64 编码字符串。
     * 安全检查：路径不含 ".." 防止目录穿越。
     *
     * @param assetPath Asset 路径（相对路径）
     * @return Base64 编码字符串，失败返回空字符串
     */
    public String loadAssetAsBase64(String assetPath) {
        if (assetPath == null || assetPath.isEmpty()) return "";
        // 安全：逐段校验路径，拒绝空段、"."、".." —— 防止目录穿越。
        // v1.2.3 round-44 (D6): 旧实现用 contains("..") 子串匹配，会把
        //   "icons..v2/x.png" 这类合法文件名误伤，又漏不掉以 ".." 之外的
        //   形式（如段首段尾规范化差异）构造的路径；逐段精确比较两全。
        for (String seg : assetPath.split("/")) {
            if (seg.isEmpty() || seg.equals(".") || seg.equals("..")) {
                Log.w(TAG, "loadAssetAsBase64: path traversal blocked: " + assetPath); // mobsf-ignore: android_logging
                return "";
            }
        }
        try (InputStream is = context.getAssets().open(assetPath)) {
            byte[] buffer = new byte[8192];
            int bytesRead;
            java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
            while ((bytesRead = is.read(buffer)) != -1) {
                baos.write(buffer, 0, bytesRead);
            }
            return Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
        } catch (IOException e) {
            Log.w(TAG, "loadAssetAsBase64: asset not found: " + assetPath); // mobsf-ignore: android_logging
            return "";
        } catch (Throwable e) {
            Log.e(TAG, "loadAssetAsBase64 failed: " + assetPath, e); // mobsf-ignore: android_logging
            return "";
        }
    }

    /**
     * v1.2.3 round-62 (dedup, guide §5.1 item 3): the bounded chunked
     * text-read loop previously existed in three line-for-line copies —
     * SafPickerHelper.readTextFromUri, SafPickerHelper.readPgnFromUri and
     * StatsActivity's PGN import (the duplicate blocks that kept the PR #56
     * duplication ratio hovering at the 3% gate; merging PR #56 turned the
     * gate green only via the "new code" window change, not because the
     * blocks went away). Single implementation now; per-flavor wrappers
     * keep their call sites and log labels.
     *
     * Semantics preserved verbatim from the round-46/49/54 originals:
     *  - opens the stream via the given ContentResolver; a null stream throws
     *    IOException (round-13 P1 openInputStream null-check);
     *  - reads in 8KB chunks; when the accumulated content would exceed
     *    maxChars, throws IOException("<label> too large (>N chars)") —
     *    memory stays bounded by maxChars + one chunk buffer (round-46
     *    CR#15 / round-49 review-4 P2-1: readLine() materializes a whole
     *    line BEFORE any cap check, so a single multi-GB line OOMs);
     *  - if maxLines > 0, counts lines with readLine() semantics: bare CR
     *    and bare LF each end a line, CRLF pairs (even split across chunk
     *    boundaries) count once (round-54 PR56 CR#7/#8 prevWasCr folding);
     *    the read stops right after the line that reaches maxLines and
     *    truncatedOut[0] (when provided) is set so the caller can append
     *    its flavor-specific warning comment;
     *  - maxLines <= 0 disables the line cap entirely (settings-import
     *    semantics: char cap only).
     *
     * @param cr             ContentResolver to open the stream with
     * @param uri            source URI
     * @param maxChars       hard character cap (throws when exceeded)
     * @param maxLines       line cap, or <= 0 for no line cap
     * @param tooLargeLabel  label for the too-large IOException message
     * @param truncatedOut   optional 1-slot array; [0]=true when the line
     *                       cap stopped the read early
     */
    public static String readCappedText(android.content.ContentResolver cr, android.net.Uri uri,
                                        int maxChars, int maxLines, String tooLargeLabel,
                                        boolean[] truncatedOut) throws IOException {
        InputStream is = cr.openInputStream(uri);
        if (is == null) {
            throw new IOException("openInputStream returned null for " + uri);
        }
        BufferedReader reader = new BufferedReader(new InputStreamReader(is, "UTF-8"));
        try {
            StringBuilder sb = new StringBuilder();
            char[] chunk = new char[8192];
            int lineCount = 0;
            boolean prevWasCr = false;
            // v1.2.4 round-124 (B8-15): the line cap was reached exactly at a CR whose LF
            //   has not been seen yet (it may be the next chunk's first byte).
            boolean capReachedAtCr = false;
            boolean truncated = false;
            int n;
            while (true) {
                // round-159 (N67/N68): cancel before pulling the next chunk; a cancel that lands
                //   during chunk processing must not start another read first.
                if (Thread.currentThread().isInterrupted()) {
                    throw new IOException("read cancelled");
                }
                try {
                    n = reader.read(chunk, 0, chunk.length);
                } catch (SocketTimeoutException probeFailure) {
                    // round-160 (N31): a read timeout is a failed probe, not a cancel — Android
                    //   derives SocketTimeoutException from InterruptedIOException, so it used to
                    //   be misread as a cancel and threw away a complete prefix. Only a real cancel
                    //   (interrupt flag) or a pre-cap timeout still rejects the read.
                    if (Thread.currentThread().isInterrupted() || maxLines <= 0 || lineCount < maxLines) {
                        throw probeFailure;
                    }
                    truncated = true;
                    break;
                } catch (InterruptedIOException probeFailure) {
                    // v1.2.4 round-158 (N77/N78) + round-160 (S01): a cancelled read is not a probe
                    //   failure. Caught in its own clause so the caught exception needs no instanceof.
                    throw probeFailure;
                } catch (IOException probeFailure) {
                    // v1.2.4 round-139g: once the line cap is reached the next read only
                    //   tells EOF from remaining content; a provider that fails HERE must
                    //   not discard a prefix that is already complete enough to import.
                    if (Thread.currentThread().isInterrupted()
                            || maxLines <= 0 || lineCount < maxLines) {
                        throw probeFailure;
                    }
                    truncated = true;
                    break;
                }
                // v1.2.4 round-87 (T-20): a cancelled read stops PROMPTLY.
                //   The statistics page cancels the previous import's read when
                //   a new import starts; without this check the superseded
                //   read kept pulling a 10 MB document through the heap for
                //   nobody.
                // v1.2.4 round-158 (N77/N78): checked BEFORE EOF is accepted, so a cancel
                //   that lands during the final probe is not reported as a clean read.
                if (Thread.currentThread().isInterrupted()) {
                    throw new IOException("read cancelled");
                }
                if (n == -1) break;
                if (maxLines > 0 && lineCount >= maxLines) {
                    // v1.2.4 round-124 (B8-15): the cap may have been reached at the CR of a
                    //   CRLF pair whose LF is the FIRST byte of this chunk. That LF closes the
                    //   same line — consuming it is not "more content", so only what follows it
                    //   may set the truncation flag.
                    if (capReachedAtCr && n > 0 && chunk[0] == '\n') {
                        if (sb.length() + 1 > maxChars) {
                            // v1.2.4 round-138: no budget left for the paired LF — keep the prefix
                            //   up to the CR and report truncation instead of rejecting a file the
                            //   line cap would have truncated legally.
                            truncated = true;
                            break;
                        }
                        sb.append(chunk, 0, 1);
                        capReachedAtCr = false;
                        // v1.2.4 round-126: an LF ALONE closes the last line — keep reading so
                        //   the NEXT chunk decides; more content in THIS chunk is already a
                        //   truncation.
                        if (n > 1) { truncated = true; break; }
                        continue;
                    }
                    truncated = true;
                    break;
                }
                // v1.2.3 round-66 (F-8): the line-cap truncation point is computed
                //   FIRST and the char cap now applies to what would ACTUALLY be
                //   appended (appendLen), not to the raw chunk length. Previously a
                //   chunk that crossed maxChars threw "too large" even when the line
                //   cap would have truncated the append back under the cap — a
                //   legal, line-truncatable import was misrejected at the edge
                //   (long-line PGN with the line boundary inside the overshooting
                //   chunk). Order swap only; the G7a prevWasCr counting is untouched.
                int appendLen = n;
                if (maxLines > 0) {
                    for (int i = 0; i < n; i++) {
                        if (chunk[i] == '\n') {
                            if (!prevWasCr) lineCount++; // LF — count unless it closes a CRLF pair
                            prevWasCr = false;
                        } else if (chunk[i] == '\r') {
                            lineCount++; // CR — always a line end (a following LF is folded above)
                            prevWasCr = true;
                        } else {
                            prevWasCr = false;
                        }
                        if (lineCount >= maxLines) {
                            appendLen = i + 1;
                            // v1.2.4 round-124 (B8-15): the CR that reached the cap may be half
                            //   of a CRLF pair — its LF closes the same line and must be consumed
                            //   before deciding whether anything is left over (a file with exactly
                            //   maxLines lines ending in CRLF was reported as truncated).
                            if (chunk[i] == '\r') {
                                // v1.2.4 round-138: the paired LF is only consumed while it still
                                //   fits the char cap; otherwise stop at the CR and truncate.
                                if (appendLen < n && chunk[appendLen] == '\n'
                                        && sb.length() + appendLen + 1 <= maxChars) {
                                    appendLen++;
                                    prevWasCr = false;
                                } else {
                                    capReachedAtCr = true;
                                }
                            }
                            break;
                        }
                    }
                }
                if (sb.length() + appendLen > maxChars) {
                    throw new IOException(tooLargeLabel + " too large (>" + maxChars + " chars)");
                }
                sb.append(chunk, 0, appendLen);
                if (appendLen < n) { truncated = true; break; }
            }
            if (truncatedOut != null && truncatedOut.length > 0) truncatedOut[0] = truncated;
            return sb.toString();
        } finally {
            // v1.2.4 round-139h/round-156 (N41/N42): close ONCE and log a close failure — the
            //   result is already decided, and a second close() from try-with-resources would
            //   throw past the return and discard the prefix.
            try { reader.close(); } catch (IOException closeFailure) {
                Log.w(TAG, "readCappedText: close failed after the result was decided", closeFailure);
            }
        }
    }

    // v1.2.4 round-108 (P-05): PGN 控制字符净化收口到此处。
    //   round-62 把三份重复的「分块有界读循环」合并进了 readCappedText，却漏掉了
    //   紧随其后的净化步骤 —— SafPickerHelper.sanitizePgnContent 与
    //   StatsActivity 各留了一份逐字相同的 replaceAll。改一处忘另一处会让两条
    //   导入路径的控制字符策略漂移（同 round-87 T-10 修过的「上限两处不一致」）。
    //   性能上：String.replaceAll 每次调用都重新编译 Pattern，并为最多 10 MB
    //   （PGN_MAX_CHARS = 10,000,000）的输入再分配一个 10 MB 字符串；两次替换
    //   意味着一次导入最多产生 4 份 10 MB 级 String，在 2 GB 内存的低端机上是
    //   明确的 OOM 风险区。下面改为单遍扫描：无控制字符时直接返回原串（零拷贝）。
    //   round-117（PR#68 Minor）：`c > 0x0E` 漏掉了 0x0E（SO），与「只保留
    //   \t / \n / \r」的声明目标不符；现改为 `c >= 0x0E`，丢弃
    //   0x00-0x08 / 0x0B / 0x0C / 0x0E-0x1F，保留 \t (0x09) / \n (0x0A) / \r (0x0D)。
    public static String stripPgnControlChars(String content) {
        if (content == null || content.isEmpty()) return content;
        StringBuilder out = null;
        for (int i = 0; i < content.length(); i++) {
            char c = content.charAt(i);
            boolean drop = (c < 0x09) || (c == 0x0B) || (c == 0x0C) || (c >= 0x0E && c < 0x20);
            if (drop) {
                if (out == null) {
                    out = new StringBuilder(content.length());
                    out.append(content, 0, i);
                }
            } else if (out != null) {
                out.append(c);
            }
        }
        return out == null ? content : out.toString();
    }
}
