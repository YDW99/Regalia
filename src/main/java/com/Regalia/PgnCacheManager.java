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
 *   - evictIfNeeded 的预算只统计受管文件（.pgn 与 .tags.json），孤儿
 *     .tags.json 成为第二优先淘汰候选，杂散文件受控忽略（不统计、不淘汰）。
 *   读取循环一律使用 sw.getBuffer().length() —— java.io.StringWriter 没有
 *   size() 方法（round-78 曾误用，属编译阻断级错误）。
 */
public class PgnCacheManager {
    private static final String TAG = "PgnCacheManager";

    static final String PGN_CACHE_DIR = "pgn_cache";

    // v1.2.3 round-44 (E9): LRU 淘汰上限。PGN 缓存此前无界增长（用户长期
    //   使用后 pgn_cache/ 可占数百 MB）。超过上限时按访问时间（SharedPreferences
    //   的 at_<name>，无记录者按 lastModified）升序
    //   删除最旧的 .pgn 及其关联 .tags.json，直到回到上限以内。
    private static final long MAX_CACHE_BYTES = 50L * 1024 * 1024; // 50MB

    // v1.2.3 round-79 (ROB-03): 单个 PGN 条目的写上限（UTF-8 字节，写前检查）。
    //   32MB = 预算上限的 64%；足以容纳预算内最大合法 PGN，同时阻止超大
    //   输入在"写完才淘汰"的窗口里绕过预算语义。
    private static final long MAX_PGN_WRITE_BYTES = 32L * 1024 * 1024; // 32MB

    // v1.2.3 round-79 (ROB-03): 单个 PGN 条目的读取字符上限（读取循环内、
    //   追加前检查）。64M chars 覆盖 50MB 预算内所有合法 PGN 的 UTF-8 解码。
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

    // v1.2.4 round-86 (P0-32): the eviction policy was documented as LRU but
    //   implemented as "oldest write first": the ordering used
    //   File.lastModified(), which only changes when the entry is SAVED, and
    //   get() did not refresh it. An entry the user opened every day but wrote
    //   a year ago was therefore evicted before one written last week.
    //   The access time is tracked SEPARATELY in SharedPreferences so that:
    //     - the UI list order (by lastModified, descending) is UNCHANGED,
    //     - the .tags.json mtime is NOT rewritten,
    //     - File.setLastModified() is NOT called (it would move the entry in
    //       the visible list and change the file's identity metadata).
    private static final String ACCESS_PREFS = "RegaliaPgnCacheAccess";
    private static final String ACCESS_KEY_PREFIX = "at_";
    // v1.2.4 round-154 (C13): the high-water read-modify-write below is shared by EVERY
    //   manager in the process (an Activity recreate keeps two alive), so the lock is static.
    private static final Object ACCESS_SEQ_LOCK = new Object();
    // round-160 (N32): an Activity recreate (or a deferred cleanup from an old WebView) keeps two
    //   managers alive on the SAME cache directory. With per-instance monitors one manager's
    //   eviction classification+delete interleaved with the other's save/setTags/rename/delete and
    //   deleted a just-saved sidecar. Every manager in the process shares this one monitor.
    private static final Object CACHE_LOCK = new Object();
    private final android.content.SharedPreferences accessPrefs;

    public PgnCacheManager(Context context) {
        this.context = context.getApplicationContext();
        File base = this.context.getFilesDir();
        if (base == null) {
            Log.e(TAG, "getFilesDir() returned null — PGN cache disabled"); // mobsf-ignore: android_logging
            this.cacheDir = null;
        } else {
            this.cacheDir = new File(base, PGN_CACHE_DIR);
        }
        this.accessPrefs = this.context.getSharedPreferences(ACCESS_PREFS, Context.MODE_PRIVATE);
        // v1.2.3 round-45 (PR53 R4, java:S1066): collapsed nested if.
        if (cacheDir != null && !cacheDir.exists() && !cacheDir.mkdirs()) {
            Log.w(TAG, "PgnCacheManager: mkdirs failed for " + cacheDir.getAbsolutePath()); // mobsf-ignore: android_logging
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
        // 限制长度，避免文件系统问题
        if (s.length() > 100) s = s.substring(0, 100);
        return s.isEmpty() ? null : s;
    }

    /** 列出所有 PGN 缓存条目（按修改时间倒序）；成功返回 JSON 数组字符串，目录或读取失败返回 null */
    public String listCaches() {
        try {
            File dir = getCacheDir();
            File[] files = dir.listFiles();
            if (files == null) return null;
            // 按修改时间倒序排序
            Arrays.sort(files, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
            JSONArray arr = new JSONArray();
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
                try {
                    org.json.JSONObject obj = new org.json.JSONObject();
                    obj.put("name", displayName);
                    obj.put("size", f.length());
                    obj.put("mtime", f.lastModified());
                    JSONArray tags = tagMap.get(displayName);
                    obj.put("tags", tags != null ? tags : new JSONArray());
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
     * v1.2.4 round-158 (N84): save() / setTags() share a monitor so the eviction pass
     *   (run at the end of save()) cannot observe a half-updated entry — the orphan-tags
     *   recheck before delete is only sound while no save/setTags can run in between.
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
            // v1.2.3 round-79 (ROB-03): 单文件写上限 —— 写前检查 UTF-8 字节数，
            //   超限拒绝写入（旧文件保持原样），避免超大输入直接绕过预算语义。
            // v1.2.4 round-158 (N82/N83): the cap is enforced in BYTES by the streaming
            //   writer, so the char count alone is not enough — a multi-byte PGN passed
            //   this check, the orphan tags were removed first and only then the write
            //   failed, losing the sidecar for a save that never happened.
            if (pgn.length() > MAX_PGN_WRITE_BYTES || utf8ByteLength(pgn) > MAX_PGN_WRITE_BYTES) {
                Log.w(TAG, "save refused: content exceeds per-file write cap (" + pgn.length() + CAP_REFUSAL_BYTES_SUFFIX + safe); // mobsf-ignore: android_logging
                return false;
            } // mobsf-ignore: android_logging
            File file = new File(getCacheDir(), safe + ".pgn");
            // v1.2.4 round-87 (T-18): reusing a name whose PGN is gone but
            //   whose .tags.json survived (an orphan — the PGN was deleted
            //   out of band, or a rename left it behind) would silently
            //   attach the ORPHANED tags to the newly saved game. The tags
            //   are removed first; if they cannot be removed the reuse is
            //   REFUSED, because a wrong tag set on a game is worse than a
            //   refused save. An OVERWRITE of an existing game keeps its
            //   tags — they belong to that game.
            // v1.2.4 round-112 (F-03): the orphan-sidecar rule now lives in
            //   ONE place — clearOrphanTagsIfPresent() — which
            //   renameWithStatus() uses as well, so the two paths can never
            //   drift apart again. Semantics unchanged: a name whose .pgn is
            //   absent but whose .tags.json survived gets the orphan tags
            //   removed FIRST, and the save is REFUSED when they cannot be
            //   removed (wrong tags on a game are worse than a refused save).
            synchronized (CACHE_LOCK) {
                if (!clearOrphanTagsIfPresent(safe)) {
                    Log.w(TAG, "save refused: orphan tags for a reused name could not be removed: " + safe); // mobsf-ignore: android_logging
                    return false;
                } // mobsf-ignore: android_logging
                AtomicFileStore.writeUtf8(file, pgn, MAX_PGN_WRITE_BYTES);
                // v1.2.4 round-89 (CodeRabbit PR#68 review 10:59, Minor): an
                //   OVERWRITE save is itself a fresh access. The round-86 LRU
                //   records touch time only in get(), so a file read long ago and
                //   just re-saved kept its OLD access time and could be evicted
                //   ahead of a genuinely stale entry. The just-saved exemption in
                //   evictIfNeeded() only protected it for ONE call.
                //   The file's own mtime is still NOT touched (that would reorder
                //   the visible list and change the entry's identity metadata).
                // v1.2.4 round-161 (N29): the access touch and the LRU eviction must share
                //   the write's CACHE_LOCK section. Between the two blocks another
                //   PgnCacheManager instance could evict the just-overwritten file by its
                //   OLD access order; this manager then stamped an access time for a file
                //   that no longer existed and still reported success — the exact
                //   "saved successfully, file gone" window round-160 N32 meant to close
                //   across instances. _touchAccess only takes the leaf ACCESS_SEQ_LOCK, so
                //   there is no reverse lock order.
                _touchAccess(safe);
                // v1.2.4 round-84 (R77 BUG-06/P1): pass the JUST-SAVED file into the
                //   LRU eviction so it can never be the file this save deletes.
                //   Previously a fresh entry could be evicted in the same call when
                //   the budget was already exhausted (or the entry itself exceeded
                //   it): the API reported success and the file the user JUST saved
                //   vanished from disk — the exact "successful save, missing file"
                //   R77 charged. The over-budget warning at the end of
                //   evictIfNeeded is the honest outcome for an oversized fresh
                //   entry (the old comment already promised this behavior; the
                //   LRU order only delivered it by luck).
                evictIfNeeded(file); // v1.2.3 round-44 (E9): 保存成功后做 LRU 淘汰
            }
            Log.i(TAG, "PGN cache saved: " + safe + " (" + pgn.length() + " chars)"); // mobsf-ignore: android_logging
            return true;
        } catch (Throwable e) {
            Log.w(TAG, "save failed for name=" + safe, e); // mobsf-ignore: android_logging
            return false;
        } // mobsf-ignore: android_logging
    }

    /** 读取 PGN 缓存内容。返回 null 表示不存在或读取失败 */
    public String get(String name) {
        if (name == null) return null;
        String safe = sanitizeName(name);
        if (safe == null) return null;
        // round-159 (N69): no cache directory — never fall back to a CWD-relative path.
        if (cacheDir == null) return null;
        try {
            File file = new File(getCacheDir(), safe + ".pgn");
            if (!file.exists() || !file.isFile()) return null;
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
                // v1.2.4 round-86 (P0-32): record the access time so the
                //   eviction order is a real LRU. The file's own mtime is
                //   deliberately NOT touched (that would reorder the visible
                //   list and change the entry's identity metadata).
                _touchAccess(safe);
                return sw.toString();
            }
        } catch (Exception e) {
            Log.w(TAG, "get failed for name=" + safe, e); // mobsf-ignore: android_logging
            return null;
        } // mobsf-ignore: android_logging
    }

    /**
     * v1.2.4 round-86 (P0-32): record / read / clear the independent access
     * time of a cache entry. Stored in SharedPreferences (not in the file's
     * mtime) so that the visible list order and the .tags.json timestamps are
     * left untouched.
     */
    private void _touchAccess(String safeName) {
        try {
            // v1.2.4 round-120 (R120-21): the wall clock can jump BACKWARDS (NTP
            //   correction, a manual change, a timezone/DST edit on some OEM
            //   builds). A read stamped with the rolled-back value then looked
            //   OLDER than entries touched before the jump, so the next eviction
            //   deleted the entry that had just been read. The stamp is therefore
            //   clamped to a monotonically increasing high-water mark: it stays
            //   in the epoch-millisecond domain (the eviction sort still falls
            //   back to File.lastModified() for never-touched entries) and can
            //   never be smaller than a stamp handed out earlier.
            // v1.2.4 round-121 (R121-08): the high-water key must NOT live in
            //   the ACCESS_KEY_PREFIX namespace — "__seq_high_water__" is a
            //   legal cache name, so touching any other entry would have
            //   rewritten that entry's access record through this key.
            final String seqKey = "regalia_pgn_access_seq_high_water";
            synchronized (ACCESS_SEQ_LOCK) {
                long prevMax = accessPrefs.getLong(seqKey, 0L);
                if (prevMax == 0L) {
                    // v1.2.4 round-126: the high-water key is missing — seed it from the existing
                    //   access records so a new stamp can never go below one already handed out.
                    try {
                        for (String k : accessPrefs.getAll().keySet()) {
                            if (k != null && k.startsWith(ACCESS_KEY_PREFIX)) {
                                prevMax = Math.max(prevMax, accessPrefs.getLong(k, 0L));
                            }
                        }
                    } catch (Exception ignored) { /* best-effort */ }
                }
                final long stamp = Math.max(System.currentTimeMillis(), prevMax + 1L);
                accessPrefs.edit()
                        .putLong(ACCESS_KEY_PREFIX + safeName, stamp)
                        .putLong(seqKey, stamp)
                        .apply();
            }
        } catch (Exception e) {
            Log.w(TAG, "could not record access time for " + safeName, e); // mobsf-ignore: android_logging
        }
    }

    /** Last access time of an entry (0 = never accessed since the feature existed). */
    private long _accessTime(File pgn) {
        if (accessPrefs == null || pgn == null) return 0L;
        try {
            String base = pgn.getName();
            if (base.endsWith(".pgn")) base = base.substring(0, base.length() - 4);
            return accessPrefs.getLong(ACCESS_KEY_PREFIX + base, 0L);
        } catch (Exception e) {
            return 0L;
        }
    }

    /**
     * v1.2.4 round-87 (T-17): move an entry's access time to its new name and
     * drop the old key. Without this a renamed entry lost its LRU position
     * (it fell back to its write time) and the old key lingered forever.
     */
    private void _migrateAccess(String oldSafe, String newSafe) {
        try {
            if (accessPrefs == null) return;
            long at = accessPrefs.getLong(ACCESS_KEY_PREFIX + oldSafe, 0L);
            android.content.SharedPreferences.Editor ed = accessPrefs.edit();
            if (at > 0L) ed.putLong(ACCESS_KEY_PREFIX + newSafe, at);
            // v1.2.4 round-154 (N87): the source was never accessed — the TARGET name can still
            //   carry a stale record (its old .pgn went away out of band), which would rank the
            //   renamed entry as recently used and evict untouched games first.
            else ed.remove(ACCESS_KEY_PREFIX + newSafe);
            ed.remove(ACCESS_KEY_PREFIX + oldSafe);
            ed.apply();
        } catch (Exception ignored) {
            // best-effort cleanup
        }
    }

    /** Forget the access time of an entry that no longer exists. */
    private void _clearAccess(String safeName) {
        try {
            if (accessPrefs != null) accessPrefs.edit().remove(ACCESS_KEY_PREFIX + safeName).apply();
        } catch (Exception ignored) {
            // best-effort cleanup
        }
    }

    /** 删除单个 PGN 缓存条目（同时删除关联的标签文件）。返回 true 表示至少一项删除成功 */
    public boolean delete(String name) {
        if (name == null) return false;
        String safe = sanitizeName(name);
        if (safe == null) return false;
        if (cacheDir == null) return false; // round-154 (N85): never delete on a relative path
        try {
            File file = new File(getCacheDir(), safe + ".pgn");
            // v1.2.3 round-13 (P2): track any deletion so orphan tags cleanup
            //   is reported as success. Previously the method returned only
            //   pgnDeleted, so a successful tags-only cleanup (e.g. after a
            //   previous save() for the PGN failed mid-write, or the PGN was
            //   deleted out-of-band) returned false, misleading deleteBatch's
            //   count and hiding partial-success states.
            boolean anyDeleted = false;
            synchronized (CACHE_LOCK) {
                if (file.exists()) {
                    boolean pgnDeleted = file.delete();
                    if (!pgnDeleted) {
                        Log.w(TAG, "delete: failed to delete PGN file " + safe); // mobsf-ignore: android_logging
                    }
                    anyDeleted = anyDeleted || pgnDeleted;
                }
                // 同时删除关联的标签文件
                File tagsFile = new File(getCacheDir(), safe + ".tags.json");
                if (tagsFile.exists()) {
                    boolean tagsDeleted = tagsFile.delete();
                    if (!tagsDeleted) {
                        Log.w(TAG, "delete: failed to delete tags file " + safe); // mobsf-ignore: android_logging
                    }
                    anyDeleted = anyDeleted || tagsDeleted;
                }
            }
            // v1.2.4 round-87 (T-16): the access-time record is dropped ONLY
            //   when the entry is really gone — the PGN was deleted, or it was
            //   already absent. It used to be cleared BEFORE the delete was
            //   attempted, so a FAILED delete lost the access time of a
            //   surviving entry: the LRU order then treated it as never
            //   accessed and evicted it first.
            // v1.2.4 round-100 (T-31, CodeRabbit 12-03): the round-87 comment
            //   described a guarantee the code did NOT provide. `anyDeleted` is
            //   also true when only the .tags.json sidecar was removed, so a
            //   FAILED PGN delete plus a SUCCESSFUL tags delete cleared the
            //   access record of a still-present game; eviction then fell back to
            //   lastModified(), which only advances on save, and a game still in
            //   use could be evicted ahead of genuinely stale entries.
            //   The condition now depends on the PGN file alone.
            synchronized (CACHE_LOCK) {
                if (!file.exists()) _clearAccess(safe);
            }
            return anyDeleted;
        } catch (Throwable e) {
            Log.w(TAG, "delete failed for name=" + safe, e); // mobsf-ignore: android_logging
            return false;
        } // mobsf-ignore: android_logging
    }

    /** 批量删除 PGN 缓存。namesJson 为 JSON 字符串数组，返回成功删除的条目数 */
    public int deleteBatch(String namesJson) {
        if (namesJson == null) return 0;
        int deleted = 0;
        try {
            JSONArray arr = new JSONArray(namesJson);
            for (int i = 0; i < arr.length(); i++) {
                String name = arr.optString(i, "");
                if (delete(name)) deleted++;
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
     *      否则孤儿标签会被永久绑定到新名字上（evictIfNeeded 只回收
     *      「同名 .pgn 不存在」的孤儿，此时 .pgn 已经存在）。
     *   2) 源有标签时，目标标签必须被源标签完整替换（孤儿先删，再迁移）。
     *   另：外层 catch 不再谎报 FAILED —— 若异常发生时改名已提交
     *      （newFile 存在且 oldFile 已消失），返回 PARTIAL。
     */
    public String renameWithStatus(String oldName, String newName) {
        if (oldName == null || newName == null) return STATUS_FAILED;
        String oldSafe = sanitizeName(oldName);
        String newSafe = sanitizeName(newName);
        if (oldSafe == null || newSafe == null) return STATUS_FAILED;
        if (oldSafe.equals(newSafe)) return STATUS_OK; // 空操作
        if (cacheDir == null) return STATUS_FAILED; // round-154 (N85): no directory, no rename
        // v1.2.4 round-112 (F-03): declared OUTSIDE the try block so the
        //   catch block below can tell whether the rename already happened
        //   (the file is on disk under the NEW name) or not.
        File oldFile = new File(getCacheDir(), oldSafe + ".pgn");
        File newFile = new File(getCacheDir(), newSafe + ".pgn");
        try {
            synchronized (CACHE_LOCK) {
                if (!oldFile.exists()) return STATUS_FAILED;
                if (newFile.exists()) return STATUS_FAILED; // 拒绝覆盖
                // v1.2.4 round-112 (F-03): the SHARED sidecar invariant — a
                //   <name>.tags.json must never outlive its <name>.pgn. The new
                //   name has no .pgn (checked above), so a <newSafe>.tags.json
                //   found here is an ORPHAN: left in place it would be bound to
                //   the renamed game and show the WRONG tag set (evictIfNeeded
                //   only reclaims an orphan while the .pgn is still missing).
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
                // v1.2.4 round-87 (T-17): the PGN file HAS been renamed, so the
                //   access-time record must follow it — including the PARTIAL
                //   outcome below (the tags were lost, the entry itself moved).
                _migrateAccess(oldSafe, newSafe);
                // 同时重命名标签文件（v1.2.4 round-85/SonarCloud S3776: 迁移逻辑
                //   抽取到 migrateTagsOnRename，返回标签是否丢失）
                File oldTags = new File(getCacheDir(), oldSafe + ".tags.json");
                boolean tagsLost = false;
                if (oldTags.exists()) {
                    File newTags = new File(getCacheDir(), newSafe + ".tags.json");
                    tagsLost = migrateTagsOnRename(oldTags, newTags, oldSafe);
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
        File tagsFile = new File(getCacheDir(), safeName + ".tags.json");
        if (!tagsFile.exists()) return true;              // 没有标签文件 —— 无孤儿
        File pgnFile = new File(getCacheDir(), safeName + ".pgn");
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
     *   orphan that evictIfNeeded eventually reclaims), NOT a lost-tags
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
                //   evictIfNeeded 的孤儿候选最终会回收。
                Log.w(TAG, "rename: tags copied, old-file cleanup failed (orphan retained) " + oldSafe); // mobsf-ignore: android_logging
            }
            return false;
        }
        Log.w(TAG, "rename: tags copy-delete failed, deleting original tags " + oldSafe); // mobsf-ignore: android_logging
        if (!oldTags.delete()) {
            // v1.2.3 round-79 (ROB-09): 旧名 tags 残留成为孤儿；
            //   evictIfNeeded 的孤儿候选最终会回收。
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
            File tagsFile = new File(getCacheDir(), safe + ".tags.json");
            JSONArray arr;
            if (tagsJson == null || tagsJson.trim().isEmpty()) {
                arr = new JSONArray();
            } else {
                arr = new JSONArray(tagsJson);
            }
            synchronized (CACHE_LOCK) {
                if (arr.length() == 0) {
                    // 无标签 - 删除文件（失败回退空数组写，见 clearTagsFile）
                    return clearTagsFile(tagsFile, safe);
                }
                String serialized = arr.toString();
                if (serialized.length() > MAX_TAGS_FILE_BYTES) {
                    // 超限：保留旧文件并返回 false（getTags 之后仍能读到旧标签）
                    Log.w(TAG, "setTags refused: serialized tags exceed per-file cap (" + serialized.length() + CAP_REFUSAL_BYTES_SUFFIX + safe); // mobsf-ignore: android_logging
                    return false;
                } // mobsf-ignore: android_logging
                AtomicFileStore.writeUtf8(tagsFile, serialized, MAX_TAGS_FILE_BYTES);
                return true;
            }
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
     * v1.2.3 round-44 (E9): LRU 淘汰 —— 缓存目录的受管文件（.pgn 与
     *   .tags.json）总大小超过 MAX_CACHE_BYTES 时，按访问时间（SharedPreferences
     *   的 at_<name>，无记录者按 lastModified）升序删除
     *   最旧的 .pgn（含关联 .tags.json），直到回到上限以内；若仍超限，
     *   继续淘汰最旧的孤儿 .tags.json（其 .pgn 已不存在的残留标签）。
     *   在 save() 成功后调用；best-effort，失败仅记录日志。
     *
     * v1.2.3 round-79 (ROB-03): 预算语义修正 —— 此前统计**全部**文件总量
     *   （含杂散文件）却只淘汰 .pgn，杂散文件（备份、半成品临时文件）会让
     *   总量永远降不回预算。现在：受管文件计入预算并参与淘汰（孤儿标签为
     *   第二优先候选）；杂散文件显式"受控忽略"（不计入预算、不被本方法
     *   删除——清理策略属用户决策，见 listCaches 的 E2 过滤注释）。淘汰排空
     *   后仍超限（单个受管文件超过预算自身）输出警告。
     *
     * v1.2.4 round-84 (R77 BUG-06/P1): LRU eviction with an EXEMPTION for the
     *   file that was just saved by the caller. A fresh entry has the newest
     *   lastModified, so plain LRU order only deletes it LAST — but when the
     *   budget is already exhausted (or the new entry alone exceeds it), the
     *   loop would still reach it within the same save() call: the API
     *   reported success and the file the user JUST saved vanished from disk.
     *   With the exemption, an oversized fresh entry survives over budget
     *   and the trailing warning tells the truth (the old comment already
     *   promised exactly this outcome — the code just never guaranteed it).
     *
     * v1.2.4 round-85 (SonarCloud S3776 + S1144, PR #64): the unused no-arg
     *   wrapper (it only forwarded to evictIfNeeded(null)) was removed, and
     *   the monolithic body was decomposed into collectManagedBudget() /
     *   evictOldestPgns() / evictOldestOrphanTags() — identical behavior and
     *   ordering, each helper under the cognitive-complexity ceiling.
     */
    private void evictIfNeeded(File justSaved) {
        try {
            File dir = getCacheDir();
            File[] files = dir.listFiles();
            if (files == null) return;
            java.util.List<File> pgns = new java.util.ArrayList<>();
            java.util.List<File> orphanTags = new java.util.ArrayList<>();
            long total = collectManagedBudget(files, dir, pgns, orphanTags);
            if (total <= MAX_CACHE_BYTES) return;
            // v1.2.3 round-81 (CodeRabbit PR#60 outside-diff Minor): sort via
            //   Collections.sort() — List.sort() is a java.util.List DEFAULT
            //   interface method added in API 24; on minSdk 23 devices the call
            //   raises NoSuchMethodError at runtime. The round-80 S9412 cleanup
            //   swapped Collections.sort for List.sort here, silently raising
            //   the floor above minSdk. Collections.sort works on every API
            //   level; the S9412 finding is accepted as a deliberate
            //   false positive for this project while minSdk is 23
            //   (bootclasspath default methods are never desugared).
            // v1.2.4 round-86 (P0-32): REAL LRU order. The previous sort used
            //   File.lastModified(), which only changes on SAVE, so an entry
            //   opened every day but written long ago was evicted before one
            //   written recently and never opened. The access time is tracked
            //   separately (see _accessTime) so that this ordering decision
            //   does NOT rewrite any file's mtime and does NOT change the
            //   visible list order (which stays by lastModified, descending).
            //   Entries never accessed since the feature existed fall back to
            //   their write time, so the previous behaviour is preserved for
            //   them.
            Collections.sort(pgns, (a, b) -> {
                long ta = _accessTime(a);
                long tb = _accessTime(b);
                // v1.2.4 round-124 (B8-12): the two groups live on different clocks. An
                //   access stamp is a monotonically clamped epoch value, a file mtime is
                //   whatever the filesystem says — after a clock rollback (or right after
                //   the upgrade, when no access record exists yet) a just-read entry could
                //   sort BEHIND an unread old one and be evicted first. Entries with no
                //   access record have not been saved or read since the feature existed, so
                //   they are the least recently used: they come first, ordered among
                //   themselves by mtime; entries with a record follow in access order.
                if (ta == 0L && tb == 0L) return Long.compare(a.lastModified(), b.lastModified());
                if (ta == 0L) return -1;
                if (tb == 0L) return 1;
                return Long.compare(ta, tb);
            });
            total = evictOldestPgns(dir, pgns, justSaved, total);
            if (total > MAX_CACHE_BYTES) {
                // v1.2.3 round-79 (ROB-03): 受管 PGN 已排空仍超限 —— 淘汰最旧
                //   的孤儿标签（其 .pgn 已不存在的残留）。
                // v1.2.3 round-81 (CodeRabbit PR#60 outside-diff Minor): same
                //   Collections.sort() reasoning as the pgns sort above —
                //   List.sort() needs API 24, minSdk is 23.
                Collections.sort(orphanTags, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
                total = evictOldestOrphanTags(orphanTags, total);
            }
            if (total > MAX_CACHE_BYTES) {
                // 单个受管文件超过预算自身（或删除全部失败）—— 无法靠淘汰回到
                //   上限，输出警告供用户察觉；新保存的巨型条目会保留在预算外。
                Log.w(TAG, "evictIfNeeded: still over budget after LRU drain (total=" + total + " bytes); a single managed entry exceeds the budget"); // mobsf-ignore: android_logging
            }
        } catch (Throwable e) {
            Log.w(TAG, "evictIfNeeded failed", e);
        }
    }

    /**
     * v1.2.4 round-85 (SonarCloud S3776, PR #64): budget/classification pass —
     *   sums MANAGED files (.pgn + .tags.json) into the budget, collects the
     *   LRU candidates (pgns) and the orphan tags (a .tags.json whose .pgn is
     *   gone). Stray files are deliberately "controlled-ignored" (ROB-03):
     *   not budgeted, never deleted by eviction — user files are the user's
     *   to clean (see listCaches's E2 filter note), and budgeting them would
     *   deadlock LRU above the cap forever.
     */
    private long collectManagedBudget(File[] files, File dir,
                                      java.util.List<File> pgns, java.util.List<File> orphanTags) {
        long total = 0;
        for (File f : files) {
            if (!f.isFile()) continue;
            String fn = f.getName();
            if (fn.endsWith(".pgn")) {
                // 受管：计入预算，作为第一优先淘汰候选
                total += f.length();
                pgns.add(f);
            } else if (fn.endsWith(".tags.json")) {
                // 受管：计入预算；是否孤儿稍后判定（其 .pgn 可能存在）
                total += f.length();
            }
            // 其余杂散文件：ROB-03 受控忽略 —— 不计入预算、不被本方法
            //   删除（避免删除用户自置文件，同时杜绝杂散体积使 LRU 永远
            //   超预算的死锁）。
        }
        if (total <= MAX_CACHE_BYTES) return total;
        // 收集孤儿标签（.tags.json 存在而同名 .pgn 不存在）——第二优先候选
        for (File f : files) {
            if (!f.isFile()) continue;
            String fn = f.getName();
            if (fn.endsWith(".tags.json")) {
                String base = fn.substring(0, fn.length() - ".tags.json".length());
                File pgn = new File(dir, base + ".pgn");
                if (!pgn.exists()) {
                    orphanTags.add(f);
                }
            }
        }
        return total;
    }

    /**
     * v1.2.4 round-85 (SonarCloud S3776, PR #64): LRU drain of managed .pgn
     *   entries (caller has already sorted pgns oldest-first). Deletes the
     *   .pgn and its companion .tags.json, budget first, until the total is
     *   back under the cap. The just-saved entry is exempt (BUG-06). Returns
     *   the updated total.
     */
    private long evictOldestPgns(File dir, java.util.List<File> pgns, File justSaved, long total) {
        for (File f : pgns) {
            if (total <= MAX_CACHE_BYTES) break;
            // v1.2.4 round-84 (R77 BUG-06): the just-saved entry is exempt —
            //   a save() must never delete the very file it just wrote.
            if (justSaved != null && f.getAbsolutePath().equals(justSaved.getAbsolutePath())) {
                Log.w(TAG, "evictIfNeeded: just-saved entry exempt from LRU eviction (kept over budget): " + f.getName()); // mobsf-ignore: android_logging
                continue;
            }
            // v1.2.4 round-85 review-2 (SonarCloud S3776): the per-entry
            //   delete+companion-tags accounting moved to evictOnePgn so this
            //   loop only walks the LRU list and guards budget/exemption —
            //   both methods stay under the cognitive-complexity cap.
            total = evictOnePgn(dir, f, total);
        }
        return total;
    }

    /**
     * v1.2.4 round-85 review-2 (SonarCloud S3776): evicts ONE managed .pgn
     *   entry plus its companion .tags.json (best-effort; a failed delete of
     *   the tags companion only skips its byte accounting). Returns the
     *   updated running total.
     */
    private long evictOnePgn(File dir, File f, long total) {
        String fn = f.getName();
        String base = fn.substring(0, fn.length() - 4);
        long len = f.length();
        File tags = new File(dir, base + ".tags.json");
        long tagsLen = tags.exists() ? tags.length() : 0;
        if (f.delete()) {
            total -= len;
            // v1.2.4 round-87 (T-19): the evicted entry is gone, so its
            //   access-time record must go with it — otherwise the
            //   SharedPreferences map keeps an entry for a name that no
            //   longer exists, and a later file with that name inherits a
            //   stale LRU position.
            _clearAccess(base);
        } else {
            Log.w(TAG, "evictIfNeeded: failed to delete " + fn); // mobsf-ignore: android_logging
            return total;
        } // mobsf-ignore: android_logging
        if (tags.exists()) {
            if (tags.delete()) {
                total -= tagsLen;
            } else {
                Log.w(TAG, "evictIfNeeded: failed to delete tags " + base); // mobsf-ignore: android_logging
            }
        } // mobsf-ignore: android_logging
        Log.i(TAG, "evictIfNeeded: evicted LRU cache entry " + base); // mobsf-ignore: android_logging
        return total;
    }

    /**
     * v1.2.4 round-85 (SonarCloud S3776, PR #64): second-priority drain —
     *   oldest-first orphan tags (caller has already sorted). Returns the
     *   updated total.
     */
    private long evictOldestOrphanTags(java.util.List<File> orphanTags, long total) {
        for (File tags : orphanTags) {
            if (total <= MAX_CACHE_BYTES) break;
            long tagsLen = tags.length();
            // v1.2.4 round-158 (N84): the scan snapshot can be stale — a concurrent save()
            //   may have created this entry's .pgn (and its own sidecar) since then; never
            //   delete a tags file that now belongs to a live entry. (save()/setTags() hold
            //   this instance's monitor, so no save can interleave with this check+delete.)
            String tagsName = tags.getName();
            if (tagsName.endsWith(".tags.json")) {
                String base = tagsName.substring(0, tagsName.length() - ".tags.json".length());
                if (new File(getCacheDir(), base + ".pgn").exists()) continue;
            }
            if (tags.delete()) {
                total -= tagsLen;
                Log.i(TAG, "evictIfNeeded: evicted orphan tags " + tags.getName()); // mobsf-ignore: android_logging
            } else {
                Log.w(TAG, "evictIfNeeded: failed to delete orphan tags " + tags.getName()); // mobsf-ignore: android_logging
            } // mobsf-ignore: android_logging
        }
        return total;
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
            File tagsFile = new File(getCacheDir(), safe + ".tags.json");
            if (!tagsFile.exists() || !tagsFile.isFile()) return "[]";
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
