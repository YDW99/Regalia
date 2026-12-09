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

"""Check that every wiki link resolves and every page header carries the live version.

Three failures this catches, all invisible in a rendered page:

  * a page renamed or deleted while other pages still link to it — the wiki
    renders a "page does not exist" placeholder instead of an error;
  * a repository path quoted from the wiki that no longer exists;
  * a page header still claiming an old versionName / versionCode.

Fenced code blocks are masked out first, so the syntax examples in
_Page-Template.md are documentation rather than claims.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
WIKI = ROOT / "docs/wiki"
REPO_SLUG = "YDW99/Regalia"
FENCE = chr(96) * 3

LINK = re.compile(r"\[[^\]\n]*\]\(\s*([^)\s]+)")
HEADER_FIELDS = ("适用范围", "事实来源", "最后核对")
# GitHub renders these two as wiki chrome (sidebar and footer), not as pages a
# reader lands on. A three-line provenance header there would be noise in the
# navigation, so they are exempt from the header check — but NOT from the link
# check, which is exactly what a sidebar most needs.
CHROME = {"_Sidebar.md", "_Footer.md"}
REPO_URL = re.compile(
    r"^https://github\.com/" + re.escape(REPO_SLUG) + r"/(blob|tree)/upload/(.+)$"
)


def mask_fences(text: str) -> str:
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


def version() -> tuple[str, int]:
    values: dict[str, int] = {}
    for line in (ROOT / "version.properties").read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, raw = line.partition("=")
        if key.startswith("VERSION_"):
            values[key] = int(raw.strip())
    major, minor, patch = values["VERSION_MAJOR"], values["VERSION_MINOR"], values["VERSION_PATCH"]
    return (
        f"{major}.{minor}.{patch}",
        max(values["VERSION_BUILD"], major * 10000 + minor * 100 + patch),
    )


def check_target(target: str) -> str | None:
    """Return a problem string, or None when the target resolves."""
    if target.startswith(("http://", "https://")):
        match = REPO_URL.match(target)
        if not match:
            return None
        kind, path = match.group(1), unquote(match.group(2).split("#", 1)[0])
        candidate = ROOT / path
        if kind == "blob" and not candidate.is_file():
            return f"repository file does not exist: {path}"
        if kind == "tree" and not candidate.is_dir():
            return f"repository directory does not exist: {path}"
        return None
    if target.startswith(("#", "mailto:")):
        return None
    bare = target.split("#", 1)[0]
    if not bare:
        return None
    if "/" in bare:
        if not (ROOT / bare).exists():
            return f"repository path does not exist: {bare}"
        return None
    if not (WIKI / f"{bare}.md").is_file():
        return f"wiki page does not exist: {bare}"
    return None


def main() -> int:
    if not WIKI.is_dir():
        print(f"FAIL: {WIKI} is missing")
        return 1
    name, code = version()
    problems: list[str] = []
    checked = 0
    pages = sorted(WIKI.glob("*.md"))
    for page in pages:
        raw = page.read_text(encoding="utf-8")
        masked = mask_fences(raw)
        for match in LINK.finditer(masked):
            target = match.group(1)
            checked += 1
            line = raw[: match.start()].count("\n") + 1
            problem = check_target(target)
            if problem:
                problems.append(f"{page.name}:{line}: [{target}] -> {problem}")
        if page.name in CHROME:
            continue
        # Fact markers are HTML comments, invisible once rendered. Strip them so a
        # header that carries a marked version still reads as the version.
        plain = re.sub(r"<!--\s*fact:[a-z0-9-]+\s*-->|<!--\s*/fact\s*-->", "", raw)
        header = [line for line in plain.splitlines()[:8] if line.startswith(">")]
        for field in HEADER_FIELDS:
            if not any(field in line for line in header):
                problems.append(f"{page.name}: header line {field!r} is missing")
        scope = next((line for line in header if "适用范围" in line), "")
        if f"v{name}" not in scope:
            problems.append(f"{page.name}: 适用范围 does not carry v{name}")
        if f"versionCode {code}" not in scope:
            problems.append(f"{page.name}: 适用范围 does not carry versionCode {code}")
    print(f"pages={len(pages)} links_checked={checked} version={name}/{code}")
    if problems:
        for problem in problems:
            print("FAIL: " + problem)
        return 1
    print("WIKI-LINKS OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
