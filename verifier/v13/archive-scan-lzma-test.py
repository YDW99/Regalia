#!/usr/bin/env python3
# Copyright (C) 2026 Regalia
#
# AI-GEN: AI assisted
# This code was AI-assisted and has been reviewed for AGPL v3 compliance.
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU Affero General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
# GNU Affero General Public License for more details.
#
# You should have received a copy of the GNU Affero General Public License
# along with this program. If not, see <https://www.gnu.org/licenses/>.

"""v1.2.4 round-87 (T-37) — the archive scanner's termination check must depend
on the compression method.

RAW LZMA1 (ZIP method 14) has an OPTIONAL end-of-stream marker: a legal member
whose compressed data ends exactly at the stream boundary leaves the decoder's
`eof` flag False. The scanner rejected those members -- a false positive on a
perfectly valid archive.

The guardrail:
  * a normal DEFLATE member passes;
  * a legal LZMA member WITH the end-of-stream marker passes;
  * a legal LZMA member WITHOUT the end-of-stream marker passes (the fix);
  * a TRUNCATED DEFLATE member is rejected;
  * a TRUNCATED LZMA member (declared size larger than the decoded output) is
    rejected -- the size check, not the marker, is what catches truncation.
"""
from __future__ import annotations

import bz2
import io
import lzma
import struct
import sys
import zlib
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from archive_scan import ArchiveLimits, scan_archive  # noqa: E402

passed = 0
total = 0


def check(ok: bool, label: str) -> None:
    global passed, total
    total += 1
    if ok:
        passed += 1
        print("PASS " + label)
    else:
        print("FAIL " + label)


# --------------------------------------------------------------------------
# A minimal ZIP writer — the scanner must see the EXACT compressed bytes we
# want to test, including an LZMA1 stream whose end-of-stream marker was
# deliberately left out.
# --------------------------------------------------------------------------
def build_zip(name: str, method: int, payload: bytes, uncompressed_size: int,
              crc: int, declared_size: int | None = None) -> bytes:
    raw = name.encode("utf-8")
    local = struct.pack(
        "<IHHHHHIIIHH",
        0x04034B50, 20, 0, method, 0, 0,
        crc, len(payload), declared_size if declared_size is not None else uncompressed_size,
        len(raw), 0,
    )
    out = io.BytesIO()
    out.write(local)
    out.write(raw)
    out.write(payload)
    central_offset = out.tell()
    central = struct.pack(
        "<IHHHHHHIIIHHHHHII",
        0x02014B50, 20, 20, 0, method, 0, 0,
        crc, len(payload), declared_size if declared_size is not None else uncompressed_size,
        len(raw), 0, 0, 0, 0, 0, 0,   # local header offset = 0
    )
    out.write(central)
    out.write(raw)
    out.write(struct.pack("<IHHHHIIH", 0x06054B50, 0, 0, 1, 1, len(central) + len(raw),
                          central_offset, 0))
    return out.getvalue()


def scan(data: bytes) -> str:
    """Run the scanner; return '' when it accepted the archive, else the reason."""
    seen = []

    def consume(chunks, label, member_name=None):
        for chunk in chunks:
            seen.append(len(chunk))

    try:
        scan_archive(io.BytesIO(data), consume, "probe", limits=ArchiveLimits())
    except AssertionError as exc:
        return str(exc)
    except Exception as exc:  # pragma: no cover - unexpected failure type
        return f"{type(exc).__name__}: {exc}"
    return ""


# --------------------------------------------------------------------------
# DEFLATE
# --------------------------------------------------------------------------
plain = b"Regalia round-87 archive_scan probe payload. " * 40
crc = zlib.crc32(plain) & 0xFFFFFFFF
co = zlib.compressobj(9, zlib.DEFLATED, -15)
deflated = co.compress(plain) + co.flush()
check(scan(build_zip("plain.txt", zipfile.ZIP_DEFLATED, deflated, len(plain), crc)) == "",
      "a normal DEFLATE member is accepted")

# A DEFLATE member whose compressed bytes were cut short.
check(scan(build_zip("cut.txt", zipfile.ZIP_DEFLATED, deflated[:-3], len(plain), crc)) != "",
      "a TRUNCATED DEFLATE member is rejected")

# --------------------------------------------------------------------------
# LZMA (ZIP method 14) — raw LZMA1 with a 4-byte property header
# --------------------------------------------------------------------------
filters = {"id": lzma.FILTER_LZMA1, "preset": 6}
props = lzma._encode_filter_properties(filters)
compressor = lzma.LZMACompressor(format=lzma.FORMAT_RAW, filters=[filters])
raw = compressor.compress(plain) + compressor.flush()


def lzma_member_payload(stream: bytes) -> bytes:
    return struct.pack("<HH", 9, len(props)) + props + stream


check(scan(build_zip("lzm.eos", zipfile.ZIP_LZMA, lzma_member_payload(raw), len(plain), crc)) == "",
      "a legal LZMA member WITH the end-of-stream marker is accepted")

# The shortest prefix that already carries the whole payload — the bytes after
# it are the end-of-stream marker and the range coder flush. A member built
# from that prefix is a legal raw LZMA1 stream whose eof stays False.
prefix_len = None
for length in range(1, len(raw) + 1):
    decoder = lzma.LZMADecompressor(
        format=lzma.FORMAT_RAW,
        filters=[lzma._decode_filter_properties(lzma.FILTER_LZMA1, props)],
    )
    try:
        out = decoder.decompress(raw[:length])
    except lzma.LZMAError:
        continue
    if len(out) == len(plain):
        prefix_len = length
        break
check(prefix_len is not None, "a no-EOS LZMA1 prefix could be constructed")
if prefix_len is not None:
    no_eos = lzma_member_payload(raw[:prefix_len])
    reason = scan(build_zip("lzm.noeos", zipfile.ZIP_LZMA, no_eos, len(plain), crc))
    check(reason == "",
          "a legal LZMA member WITHOUT the end-of-stream marker is accepted" +
          ("" if reason == "" else f" (rejected: {reason})"))

    # The SAME stream with a declared size larger than the decoded output:
    # truncation must still be red.
    reason = scan(build_zip("lzm.cut", zipfile.ZIP_LZMA, no_eos, len(plain), crc, declared_size=len(plain) + 10))
    check(reason != "", "a TRUNCATED LZMA member is rejected")

# BZIP2 stays covered by the method-specific check too.
bz = bz2.compress(plain)
check(scan(build_zip("plain.bz2", zipfile.ZIP_BZIP2, bz, len(plain), crc)) == "",
      "a normal BZIP2 member is accepted")

print(f"archive-scan-lzma passed={passed} total={total}")
# round-89 (CodeRabbit 03:30, Minor): a failing check must produce a NON-ZERO
#   exit status. `sys.exit_code = 1` only set an ordinary module attribute,
#   so CI reported a red test as green.
if passed != total:
    raise SystemExit(1)
