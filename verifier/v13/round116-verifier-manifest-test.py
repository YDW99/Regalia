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

"""Round 116 verifier governance: every script a workflow invokes must be
classified `live` in verifier/LIVE-MANIFEST.md.

The historical verifiers (v4-v8) must stay `archived` — they are never edited
and their results are not current gates. The manifest must also exist and keep
an `intentionally-failing` section, so a future negative fixture cannot be
added without classifying it.

Run:  python3 verifier/v13/round116-verifier-manifest-test.py
"""
from __future__ import annotations

from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "verifier/LIVE-MANIFEST.md"

failures: list[str] = []


def check(ok: bool, label: str, detail: str = "") -> None:
    if ok:
        print("PASS " + label + ((" :: " + detail) if detail else ""))
    else:
        failures.append(label)
        print("FAIL " + label + ((" :: " + detail) if detail else ""))


def main() -> int:
    if not MANIFEST.is_file():
        print("FAIL verifier/LIVE-MANIFEST.md is missing")
        return 1
    text = MANIFEST.read_text(encoding="utf-8")
    check("## intentionally-failing" in text,
          "the manifest keeps an intentionally-failing section")

    entries: dict[str, str] = {}
    for line in text.splitlines():
        match = re.match(r"^\| `([^`]+)` \| ([a-z-]+) \|", line)
        if match:
            entries[match.group(1)] = match.group(2)
    check(len(entries) > 50, "the manifest classifies the verifier tree",
          "entries=%d" % len(entries))

    # v1.2.4 round-117 (R117-15): counting manifest rows does not prove the
    #   manifest COVERS the tree. Enumerate the applicable verifier scripts and
    #   reject any that is not classified — a new negative fixture that no workflow
    #   calls used to leave every check green. Non-script files (.md, .license,
    #   .sarif, .json) are excluded by the glob itself.
    scripts: set[str] = set()
    for pattern in ("verifier/v13/*.py", "verifier/v13/*.js",
                    "verifier/v11/*.py", "verifier/v11/*.js"):
        for path in ROOT.glob(pattern):
            scripts.add(path.relative_to(ROOT).as_posix())
    unclassified = sorted(rel for rel in scripts if rel not in entries)
    check(not unclassified,
          "every applicable verifier script is classified in the manifest",
          "unclassified=" + ",".join(unclassified) if unclassified
          else "scripts=%d" % len(scripts))

    referenced: set[str] = set()
    for workflow in sorted((ROOT / ".github/workflows").glob("*.yml")):
        body = workflow.read_text(encoding="utf-8")
        referenced.update(re.findall(r"run_guard\s+(verifier/\S+)", body))
        referenced.update(re.findall(r"(?:python3|node)\s+(verifier/\S+)", body))
    missing = sorted(ref for ref in referenced if entries.get(ref) != "live")
    check(not missing,
          "every workflow-invoked verifier script is classified live",
          "not-live=" + ",".join(missing) if missing else "referenced=%d" % len(referenced))

    absent = sorted(rel for rel, kind in entries.items()
                    if kind in ("live", "manual") and not (ROOT / rel).is_file())
    check(not absent, "every live/manual entry exists on disk",
          "missing=" + ",".join(absent) if absent else "")

    legacy = sorted(rel for rel in entries
                    if rel.startswith(("verifier/v4/", "verifier/v5/", "verifier/v6/",
                                       "verifier/v7/", "verifier/v8/")))
    not_archived = [rel for rel in legacy if entries[rel] != "archived"]
    check(legacy and not not_archived,
          "the historical v4-v8 verifiers stay archived",
          "entries=%d not-archived=%s" % (len(legacy), ",".join(not_archived)))

    # v1.2.4 round-163 (C4-1): payload_files() excludes a linked-worktree .git
    # pointer (regular file) and a .git symlink, in both verifier trees.
    for rel in ("verifier/v13/source_archive.py", "verifier/v11/source_archive.py"):
        arch = (ROOT / rel).read_text(encoding="utf-8")
        check('if filename == ".git":' in arch and "continue" in arch.split('if filename == ".git":', 1)[1][:60],
              "C4-1 " + rel + " skips a .git entry in payload_files()")
    import importlib.util, sys, tempfile
    v13 = str(ROOT / "verifier/v13")
    old_path = list(sys.path)
    try:
        sys.path.insert(0, v13)
        spec = importlib.util.spec_from_file_location("regalia_sa_v13", ROOT / "verifier/v13/source_archive.py")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        with tempfile.TemporaryDirectory(prefix="regalia-c41-") as td:
            tmp = Path(td)
            (tmp / "keep.txt").write_text("x", encoding="utf-8")
            (tmp / ".git").write_text("gitdir: /somewhere/.git/worktrees/wt\n", encoding="utf-8")
            (tmp / "README.md").write_text("y", encoding="utf-8")
            names = [p.relative_to(tmp).as_posix() for p in mod.payload_files(tmp)]
            check(".git" not in names and "keep.txt" in names and "README.md" in names,
                  "C4-1 payload_files() drops a regular-file .git pointer and keeps real payload files",
                  "names=" + ",".join(names))
            # symlink .git (where the platform allows it) must not raise either
            try:
                (tmp / ".git").unlink()
                import os as _os
                _os.symlink(str(tmp / "README.md"), str(tmp / ".git"))
            except (OSError, NotImplementedError):
                print("SKIP C4-1 symlink fixture unavailable on this filesystem")
            else:
                names2 = [p.relative_to(tmp).as_posix() for p in mod.payload_files(tmp)]
                check(".git" not in names2, "C4-1 payload_files() also skips a .git symlink without raising")
    finally:
        sys.path[:] = old_path

    # v1.2.4 round-163 (C4-2..C4-4): documentation contracts only (no build.gradle edits).
    building = (ROOT / "BUILDING.md").read_text(encoding="utf-8")
    # v1.2.4 round-168 (D02): BUILDING.md now uses release-key placeholders instead of the
    #   debug keystore as the release example; pin the safe placeholder and the absence of
    #   both debug-keystore examples.
    check("releaseKeystorePath=/absolute/path/to/your-release.keystore" in building
          and "releaseKeystorePath=/absolute/path/to/debug.keystore" not in building
          and "storeFile=/absolute/path/to/debug.keystore" not in building,
          "C4-2 BUILDING.md documents the real keystore key releaseKeystorePath with a release-key placeholder")
    check("com.Regalia.debug" in building and "does not require uninstalling the debug build" in building
          and "signed with a different key" in building,
          "C4-3 BUILDING.md explains debug coexistence and same-package signature mismatch")
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    check("never query it automatically (a manual query remains available)" in readme
          and "Other levels and larger positions never query it." not in readme,
          "C4-4 README limits the no-auto-query claim and keeps manual queries available")

    if failures:
        print("round116-verifier-manifest-test: FAILED " + ", ".join(failures))
        return 1
    print("round116-verifier-manifest-test: OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
