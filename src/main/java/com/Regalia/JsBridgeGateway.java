package com.Regalia;

/*
 * Regalia - JS Bridge Gateway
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
 *         Provides sandbox-safe path validation and UCI command whitelisting
 *         for all JavaScript → Java bridge calls.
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

import java.io.File;
import java.util.Locale;
import java.io.IOException;
import java.util.HashSet;
import java.util.Set;

/**
 * JsBridgeGateway — JS 桥接网关 (v1.2.0 Phase 73)
 *
 * 职责:
 *   - 沙箱路径验证（防止目录穿越攻击）
 *   - UCI 命令白名单过滤（防止恶意命令注入）
 *   - 输入参数校验
 *   - 资源访问权限检查
 *
 * 安全设计:
 *   - 所有文件操作必须先通过 isPathInSandbox() 验证
 *   - 所有 sendToEngine() 调用必须通过 isUciCommandAllowed() 白名单检查
 *   - 路径规范化使用 getCanonicalFile() 防止符号链接绕过
 */
public class JsBridgeGateway {
    private static final String TAG = "JsBridgeGateway";

    private final Context context;

    /** UCI 命令白名单前缀（防止恶意命令注入） */
    // v1.2.4 round-84 (R77 ROB-09): whitelist narrowed — "quit", "compiler",
    //   "perft" and "bench" removed. None of them is ever issued by the JS
    //   layer (verified: zero send sites in chess.src for any of the four),
    //   and each one is a risk multiplier for a JS-reachable surface:
    //   "quit" kills the engine process from a script-injection payload
    //   (the whole crash-recovery machinery then runs on attacker schedule);
    //   "perft"/"bench" are unbounded full-tree searches that peg a CPU core
    //   for minutes ("bench" alone runs the standard benchmark ~1M nodes);
    //   "compiler" is a no-op info dump. Java-internal commands (stop/
    //   position/go/ucinewgame/isready/…) do NOT pass through this gateway —
    //   they are built in StockfishNative and reach sendUciCommand directly,
    //   so engine control flow is unaffected.
    private static final Set<String> UCI_COMMAND_WHITELIST = new HashSet<>();
    static {
        UCI_COMMAND_WHITELIST.add("uci");
        // v1.2.4 round-117 (PR#68 Minor): "isready" is deliberately NOT
        //   whitelisted for the JS bridge. sendToEngine() writes it without
        //   registering a FIFO request, so its readyok would be consumed by
        //   onEngineReadyOk() and prematurely confirm whatever barrier sits at the
        //   head of the queue. Internal barriers call sendUciCommand("isready")
        //   directly and are unaffected.
        // v1.2.4 round-91 (P1-5): setoption / position / go have NO JS
        //   caller (the only sendToEngine() call in the whole JS tree is
        //   'stop'), and Java-internal engine commands reach
        //   sendUciCommand directly without passing this gateway. Keeping
        //   them only widened a JS-reachable attack surface (unbounded
        //   'go infinite' search, engine-state rewrites).
        UCI_COMMAND_WHITELIST.add("ucinewgame");
        UCI_COMMAND_WHITELIST.add("stop");
        UCI_COMMAND_WHITELIST.add("ponderhit");
        // v1.2.4 round-84 (ROB-09): "quit" removed — see class comment above.
        UCI_COMMAND_WHITELIST.add("d");
        UCI_COMMAND_WHITELIST.add("flip");
        // v1.2.4 round-84 (ROB-09): "compiler" removed.
        UCI_COMMAND_WHITELIST.add("eval");
        // v1.2.4 round-84 (ROB-09): "perft" and "bench" removed.
        UCI_COMMAND_WHITELIST.add("stockfish");
    }

    public JsBridgeGateway(Context context) {
        this.context = context.getApplicationContext();
    }

    /**
     * v1.2.4 round-179 (A-01 / M-04): write-side sandbox gate.
     *
     * resolvePathInSandbox() admits EVERY subdirectory of filesDir and cacheDir —
     * including the cached engine binary (filesDir/libstockfish.so) and the
     * app's private storage roots. That is right for READS (the file browser
     * and the settings importer read those), but a JS-reachable write primitive
     * must not be able to overwrite executable payloads or arbitrary data
     * directories. Writes are restricted to the dedicated export directory
     * (FileIoHelper.getExportPath() = filesDir/export, the only JS write target)
     * and never to a *.so file — the round-169 canonical-path hand-off is kept
     * so an in-sandbox symlink cannot redirect the write.
     *
     * @param path 待写入的目标路径
     * @return 规范化的可写路径；不在白名单内或为 .so 时返回 null
     */
    public String resolveWritablePathInSandbox(String path) {
        String canonical = resolvePathInSandbox(path);
        if (canonical == null) return null;
        String lower = canonical.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".so")) return null;
        try {
            // v1.2.4 round-184 (F-12): getFilesDir() may be null — reject the write
            //   instead of throwing an NPE into the bridge thread.
            File baseFilesDir = context.getFilesDir();
            if (baseFilesDir == null) return null;
            File filesDir = baseFilesDir.getCanonicalFile();
            File exportDir = new File(filesDir, "export").getCanonicalFile();
            String exportPath = exportDir.getPath();
            if (canonical.equals(exportPath)
                    || canonical.startsWith(exportPath + File.separator)) {
                return canonical;
            }
        } catch (IOException e) {
            Log.w(TAG, "Writable-path canonicalization failed", e); // mobsf-ignore: android_logging
        } catch (SecurityException e) {
            Log.w(TAG, "Writable-path security check failed", e); // mobsf-ignore: android_logging
        }
        return null;
    }

    /**
     * 验证路径是否在应用沙箱内（filesDir 或 cacheDir）。
     * 使用 getCanonicalFile() 解析符号链接，防止目录穿越攻击。
     *
     * @param path 待验证的路径
     * @return true 表示路径安全（在沙箱内）
     */
    public boolean isPathInSandbox(String path) {
        return resolvePathInSandbox(path) != null;
    }

    /**
     * v1.2.4 round-169 (J63): the sandbox gate's canonical target.
     *
     * Returns the canonical path that PASSED the sandbox check, or null when the path is
     * rejected (outside filesDir/cacheDir, non-canonicalizable, or denied). Callers that
     * WRITE must use this returned target instead of their raw argument: an in-sandbox
     * symlink (current.txt -> settings.txt) passes the canonical check, and an atomic
     * rename on the raw path would then replace the LINK while the target kept its old
     * content, reporting success for a file that never changed.
     *
     * @param path 待验证的路径
     * @return 规范化的沙箱内路径；不在沙箱内或无法解析时返回 null
     */
    public String resolvePathInSandbox(String path) {
        if (path == null || path.isEmpty()) return null;
        try {
            // v1.2.4 round-184 (F-12): both roots are nullable; a null root simply
            //   cannot contain the target, and when both are null the path is rejected.
            File rawFilesDir = context.getFilesDir();
            File rawCacheDir = context.getCacheDir();
            if (rawFilesDir == null && rawCacheDir == null) return null;
            File target = new File(path).getCanonicalFile();
            String targetPath = target.getPath();
            String filesPath = rawFilesDir != null ? rawFilesDir.getCanonicalFile().getPath() : null;
            String cachePath = rawCacheDir != null ? rawCacheDir.getCanonicalFile().getPath() : null;
            // v1.2.1: 必须追加 File.separator 才允许 startsWith —— 否则
            //   /data/data/com.Regalia/files_evil/x 会通过 filesDir 检查
            //   （"files_evil".startsWith("files") == true），构成沙箱穿越。
            //   允许 equals(targetPath) 是因为 filesDir / cacheDir 自身合法。
            boolean underFiles = filesPath != null && (targetPath.equals(filesPath)
                    || targetPath.startsWith(filesPath + File.separator));
            boolean underCache = cachePath != null && (targetPath.equals(cachePath)
                    || targetPath.startsWith(cachePath + File.separator));
            return (underFiles || underCache) ? targetPath : null;
        } catch (IOException e) {
            Log.w(TAG, "Path canonicalization failed: " + path, e); // mobsf-ignore: android_logging
            return null;
        } catch (SecurityException e) {
            Log.w(TAG, "Security manager denied access: " + path, e); // mobsf-ignore: android_logging
            return null;
        }
    }

    /**
     * v1.2.3 round-54 (PR56 CR#12): browsing gate for READ-ONLY directory
     *   navigation (listFiles / getParentPath). getDefaultPaths() surfaces
     *   app-specific external files, Downloads and Documents as the JS file
     *   browser's roots — on API 29+ those roots live OUTSIDE the strict
     *   isPathInSandbox() dirs, so the browser previously opened to a
     *   guaranteed-"[]" listing (the round-49 review-4 P3-6 sandbox gate is
     *   correct for reads/writes but made the built-in browser useless on
     *   modern Android). Widening the shared sandbox was rejected (it would
     *   re-open arbitrary-path enumeration); instead this separate gate
     *   whitelists exactly the browsable roots, canonicalized per call.
     *   Read/write/delete operations must keep using isPathInSandbox() — the
     *   settings import flow routes through SafPickerHelper (SAF) for files
     *   outside the sandbox.
     */
    public boolean isPathBrowsable(String path) {
        if (isPathInSandbox(path)) return true;
        if (path == null || path.isEmpty()) return false;
        try {
            String targetPath = new File(path).getCanonicalFile().getPath();
            java.util.List<File> roots = new java.util.ArrayList<>();
            File extFiles = context.getExternalFilesDir(null);
            if (extFiles != null) roots.add(extFiles);
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
                File base = android.os.Environment.getExternalStorageDirectory();
                roots.add(new File(base, "Download"));
                roots.add(new File(base, "Documents"));
            } else {
                roots.add(android.os.Environment.getExternalStoragePublicDirectory(
                        android.os.Environment.DIRECTORY_DOWNLOADS));
                roots.add(android.os.Environment.getExternalStoragePublicDirectory(
                        android.os.Environment.DIRECTORY_DOCUMENTS));
            }
            for (File root : roots) {
                String rootPath = root.getCanonicalFile().getPath();
                if (targetPath.equals(rootPath)
                        || targetPath.startsWith(rootPath + File.separator)) {
                    return true;
                }
            }
            return false;
        } catch (IOException e) {
            Log.w(TAG, "Browsable-path canonicalization failed: " + path, e); // mobsf-ignore: android_logging
            return false;
        } catch (SecurityException e) {
            Log.w(TAG, "Security manager denied access: " + path, e); // mobsf-ignore: android_logging
            return false;
        }
    }

    /**
     * 验证 UCI 命令是否在白名单内。
     * 提取命令的第一个 token，检查是否在白名单中。
     *
     * @param command 待验证的 UCI 命令
     * @return true 表示命令允许
     */
    public boolean isUciCommandAllowed(String command) {
        if (command == null || command.trim().isEmpty()) return false;
        // v1.2.3 round-13 (P0): UCI commands are single-line by spec. Reject
        //   embedded CR/LF to prevent command injection — a whitelisted prefix
        //   must not smuggle extra lines (e.g. "setoption name X value 1\nquit"
        //   would otherwise kill the engine). sendSetOptionAndWait already
        //   strips newlines via stripNewlines(), but sendToEngine (which calls
        //   sendUciCommand directly) does not, so the whitelist is the only
        //   gate for that path.
        if (command.indexOf('\n') >= 0 || command.indexOf('\r') >= 0) {
            // v1.2.3 round-19 (gitar-bot / SonarCloud java:S5443): sanitize
            //   CR/LF BEFORE logging. trim() only strips leading/trailing
            //   whitespace, so an embedded '\n'/'\r' would still reach
            //   logcat and allow forged log lines. String.replace is literal
            //   (no regex), turning each CR/LF into a visible escape so the
            //   blocked payload stays on a single log line.
            Log.w(TAG, "Blocked UCI command with embedded newline: "
                    + command.trim().replace("\r", "\\r").replace("\n", "\\n")); // mobsf-ignore: android_logging
            return false;
        }
        String trimmed = command.trim();
        // 提取第一个 token（命令名）
        int spaceIdx = trimmed.indexOf(' ');
        String cmdName = spaceIdx > 0 ? trimmed.substring(0, spaceIdx) : trimmed;
        cmdName = cmdName.toLowerCase(Locale.ROOT);
        boolean allowed = UCI_COMMAND_WHITELIST.contains(cmdName);
        if (!allowed) {
            Log.w(TAG, "Blocked non-whitelisted UCI command: " + cmdName); // mobsf-ignore: android_logging
        } // mobsf-ignore: android_logging
        return allowed;
    }

    // v1.2.4 round-84 (R77 RED-02): isSafeFileName / isUrlSafe / isValidFen /
    //   isValidJson removed — verified zero call sites across the whole tree
    //   (Java and JS). They were public API surface that LOOKED like active
    //   validation (misleading reviewers into believing those bridges were
    //   guarded) while every real bridge method validates its own inputs at
    //   the point of use. Dead validators that suggest non-existent
    //   protection are worse than no validators at all.

    /** 获取沙箱根目录（filesDir）；v1.2.4 round-184（F-12）：null 时回退 cacheDir */
    public File getSandboxRoot() {
        File files = context.getFilesDir();
        return files != null ? files : context.getCacheDir();
    }

    /** 获取缓存目录；v1.2.4 round-184（F-12）：null 时回退 filesDir */
    public File getCacheRoot() {
        File cache = context.getCacheDir();
        return cache != null ? cache : context.getFilesDir();
    }
}
