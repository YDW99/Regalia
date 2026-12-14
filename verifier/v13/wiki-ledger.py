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

"""Check the license records that describe the CURRENT tree.

Scope note — this deliberately differs from the wiki plan's section 8.2, which
asked to compare the file counts declared in src/main/README.license against a
glob of the real files. That comparison cannot be satisfied in this repository,
and the reason is structural rather than a pending fix:

  * src/main/README.license is an APPEND-ONLY HISTORICAL ledger. Its
    "java/*.java (16 files ...)" and "(15 files ...)" lines are round-77 and
    round-71 records, not current claims, and v13 pins both strings on purpose
    ("Round-71 historical license counts retained"). Comparing them with today's
    twenty files would be permanently red, and "fixing" them would mean
    rewriting history and breaking a deliberate pin.
  * the per-file ledgers name files that were deleted years ago, for the same
    reason — each entry records what existed when it was written.

So this gate checks the two things that ARE current-state claims:

  1. the license records of the wiki directories enumerate exactly the files and
     subdirectories that exist right now — a new page without a record entry, or
     a record entry for a deleted page, fails;
  2. the "current value" pointer at the top of src/main/README.license matches
     the real chess.html digest, size and line count.
"""
from __future__ import annotations

import hashlib
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LEDGER_DIRS = (ROOT / "docs", ROOT / "docs/wiki")
ENTRY = re.compile(r"^\s*-\s+(\S+)")
CHESS_POINTER = re.compile(r"`chess\.html`\s+SHA-256\s+`([0-9a-f]{64})`")
CHESS_SIZE = re.compile(r"/\s*(\d+)\s+B\s+/\s*(\d+)\s+LF")
BUNDLE = ROOT / "src/main/assets/chess.html"
ROOT_LEDGER = ROOT / "src/main/README.license"


def present(directory: Path) -> set[str]:
    entries = set()
    for item in directory.iterdir():
        if item.name == "README.license" or item.name.startswith("."):
            continue
        entries.add(item.name + "/" if item.is_dir() else item.name)
    return entries


def declared(record: Path) -> set[str]:
    entries = set()
    for line in record.read_text(encoding="utf-8").splitlines():
        match = ENTRY.match(line)
        if match:
            entries.add(match.group(1))
    return entries


def chess_record(head: str) -> tuple[str, str]:
    """The chess.html digest and ONLY the record that carries it.

    The size / LF counts sit on the line AFTER the pointer, so the record is the
    pointer line plus the next one. Searching the whole head instead lets another
    resource's counts stand in for a missing chess.html one.
    """
    pointer = CHESS_POINTER.search(head)
    if not pointer:
        return "", ""
    return pointer.group(1), "\n".join(head[pointer.start():].splitlines()[:2])


def main() -> int:
    problems: list[str] = []
    for directory in LEDGER_DIRS:
        record = directory / "README.license"
        if not record.is_file():
            problems.append(f"{record.relative_to(ROOT)}: license record is missing")
            continue
        have, want = present(directory), declared(record)
        rel = directory.relative_to(ROOT).as_posix()
        for name in sorted(want - have):
            problems.append(f"{rel}/README.license lists {name!r} which does not exist")
        for name in sorted(have - want):
            problems.append(f"{rel}/README.license does not list existing {name!r}")

    data = BUNDLE.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    size = len(data)
    lines = data.count(b"\n")

    # The root ledger carries the bundle's own record: another ledger's correct
    # pointer must never stand in for a missing one here.
    root_head = ("\n".join(ROOT_LEDGER.read_text(encoding="utf-8").splitlines()[:6])
                 if ROOT_LEDGER.is_file() else "")
    if not chess_record(root_head)[0]:
        problems.append("src/main/README.license: no chess.html SHA-256 pointer")
    checked = 0
    for ledger_path in ROOT.rglob("README.license"):
        # v1.2.4 round-156 (N50): a stale copy under a generated build/ tree is not a
        #   source ledger; its old digest would fail even when the source is current.
        if "build" in ledger_path.relative_to(ROOT).parts:
            continue
        head = "\n".join(ledger_path.read_text(encoding="utf-8").splitlines()[:6])
        if "chess.html" not in head:
            continue
        checked += 1
        rel = ledger_path.relative_to(ROOT).as_posix()
        pointer_digest, record = chess_record(head)
        if not pointer_digest:
            problems.append(f"{rel}: no chess.html SHA-256 pointer")
        elif pointer_digest != digest:
            problems.append(
                f"{rel}: pointer {pointer_digest} != real {digest}"
            )
        size_match = CHESS_SIZE.search(record)
        if not size_match:
            problems.append(f"{rel}: no chess.html size / LF pointer")
        else:
            if int(size_match.group(1)) != size:
                problems.append(
                    f"{rel}: pointer {size_match.group(1)} B != real {size} B"
                )
            if int(size_match.group(2)) != lines:
                problems.append(
                    f"{rel}: pointer {size_match.group(2)} LF != real {lines} LF"
                )
    if checked == 0:
        problems.append("no README.license file contains a chess.html pointer")

    print(f"ledger_dirs={len(LEDGER_DIRS)} bundle={size}B/{lines}LF")
    if problems:
        for problem in problems:
            print("FAIL: " + problem)
        return 1
    print("WIKI-LEDGER OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
