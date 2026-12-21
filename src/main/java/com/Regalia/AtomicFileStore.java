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
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharsetEncoder;
import java.nio.charset.CoderResult;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;

/** Small API-23-compatible atomic writer for app-private text payloads. */
final class AtomicFileStore {
    private static final String TAG = "AtomicFileStore";

    private AtomicFileStore() {
    }

    // v1.2.4 round-183 (R2/P1): rollback switch for the two-phase publish path.
    //   true (default): PgnCacheManager prepares/writes/fsyncs the temp outside the
    //   static CACHE_LOCK and only renames under the lock. false: PgnCacheManager
    //   falls back to its pre-round-183 single-shot writeUtf8 inside the lock.
    //   Kept package-private so host-Java verifiers can exercise both paths without
    //   shipping a user-facing preference.
    private static volatile boolean sTwoPhasePublishEnabled = true;

    static boolean isTwoPhasePublishEnabled() {
        return sTwoPhasePublishEnabled;
    }

    static void setTwoPhasePublishEnabled(boolean enabled) {
        sTwoPhasePublishEnabled = enabled;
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
     * v1.2.4 round-183 (R2/P1): writeUtf8 remains the single-shot compatibility
     * path and is now implemented with prepareUtf8(...).commit(); callers that
     * need the expensive part outside a lock use prepareUtf8 directly.
     *
     * @throws IOException when the payload exceeds {@code maxBytes}; the temp
     *         file is removed and the target keeps its previous content.
     */
    static void writeUtf8(File target, String value, long maxBytes) throws IOException {
        PreparedWrite prepared = prepareUtf8(target, value, maxBytes);
        try {
            prepared.commit();
        } finally {
            prepared.abort();
        }
    }

    /**
     * v1.2.4 round-183 (R2): one prepared atomic replacement.
     *
     * prepareUtf8() validates the target/cap, streams + encodes the payload once,
     * fsyncs the temporary file and returns this handle. The caller may then do
     * lock-protected bookkeeping and call commit() (atomic rename + directory
     * fsync) while holding the cache lock, or abort()/finally to delete the temp
     * on every non-commit path. A crash before commit leaves only a
     * `.regalia-*.tmp` file for the startup sweep; the target keeps its old bytes.
     */
    static final class PreparedWrite {
        private final File tempFile;
        private final File targetFile;
        private final File parentDir;
        private boolean committed;
        private boolean aborted;

        PreparedWrite(File tempFile, File targetFile, File parentDir) {
            this.tempFile = tempFile;
            this.targetFile = targetFile;
            this.parentDir = parentDir;
        }

        /** Package-private accessor for host-Java contract tests. */
        File getTempFile() {
            return tempFile;
        }

        /** Publish the prepared bytes. Idempotent after a successful commit. */
        void commit() throws IOException {
            if (committed) return;
            if (aborted) {
                throw new IOException("Prepared write has already been aborted");
            }
            try {
                Os.rename(tempFile.getAbsolutePath(), targetFile.getAbsolutePath());
            } catch (ErrnoException e) {
                throw new IOException("Atomic file replacement failed", e);
            }
            committed = true;
            // v1.2.4 round-84 (R77 ROB-03/RED-01⑦): fsync the PARENT DIRECTORY
            //   after the rename so the rename itself is durable. The file's
            //   data was fsynced before the rename, but without a directory
            //   fsync a crash right after commit could still lose the directory
            //   entry — the temp name reappears and the target vanishes.
            fsyncDirectoryBestEffort(parentDir);
        }

        /** Remove an uncommitted temp file. Idempotent and safe after commit. */
        void abort() {
            if (committed || aborted) return;
            aborted = true;
            cleanupTemp(tempFile);
        }
    }

    /**
     * v1.2.4 round-183 (R2/P1): first phase of the two-phase atomic publish.
     * All validation, single-pass UTF-8 chunk encoding, temp-file write and
     * file-descriptor fsync happen here — outside PgnCacheManager.CACHE_LOCK.
     * The returned handle owns the temp file until commit() or abort().
     */
    static PreparedWrite prepareUtf8(File target, String value) throws IOException {
        return prepareUtf8(target, value, Long.MAX_VALUE);
    }

    static PreparedWrite prepareUtf8(File target, String value, long maxBytes) throws IOException {
        if (target == null || value == null) {
            throw new NullPointerException("target and value must be non-null");
        }
        // v1.2.4 round-185 (CodeQL js/path-injection): canonicalize once at the
        // boundary; every temp/target/fsync path derived below comes from this value.
        File canonicalTarget = target.getCanonicalFile();
        File parent = canonicalTarget.getParentFile();
        if (parent == null || !parent.isDirectory()) {
            throw new IOException("Target directory is unavailable");
        }
        // round-167 (K62): the in-loop cap check never runs for an empty payload, so a
        //   negative cap would slip through and still replace the target. Reject it up front;
        //   a cap of 0 still allows writing an empty value.
        if (maxBytes < 0) {
            throw new IOException("Negative write cap: " + maxBytes);
        }

        // v1.2.4 round-108 (R-12): java.io.File.createTempFile requires a prefix of at
        //   least 3 chars; the fixed ".regalia-" prefix keeps 1-char target names safe.
        File temp = File.createTempFile(".regalia-", ".tmp", parent);
        boolean prepared = false;
        try {
            writeTempPayload(temp, value, maxBytes);
            prepared = true;
            return new PreparedWrite(temp, canonicalTarget, parent);
        } finally {
            if (!prepared) {
                cleanupTemp(temp);
            }
        }
    }

    /**
     * v1.2.4 round-116 (P2-32) / round-183: the single UTF-8 encoding pass.
     *
     * Chunk size is 8,192 UTF-16 chars; a surrogate pair spanning the boundary
     * is kept together. Accumulated byte count enforces maxBytes before the
     * chunk is written. flush + fd sync happen before the temp file is handed
     * back to PreparedWrite.
     */
    private static void writeTempPayload(File temp, String value, long maxBytes) throws IOException {
        try (FileOutputStream stream = new FileOutputStream(temp)) {
            final int CHUNK_CHARS = 8192;
            long written = 0L;
            final int length = value.length();
            int offset = 0;
            // v1.2.4 round-185 (F-09): reuse one encoder, one read-only CharBuffer view
            // and one output buffer instead of allocating a substring + byte[] per chunk.
            // UTF-8 emits at most 3 bytes per UTF-16 code unit, so CHUNK_CHARS + 1
            // units (after a boundary surrogate pair extension) always fit.
            final CharsetEncoder encoder = StandardCharsets.UTF_8.newEncoder()
                    .onMalformedInput(CodingErrorAction.REPLACE)
                    .onUnmappableCharacter(CodingErrorAction.REPLACE)
                    .replaceWith(new byte[]{(byte) '?'});
            final CharBuffer input = CharBuffer.wrap(value);
            final ByteBuffer output = ByteBuffer.allocate((CHUNK_CHARS + 1) * 3);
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
                input.limit(end);
                input.position(offset);
                output.clear();
                encoder.reset();
                CoderResult result = encoder.encode(input, output, true);
                if (result.isOverflow()) {
                    throw new IOException("UTF-8 chunk exceeded encoder buffer");
                }
                if (result.isError()) {
                    result.throwException();
                }
                result = encoder.flush(output);
                if (result.isOverflow()) {
                    throw new IOException("UTF-8 flush exceeded encoder buffer");
                }
                if (result.isError()) {
                    result.throwException();
                }
                output.flip();
                int chunkBytes = output.remaining();
                written += chunkBytes;
                if (written > maxBytes) {
                    throw new IOException("Payload exceeds the write cap ("
                            + written + " > " + maxBytes + " bytes)");
                }
                stream.write(output.array(), output.arrayOffset() + output.position(), chunkBytes);
                offset = end;
            }
            stream.flush();
            stream.getFD().sync();
        }
    }

    private static void cleanupTemp(File temp) {
        if (temp == null) return;
        try {
            if (temp.exists()) {
                // v1.2.3 round-79 (SonarCloud S899): record a failed cleanup without
                //   masking the original write/rename failure.
                boolean deleted = temp.delete();
                if (!deleted) {
                    Log.w(TAG, "Failed to clean up temporary file: " + temp.getName()); // mobsf-ignore: android_logging
                } // mobsf-ignore: android_logging
            }
        } catch (SecurityException ignored) {
            // Preserve the original write/rename failure.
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
            File canonicalDir = dir.getCanonicalFile();
            if (!canonicalDir.isDirectory()) return;
            fd = Os.open(canonicalDir.getAbsolutePath(), android.system.OsConstants.O_RDONLY, 0);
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
                // v1.2.4 round-169 (J54): the pre-sweep writer's "<target>.<digits>.tmp" shape
                //   is NOT swept any more. A sibling file whose name matches the base proves
                //   nothing about who created the temp — files/export holding both "notes" and
                //   a committed "notes.123.tmp" satisfies the shape, and the old rule then
                //   deleted the user's file. Only ".regalia-*.tmp" (this writer's fixed prefix)
                //   is provably ours; anything else is kept.
                continue;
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
