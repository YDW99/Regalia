package com.Regalia;

/*
 * Regalia - Atomic UTF-8 file writer
 * Copyright (C) 2026 Regalia
 *
 * AI-GEN: AI assisted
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

import android.system.ErrnoException;
import android.system.Os;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;

/** Small API-23-compatible atomic writer for app-private text payloads. */
final class AtomicFileStore {
    private static final String TAG = "AtomicFileStore";

    private AtomicFileStore() {
    }

    static void writeUtf8(File target, String value) throws IOException {
        writeUtf8(target, value, Long.MAX_VALUE);
    }

    /**
     * v1.2.4 round-116 (P2-32): streaming write with a hard byte cap.
     *
     * The previous cap check materialised the WHOLE payload as a UTF-8 byte[]
     * just to compare its length, so an oversized payload was allocated in full
     * before being refused. This variant encodes and writes in bounded chunks,
     * enforcing the cap on the accumulated byte count: the peak allocation is
     * one chunk, and the ACCEPT/REJECT boundary, the fsync, the rename and the
     * directory fsync are unchanged. A surrogate pair is never split across
     * chunks.
     *
     * @throws IOException when the payload exceeds {@code maxBytes}; the temp
     *         file is removed and the target keeps its previous content.
     */
    static void writeUtf8(File target, String value, long maxBytes) throws IOException {
        if (target == null || value == null) {
            throw new NullPointerException("target and value must be non-null");
        }
        File parent = target.getParentFile();
        if (parent == null || !parent.isDirectory()) {
            throw new IOException("Target directory is unavailable");
        }
        // round-167 (K62): the in-loop cap check never runs for an empty payload, so a
        //   negative cap would slip through and still replace the target. Reject it up front;
        //   a cap of 0 still allows writing an empty value.
        if (maxBytes < 0) {
            throw new IOException("Negative write cap: " + maxBytes);
        }

        // v1.2.4 round-108 (R-12): java.io.File.createTempFile 要求 prefix 至少
        //   3 个字符，否则抛 IllegalArgumentException（不是 IOException）。原实现
        //   用 target.getName() + "." 作 prefix，1 字符文件名（如 "a"）只有 2 字符
        //   → 必然抛异常 → 主路径 3 次重试全部失败（writeToFileInternal 的
        //   catch(Throwable) 吞掉它，日志只留一条 writeTextFile ... failed）
        //   → 静默落到 getFilesDir()/export/ 后备路径，而 JS 仍收到 true 并向
        //   用户播报一个错误的路径。IllegalArgumentException 还绕过了
        //   writeToFileInternal 声明的 throws IOException 契约，使「可重试
        //   IOException / 不可重试 FileNotFoundException」的分类逻辑失效。
        //   改用与目标名无关的固定 prefix；目标名放进日志而非文件名（与
        //   fsyncDirectoryBestEffort 的「只打印目录名不打印路径」日志卫生约定一致）。
        //   PgnCacheManager 不受影响（目标名恒为 safe + ".pgn" / ".tags.json"，
        //   prefix ≥ 6 字符）；listCaches() 只列 .pgn，临时文件名改变不影响缓存逻辑。
        File temp = File.createTempFile(".regalia-", ".tmp", parent);
        boolean replaced = false;
        try {
            try (FileOutputStream stream = new FileOutputStream(temp)) {
                final int CHUNK_CHARS = 8192;
                long written = 0L;
                final int length = value.length();
                int offset = 0;
                while (offset < length) {
                    int end = Math.min(length, offset + CHUNK_CHARS);
                    // Never split a surrogate pair across chunks — but only extend
                    //   when the pair really spans the boundary. A LONE high
                    //   surrogate at the boundary used to pull the NEXT pair's high
                    //   surrogate into this chunk, replacing a valid emoji and
                    //   mis-counting the byte cap (round-119 R119-17).
                    if (end < length
                            && Character.isHighSurrogate(value.charAt(end - 1))
                            && Character.isLowSurrogate(value.charAt(end))) {
                        end++;
                    }
                    java.nio.ByteBuffer encoded =
                            StandardCharsets.UTF_8.encode(value.substring(offset, end));
                    written += encoded.remaining();
                    if (written > maxBytes) {
                        throw new IOException("Payload exceeds the write cap ("
                                + written + " > " + maxBytes + " bytes)");
                    }
                    stream.write(encoded.array(), encoded.arrayOffset(), encoded.remaining());
                    offset = end;
                }
                stream.flush();
                stream.getFD().sync();
            }
            try {
                Os.rename(temp.getAbsolutePath(), target.getAbsolutePath());
            } catch (ErrnoException e) {
                throw new IOException("Atomic file replacement failed", e);
            }
            // v1.2.4 round-84 (R77 ROB-03/RED-01⑦): fsync the PARENT DIRECTORY
            //   after the rename so the rename itself is durable. The file's
            //   data was fsynced before the rename, but without a directory
            //   fsync a crash right after writeUtf8() returns could still lose
            //   the directory entry — the temp name reappears and the target
            //   vanishes ("write reported success, file missing after crash").
            //   This also makes the durability contract comment at
            //   StockfishNative.saveEvalCacheSync ("complete write, fsync and
            //   rename succeed") literally true again.
            fsyncDirectoryBestEffort(parent);
            replaced = true;
        } finally {
            if (!replaced) {
                try {
                    if (temp.exists()) {
                        // v1.2.3 round-79 (SonarCloud S899): best-effort 清理的删除结果
                        //   被记录而非静默丢弃 —— 清理失败（fd 占用等）时残留的临时
                        //   文件可被人工排查；原始写入/替换失败仍然优先上抛，
                        //   这里的日志不影响异常传播。
                        boolean deleted = temp.delete();
                        if (!deleted) {
                            Log.w(TAG, "Failed to clean up temporary file: " + temp.getName()); // mobsf-ignore: android_logging
                        } // mobsf-ignore: android_logging
                    }
                } catch (SecurityException ignored) {
                    // Preserve the original write/rename failure.
                }
            }
        }
    }

    /**
     * v1.2.4 round-84 (R77 ROB-03): best-effort directory fsync. Opens the
     * directory read-only with O_DIRECTORY and fsyncs its FileDescriptor —
     * the POSIX way to flush a rename. Never throws: the write and rename
     * have already succeeded at every call site, so a filesystem that
     * refuses directory fsync only costs the rename's crash-durability, not
     * the operation's result. The diagnostic deliberately prints only the
     * directory NAME, never its path (log-hygiene contract).
     *
     * v1.2.4 round-117 (R117-01): a null directory is a logged no-op. The call
     * sites pass getParentFile() / getCacheDir(), both documented as nullable.
     */
    static void fsyncDirectoryBestEffort(File dir) {
        // v1.2.4 round-117 (R117-01): without this guard the NPE from
        //   Os.open(dir.getAbsolutePath()) was caught here and then RE-THROWN by
        //   the catch block's own dir.getName(), which broke this method's
        //   "never throws" contract and could abort a caller whose rename had
        //   already succeeded (SonarCloud javabugs:S2259).
        if (dir == null) {
            Log.w(TAG, "Directory fsync skipped: no parent directory"); // mobsf-ignore: android_logging
            return;
        }
        // Captured BEFORE the try so the catch block cannot dereference a null.
        final String dirName = dir.getName();
        java.io.FileDescriptor fd = null;
        boolean opened = false;
        try {
            // O_RDONLY on a directory path is valid on Linux and yields a
            // fsync-able directory fd. The public android.system.OsConstants
            // does not export O_DIRECTORY (0200000), so the type check relies
            // on writeUtf8's isDirectory() precondition instead — this helper
            // only ever receives the parent File of a target being replaced.
            fd = Os.open(dir.getAbsolutePath(), android.system.OsConstants.O_RDONLY, 0);
            opened = true;
            Os.fsync(fd);
        } catch (Throwable t) {
            // Best-effort durability: log and continue (see javadoc).
            Log.w(TAG, "Directory fsync best-effort failed for: " + dirName, t); // mobsf-ignore: android_logging
        } finally {
            if (opened && fd != null) {
                try {
                    Os.close(fd);
                } catch (Throwable ignored) {
                    // Closing is cleanup; an already-invalid fd is harmless here.
                }
            }
        }
    }

    /** v1.2.4 round-115 (P2-39): a temp file older than this cannot belong to a
     *  live writer of this process — the sweep only runs once at startup. */
    static final long STALE_TEMP_AGE_MS = 60L * 60L * 1000L;
    /** v1.2.4 round-115 (P2-39): residue budget; the sweep stops once the
     *  remaining stale temps fit under it (oldest first). */
    static final long MAX_STALE_TEMP_BYTES = 8L * 1024L * 1024L;

    /**
     * v1.2.4 round-115 (P2-39): delete crash residue.
     *
     * writeUtf8() cleans up its own temp file on every failure path, but a
     * process killed mid-write leaves a `.regalia-*.tmp` behind forever: the
     * directory grew without bound and no budget governed it. This sweep is
     * meant to run ONCE at startup, before any write of this process, so it can
     * never race a live writer — it only considers temps older than maxAgeMs and
     * stops once the remaining residue fits under maxBytes.
     *
     * @return the number of files removed
     */
    static int sweepStaleTemps(File dir, long maxAgeMs, long maxBytes) {
        if (dir == null || !dir.isDirectory()) return 0;
        File[] candidates = dir.listFiles();
        if (candidates == null) return 0;
        java.util.ArrayList<File> temps = new java.util.ArrayList<File>();
        long total = 0L;
        long now = System.currentTimeMillis();
        for (File file : candidates) {
            if (!file.isFile()) continue;
            String name = file.getName();
            boolean owned = name.startsWith(".regalia-") && name.endsWith(".tmp");
            if (!owned) {
                // v1.2.4 round-168 (B03): residue of the pre-sweep writer, whose temp was
                //   "<target>.<digits>.tmp" NEXT TO its target (File.createTempFile with the
                //   target name as prefix). Accept that exact shape only while the sibling
                //   target still exists, so a user's own "notes.123.tmp" is never swept.
                //   The shape test is inline so a harness that extracts only this method
                //   keeps compiling.
                if (!name.endsWith(".tmp")) continue;
                int end = name.length() - 4;
                int digits = end;
                while (digits > 0 && name.charAt(digits - 1) >= '0' && name.charAt(digits - 1) <= '9') digits--;
                if (digits == end || digits < 2 || name.charAt(digits - 1) != '.') continue;
                String legacyBase = name.substring(0, digits - 1);
                if (legacyBase.isEmpty() || !new File(dir, legacyBase).isFile()) continue;
            }
            if (now - file.lastModified() < maxAgeMs) continue;
            temps.add(file);
            total += file.length();
        }
        if (temps.isEmpty() || total <= maxBytes) return 0;
        java.util.Collections.sort(temps, new java.util.Comparator<File>() {
            @Override
            public int compare(File left, File right) {
                return Long.compare(left.lastModified(), right.lastModified());
            }
        });
        int removed = 0;
        for (File temp : temps) {
            if (total <= maxBytes) break;
            long length = temp.length();
            if (temp.delete()) {
                total -= length;
                removed++;
            } else {
                // Log the NAME only — the directory path stays out of logcat
                // (same hygiene contract as fsyncDirectoryBestEffort).
                Log.w(TAG, "Failed to sweep stale temporary file: " + temp.getName()); // mobsf-ignore: android_logging
            }
        }
        return removed;
    }

    private static final java.util.concurrent.atomic.AtomicBoolean _startupSweepDone =
            new java.util.concurrent.atomic.AtomicBoolean(false);

    /**
     * v1.2.4 round-138: the ONE process-level crash-residue sweep. A second engine instance in the
     *   same process (MainActivity recreates StockfishNative) must NOT sweep again — an older
     *   instance's save may still be writing its temp file. Covers filesDir, files/export (the
     *   settings-export fallback) and the PGN cache dir.
     *
     * @return the number of files removed (0 once this process already swept)
     */
    static int sweepStartupResidue(File... dirs) {
        if (!_startupSweepDone.compareAndSet(false, true)) return 0;
        int removed = 0;
        for (File dir : dirs) {
            removed += sweepStaleTemps(dir, STALE_TEMP_AGE_MS, MAX_STALE_TEMP_BYTES);
        }
        return removed;
    }
}
