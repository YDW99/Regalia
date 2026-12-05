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

"""v1.2.4 round-112 (F-04): the forbidden-suffix negative-space cases of the
v13 source gate.

The 44 cases that used to live INSIDE the gate as a `--self-test` mode now
live HERE, in an independent test file -- the repo convention (cf.
verifier/v13/negative-tests.py, verifier/v13/integration-tests.py and
verifier/v13/*-test.py). The gate keeps the MECHANISM; the test keeps the
CASES.

The test IMPORTS the gate module and drives the gate's OWN functions:
is_forbidden_engine_or_signing_path(), staged_manifest_paths(),
forbidden_material_in_candidates() and assert_forbidden_suffix_contract()
are the very functions the gate itself runs. No second copy of the predicate
is kept here, so the cases can no longer drift away from the gate.

The test performs NO git write operation: the only git command it runs is
the read-only `git ls-files`. It also never modifies the working tree.
"""
from __future__ import annotations

import importlib.util
import os
from pathlib import Path
import sys
import tempfile

# Keep the tree clean: this test must not leave .pyc files behind.
sys.dont_write_bytecode = True

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))


def load_gate():
    """Import verifier/v13/source-gate.py as a module (its name has a dash)."""
    spec = importlib.util.spec_from_file_location(
        "v13_source_gate", HERE / "source-gate.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


gate = load_gate()
# The shared mechanism the gate itself uses (verifier/v11/_gate_common.py).
from _gate_common import forbidden_suffix_contract_violations  # noqa: E402

passed = 0
failed = 0
failures: list[str] = []


def expect(label: str, condition: bool) -> None:
    global passed, failed
    if condition:
        passed += 1
        print(f"PASS V13-F04-{passed + failed:02d}: {label}")
    else:
        failed += 1
        failures.append(label)
        print(f"FAIL V13-F04-{passed + failed:02d}: {label}")


def expect_gate_refuses_to_run(label: str, archive_suffixes: tuple[str, ...]) -> None:
    """The gate must REFUSE TO RUN when the sibling source_archive module
    forbids a suffix the gate's own set does not cover.

    The archive set is swapped in the loaded gate module and the gate's own
    main() is entered -- so this exercises the real entry point, not a copy
    of the guard. The comparison base is an empty temporary directory: the
    contract guard fires before the base is ever read.
    """
    original_suffixes = gate._SOURCE_ARCHIVE_FORBIDDEN_SUFFIXES
    original_argv = sys.argv
    try:
        with tempfile.TemporaryDirectory(prefix="f04-empty-base-") as temporary:
            gate._SOURCE_ARCHIVE_FORBIDDEN_SUFFIXES = archive_suffixes
            sys.argv = ["source-gate.py", "--base", temporary]
            try:
                gate.main()
            except SystemExit as exc:
                expect(label, "does not cover source_archive" in str(exc))
                return
            except AssertionError:
                expect(label, False)
                return
            expect(label, False)
    finally:
        gate._SOURCE_ARCHIVE_FORBIDDEN_SUFFIXES = original_suffixes
        sys.argv = original_argv


# F-04 negative-space cases. The forbidden list covers the suffixes the old
#   3-item set missed, the jniLibs triple, the forbidden basenames and the
#   case variants the predicate lower-cases away. The allowed list is normal
#   source material plus names that merely CONTAIN a forbidden token without
#   carrying it as a SUFFIX.
FORBIDDEN_PATHS = (
    "src/main/jniLibs/arm64-v8a/libstockfish.so",
    "src/main/jniLibs/README.txt",
    "nested/src/main/jnilibs/arm64-v8a/libfoo.so",
    "signing/release.jks",
    "signing/release.keystore",
    "signing/release.p12",
    "signing/release.pfx",
    "build/output.apk",
    "build/output.aab",
    "build/output.idsig",
    "libstockfish.so",
    "local.properties",
    "keystore.properties",
    "keystore-info.txt",
    "SIGNING/RELEASE.P12",
    "Signing/Release.Pfx",
    "Build/Output.APK",
    "Build/Output.AAB",
    "Build/Output.Idsig",
)

ALLOWED_PATHS = (
    "src/main/java/com/Regalia/MainActivity.java",
    "src/main/cpp/engine_jni.cpp",
    "src/main/assets/chess.src/ui.js",
    "build.gradle",
    "gradlew",
    "README.md",
    "verifier/v11/source-gate.py",
    "verifier/v13/source_archive.py",
    "docs/p12-notes.md",
    "docs/keystore-guide.md",
    "src/main/assets/chess.src/apk-index.json",
)

# 1. the static contract: the gate covers every suffix source_archive forbids
expect("gate forbidden set covers the source_archive forbidden set",
       not forbidden_suffix_contract_violations(gate._FORBIDDEN_SUFFIXES,
                                               gate._SOURCE_ARCHIVE_FORBIDDEN_SUFFIXES))
expect("gate forbidden set carries the five F-04 suffixes",
       all(suffix in gate._FORBIDDEN_SUFFIXES
           for suffix in (".p12", ".pfx", ".apk", ".aab", ".idsig")))
expect("gate forbidden set is the in-place eight-item tuple",
       gate._FORBIDDEN_SUFFIXES
       == (".so", ".jks", ".keystore", ".p12", ".pfx", ".apk", ".aab", ".idsig"))

# 2. the predicate refuses engine / signing material, including the
#    suffixes the old 3-item set missed and their case variants
for path in FORBIDDEN_PATHS:
    expect(f"forbidden path refused: {path}",
           gate.is_forbidden_engine_or_signing_path(path))

# 3. normal source material stays allowed, including names that only
#    CONTAIN a forbidden token without carrying it as a suffix
for path in ALLOWED_PATHS:
    expect(f"normal source allowed: {path}",
           not gate.is_forbidden_engine_or_signing_path(path))

# 4. tracked: the live tracked set must carry no forbidden material, and a
#    tracked .p12 must be refused by the candidate collection
tracked = gate.git_paths("ls-files", "-z")
live_forbidden = [path for path in sorted(tracked)
                  if gate.is_forbidden_engine_or_signing_path(path)]
expect("live tracked set carries no forbidden engine or signing material",
       not live_forbidden)
forbidden, unverified = gate.forbidden_material_in_candidates(
    {"src/main/java/com/Regalia/MainActivity.java", "signing/release.p12"},
    set(), gate.is_forbidden_engine_or_signing_path)
expect("tracked .p12 is refused", "signing/release.p12" in forbidden)
expect("tracked normal source is not refused",
       "src/main/java/com/Regalia/MainActivity.java" not in forbidden)
expect("no staged path is reported without a staged set", not unverified)

# 5. staged: a staged .apk must be refused even when the tracked set is clean
forbidden, unverified = gate.forbidden_material_in_candidates(
    {"src/main/java/com/Regalia/MainActivity.java"}, {"build/output.apk"},
    gate.is_forbidden_engine_or_signing_path)
expect("staged .apk is refused", "build/output.apk" in forbidden)
expect("staged path outside the gate index fails closed",
       "build/output.apk" in unverified)

# 6. REGALIA_STAGE_MANIFEST: the manifest is read, a .p12 inside it is
#    refused, and a malformed or missing manifest fails closed
previous = os.environ.get(gate._STAGE_MANIFEST_ENV)
try:
    with tempfile.TemporaryDirectory(prefix="f04-stage-manifest-") as temporary:
        manifest = Path(temporary) / "stage-manifest.txt"
        manifest.write_text(":(literal)signing/release.p12\n"
                            ":(literal)src/main/java/com/Regalia/MainActivity.java\n",
                            encoding="utf-8")
        os.environ[gate._STAGE_MANIFEST_ENV] = str(manifest)
        staged = gate.staged_manifest_paths()
        expect("stage manifest is parsed",
               staged == {"signing/release.p12",
                          "src/main/java/com/Regalia/MainActivity.java"})
        forbidden, unverified = gate.forbidden_material_in_candidates(
            set(), staged, gate.is_forbidden_engine_or_signing_path)
        expect("staged .p12 from the manifest is refused",
               "signing/release.p12" in forbidden)
        expect("staged .p12 outside the gate index fails closed",
               "signing/release.p12" in unverified)
        expect("normal source in the manifest stays allowed",
               "src/main/java/com/Regalia/MainActivity.java" not in forbidden)

        malformed = Path(temporary) / "malformed-manifest.txt"
        malformed.write_text("signing/release.p12\n", encoding="utf-8")
        os.environ[gate._STAGE_MANIFEST_ENV] = str(malformed)
        try:
            gate.staged_manifest_paths()
            expect("malformed stage manifest is refused", False)
        except SystemExit:
            expect("malformed stage manifest is refused", True)

        os.environ[gate._STAGE_MANIFEST_ENV] = str(Path(temporary) / "missing.txt")
        try:
            gate.staged_manifest_paths()
            expect("missing stage manifest is refused", False)
        except SystemExit:
            expect("missing stage manifest is refused", True)
finally:
    if previous is None:
        os.environ.pop(gate._STAGE_MANIFEST_ENV, None)
    else:
        os.environ[gate._STAGE_MANIFEST_ENV] = previous

# 7. drift protection: source_archive gaining an uncovered suffix makes the
#    gate REFUSE TO RUN; a WEAKENED source_archive leaves the gate's own
#    constant -- and therefore its verdict -- untouched
expect_gate_refuses_to_run(
    "gate refuses to run when source_archive forbids an uncovered suffix",
    gate._SOURCE_ARCHIVE_FORBIDDEN_SUFFIXES + (".pem",))
expect("a weakened source_archive raises no contract violation",
       not forbidden_suffix_contract_violations(gate._FORBIDDEN_SUFFIXES,
                                                (".so", ".jks")))
weakened = gate._SOURCE_ARCHIVE_FORBIDDEN_SUFFIXES
try:
    gate._SOURCE_ARCHIVE_FORBIDDEN_SUFFIXES = (".so", ".jks")
    expect("the gate still refuses a .p12 after source_archive was weakened",
           gate.is_forbidden_engine_or_signing_path("signing/release.p12"))
    forbidden, _ = gate.forbidden_material_in_candidates(
        {"signing/release.p12"}, set(), gate.is_forbidden_engine_or_signing_path)
    expect("the weakened archive does not loosen the candidate collection",
           "signing/release.p12" in forbidden)
finally:
    gate._SOURCE_ARCHIVE_FORBIDDEN_SUFFIXES = weakened

print(f"forbidden-suffix-test v13 passed={passed} failed={failed}")
if failed:
    raise SystemExit("FAIL: forbidden-suffix negative-space cases failed: "
                     + ", ".join(failures))
