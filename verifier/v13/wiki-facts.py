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

"""Recompute every volatile number the wiki states and diff it against its marker.

Marker syntax inside docs/wiki/*.md:

    <!-- fact:java-files -->20<!-- /fact -->

The marker is an HTML comment, so the page still reads as plain prose while the
number stays machine-checkable. Each KEY is recomputed from the repository and
compared with the marked VALUE; any mismatch fails this gate.

Why markers instead of a hand-maintained table: a table has to be edited every
time a page moves a number, and the day that is forgotten the gate silently stops
covering it. A marker travels with the number itself.

Deliberately NOT gated: the commit SHA and the "最后核对" date in each page's
three-line header. Those record when a human last reviewed the page; gating them
would turn every push red without making any number more honest. The volatile
numbers are what must not drift.

bridge-methods counts ANNOTATED METHOD DECLARATIONS, not textual occurrences of
the annotation. A bare `grep -o` also matches the annotation name inside
comments, which is why the two numbers differ by more than twenty.
"""
from __future__ import annotations

import hashlib
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WIKI = ROOT / "docs/wiki"
JAVA_DIR = ROOT / "src/main/java/com/Regalia"
JS_DIR = ROOT / "src/main/assets/chess.src"
WORKFLOW_DIR = ROOT / ".github/workflows"
BUNDLE = ROOT / "src/main/assets/chess.html"

MARKER = re.compile(
    r"<!--\s*fact:([a-z0-9][a-z0-9-]*)\s*-->(.*?)<!--\s*/fact\s*-->",
    re.S,
)
ANNOTATION = re.compile(r"@(?:android\.webkit\.)?JavascriptInterface")
DECLARATION = re.compile(
    r"@\s*(?:android\.webkit\.)?JavascriptInterface\s*(?:@\w+\s*)*"
    r"(?:public|private|protected)?\s*[\w<>\[\].]+\s+(\w+)\s*\("
)
SKIP_DIRS = {".git", "build", "node_modules", ".gradle", ".cxx", "__pycache__"}


FENCE = chr(96) * 3


def mask_fences(text: str) -> str:
    """Blank out fenced code blocks, preserving every character offset.

    _Page-Template.md shows the marker syntax inside a fenced markdown block.
    That example documents the contract; it is not a claim about the repository,
    so it must not be counted as a marked fact.
    """
    out: list[str] = []
    inside = False
    for line in text.splitlines(keepends=True):
        stripped = line.lstrip()
        if stripped.startswith(FENCE):
            inside = not inside
            masked = True
        else:
            masked = inside
        if masked:
            newline = "\n" if line.endswith("\n") else ""
            body = line[: len(line) - len(newline)]
            out.append(" " * len(body) + newline)
        else:
            out.append(line)
    return "".join(out)


def _lines(path: Path) -> int:
    with path.open(encoding="utf-8") as handle:
        return sum(1 for _ in handle)


def _java_files() -> list[Path]:
    return sorted(JAVA_DIR.glob("*.java"))


def _bridge() -> tuple[int, int]:
    declarations = 0
    names: set[str] = set()
    for path in _java_files():
        text = path.read_text(encoding="utf-8")
        for name in DECLARATION.findall(text):
            declarations += 1
            names.add(name)
    return declarations, len(names)


def _bridge_in_file(name: str) -> int:
    """Annotated method declarations in ONE Java file (the per-WebView split)."""
    path = JAVA_DIR / name
    if not path.is_file():
        return 0
    return len(DECLARATION.findall(path.read_text(encoding="utf-8")))


def _version() -> tuple[str, int]:
    values: dict[str, int] = {}
    for line in (ROOT / "version.properties").read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, raw = line.partition("=")
        if key.startswith("VERSION_"):
            values[key] = int(raw.strip())
    major, minor, patch = values["VERSION_MAJOR"], values["VERSION_MINOR"], values["VERSION_PATCH"]
    name = f"{major}.{minor}.{patch}"
    code = max(values["VERSION_BUILD"], major * 10000 + minor * 100 + patch)
    return name, code


def _ledgers() -> int:
    return sum(
        1
        for path in ROOT.rglob("README.license")
        if not any(part in SKIP_DIRS for part in path.parts)
    )


def facts() -> dict[str, str]:
    declarations, names = _bridge()
    version_name, version_code = _version()
    bundle_bytes = BUNDLE.stat().st_size
    return {
        "java-files": str(len(_java_files())),
        "java-lines": str(sum(_lines(path) for path in _java_files())),
        "js-module-count": str(len(list(JS_DIR.glob("*.js")))),
        "workflow-count": str(len(list(WORKFLOW_DIR.glob("*.yml")))),
        "bundle-sha256": hashlib.sha256(BUNDLE.read_bytes()).hexdigest(),
        "bundle-bytes": str(bundle_bytes),
        "bundle-lines": str(_lines(BUNDLE)),
        "bridge-methods": str(declarations),
        "bridge-method-names": str(names),
        "bridge-methods-stockfish": str(_bridge_in_file("StockfishNative.java")),
        "bridge-methods-stats": str(_bridge_in_file("StatsActivity.java")),
        "version-name": version_name,
        "version-code": str(version_code),
        "v11-gate-lines": str(_lines(ROOT / "verifier/v11/source-gate.py")),
        "v13-gate-lines": str(_lines(ROOT / "verifier/v13/source-gate.py")),
        "gate-common-lines": str(_lines(ROOT / "verifier/v11/_gate_common.py")),
        "license-ledger-count": str(_ledgers()),
    }


# Every key here must be marked on at least one page, otherwise the gate can
# quietly degrade into a no-op after a page rewrite.
REQUIRED = {
    "java-files",
    "java-lines",
    "js-module-count",
    "workflow-count",
    "bundle-sha256",
    "bundle-bytes",
    "bundle-lines",
    "bridge-methods",
    "bridge-method-names",
    "bridge-methods-stockfish",
    "bridge-methods-stats",
    "version-name",
    "version-code",
    "v11-gate-lines",
    "v13-gate-lines",
    "gate-common-lines",
    "license-ledger-count",
}


def main() -> int:
    if not WIKI.is_dir():
        print(f"FAIL: {WIKI} is missing")
        return 1
    computed = facts()
    problems: list[str] = []
    seen: dict[str, int] = {}
    pages = sorted(WIKI.glob("*.md"))
    for page in pages:
        raw = page.read_text(encoding="utf-8")
        for match in MARKER.finditer(mask_fences(raw)):
            key, marked = match.group(1), match.group(2).strip()
            line = raw[: match.start()].count("\n") + 1
            seen[key] = seen.get(key, 0) + 1
            if key not in computed:
                problems.append(f"{page.name}:{line}: unknown fact key {key!r}")
                continue
            # Pages print large numbers with thousands separators; compare the
            # digits, not the typography.
            if marked.replace(",", "") != computed[key]:
                problems.append(
                    f"{page.name}:{line}: fact:{key} marked {marked!r} "
                    f"but the repository says {computed[key]!r}"
                )
    # v1.2.4 round-165 (B01): narrative arithmetic inside a fact-bearing
    #   paragraph must agree with the marked fact values. Security-Posture used
    #   to say "94 + 13 = 106" beside a fact:bridge-methods marker of 107.
    # v1.2.4 round-167 (K104): each number must match WHOLE (thousands separators included),
    #   so "2,020,000 + 632 = 2,020,632" can neither be read as "000 + 632 = 2" nor accept
    #   the truncated "10 + 10 = 20" of "10 + 10 = 20,000".
    number = r"(?<![\d,])(\d{1,3}(?:,\d{3})+|\d+)(?!\d)(?!,\d)"
    arithmetic = re.compile(number + r"\s*\+\s*" + number + r"\s*=\s*" + number)
    for page in pages:
        raw = page.read_text(encoding="utf-8")
        for block in re.split(r"\n\s*\n", mask_fences(raw)):
            marks = [m.group(2).strip().replace(",", "") for m in MARKER.finditer(block)]
            if not marks:
                continue
            for expr in arithmetic.finditer(block):
                a, b, total = (int(expr.group(i).replace(",", "")) for i in (1, 2, 3))
                if a + b != total or str(total) not in marks:
                    line = raw[: raw.find(block) + expr.start()].count("\n") + 1
                    problems.append(
                        f"{page.name}:{line}: arithmetic {a}+{b}={total} "
                        f"does not match marked fact(s) {marks!r}"
                    )
    for key in sorted(REQUIRED):
        if key not in seen:
            problems.append(f"required fact {key!r} is not marked on any page")
    for key in sorted(computed):
        if key not in seen:
            print(f"NOTE: fact {key!r} is computed but not marked anywhere")
    print(f"pages={len(pages)} markers={sum(seen.values())} keys={len(seen)}")
    for key in sorted(seen):
        print(f"  {key} = {computed.get(key, '?')}  ({seen[key]} marker(s))")
    if problems:
        for problem in problems:
            print("FAIL: " + problem)
        return 1
    print("WIKI-FACTS OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
