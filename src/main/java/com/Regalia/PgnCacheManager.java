package com.Regalia;

/*
 * Regalia - PGN Cache Manager
 * Copyright (C) 2026 Regalia
 *
 * Engine management logic derived from DroidFish
 * Copyright (C) Peter Österlund (original DroidFish logic)
 * Modifications Copyright (C) 2026 Regalia
 *
 * AI-GEN: AI assisted + DroidFish source code logic reference
 * This code was AI-assisted and has been reviewed for GPL v3 compliance.
 *
 * v1.2.0: Extracted from StockfishNative.java (Phase 73 God Module split).
 *         Encapsulates all PGN cache CRUD operations with sandbox-safe path handling.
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

import org.json.JSONArray;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/**
 * PgnCacheManager — PGN 缓存的 CRUD 操作管理器 (v1.2.0 Phase 73)
 *
 * 职责:
 *   - PGN 缓存目录的创建与访问
 *   - 缓存名称的安全净化（防止目录穿越攻击）
 *   - PGN 文件的读写、删除、重命名
 *   - 标签 (tags) 文件的读写
 *   - 批量删除操作
 *
 * 所有路径操作均被限制在应用私有目录 pgn_cache/ 下，杜绝路径穿越。
 *
 * v1.2.3 round-79 (ROB-03): 读写上限矩阵 —
 *   - MAX_PGN_WRITE_BYTES / MAX_PGN_READ_CHARS: 单个 PGN 条目的写入字节 /
 *     读取字符上限（写前检查、读取循环内追加前检查）；
 *   - MAX_TAGS_FILE_BYTES: 标签文件对称上限（getTags 文件级 + 读取循环级，
 *     setTags 序列化字节级 — 超限保留旧文件并返回 false）；
 *   - v1.2.4 round-162 (D2): there is NO automatic total-size eviction — PGN entries
 *     are removed only by explicit user deletion; orphan .tags.json sidecars are
 *     cleaned on explicit reuse/rename paths, and stray files are ignored.
 *   读取循环一律使用 sw.getBuffer().length() —— java.io.StringWriter 没有
 *   size() 方法（round-78 曾误用，属编译阻断级错误）。
 */
public class PgnCacheManager {
    private static final String TAG = "PgnCacheManager";

    static final String PGN_CACHE_DIR = "pgn_cache";


    // v1.2.3 round-79 (ROB-03): 单个 PGN 条目的写上限（UTF-8 字节，写前检查）。
    //   32MB covers any legitimate single PGN while keeping oversized input rejected
    //   before it can bypass the per-file cap.
    private static final long MAX_PGN_WRITE_BYTES = 32L * 1024 * 1024; // 32MB

    // v1.2.3 round-79 (ROB-03): 单个 PGN 条目的读取字符上限（读取循环内、
    //   追加前检查）。64M chars covers UTF-8 decoding of any PGN up to the 32MB cap.
    private static final int MAX_PGN_READ_CHARS = 64 * 1024 * 1024;

    // v1.2.3 round-79 (ROB-03): 标签文件的对称上限（1 MiB）。getTags 在
    //   文件级与读取循环级执行；setTags 在序列化字节级执行（写前检查，
    //   超限保留旧文件并返回 false，与 getTags 的拒绝语义对称）。
    private static final long MAX_TAGS_FILE_BYTES = 1024L * 1024; // 1 MiB

    // v1.2.3 round-80 (SonarCloud S1192): the per-file cap refusal logs shared
    //   the literal " bytes): " three times (save / setTags / getTags) — it is
    //   now a named constant.
    private static final String CAP_REFUSAL_BYTES_SUFFIX = " bytes): ";

    // v1.2.3 round-79 (ROB-03): 标签读取的字符上限（2M chars ≥ 1 MiB 文件的
    //   最坏 UTF-8 解码膨胀；读取循环内、追加前检查，防 file.length() 竞态）。
    private static final int MAX_TAGS_READ_CHARS = 2 * 1024 * 1024;

    // v1.2.3 round-30 (perf): pre-compiled patterns for sanitizeName.
    //   String.replaceAll(String, String) recompiles the Pattern on every
    //   call; sanitizeName is invoked on every PGN cache operation
    //   (save/get/delete/rename/setTags/getTags).
    private static final Pattern ILLEGAL_CHARS = Pattern.compile("[/\\\\:*?\"<>|]");
    private static final Pattern CONTROL_CHARS = Pattern.compile("[\\x00-\\x1f\\x7f]");
    // v1.2.4 round-85 (SonarCloud S1192, PR #64): renameWithStatus's
    //   structured statuses as constants — the "FAILED" literal was
    //   duplicated 6 times ("OK"/"PARTIAL" ride along for a complete set).
    //   Values are a wire contract with stats.html's rename handling —
    //   unchanged.
    private static final String STATUS_OK = "OK";
    private static final String STATUS_PARTIAL = "PARTIAL";
    private static final String STATUS_FAILED = "FAILED";

    private final Context context;
    // v1.2.3 round-44 (E10): 缓存目录实例在构造器解析并 mkdirs 一次，
    //   getCacheDir() 从「每次新建 File + exists() 系统调用」改为直接返回
    //   缓存字段（该方法在 save/get/delete/rename/setTags/getTags 每次调用
    //   都会走一到两遍）。
    private final File cacheDir;
    // v1.2.4 round-186 (P3-3): cacheDir is private final and never changes, so its
    //   canonical form is computed once in the constructor. cacheFile() still
    //   canonicalizes each candidate and requires its parent to equal this field
    //   (symlink escape defence preserved). null = cache disabled (fail-closed).
    private final File canonicalCacheDir;

    // round-160 (N32): an Activity recreate (or a deferred cleanup from an old WebView) keeps two
    //   managers alive on the SAME cache directory. With per-instance monitors one manager's
    //   file operations interleaved with the other's save/setTags/rename/delete and deleted a
    //   just-saved sidecar. Every manager in the process shares this one monitor.
    private static final Object CACHE_LOCK = new Object();

    public PgnCacheManager(Context context) {
        this.context = context.getApplicationContext();
        File base = this.context.getFilesDir();
        if (base == null) {
            Log.e(TAG, "getFilesDir() returned null — PGN cache disabled"); // mobsf-ignore: android_logging
            this.cacheDir = null;
            this.canonicalCacheDir = null;
        } else {
            this.cacheDir = new File(base, PGN_CACHE_DIR);
            File canonical = null;
            try {
                canonical = this.cacheDir.getCanonicalFile();
            } catch (IOException | SecurityException e) {
                Log.w(TAG, "PgnCacheManager: canonical cache dir unavailable"); // mobsf-ignore: android_logging
            }
            this.canonicalCacheDir = canonical;
        }
        // v1.2.3 round-45 (PR53 R4, java:S1066): collapsed nested if.
        if (cacheDir != null && !cacheDir.exists() && !cacheDir.mkdirs()) {
            Log.w(TAG, "PgnCacheManager: mkdirs failed for "
                    + FileIoHelper.redactPathForLog(cacheDir.getAbsolutePath())); // mobsf-ignore: android_logging
        }
        // v1.2.4 round-138: the crash-residue sweep is PROCESS-level and owned by the engine
        //   constructor (AtomicFileStore.sweepStartupResidue). A per-instance sweep here could
        //   delete a temp file an older instance in the same process is still writing.
    }

    /** 获取 PGN 缓存目录（构造时已创建；v1.2.3 round-44 (E10) 返回缓存字段） */
    public File getCacheDir() {
        return cacheDir;
    }

    /**
     * v1.2.4 round-185 (CodeQL js/path-injection): single canonical boundary for every
     * PGN-cache child path. All callers pass a sanitized name and a fixed suffix; the
     * candidate must still canonicalize directly under cacheDir (no traversal/symlink escape).
     * Returns null when the cache directory/name/canonical parent check fails.
     */
    private File cacheFile(String safeName, String suffix) {
        if (canonicalCacheDir == null || safeName == null || safeName.isEmpty()
                || ".".equals(safeName) || "..".equals(safeName)
                || safeName.indexOf('/') >= 0 || safeName.indexOf('\\') >= 0
                || safeName.indexOf('\0') >= 0) return null;
        try {
            File candidate = new File(canonicalCacheDir, safeName + suffix).getCanonicalFile();
            if (!canonicalCacheDir.equals(candidate.getParentFile())) {
                Log.w(TAG, "cacheFile rejected a path outside pgn_cache"); // mobsf-ignore: android_logging
                return null;
            }
            return candidate;
        } catch (IOException | SecurityException e) {
            Log.w(TAG, "cacheFile canonicalization failed"); // mobsf-ignore: android_logging
            return null;
        }
    }

    /**
     * 净化缓存名称：剥离路径分隔符、控制字符，限制长度。
     * @return 净化后的名称，或 null（输入无效）
     *
     * round-99 (Sonar S8491): two consecutive Javadoc comment blocks left the
     *   first one dangling; they are now ONE block.
     *
     * round-97 (SIM-04): this is the DEFENCE-IN-DEPTH layer only. ui.js
     *   _pgnCacheSaveCurrent() already REJECTS `/ \ : * ? " < > |`, control
     *   characters and names longer than 60 before calling the bridge, so the
     *   "a/b vs ab" silent-collision scenario reported as BUG-05 is NOT
     *   reachable from the UI (see the round-97 triage). Do not replace this
     *   stripping semantics casually: get/delete/rename/setTags pass names
     *   that may have been written by older builds. A future
     *   validateName() + normalizeName() unification must keep BOTH layers
     *   in sync and migrate existing cache entries, not just change one side.
     */
    public String sanitizeName(String name) {
        if (name == null) return null;
        String s = name.trim();
        // 移除路径类字符（禁止目录穿越）
        s = ILLEGAL_CHARS.matcher(s).replaceAll("");
        // 移除控制字符
        s = CONTROL_CHARS.matcher(s).replaceAll("");
        // 限制长度，避免文件系统问题（round-181 B04: 不得切断代理对）
        s = truncateDisplayName(s);
        return s.isEmpty() ? null : s;
    }

    /** 截断到 100 个 UTF-16 码元；若第 100 个码元是代理对前半则回退一位。 */
    private static String truncateDisplayName(String value) {
        if (value == null || value.length() <= 100) return value;
        if (Character.isHighSurrogate(value.charAt(99))) return value.substring(0, 99);
        return value.substring(0, 100);
    }

    /** 列出所有 PGN 缓存条目（按修改时间倒序）；成功返回 JSON 数组字符串，目录或读取失败返回 null */
    public String listCaches() {
        try {
            File dir = getCacheDir();
            if (dir == null) return null;
            // v1.2.4 round-168 (B05): the .pgn metadata (size/mtime) and its tags are collected
            //   under the SAME CACHE_LOCK as save()/setTags()/delete(). Reading the tag sidecars
            //   outside the lock let a save() that reused a name pair the NEW .pgn with an OLD
            //   (or missing) tag file. Sorting and JSON encoding run after the lock is released.
            // v1.2.4 round-169 (J66): the directory LISTING is taken under that lock too — a
            //   listFiles() taken before the lock could return a newer .pgn's size/mtime while
            //   its tag sidecar did not exist yet, so the entry dropped tags the version had.
            java.util.List<Object[]> rows = new java.util.ArrayList<Object[]>();
            synchronized (CACHE_LOCK) {
                File[] files = dir.listFiles();
                if (files == null) return null;
                // 预加载所有标签文件到 Map，实现 O(1) 查询
                Map<String, JSONArray> tagMap = new HashMap<>();
                for (File f : files) {
                    String fn = f.getName();
                    if (fn.endsWith(".tags.json")) {
                        String baseName = fn.substring(0, fn.length() - ".tags.json".length());
                        try {
                            String content = getTags(baseName);
                            tagMap.put(baseName, new JSONArray(content));
                        } catch (Throwable ignored) {
                            // 标签文件损坏不影响列表
                        }
                    }
                }
                for (File f : files) {
                    if (!f.isFile()) continue;
                    String fn = f.getName();
                    if (fn.endsWith(".tags.json")) continue; // 跳过标签文件
                    // v1.2.3 round-44 (E2): 只列出 .pgn 条目 —— 目录中的杂散文件
                    //   （备份、半成品临时文件）不应作为缓存条目暴露给 JS。过滤后
                    //   fn 必然以 .pgn 结尾，displayName 直接截尾。
                    if (!fn.endsWith(".pgn")) continue;
                    String displayName = fn.substring(0, fn.length() - 4);
                    JSONArray tags = tagMap.get(displayName);
                    rows.add(new Object[] { displayName, Long.valueOf(f.length()),
                            Long.valueOf(f.lastModified()), tags != null ? tags : new JSONArray() });
                }
            }
            // 按修改时间倒序排序（稳定排序，与原 Arrays.sort(files) 的并列顺序一致）
            java.util.Collections.sort(rows, new java.util.Comparator<Object[]>() {
                @Override
                public int compare(Object[] a, Object[] b) {
                    return Long.compare(((Long) b[2]).longValue(), ((Long) a[2]).longValue());
                }
            });
            JSONArray arr = new JSONArray();
            for (Object[] row : rows) {
                try {
                    org.json.JSONObject obj = new org.json.JSONObject();
                    obj.put("name", row[0]);
                    obj.put("size", row[1]);
                    obj.put("mtime", row[2]);
                    obj.put("tags", row[3]);
                    arr.put(obj);
                } catch (Throwable ignored) {
                    // 单条目损坏不影响整体列表
                }
            }
            return arr.toString();
        } catch (Throwable e) {
            Log.w(TAG, "listCaches failed", e);
            return null;
        }
    }

    /**
     * 保存 PGN 缓存。返回 true 表示成功。
     *
     * v1.2.4 round-158 (N84): save() / setTags() share a monitor so file operations cannot
     *   observe a half-updated entry — the orphan-tags recheck before delete is only sound
     *   while no save/setTags can run in between.
     * round-160 (N32): that monitor is the static CACHE_LOCK, so it also holds across the
     *   two managers an Activity recreate (or a deferred old-WebView cleanup) keeps alive.
     */
    public boolean save(String name, String pgn) {
        if (name == null || pgn == null) return false;
        String safe = sanitizeName(name);
        if (safe == null) return false;
        // v1.2.4 round-154 (N85): with no directory every new File(null, name) would be a
        //   CWD-relative path — no such file can be created, so fail before touching one.
        if (cacheDir == null) return false;
        try {
            // v1.2.3 round-79 (ROB-03): cheap char-count guard. The UTF-8 byte cap is
            //   enforced by the single streaming encoding pass (prepareUtf8 on the new
            //   path; the legacy helper below keeps its original byte pre-check).
            if (pgn.length() > MAX_PGN_WRITE_BYTES) {
                Log.w(TAG, "save refused: content exceeds per-file write cap (" + pgn.length() + CAP_REFUSAL_BYTES_SUFFIX + safe); // mobsf-ignore: android_logging
                return false;
            } // mobsf-ignore: android_logging
            File file = cacheFile(safe, ".pgn");
            if (file == null) return false;
            if (!AtomicFileStore.isTwoPhasePublishEnabled()) {
                return saveLegacy(file, safe, pgn);
            }
            // v1.2.4 round-183 (R2/P1): two-phase atomic publish (review report 9.1).
            //   prepareUtf8() encodes once, writes the temp file and fsyncs it OUTSIDE
            //   CACHE_LOCK; the lock protects only the orphan-tag decision and the
            //   atomic rename. A crash before commit leaves a temp for the startup
            //   sweep, while the target keeps its previous content throughout prepare.
            AtomicFileStore.PreparedWrite prepared = null;
            try {
                prepared = AtomicFileStore.prepareUtf8(file, pgn, MAX_PGN_WRITE_BYTES);
                // v1.2.4 round-87 (T-18) / round-112 (F-03): the shared orphan-sidecar
                //   rule is checked under the SAME lock as the commit rename, so a
                //   reused name whose .tags.json is an unremovable orphan is refused
                //   before the new .pgn becomes visible.
                synchronized (CACHE_LOCK) {
                    if (!clearOrphanTagsIfPresent(safe)) {
                        Log.w(TAG, "save refused: orphan tags for a reused name could not be removed: " + safe); // mobsf-ignore: android_logging
                        return false;
                    } // mobsf-ignore: android_logging
                    prepared.commit();
                }
            } finally {
                if (prepared != null) prepared.abort();
            }
            Log.i(TAG, "PGN cache saved: " + safe + " (" + pgn.length() + " chars)"); // mobsf-ignore: android_logging
            return true;
        } catch (Throwable e) {
            Log.w(TAG, "save failed for name=" + safe, e); // mobsf-ignore: android_logging
            return false;
        } // mobsf-ignore: android_logging
    }

    /**
     * v1.2.4 round-183: legacy single-shot save path retained behind the
     * AtomicFileStore.setTwoPhasePublishEnabled(false) rollback switch. It keeps
     * the pre-round-183 in-lock write (including the byte pre-check) byte-for-byte
     * in behavior so a regression can revert without a code change.
     */
    private boolean saveLegacy(File file, String safe, String pgn) throws Exception {
        // v1.2.4 round-158 (N82/N83): pre-check in BYTES so an over-cap payload is
        //   refused before an orphan sidecar can be removed for a save that never happens.
        if (utf8ByteLength(pgn) > MAX_PGN_WRITE_BYTES) {
            Log.w(TAG, "save refused: content exceeds per-file write cap (" + pgn.length() + CAP_REFUSAL_BYTES_SUFFIX + safe); // mobsf-ignore: android_logging
            return false;
        } // mobsf-ignore: android_logging
        synchronized (CACHE_LOCK) {
            if (!clearOrphanTagsIfPresent(safe)) {
                Log.w(TAG, "save refused: orphan tags for a reused name could not be removed: " + safe); // mobsf-ignore: android_logging
                return false;
            } // mobsf-ignore: android_logging
            AtomicFileStore.writeUtf8(file, pgn, MAX_PGN_WRITE_BYTES);
        }
        Log.i(TAG, "PGN cache saved: " + safe + " (" + pgn.length() + " chars)"); // mobsf-ignore: android_logging
        return true;
    }

    /** 读取 PGN 缓存内容。返回 null 表示不存在或读取失败 */
    public String get(String name) {
        if (name == null) return null;
        String safe = sanitizeName(name);
        if (safe == null) return null;
        // round-159 (N69): no cache directory — never fall back to a CWD-relative path.
        if (cacheDir == null) return null;
        try {
            File file = cacheFile(safe, ".pgn");
            if (file == null || !file.exists() || !file.isFile()) return null;
            try (FileInputStream fis = new FileInputStream(file);
                 InputStreamReader reader = new InputStreamReader(fis, "UTF-8");
                 StringWriter sw = new StringWriter()) {
                char[] buf = new char[8192];
                int n;
                while ((n = reader.read(buf)) > 0) {
                    // v1.2.3 round-79 (ROB-03): 读取上限（追加前检查）。
                    //   StringWriter 没有 size() 方法 —— 长度一律取
                    //   sw.getBuffer().length()（round-78 曾误用不存在的
                    //   sw.size()，属编译阻断级错误，CodeRabbit PR#60 已指出）。
                    if (sw.getBuffer().length() + n > MAX_PGN_READ_CHARS) {
                        Log.w(TAG, "get refused: content exceeds per-file read cap: " + safe); // mobsf-ignore: android_logging
                        return null;
                    } // mobsf-ignore: android_logging
                    sw.write(buf, 0, n);
                }
                return sw.toString();
            }
        } catch (Exception e) {
            Log.w(TAG, "get failed for name=" + safe, e); // mobsf-ignore: android_logging
            return null;
        } // mobsf-ignore: android_logging
    }


    /** v1.2.4 round-181 (P2): caller must hold CACHE_LOCK. */
    private boolean deleteLocked(String safe) {
        if (safe == null) return false;
        if (cacheDir == null) return false; // round-154 (N85): never delete on a relative path
        File file = cacheFile(safe, ".pgn");
        File tagsFile = cacheFile(safe, ".tags.json");
        if (file == null || tagsFile == null) return false;
        // v1.2.3 round-13 (P2): track any deletion so orphan tags cleanup
        //   is reported as success. Previously the method returned only
        //   pgnDeleted, so a successful tags-only cleanup (e.g. after a
        //   previous save() for the PGN failed mid-write, or the PGN was
        //   deleted out-of-band) returned false, misleading deleteBatch's
        //   count and hiding partial-success states.
        boolean anyDeleted = false;
        if (file.exists()) {
            boolean pgnDeleted = file.delete();
            if (!pgnDeleted) {
                Log.w(TAG, "delete: failed to delete PGN file " + safe); // mobsf-ignore: android_logging
            }
            anyDeleted = anyDeleted || pgnDeleted;
        }
        // 同时删除关联的标签文件
        if (tagsFile.exists()) {
            boolean tagsDeleted = tagsFile.delete();
            if (!tagsDeleted) {
                Log.w(TAG, "delete: failed to delete tags file " + safe); // mobsf-ignore: android_logging
            }
            anyDeleted = anyDeleted || tagsDeleted;
        }
        return anyDeleted;
    }

    /** 删除单个 PGN 缓存条目（同时删除关联的标签文件）。返回 true 表示至少一项删除成功 */
    public boolean delete(String name) {
        if (name == null) return false;
        String safe = sanitizeName(name);
        if (safe == null) return false;
        if (cacheDir == null) return false; // round-154 (N85): never delete on a relative path
        try {
            synchronized (CACHE_LOCK) {
                return deleteLocked(safe);
            }
        } catch (Throwable e) {
            Log.w(TAG, "delete failed for name=" + safe, e); // mobsf-ignore: android_logging
            return false;
        } // mobsf-ignore: android_logging
    }

    /** 批量删除 PGN 缓存。namesJson 为 JSON 字符串数组，返回成功删除的条目数 */
    public int deleteBatch(String namesJson) {
        if (namesJson == null) return 0;
        int deleted = 0;
        int total = 0;
        try {
            JSONArray arr = new JSONArray(namesJson);
            total = arr.length();
            // v1.2.4 round-181 (P2): take the cache monitor once for the whole batch.
            synchronized (CACHE_LOCK) {
                for (int i = 0; i < arr.length(); i++) {
                    String name = arr.optString(i, "");
                    if (name == null) continue;
                    String safe = sanitizeName(name);
                    if (safe == null) continue;
                    if (deleteLocked(safe)) deleted++;
                }
            }
            if (total > 0) {
                Log.i(TAG, "deleteBatch deleted " + deleted + "/" + total); // mobsf-ignore: android_logging
            }
        } catch (Throwable e) {
            Log.w(TAG, "deleteBatch failed", e);
        }
        return deleted;
    }

    /**
     * 原子重命名 PGN 缓存条目（同时重命名标签文件）。
     *
     * v1.2.3 round-79 (ROB-09): 返回语义修正 —— PGN 文件已改名但标签迁移/
     *   删除失败（"PGN renamed but tags lost/failed"的部分成功）现在返回
     *   false 而非 true：旧名 PGN 已不存在、新名条目缺标签，调用方必须
     *   刷新缓存列表（JS 侧 chess.src/ui.js 与 chess.html 的失败分支已同步
     *   刷新），否则列表保留旧名导致打开失败。完全成功（或条目本无标签）
     *   仍返回 true。
     *
     * v1.2.4 round-84 (R77 BUG-10/FUNC-04): 新增结构化变体
     *   {@link #renameWithStatus}，返回 "OK" / "PARTIAL"
     *   （RENAMED_WITHOUT_TAGS）/ "FAILED"；本方法保持严格布尔语义
     *   （PARTIAL 也返回 false），供旧调用方与严格断言使用。
     */
    public boolean rename(String oldName, String newName) {
        return STATUS_OK.equals(renameWithStatus(oldName, newName));
    }

    /**
     * v1.2.4 round-84 (R77 BUG-10/FUNC-04): rename with a STRUCTURED status —
     *   "OK"            完全成功（PGN + 标签均已迁移，或条目本无标签）；
     *   "PARTIAL"       PGN 已改名但标签丢失/迁移失败（RENAMED_WITHOUT_
     *                   TAGS：新名条目可用但无标签，旧名条目已不存在）；
     *   "FAILED"        未发生任何改名（名字非法/旧名不存在/新名冲突/
     *                   renameTo 失败/异常）。
     *   旧布尔返回把 PARTIAL 与 FAILED 折叠为同一个 false，JS 只能报
     *   “重命名失败”——而此时新名字其实已经在磁盘上。结构化状态让
     *   UI 能准确告知“已改名但标签丢失”并刷新列表。
     *
     * v1.2.4 round-112 (F-03): 两条 sidecar 不变量在改名「之前」落地 ——
     *   1) 源无标签 + 目标存在孤儿 <newSafe>.tags.json → 先删孤儿；
     *      删不掉则在改名发生前返回 FAILED（旧名原样保留，可重试）。
     *      否则孤儿标签会被永久绑定到新名字上（没有自动淘汰会清理孤儿，
     *      且此时同名 .pgn 已经存在）。
     *   2) 源有标签时，目标标签必须被源标签完整替换（孤儿先删，再迁移）。
     *   另：外层 catch 不再谎报 FAILED —— 若异常发生时改名已提交
     *      （newFile 存在且 oldFile 已消失），返回 PARTIAL。
     */
    public String renameWithStatus(String oldName, String newName) {
        if (oldName == null || newName == null) return STATUS_FAILED;
        String oldSafe = sanitizeName(oldName);
        String newSafe = sanitizeName(newName);
        if (oldSafe == null || newSafe == null) return STATUS_FAILED;
        if (cacheDir == null) return STATUS_FAILED; // round-154 (N85): no directory, no rename
        // v1.2.4 round-112 (F-03): declared OUTSIDE the try block so the
        //   catch block below can tell whether the rename already happened
        //   (the file is on disk under the NEW name) or not.
        File oldFile = cacheFile(oldSafe, ".pgn");
        File newFile = cacheFile(newSafe, ".pgn");
        if (oldFile == null || newFile == null) return STATUS_FAILED;
        try {
            synchronized (CACHE_LOCK) {
                if (!oldFile.exists()) return STATUS_FAILED;
                // round-167 (K67): a same-name no-op is only OK when the source entry exists.
                if (oldSafe.equals(newSafe)) return STATUS_OK; // 空操作
                if (newFile.exists()) return STATUS_FAILED; // 拒绝覆盖
                // v1.2.4 round-112 (F-03): the SHARED sidecar invariant — a
                //   <name>.tags.json must never outlive its <name>.pgn. The new
                //   name has no .pgn (checked above), so a <newSafe>.tags.json
                //   found here is an ORPHAN: left in place it would be bound to
                //   the renamed game and show the WRONG tag set (there is no automatic
                //   eviction to clear it — once the .pgn exists it is no longer an orphan).
                //   The orphan is removed BEFORE the rename commits; if it cannot
                //   be removed the rename is REFUSED while the old name is still
                //   intact — a refused rename is recoverable, a rename that binds
                //   the wrong tags is not. This is the SAME rule save() applies
                //   to a reused name (clearOrphanTagsIfPresent), so the two
                //   paths cannot drift apart again.
                if (!clearOrphanTagsIfPresent(newSafe)) {
                    Log.w(TAG, "rename refused: orphan tags for the target name could not be removed: " + newSafe); // mobsf-ignore: android_logging
                    return STATUS_FAILED;
                }
                if (!oldFile.renameTo(newFile)) {
                    Log.w(TAG, "rename: renameTo failed " + oldSafe + " -> " + newSafe);
                    return STATUS_FAILED;
                }
                // v1.2.4 round-115 (P2-38): make the rename itself durable. File.renameTo()
                //   only updates the directory entry; without a directory fsync a crash
                //   right after it can lose the entry (the old name reappears, the new one
                //   vanishes). AtomicFileStore already fsyncs the parent for its own
                //   tmp+rename writes — the cache rename path did not.
                AtomicFileStore.fsyncDirectoryBestEffort(getCacheDir());
                // 同时重命名标签文件（v1.2.4 round-85/SonarCloud S3776: 迁移逻辑
                //   抽取到 migrateTagsOnRename，返回标签是否丢失）
                File oldTags = cacheFile(oldSafe, ".tags.json");
                boolean tagsLost = false;
                if (oldTags == null) {
                    tagsLost = true;
                } else if (oldTags.exists()) {
                    File newTags = cacheFile(newSafe, ".tags.json");
                    if (newTags == null) {
                        tagsLost = true;
                    } else {
                        tagsLost = migrateTagsOnRename(oldTags, newTags, oldSafe);
                    }
                }
                if (tagsLost) {
                    Log.w(TAG, "PGN renamed but tags lost/failed: " + oldSafe + " -> " + newSafe); // mobsf-ignore: android_logging
                    return STATUS_PARTIAL;
                }
                Log.i(TAG, "PGN cache renamed: " + oldSafe + " -> " + newSafe);
                return STATUS_OK;
            }
        } catch (Throwable e) {
            Log.w(TAG, "rename failed: " + oldSafe + " -> " + newSafe, e);
            // v1.2.4 round-112 (F-03): the rename may ALREADY have committed
            //   before the exception (the tags migration is the only step
            //   after it that can throw). Reporting FAILED then would be a
            //   lie: the game IS on disk under the NEW name. PARTIAL is the
            //   honest status — renamed, tags uncertain — and it is the same
            //   status the tags-lost path reports.
            if (newFile.exists() && !oldFile.exists()) {
                return STATUS_PARTIAL;
            }
            return STATUS_FAILED;
        } // mobsf-ignore: android_logging
    }

    /**
     * v1.2.4 round-158 (N82/N83): UTF-8 encoded length without allocating the encoded
     *   bytes, matching the atomic writer's per-chunk UTF-8 encoding (a lone
     *   surrogate is replaced by '?', i.e. one byte).
     */
    private static long utf8ByteLength(String value) {
        long bytes = 0L;
        final int length = value.length();
        for (int i = 0; i < length; i++) {
            char c = value.charAt(i);
            if (c < 0x80) {
                bytes += 1;
            } else if (c < 0x800) {
                bytes += 2;
            } else if (Character.isHighSurrogate(c) && i + 1 < length
                    && Character.isLowSurrogate(value.charAt(i + 1))) {
                bytes += 4;
                i++;
            } else if (Character.isSurrogate(c)) {
                bytes += 1;
            } else {
                bytes += 3;
            }
        }
        return bytes;
    }

    /**
     * v1.2.4 round-112 (F-03): the SHARED sidecar invariant — a
     *   &lt;name&gt;.tags.json belongs to &lt;name&gt;.pgn and to nothing else.
     *   When the .pgn is absent but the .tags.json is still there, the
     *   tags file is an ORPHAN and must be removed before the name can be
     *   (re)used; if it cannot be removed the caller must REFUSE the
     *   operation instead of binding the orphan's tags to another game.
     *
     *   Both callers share this one implementation so the rule cannot drift
     *   apart again:
     *     - save(): a name whose .pgn was deleted out of band (or whose
     *       rename left the sidecar behind) is reused — the orphan tags are
     *       removed first, and the save is REFUSED if they cannot be.
     *     - renameWithStatus(): the TARGET name has no .pgn (the overwrite
     *       is refused earlier), so a &lt;newSafe&gt;.tags.json found there is
     *       an orphan as well — removed BEFORE the rename commits.
     *
     * @param safeName sanitized cache name (without extensions)
     * @return true when no orphan sidecar blocks the name (nothing to do,
     *         or the orphan was removed); false when the orphan could NOT
     *         be removed and the caller must refuse the operation.
     */
    private boolean clearOrphanTagsIfPresent(String safeName) {
        File tagsFile = cacheFile(safeName, ".tags.json");
        File pgnFile = cacheFile(safeName, ".pgn");
        if (tagsFile == null || pgnFile == null) return false;
        if (!tagsFile.exists()) return true;              // 没有标签文件 —— 无孤儿
        if (pgnFile.exists()) return true;                // 标签属于一个活着的条目 —— 不是孤儿
        return tagsFile.delete();
    }

    /**
     * v1.2.4 round-85 (SonarCloud S3776, PR #64): extracted from
     *   renameWithStatus — moves the entry's tags file to the new name.
     *   Returns true when the tags were LOST. The old-name tags file must
     *   never be left behind: an orphan would bind to a nonexistent PGN, or
     *   to the wrong entry when the old name is later reused — losing tags
     *   beats keeping WRONG tags.
     * v1.2.4 round-85 review-3 (CodeRabbit, Minor): the copy result and the
     *   old-file cleanup result are recorded SEPARATELY — a copy that
     *   succeeded while the old-file delete failed is a SUCCESSFUL migration
     *   (the new-name tags file is complete; the leftover old-name file is an
     *   orphan left on disk for explicit cleanup — there is no automatic eviction),
     *   NOT a lost-tags
     *   PARTIAL. PARTIAL is reported only when the new-name tags file is
     *   genuinely unavailable.
     */
    private boolean migrateTagsOnRename(File oldTags, File newTags, String oldSafe) {
        if (oldTags.renameTo(newTags)) {
            // v1.2.4 round-115 (P2-38): same rename durability for the sidecar.
            AtomicFileStore.fsyncDirectoryBestEffort(newTags.getParentFile());
            return false;
        }
        // v1.2.3 round-44 (E1): renameTo 失败 → 复制-删除回退；
        //   仍失败 → 删除原 tags 文件。孤儿防护同上。
        // v1.2.4 round-85 review-3 (CodeRabbit, Minor): copy 与 cleanup 分别
        //   记账 —— copy 成功而旧文件删除失败时，新名 tags 已完整可用，属
        //   正常迁移（返回 false），残留旧文件按孤儿处理；只有新名 tags
        //   确实不可用才返回 true（PARTIAL）。
        if (copyTags(oldTags, newTags)) {
            // v1.2.4 round-115 (P2-38): the copy is already durable (AtomicFileStore).
            // v1.2.4 round-119 (R119-18): fsync AFTER the delete attempt so the
            //   directory-entry change made by the deletion is covered too — the
            //   round-115 order only made the NEW name durable, so a power loss
            //   could resurrect the old tags file as an orphan.
            final boolean oldTagsDeleted = oldTags.delete();
            AtomicFileStore.fsyncDirectoryBestEffort(newTags.getParentFile());
            if (oldTagsDeleted) {
                Log.i(TAG, "rename: tags moved via copy-delete fallback " + oldSafe); // mobsf-ignore: android_logging
            } else {
                // v1.2.3 round-79 (ROB-09): 旧名 tags 残留成为孤儿；
                //   round-162 (D2) 起无自动淘汰，保留在磁盘等待显式清理/复用路径。
                Log.w(TAG, "rename: tags copied, old-file cleanup failed (orphan retained) " + oldSafe); // mobsf-ignore: android_logging
            }
            return false;
        }
        Log.w(TAG, "rename: tags copy-delete failed, deleting original tags " + oldSafe); // mobsf-ignore: android_logging
        if (!oldTags.delete()) {
            // v1.2.3 round-79 (ROB-09): 旧名 tags 残留成为孤儿；
            //   round-162 (D2) 起无自动淘汰，保留在磁盘等待显式清理/复用路径。
            Log.w(TAG, "rename: failed to delete original tags file (orphan retained) " + oldSafe); // mobsf-ignore: android_logging
        }
        // v1.2.3 round-79 (ROB-09) → v1.2.4 round-84 (BUG-10):
        //   PGN 已改名、标签丢失 —— 结构化 PARTIAL。
        return true;
    }

    /**
     * 设置 PGN 缓存条目的标签。tagsJson 为 JSON 字符串数组。
     *
     * v1.2.3 round-79 (ROB-03, CodeRabbit PR#60): 序列化结果的 UTF-8 字节数
     *   在写入前检查（与 getTags 的读取上限对称）。超限时保留旧文件并返回
     *   false —— 避免"确认保存成功后标签又被读取上限隐藏"的不一致。
     * v1.2.3 round-79 (SonarCloud S1141): 原嵌套 try（删除失败回退空数组写）
     *   提取为 {@link #clearTagsFile}。
     */
    public boolean setTags(String name, String tagsJson) {
        if (name == null) return false;
        String safe = sanitizeName(name);
        if (safe == null) return false;
        if (cacheDir == null) return false; // round-154 (N85): no directory, no sidecar path
        try {
            File tagsFile = cacheFile(safe, ".tags.json");
            if (tagsFile == null) return false;
            JSONArray arr;
            if (tagsJson == null || tagsJson.trim().isEmpty()) {
                arr = new JSONArray();
            } else {
                arr = new JSONArray(tagsJson);
            }
            if (arr.length() == 0) {
                // 无标签 - 删除文件（失败回退空数组写，见 clearTagsFile）；删除/回退
                //   仍与 rename/delete 在同一把锁下串行化。
                synchronized (CACHE_LOCK) {
                    return clearTagsFile(tagsFile, safe);
                }
            }
            String serialized = arr.toString();
            // v1.2.4 round-179 (B-09 / M-25) + round-183 (S2): compare the UTF-8 BYTE
            //   length the writer enforces via the shared utf8ByteLength() counter.
            //   This avoids allocating a second full byte[] for up to 1 MiB of tags;
            //   the streaming writer later performs the one real UTF-8 encode.
            long serializedBytes = utf8ByteLength(serialized);
            if (serializedBytes > MAX_TAGS_FILE_BYTES) {
                // 超限：保留旧文件并返回 false（getTags 之后仍能读到旧标签）
                Log.w(TAG, "setTags refused: serialized tags exceed per-file cap (" + serializedBytes + CAP_REFUSAL_BYTES_SUFFIX + safe); // mobsf-ignore: android_logging
                return false;
            } // mobsf-ignore: android_logging
            if (!AtomicFileStore.isTwoPhasePublishEnabled()) {
                synchronized (CACHE_LOCK) {
                    AtomicFileStore.writeUtf8(tagsFile, serialized, MAX_TAGS_FILE_BYTES);
                }
                return true;
            }
            // v1.2.4 round-183 (R2): encode/write/fsync the tag temp file outside
            //   CACHE_LOCK; only the atomic publish rename happens under the lock.
            AtomicFileStore.PreparedWrite prepared = null;
            try {
                prepared = AtomicFileStore.prepareUtf8(tagsFile, serialized, MAX_TAGS_FILE_BYTES);
                synchronized (CACHE_LOCK) {
                    prepared.commit();
                }
            } finally {
                if (prepared != null) prepared.abort();
            }
            return true;
        } catch (Throwable e) {
            Log.w(TAG, "setTags failed for name=" + safe, e); // mobsf-ignore: android_logging
            return false;
        } // mobsf-ignore: android_logging
    }

    /**
     * v1.2.3 round-79 (SonarCloud S1141): 清空标签文件 —— 删除失败（fd 占用/
     *   瞬态错误）时回退原子写入空数组 "[]"（getTags 解析后语义等价于无标签）；
     *   仍失败返回 false，让调用方知道清空未生效，而不是静默吞掉。
     *   （原为 setTags 内的嵌套 try 块，v1.2.3 round-44 (E3) 引入。）
     */
    private boolean clearTagsFile(File tagsFile, String safe) {
        if (!tagsFile.exists()) {
            return true;
        }
        if (tagsFile.delete()) {
            return true;
        }
        Log.w(TAG, "setTags: delete failed, falling back to empty-array write " + safe); // mobsf-ignore: android_logging
        try {
            AtomicFileStore.writeUtf8(tagsFile, "[]");
        } catch (Exception e2) {
            Log.w(TAG, "setTags: empty-array fallback failed " + safe, e2); // mobsf-ignore: android_logging
            return false;
        }
        return true;
    }

    /**
     * v1.2.3 round-44 (E1): 复制 src 到 dst（+fsync），dst 完整写入时返回 true。
     * v1.2.4 round-85 review-3 (CodeRabbit, Minor): 只报告复制结果——此前
     * 返回 src.delete()，复制成功但清理失败会被误报为“迁移失败”，
     * migrateTagsOnRename 随之错报 PARTIAL。旧文件的删除由调用方单独
     * 决定并分别记录；方法更名 copyAndDelete → copyTags 以反映新契约。
     * v1.2.3 round-46 (PR53 CR#25): 复制中途失败时删除可能已截断的 dst ——
     * 此前异常路径直接 return false，残留的半截 .tags.json 会让 JS 侧
     * JSON.parse 抛异常；源文件仍在，删除残次副本可安全重试。
     */
    private static boolean copyTags(File src, File dst) {
        try {
            // v1.2.4 round-94 (P1-26 / I4): this rename-fallback path was the
            //   LAST non-atomic write in the PGN cache layer. fsync alone does
            //   not prevent a truncated .tags.json when the process dies
            //   mid-copy; getTags()/listCaches() then parse a fragment and the
            //   entry's tags vanish. Read fully, then publish atomically.
            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
            try (FileInputStream fis = new FileInputStream(src)) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = fis.read(buf)) > 0) bos.write(buf, 0, n);
            }
            AtomicFileStore.writeUtf8(dst,
                    new String(bos.toByteArray(), java.nio.charset.StandardCharsets.UTF_8));
            return true;
        } catch (Exception e) {
            Log.w(TAG, "copyTags failed: " + src + " -> " + dst, e);
            try {
                if (dst.exists() && !dst.delete()) {
                    Log.w(TAG, "copyTags: could not remove truncated dst " + dst); // mobsf-ignore: android_logging
                }
            } catch (Throwable e2) {
                Log.w(TAG, "copyTags: dst cleanup failed", e2);
            }
            return false;
        }
    }

    /**
     * 获取 PGN 缓存条目的标签。返回 JSON 字符串数组（无标签时返回 "[]"）。
     *
     * v1.2.3 round-79 (ROB-03): 双级读取上限 —— 文件级（File.length() 快速
     *   拒绝）+ 读取循环级（追加前检查，防 file.length() 与实际读取内容的
     *   竞态差异）。超限返回 "[]"（调用方语义等价于无标签）。
     *   读取循环长度一律使用 sw.getBuffer().length() —— StringWriter 没有
     *   size() 方法（round-78 曾误用，编译阻断级）。
     */
    public String getTags(String name) {
        if (name == null) return "[]";
        String safe = sanitizeName(name);
        if (safe == null) return "[]";
        // round-159 (N69): no cache directory — never fall back to a CWD-relative path.
        if (cacheDir == null) return "[]";
        try {
            File tagsFile = cacheFile(safe, ".tags.json");
            if (tagsFile == null || !tagsFile.exists() || !tagsFile.isFile()) return "[]";
            if (tagsFile.length() > MAX_TAGS_FILE_BYTES) {
                Log.w(TAG, "getTags refused: file exceeds per-file read cap (" + tagsFile.length() + CAP_REFUSAL_BYTES_SUFFIX + safe); // mobsf-ignore: android_logging
                return "[]";
            } // mobsf-ignore: android_logging
            try (FileInputStream fis = new FileInputStream(tagsFile);
                 InputStreamReader reader = new InputStreamReader(fis, "UTF-8");
                 StringWriter sw = new StringWriter()) {
                char[] buf = new char[4096];
                int n;
                while ((n = reader.read(buf)) > 0) {
                    if (sw.getBuffer().length() + n > MAX_TAGS_READ_CHARS) {
                        Log.w(TAG, "getTags refused: content grew past read cap: " + safe); // mobsf-ignore: android_logging
                        return "[]";
                    } // mobsf-ignore: android_logging
                    sw.write(buf, 0, n);
                }
                return sw.toString();
            }
        } catch (Exception e) {
            Log.w(TAG, "getTags failed for name=" + safe, e); // mobsf-ignore: android_logging
            return "[]";
        } // mobsf-ignore: android_logging
    }
}
