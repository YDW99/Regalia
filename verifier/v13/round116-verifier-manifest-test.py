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

    if failures:
        print("round116-verifier-manifest-test: FAILED " + ", ".join(failures))
        return 1
    print("round116-verifier-manifest-test: OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
