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

"""Round-77 source gate using a direct, fixed external comparison tree."""
from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import re
import subprocess
import xml.etree.ElementTree as ET

# F-04 / v1.2.4 round-175 (P1-14): gate predicates imported from sibling helpers
#   must be verified BEFORE they are imported/executed. Both directories sit in
#   allowed_prefixes, so a modified _gate_common.py or source_archive.py used to
#   be able to neuter the gate while source-gate.py itself stayed untouched.
for _pin_rel, _pin_sha in {
    "verifier/v11/_gate_common.py": "11fd4a6ea63e75a47f418f9a123c71b0c78031b84bf2f5fe18003b669ed3f60c",
    "verifier/v13/source_archive.py": "16058acc67e78f3113f106b41760f4d4707c3ffcb3a8c60454a19ce51384c44d",
}.items():
    _pin_path = Path(__file__).resolve().parents[2] / _pin_rel
    if not _pin_path.is_file():
        raise SystemExit(f"gate helper missing from trusted tree: {_pin_rel}")
    _pin_actual = hashlib.sha256(_pin_path.read_bytes()).hexdigest()
    if _pin_actual != _pin_sha:
        raise SystemExit(
            f"gate helper '{_pin_rel}' changed vs the pinned trusted bytes "
            f"({_pin_actual} != {_pin_sha}); review and update the pin explicitly")

from source_archive import FORBIDDEN_SUFFIXES as _SOURCE_ARCHIVE_FORBIDDEN_SUFFIXES
from source_archive import protected_license_metadata

EXPECTED_BASE_TREE_SHA256 = "be6778e492a799129fc4c36f603de80f7b69fda23749e6d33456f7f632e6a4c5"
# A02: LICENSE&NOTICE.zip is MANUALLY maintained and is authoritative. When
#   the owner updates it, THIS PIN follows the new bytes - never roll the
#   archive back to satisfy a gate. v11/source-gate.py deliberately has no
#   size/hash lock (bounded scan + CRC only); do not add one there.
#
# v1.2.4 round-87 (CodeRabbit PR#68 outside-diff Major): the owner rebuilt
#   the archive again to add the AtomicFileStore.java attribution to the
#   bundled NOTICE. Measured on the committed bytes: 56,536 B, SHA-256
#   6deebe3a..., 10 ZIP entries (9 files + 1 directory member), ALL general
#   purpose flag bits 0x0800, compress types {0, 8}. The earlier note
#   claiming "nine members" / "0x0806 and 0x0800 restored byte-exactly"
#   was inaccurate: 0x0806 belonged to the older main copy (88b9bc20...).
#   The previous round pin e2ad32ab... (56,193 B) matches NO committed tree.
#
# v1.2.4 post-round-192 manual update (2026-12-22): the owner updated
#   LICENSE&NOTICE.zip by hand again. Measured on the committed bytes:
#   58,601 B, SHA-256 3af9ebd9..., 10 ZIP entries (9 files + 1 directory
#   member), ALL general-purpose flag bits 0x0800, compress types {0, 8}.
#   Only LICENSE&NOTICE/NOTICE changed (10,679 -> 16,621 B, SHA-256
#   93828372...) and is now byte-identical to the repository-root NOTICE;
#   the other eight files and the directory entry are byte-identical to the
#   prior archive. This pin follows the owner's current bytes; never roll the
#   archive back, repack it, or mutate root NOTICE to match a pin.
#
# Provenance only (never restore these bytes):
#   6deebe3a...  56,536 B  round-87 owner pin, superseded by 2026-12-22 update
#   e2ad32ab...  56,193 B  round-86 interim pin, superseded by manual update
#   88b9bc20...  56,011 B  round-82 pin, main @ a3446ea (pre-merge)
#   f5dc2788...            round-80/81   |   d4bd3cd4...  round-79
EXPECTED_LICENSE_SHA256 = "3af9ebd9a1c340b0f077546c9415e31286488a399216cee7dcd37b6d2f4feb01"
checks = 0


# v1.2.4 round-95 (CodeRabbit 07:49): the range registration for
#   src/main/res/xml/network_security_config.xml was meant to allow a COMMENT
#   correction only. Compare the EFFECTIVE XML (comments stripped, whitespace
#   normalised) against the pinned shape, so a change to trust anchors or
#   cleartextTrafficPermitted can never pass the scope check. Comments may
#   change freely. This adds NO check() call: a mismatch is folded into the
#   existing out-of-scope assertion (27/38 counts preserved).


# v1.2.4 round-109 (7.6): the shared normalizer / validator mechanism moved to
#   verifier/v11/_gate_common.py. check() and the checks counter deliberately
#   stay HERE -- the 27 / 38 statement-level counts are a per-gate contract.
import sys as _sys
from pathlib import Path as _Path
_GATE_COMMON_DIR = str(_Path(__file__).resolve().parents[1] / "v11")
if _GATE_COMMON_DIR not in _sys.path:
    _sys.path.insert(0, _GATE_COMMON_DIR)
from _gate_common import (  # noqa: E402
    ROOT,
    _NSC_EFFECTIVE_SHA,
    _normalize_fallback_warnings,
    _nsc_effective_sha,
    _parse_stage_manifest,
    assert_forbidden_suffix_contract,
    effective_properties,
    forbidden_material_in_candidates,
    text,
    v124_bump_normalize,
)

def check(name: str, condition: bool) -> None:
    global checks
    checks += 1
    if not condition:
        raise AssertionError(name)
    print(f"PASS {checks:02d}: {name}")


# ---------------------------------------------------------------------------
# v1.2.4 round-112 (O-06 / O-11 / O-12): the supply-chain hardening batch
# touches two files this gate compares against the fixed base, so two
# EXISTING assertions are relaxed. NO new check call is added: the
# statement-level counts stay exactly as they were (27 in v11, 38 in v13).
#
# O-12 -- gradle/wrapper/gradle-wrapper.properties gained the official
#   Gradle distribution checksum, so the byte-identical comparison becomes
#   "the base bytes plus EXACTLY ONE added distributionSha256Sum line".
#   Every other byte of the file (distributionUrl, validateDistributionUrl,
#   the timeouts, the store paths) must still match the fixed base exactly,
#   and the added line must be the ONLY difference -- so no other property
#   can ride along with it. The pinned checksum is the official value from
#   https://services.gradle.org/distributions/gradle-8.11.1-bin.zip.sha256
#   (confirmed by hashing the 136,920,070-byte distribution itself).
#   Bump the constant below in the SAME commit as a Gradle version bump.
_O12_DISTRIBUTION_SHA256 = (
    "f397b287023acdba1e9f6fc5ea72d22dd63669d59ed4a289a29b1a76eee151c6")


def _o12_wrapper_properties_ok(current: str, base: str) -> bool:
    """Accept only one standalone, active checksum property added to base.

    A substring inside another property value is not a checksum declaration.
    Match natural Properties lines and remove the complete line (including its
    terminator), so an embedded pin can never be stripped to recreate `base`.
    """
    pattern = re.compile(
        r"(?:(?<=\n)|(?<=\r)|\A)distributionSha256Sum="
        + re.escape(_O12_DISTRIBUTION_SHA256) + r"(?:\r\n|\r|\n|\Z)")
    hits = list(pattern.finditer(current))
    if len(hits) != 1:
        return False
    hit = hits[0]
    return current[:hit.start()] + current[hit.end():] == base


# O-06 -- build.gradle gained the non-integer version diagnostic, so the
#   effective-form comparison becomes "the base effective form plus
#   EXACTLY the pinned diagnostic block". The block is matched LITERALLY
#   (whitespace-normalised) and removed before the comparison; a MODIFIED,
#   DUPLICATED or EXTRA statement leaves the block in the effective form
#   and fails the comparison against the base. The pinned block only reads
#   version.properties and throws -- it cannot change a dependency, a
#   plugin, a task, an SDK/NDK level or a version component, and every
#   OTHER line of the script must still match the fixed base exactly.
_O06_BLOCK_LINES = (
    'def nonIntegerVersionKeys = requiredVersionKeys.findAll { key -> def raw = versionProps.getProperty(key); raw != null && raw != "" && !(raw.trim() ==~ /\\d+/) }',
    'if (nonIntegerVersionKeys) {',
    '    throw new GradleException("version.properties: " + nonIntegerVersionKeys.collect { key -> key + "=\'" + versionProps.getProperty(key) + "\'" }.join(", ") + " -- each of " + requiredVersionKeys.join(", ") + " must be a non-negative decimal integer in " + versionPropsFile)',
    '}',
)


def _o06_strip_pinned_block(effective: str):
    """Remove the pinned O-06 diagnostic block from the effective script.

    Returns None when the block is ABSENT, does NOT match the pinned text,
    or occurs more than once -- in every one of those cases the comparison
    against the fixed base must fail.
    """
    lines = effective.split("\n")
    pinned = " ".join(" ".join(_O06_BLOCK_LINES).split())
    hits = []
    for index in range(len(lines) - len(_O06_BLOCK_LINES) + 1):
        window = lines[index:index + len(_O06_BLOCK_LINES)]
        if " ".join(" ".join(window).split()) == pinned:
            hits.append(index)
    if len(hits) != 1:
        # The pinned diagnostic must be present EXACTLY once: absent (the
        # hardening was removed), modified or duplicated all fail here, so
        # dropping or tampering with the diagnostic can never pass the
        # comparison.
        return None
    index = hits[0]
    # The diagnostic dereferences both objects. If it is moved above either
    # declaration, Gradle fails during configuration; stripping the block must
    # not make that invalid ordering look equivalent to the fixed base.
    prefix = "\n".join(lines[:index])
    version_props = prefix.find("def versionProps = new Properties()")
    required_keys = prefix.find("def requiredVersionKeys = [")
    if version_props < 0 or required_keys < 0:
        return None
    return "\n".join(lines[:index] + lines[index + len(_O06_BLOCK_LINES):])


# round-113 (B-02 / B-03 / B-07 / P1-CI-2): accept ONLY the reviewed
# build-configuration changes, each in its exact new form. Restore those forms
# to the fixed-base shape before comparing; every unrelated effective line is
# still compared. A missing, duplicated or modified replacement fails closed.
_R113_BUILD_RESTORES = (
    # round-152 R23: restore the exact reviewed missing-keystore diagnostic to
    # its round-113 shape before the older mappings below run. The complete
    # active block is pinned; absent, duplicated or edited forms fail closed.
    (
        '    if (buildsRelease && !releaseSigningConfigured) {\n'
        "        def keystorePath = providers.environmentVariable('RELEASE_KEYSTORE_PATH').orElse('').get()\n"
        '        def hasPath = !keystorePath.isEmpty()\n'
        '        def pathExists = hasPath && file(keystorePath).exists()\n'
        '        def msg = hasPath && !pathExists\n'
        "                ? 'Release keystore file does not exist at the configured RELEASE_KEYSTORE_PATH. Create or place the keystore at that path, or correct RELEASE_KEYSTORE_PATH. Also set RELEASE_KEYSTORE_PASSWORD / RELEASE_KEY_ALIAS / RELEASE_KEY_PASSWORD environment variables or create ../keystore.properties beside the project directory. See BUILDING.md.'\n"
        "                : 'Release keystore not configured. Set RELEASE_KEYSTORE_PATH / RELEASE_KEYSTORE_PASSWORD / RELEASE_KEY_ALIAS / RELEASE_KEY_PASSWORD environment variables or create ../keystore.properties beside the project directory. See BUILDING.md.'\n"
        '        throw new GradleException(msg)\n'
        '    }',
        '    if (buildsRelease && !releaseSigningConfigured) {\n'
        '        throw new GradleException(\n'
        "                'Release keystore not configured. Set RELEASE_KEYSTORE_PATH / ' +\n"
        "                'RELEASE_KEYSTORE_PASSWORD / RELEASE_KEY_ALIAS / RELEASE_KEY_PASSWORD ' +\n"
        "                'environment variables or create ../keystore.properties beside the project directory. See BUILDING.md.')\n"
        '    }',
    ),
    (
        'def versionPropsFile = file("version.properties")',
        'def versionPropsFile = file("version.properties")\n'
        'if (!versionPropsFile.exists()) {\n'
        '    versionPropsFile = file("../version.properties")\n'
        '}',
    ),
    (
        '    signingConfigs {\n        release {',
        '    signingConfigs {\n'
        '        debug {\n'
        "            storeFile file('../debug.keystore')\n"
        "            storePassword 'android'\n"
        "            keyAlias 'androiddebugkey'\n"
        "            keyPassword 'android'\n"
        '        }\n'
        '        release {',
    ),
    (
        '            renderscriptDebuggable true\n            applicationIdSuffix ".debug"',
        '            renderscriptDebuggable true\n'
        '            signingConfig signingConfigs.debug\n'
        '            applicationIdSuffix ".debug"',
    ),
    (
        "        abortOnError true\n        error 'NewApi'",
        '        abortOnError false',
    ),
    (
        "                'environment variables or create ../keystore.properties beside the project directory. See BUILDING.md.')",
        "                'environment variables or create keystore.properties. See BUILDING.md.')",
    ),
)


def _r113_restore_base_build_shape(effective: str):
    restored = effective
    for current, base in _R113_BUILD_RESTORES:
        if restored.count(current) != 1:
            return None
        restored = restored.replace(current, base, 1)
    return restored


def _o06_build_gradle_ok(current_effective: str, base_effective: str) -> bool:
    """Compare build.gradle after removing only the pinned O-06 block and
    restoring only the exact round-113 build fixes to their base forms."""
    stripped = _o06_strip_pinned_block(current_effective)
    if stripped is None:
        return False
    restored = _r113_restore_base_build_shape(stripped)
    return (restored is not None
            and v124_bump_normalize(restored) == base_effective)


def git(*args: str) -> str:
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True)


def git_paths(*args: str) -> set[str]:
    """v1.2.3 round-79 (CodeRabbit PR#60 #25): read NUL-separated raw paths.

    git quotes-and-escapes unusual pathnames in its text output; splitlines()
    keeps the ESCAPED text, so such a path never matched an allowlist and the
    gate mis-rejected a legitimate commit. Callers place "-z" at its correct
    position in the argument list; entries are decoded with os.fsdecode,
    which round-trips arbitrary bytes exactly.
    """
    raw = subprocess.check_output(["git", *args], cwd=ROOT)
    return {os.fsdecode(entry) for entry in raw.split(b"\0") if entry}


# ---------------------------------------------------------------------------
# FIX-34 (CodeRabbit PR#68 review 2026-12-01 01:50, comment #2, Major):
#   "不要从 gate 树移除随后会强制暂存的路径 ... 这绕过了 v13 source gate
#    对该目录下所有 tracked 文件的禁止检查；该检查不限于 .so。"
#
# The workflow side was hardened (FIX-31 refuses the whole jniLibs directory
# at preflight; FIX-32 keeps it in the gate tree and asserts byte-for-byte
# coverage). But the GATE PROGRAM ITSELF must not be blind either: it used to
# read ONLY its own tree's `git ls-files`, so any future --exclude drift, or
# a direct commit that never went through upload.zip, could leave a staged
# path unverified. Two concrete gaps in the old one-liner:
#   * `p.lower().startswith("src/main/jnilibs/")` matched only the ROOT of
#     the path; `Regalia/src/main/jniLibs/README.txt` escaped, even though
#     the workflow's FIX-31 already refuses that triplet at ANY depth.
#   * only `libstockfish.so` was named; any other .so / signing suffix was
#     invisible to the gate program (preflight blocks them, the gate did not).
#
# FIX-34 makes the gate judge the UNION of (its own tracked index) and (the
# EXACT set of paths the commit job will `git add -f`, supplied through
# REGALIA_STAGE_MANIFEST). A staged path absent from the gate index is a
# fail-closed condition too. The number of assertion calls, their names and
# the "SOURCE-V13-GATE OK (38 checks)" contract are deliberately UNCHANGED:
# v13/integration-tests.py asserts that exact string (lines 230 / 262).
# ---------------------------------------------------------------------------
_JNILIBS_TRIPLE = ("src", "main", "jnilibs")
_STAGE_MANIFEST_ENV = "REGALIA_STAGE_MANIFEST"
_FORBIDDEN_BASENAMES = ("keystore-info.txt", "keystore.properties",
                        "local.properties", "libstockfish.so")
# F-04 (round-112): the gate's OWN suffix set, aligned with the EIGHT-item
#   set of the SAME-version source_archive.py (".jks", ".keystore", ".p12",
#   ".pfx", ".apk", ".aab", ".idsig", ".so"). The old 3-item set (".so",
#   ".jks", ".keystore") let a tracked or a staged .p12 / .pfx / .apk /
#   .aab / .idsig pass this gate, though the ZIP preflight already refused
#   .p12 / .pfx / .idsig -- the two channels disagreed about the same bytes.
#
#   TRUST BOUNDARY: the tuple is defined HERE, never imported from
#   source_archive.py -- that module belongs to the tree under verification,
#   so importing the constant would let the verified content redefine what
#   the gate refuses. The relation between the two sets is asserted
#   statically instead (assert_forbidden_suffix_contract, shared in
#   verifier/v11/_gate_common.py): if source_archive.py ever forbids a
#   suffix the gate does not cover, the gate fails CLOSED.
_FORBIDDEN_SUFFIXES = (".so", ".jks", ".keystore", ".p12", ".pfx",
                        ".apk", ".aab", ".idsig")


def _path_has_jnilibs_component(rel: str) -> bool:
    """True when (src, main, jniLibs) occurs as three consecutive path
    components at ANY depth, case-insensitively. Mirrors FIX-31's
    PROTECTED_PATH_TRIPLES in unzip-folder-optimized.yml."""
    parts = [part.lower() for part in rel.split("/") if part not in ("", ".")]
    return any(tuple(parts[k:k + 3]) == _JNILIBS_TRIPLE
               for k in range(max(0, len(parts) - 2)))


def is_forbidden_engine_or_signing_path(rel: str) -> bool:
    """Engine / native / signing material must never be committed, whether
    it is already tracked in the gate index or merely about to be staged."""
    low = rel.lower()
    basename = rel.rsplit("/", 1)[-1].lower()
    return (_path_has_jnilibs_component(rel)
            or basename in _FORBIDDEN_BASENAMES
            or low.endswith(_FORBIDDEN_SUFFIXES))


def staged_manifest_paths() -> set[str]:
    """The EXACT set of `:(literal)` paths the commit job will `git add -f`.

    Supplied by the workflow (read from the frozen gated.tar, so it is the
    same manifest the commit job restores). When the variable is absent the
    gate behaves exactly as before -- backwards compatible with local runs
    and with v13/integration-tests.py's temporary worktrees.
    """
    raw = os.environ.get(_STAGE_MANIFEST_ENV)
    if not raw:
        print(f"NOTE: {_STAGE_MANIFEST_ENV} is unset — staged manifest empty, falling back to tracked-only coverage")
        return set()
    path = Path(raw)
    if not path.is_file():
        raise SystemExit(
            f"FAIL: {_STAGE_MANIFEST_ENV} points to a missing file: {raw}")
    return _parse_stage_manifest(path.read_text(encoding="utf-8"))


# F-04: the negative-space cases live in the standalone test files
#   verifier/v11/forbidden-suffix-test.py and verifier/v13/forbidden-suffix-test.py
#   -- an independent test file per version, not a self-test mode in the gate.



def manifest_permissions(source: str) -> set[tuple[str, str, str]]:
    """v1.2.3 round-79 (CodeRabbit PR#60 #24): parse the manifest as XML.

    Compares the permission ELEMENTS — both uses-permission and
    uses-permission-sdk-23, with android:maxSdkVersion where present — instead
    of regexing only <uses-permission android:name="...">, which left an added
    sdk-23-only permission element invisible to the comparison.
    """
    import xml.etree.ElementTree as ET
    root = ET.fromstring(source)
    android = "{http://schemas.android.com/apk/res/android}"
    found: set[tuple[str, str, str]] = set()
    for tag in ("uses-permission", "uses-permission-sdk-23"):
        for element in root.iter(tag):
            name = element.get(f"{android}name") or element.get("name") or ""
            max_sdk = element.get(f"{android}maxSdkVersion") or element.get("maxSdkVersion")
            found.add((tag, name, "" if max_sdk is None else str(max_sdk)))
    return found




# ---------------------------------------------------------------------------
# v1.2.4 round-87 (T-38) + CodeRabbit PR#68 re-reviews
#   2026-12-01 01:02 (Major)  -> FIX-27
#   2026-12-01 01:34 (3xMajor) -> FIX-30
#   2026-12-01 02:01 (3xMinor) -> FIX-39 / FIX-40 / FIX-41
#
#   The fallback-version WARNING is a DIAGNOSTIC: it only prints and cannot
#   change what the build produces, so its WORDING may be updated freely.
#   But an executable statement added to the same block MUST keep
#   participating in the build.gradle comparison (check 12).
#
#   FIX-27 used "loose regex -> ignore the line". Three bypasses were found:
#     1. `def missingKeys=[]; ext.debugFlag = true` matched `def ... = .*`
#        and the trailing assignment was swallowed.
#     2. `"tail"; ext.debugFlag = true` matched a "continuation" regex merely
#        because it starts with a quote -- no preceding def was required.
#     3. `println "x${System.exit(0)}"` matched the warning regex because
#        `${...}` accepted ANY body; Groovy interpolations are executable.
#
#   FIX-30 replaces every "identify then ignore" path with a strict
#   statement-level verifier:
#     * lines are grouped into LOGICAL statements (a continuation can ONLY
#       extend a group that already started -- never stand alone);
#     * every GString interpolation is extracted and its body must fullmatch
#       a small READ-ONLY whitelist (identifier / property chain / join);
#     * every statement must fullmatch one of two kinds: a pure warning
#       print, or one of the two known diagnostic `def` forms (COMPLETE
#       expression, not just the variable name);
#     * ANY unverified statement, unbalanced block, or dangerous token
#       refuses normalization for the WHOLE block, so it stays verbatim in
#       the effective form and check 12 rejects the change.
#
#   02:01 review, three Minor findings, all reproduced against the real tree:
#   FIX-39  A Groovy GString does NOT interpolate an ESCAPED dollar (`\${...}`),
#           so a literal `\${VERSION:-default}` in a warning message is free
#           text. The extractor used to treat it as an interpolation, reject
#           `VERSION:-default` against _RO_INTERP, and turn a pure wording
#           update into a RED check 12. Now backslash escapes are copied
#           verbatim and only UNESCAPED `${` is parsed. `\\${...}` (a literal
#           backslash followed by a real interpolation) is still validated.
#   FIX-40  Normalization used to emit one identical `<WARNING>` per print,
#           so `println` -> `logger.info` was invisible even though Gradle's
#           default log level does not show INFO. Tokens now carry the OUTPUT
#           SINK (`<WARNING:println>` vs `<WARNING:logger.info>`): only the
#           message body is normalized, the method / level still participates.
#   round-89 (CodeRabbit PR#68 review 2026-12-01 11:06, Minor) -> FIX-44:
#     a diagnostic `def` may be DELETED while its interpolation survives in a
#     warning. `seen_defs` only caught duplicates, so the same five
#     `<WARNING:println>` tokens hid a Groovy unbound-variable failure at
#     configuration time on the fallback path. Track referenced diagnostic
#     locals and require every one to be defined in the same block.
#   FIX-41  Diagnostic `def`s contributed no token, so duplicating
#           `def missingKeys` (illegal in one Groovy scope, build fails at
#           configuration time) normalized identically to a single one.
#           A repeated, already-verified def name now refuses normalization
#           for the whole block, leaving the duplicate in the comparison.
# ---------------------------------------------------------------------------

# READ-ONLY interpolation bodies. `fullmatch` is required, so
#   `System.exit(0)`, `new Foo()`, `x = 1`, `throw ...` and arbitrary method
#   calls are all refused. `${missingKeys.join(', ')}` is the one allowed
#   method call (a pure read of a local list).
# round-98 B-03 (CodeRabbit): the old second alternative accepted ANY
#   property chain as "read-only". In Groovy that is false -- `File.text`
#   performs an implicit file read, so `println "${versionPropsFile.text}"`
#   was normalised to `__RO_INTERP__` and a real change to the diagnostic
#   output became invisible to the build-configuration comparison.
#   Only the interpolation bodies actually used by the verified diagnostic
#   block are accepted now; everything else makes the block keep its ORIGINAL
#   text (ok=False), which fails the comparison instead of hiding a change.

# A dangerous token anywhere in a candidate statement refuses the block.
# This is defence-in-depth ON TOP of the strict fullmatch below, not a
# substitute for it (the third review explicitly warned that merely
# extending a bad-word list cannot prove an arbitrary RHS is side-effect free).

# Def statement START -- used ONLY to begin a logical group, never to
# accept/ignore the statement. The FULL group is validated below.

# Continuation lines may only extend an EXISTING group. A standalone line
# starting with `"` / `?` / `:` is therefore never silently skipped.

# After interpolations are replaced by __RO_INTERP__, these are the ONLY two
# diagnostic statements allowed. The COMPLETE right-hand side is pinned:
# renaming a variable, adding `; something`, or changing the expression shape
# fails fullmatch and keeps the block in the comparison.

# FIX-40: the OUTPUT SINK is captured, not counted. Gradle's default log
#   level hides logger.info, so swapping println -> logger.info must be
#   visible to check 12 even when the message text is byte-identical.
#   The literal may contain `__RO_INTERP__` (verified above) or a backslash
#   escape such as `\${...}` (FIX-39: NOT an interpolation).










def effective_gradle_script(source: str) -> str:
    """v1.2.3 round-80 (CodeRabbit PR#60 re-review): the EFFECTIVE form of a
    Gradle script — // line comments and /* */ block comments removed, string
    literals (single/double/triple quoted) preserved verbatim so their content
    still participates in the comparison, and the blank/whitespace-only lines
    left behind by comment removal normalized away. Round-79 dropped
    build.gradle from the byte comparison entirely and guarded it with
    substring assertions, which let a real dependency or configuration change
    pass as a round-79 "comment-only edit"; comparing the effective form keeps
    every dependency, plugin and configuration line guarded while the round-79
    JDK-21 comment correction stays allowed.
    """
    out = []
    i, n = 0, len(source)
    while i < n:
        ch = source[i]
        if ch == "/" and source[i:i + 2] == "//":
            newline = source.find("\n", i)
            if newline < 0:
                break
            i = newline
            continue
        if ch == "/" and source[i:i + 2] == "/*":
            # v1.2.3 round-82 (CodeRabbit PR#60 Minor): a removed block comment
            #   leaves ONE space behind — never nothing. Deleting it outright
            #   concatenated the surrounding characters, so `compile/**/Sdk 35`
            #   normalized to the SAME effective form as `compileSdk 35` while
            #   Groovy tokenizes the two sides as different tokens; the
            #   separator keeps the token boundary visible to the comparison.
            #   Independent comment lines still compare equal.
            end = source.find("*/", i + 2)
            if end < 0:
                i = n
            else:
                out.append(" ")
                i = end + 2
            continue
        if ch in ("'", '"'):
            triple = source[i:i + 3]
            if triple in ('"""', "'''"):
                end = source.find(triple, i + 3)
                if end < 0:
                    out.append(source[i:])
                    i = n
                else:
                    out.append(source[i:end + 3])
                    i = end + 3
                continue
            j = i + 1
            while j < n:
                if source[j] == "\\":
                    j += 2
                    continue
                if source[j] == ch:
                    break
                j += 1
            out.append(source[i:j + 1])
            i = j + 1
            continue
        out.append(ch)
        i += 1
    effective = "\n".join(line for line in "".join(out).splitlines() if line.strip())
    # v1.2.4 round-87 (T-38) + FIX-27 (CodeRabbit 2026-12-01 01:02, Major):
    #   the FALLBACK-VERSION WARNING is a diagnostic, not configuration --
    #   it only prints to the console and cannot change what the build
    #   produces. Its WORDING is normalized away so a corrected warning
    #   (round-87 names the computed version / missing keys instead of a
    #   hard-coded "1.2.4") does not read as a configuration change.
    #
    #   FIX-27: the earlier implementation replaced the WHOLE block with one
    #   token, which also swallowed an added `throw new RuntimeException`
    #   and any other executable statement. Now ONLY verified pure warning
    #   print statements are normalized (one token each, so the statement
    #   COUNT still participates); a block containing anything else is left
    #   completely untouched and therefore still fails check 12. Every
    #   dependency, plugin, compileSdk / NDK and configuration line around
    #   the block stays guarded exactly as before.
    return _normalize_fallback_warnings(effective)








def snapshot(root: Path, current: bool = False) -> dict[str, str]:
    result: dict[str, str] = {}
    generated = (".git/", ".gradle/", "build/", "app/build/", ".cxx/", "src/main/jniLibs/")
    for path in sorted(root.rglob("*")):
        if path.is_symlink():
            raise AssertionError(f"unexpected symlink in source tree: {path}")
        if not path.is_file():
            continue
        rel = path.relative_to(root).as_posix()
        if current and rel.startswith(generated):
            continue
        result[rel] = hashlib.sha256(path.read_bytes()).hexdigest()
    return result


def tree_digest(files: dict[str, str], root: Path) -> str:
    digest = hashlib.sha256()
    for rel in sorted(files, key=Path):
        payload = (root / rel).read_bytes()
        digest.update(rel.encode("utf-8"))
        digest.update(b"\0")
        digest.update(len(payload).to_bytes(8, "big"))
        digest.update(payload)
        digest.update(b"\0")
    return digest.hexdigest()




def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default=os.environ.get("REGALIA_R77_BASE"),
                        help="fixed external f783179 source tree; never the current HEAD")
    args = parser.parse_args()
    if not args.base:
        raise SystemExit("REGALIA_R77_BASE or --base is required")
    assert_forbidden_suffix_contract(_FORBIDDEN_SUFFIXES,
                                     _SOURCE_ARCHIVE_FORBIDDEN_SUFFIXES)
    base = Path(args.base).resolve()
    check("comparison baseline is an external directory", base.is_dir() and base != ROOT.resolve())
    base_files = snapshot(base)
    base_digest = tree_digest(base_files, base)
    print(f"FIXED_BASE files={len(base_files)} tree_sha256={base_digest}")
    check("fixed baseline complete-tree digest", base_digest == EXPECTED_BASE_TREE_SHA256)
    current_files = snapshot(ROOT, current=True)
    all_changed = {rel for rel in base_files.keys() | current_files.keys()
                   if base_files.get(rel) != current_files.get(rel)}

    def base_text(rel: str) -> str:
        return (base / rel).read_text(encoding="utf-8")

    codeql = text(".github/workflows/codeql.yml")
    check("CodeQL c-cpp no-build coverage", bool(re.search(r"- language: c-cpp\s+build-mode: none", codeql)))
    check("CodeQL checkout credentials disabled", "persist-credentials: false" in codeql)
    check("tracked native sources acknowledged", all(s in codeql for s in ("src/main/cpp/engine_jni.cpp", "CMakeLists.txt")))
    check("MobSF scanner pinned", "pip install mobsfscan==1.2.0" in text(".github/workflows/mobsf.yml"))
    dependabot = text(".github/dependabot.yml")
    check("Dependabot ecosystems and schedules", all(s in dependabot for s in (
        "package-ecosystem: gradle", "package-ecosystem: github-actions", "interval: weekly",
        "day: monday", "timezone: Asia/Shanghai", "default-days: 7")))
    mode = git("ls-files", "-s", "gradlew").split()[0]
    check("gradlew executable index mode", mode == "100755")
    # v1.2.3 round-79 (CodeRabbit PR#60 #26 spirit): the fixed-base tree digest
    #   carries content only, so a mode-only change (100644 -> 100755) of an
    #   otherwise-unchanged file is invisible to it. Reject any tracked entry
    #   whose index mode is not a regular-file mode; gradlew is asserted above.
    tracked_modes = [line.split()[0] for line in git("ls-files", "-s").splitlines() if line.strip()]
    check("tracked entries keep regular file modes", all(m in ("100644", "100755") for m in tracked_modes))
    pmd = text("config/pmd-ruleset.xml")
    check("project PMD ruleset preserved", "rulesets/java/quickstart.xml" in pmd and '<exclude name="ControlStatementBraces"/>' in pmd)

    # v1.2.3 round-79 (RED-01) → round-80 (CodeRabbit PR#60 re-review):
    #   build.gradle / gradle.properties carry comment-only edits since the
    #   fixed base. Round-79 replaced their byte comparison with substring
    #   assertions, which a comment/active-value swap could satisfy; they are
    #   now compared in EFFECTIVE form (comments stripped, string literals
    #   kept): every dependency, task and active property line must still match
    #   the fixed base, while the comment corrections remain allowed.
    #   settings.gradle and the gradle wrapper remain byte-identical.
    build_files = ("settings.gradle", "gradle/wrapper/gradle-wrapper.properties")
    # v1.2.4 round-112 (O-06 / O-12): the wrapper-properties comparison
    #   admits EXACTLY the pinned official checksum line and the
    #   build.gradle comparison admits EXACTLY the pinned diagnostic block
    #   -- see the helper block above. Every other byte / every other line
    #   must still match the fixed base. No new check call: the 38
    #   statement-level count is unchanged.
    # v1.2.4 round-175 (P1-15): gradlew sits in allowed_exact and was only checked
    #   for its 100755 index mode — its bytes were never compared, so an arbitrary
    #   replacement script passed all checks. Compare the content too.
    check("unchanged build dependencies and configuration",
          text(build_files[0]) == base_text(build_files[0])
          and _o12_wrapper_properties_ok(text(build_files[1]), base_text(build_files[1]))
          and text("gradlew") == base_text("gradlew"))
    check("build.gradle effective dependencies and configuration unchanged",
          _o06_build_gradle_ok(effective_gradle_script(text("build.gradle")),
                               effective_gradle_script(base_text("build.gradle"))))
    check("gradle.properties effective configuration unchanged",
          effective_properties(text("gradle.properties")) == effective_properties(base_text("gradle.properties")))
    build = text("build.gradle")
    check("SDK/NDK contract", all(s in build for s in ('compileSdk 35', 'minSdk 23', 'targetSdk 35', 'ndkVersion "27.2.12479018"')))
    version = text("version.properties")
    components = {k: int(v) for k, v in re.findall(r"(?m)^(VERSION_(?:MAJOR|MINOR|PATCH|BUILD))=(\d+)$", version)}
    computed_code = max(components.get("VERSION_BUILD", 0), components.get("VERSION_MAJOR", 0) * 10000 + components.get("VERSION_MINOR", 0) * 100 + components.get("VERSION_PATCH", 0))
    version_name = f"{components.get('VERSION_MAJOR')}.{components.get('VERSION_MINOR')}.{components.get('VERSION_PATCH')}"
    # v1.2.4 round-83: release pin follows the current version (10203/1.2.3 -> 10204/1.2.4).
    check("version contract", computed_code == 10205 and version_name == "1.2.5")
    check("arm64-only ABI", build.count("abiFilters 'arm64-v8a'") == 1 and "armeabi-v7a" not in re.sub(r"//.*", "", build))
    check("permissions unchanged from fixed base",
          manifest_permissions(text("src/main/AndroidManifest.xml"))
          == manifest_permissions(base_text("src/main/AndroidManifest.xml")))

    ledger = text("src/main/java/com/Regalia/README.license")
    round77 = ledger.split("v1.2.3 round-71", 1)[0]
    agpl = ("ChessApp", "ChessWebViewClient", "EngineService", "MainActivity", "RootDetector", "StabilizationHelper", "TlsSecurityHelper")
    gpl = ("AtomicFileStore", "EngineConfigHelper", "EngineHealthMonitor", "EngineProcessManager", "EngineSettingsHelper", "FileIoHelper", "HapticManager", "JsBridgeGateway", "PermissionHelper", "PgnCacheManager", "SafPickerHelper", "StatsActivity", "StockfishNative")
    check("Round-77 AGPL seven-file ledger", "AGPL v3 (7)" in round77 and all(name in round77 for name in agpl))
    check("Round-77 GPL thirteen-file ledger", "GPL v3 (13)" in round77 and all(name in round77 for name in gpl))
    check("Round-71 historical license counts retained", "GPL v3 (12)" in ledger and "java/*.java (15 files" in text("src/main/README.license"))
    actual_java_count = sum(1 for p in (ROOT / "src/main/java/com/Regalia").iterdir()
                            if p.is_file() and p.suffix == ".java")
    check("mixed license count matches the real Java file set",
          f"java/*.java ({actual_java_count} files, Mixed AGPL v3 and GPL v3; see per-file ledger)"
          in text("src/main/README.license"))

    license_path = ROOT / "LICENSE&NOTICE.zip"
    check("current protected license archive exists and is nonempty", license_path.is_file() and license_path.stat().st_size > 0)
    try:
        license_size, license_digest = protected_license_metadata(ROOT)
        license_ok = license_digest == EXPECTED_LICENSE_SHA256
    except Exception as exc:
        license_size, license_digest, license_ok = 0, "unavailable", False
        print(f"LICENSE_ARCHIVE_SCAN_ERROR {type(exc).__name__}: {exc}")
    check("current remote license archive bounded scan, CRC and identity", license_ok)
    # Diagnostic for the NEXT manual archive update: print both values so the
    #   owner updates EXPECTED_LICENSE_SHA256 instead of restoring old bytes.
    print(f"CURRENT_LICENSE bytes={license_size} sha256={license_digest}")
    print(f"EXPECTED_LICENSE sha256={EXPECTED_LICENSE_SHA256}")

    mobsf = text("src/main/java/.mobsf")
    active = [line for line in mobsf.splitlines() if line.strip() and not line.lstrip().startswith("#")]
    check("MobSF comment-only config and review boundary", not active and all(s in mobsf for s in ("postJsCallbackDirect", "callbackEventName", "already marked statement", "PV moves", "0/259")))
    old_names = ("_clearRestartInProgress", "_createEngineExecutor", "_safeExecute", "_compensateRacedStop", "_resetEngineRuntimeState", "_postJsCallbackDirect", "_callbackEventName", "_isHttpUrl", "_handleUrlOverride", "_applyImmersiveMode", "_applyLegacyImmersive", "_buildNotificationWithContent")
    changed_java = "".join(text(f"src/main/java/com/Regalia/{name}.java") for name in ("StockfishNative", "StatsActivity", "EngineService"))
    check("old Java identifiers absent", not any(re.search(r"(?<![A-Za-z0-9_$])" + re.escape(name) + r"(?![A-Za-z0-9_$])", changed_java) for name in old_names))

    java_changed = {rel for rel in all_changed if rel.startswith("src/main/java/com/Regalia/")}
    allowed_java = {
        # v1.2.3 round-78 (RED-02): ChessApp's verifyDeviceIntegrity() call was
        #   removed with the method — it returned true unconditionally and its
        #   return value was discarded, so it verified nothing.
        "src/main/java/com/Regalia/ChessApp.java",
        "src/main/java/com/Regalia/AtomicFileStore.java",
        "src/main/java/com/Regalia/StockfishNative.java",
        "src/main/java/com/Regalia/PgnCacheManager.java",
        "src/main/java/com/Regalia/StatsActivity.java",
        "src/main/java/com/Regalia/EngineService.java",
        "src/main/java/com/Regalia/README.license",
        # v1.2.3 round-79: ROB-02/03/04 data-integrity + RED-02 documentation
        #   batch — three more Java files enter the allowed set this round.
        "src/main/java/com/Regalia/EngineSettingsHelper.java",
        "src/main/java/com/Regalia/FileIoHelper.java",
        "src/main/java/com/Regalia/TlsSecurityHelper.java",
        # v1.2.4 round-83: version-header comment bumps only (no behavior change).
        "src/main/java/com/Regalia/MainActivity.java",
        "src/main/java/com/Regalia/ChessWebViewClient.java",
        # v1.2.4 round-84 (R77 residual-fix round): the BUG-08/11/12/13,
        #   ROB-04/05/09/10/11/14/15, FUNC-01/02/03/04, RED-01⑦/RED-02 and
        #   BUG-06/10 fix batch touches five more Java files — thread
        #   contracts (SafPickerHelper/StabilizationHelper), JNI failure
        #   containment (EngineProcessManager), dead-validator removal and
        #   UCI whitelist narrowing (JsBridgeGateway), private-dir permission
        #   semantics + package-visible request codes (PermissionHelper).
        "src/main/java/com/Regalia/StabilizationHelper.java",
        "src/main/java/com/Regalia/EngineProcessManager.java",
        "src/main/java/com/Regalia/SafPickerHelper.java",
        "src/main/java/com/Regalia/JsBridgeGateway.java",
        "src/main/java/com/Regalia/PermissionHelper.java",
        # v1.2.4 round-87 (T-28): the engine-settings field writers now
        #   REPORT whether the value was accepted for persistence, and a
        #   rejected write is reported to the user (see the round-87 ledger).
        "src/main/java/com/Regalia/EngineConfigHelper.java",
        # v1.2.4 round-108 (RANGE REGISTRATION): two more Java files enter the
        #   allowed set. EngineHealthMonitor lost hasEverResponded() (C-05a, zero
        #   callers, its "provided for that future fix" wording read as if it
        #   were already wired); HapticManager lost the mainHandler field and its
        #   constructor parameter (C-15, dead since round-44 E8 moved vibration to
        #   the calling thread). Both are pure deletions.
        #   This entry was MISSING in the first round-108 pass, which reddened
        #   CI run 47259145773 at check("Java changes are an allowed subset").
        #   check( count is unchanged (27 / 38) — only the SET grows.
        "src/main/java/com/Regalia/EngineHealthMonitor.java",
        "src/main/java/com/Regalia/HapticManager.java",
        # v1.2.4 round-186 (P3-1): WebViewHardening extracted shared WebView hardening.
        "src/main/java/com/Regalia/WebViewHardening.java",

    }
    check("Java changes are an allowed subset", java_changed <= allowed_java)

    # v1.2.3 round-79 (ROB-04 / CodeRabbit PR#60): the strict two-phase import
    #   must keep accepting the app's own exports — read-only metadata keys are
    #   recognized and skipped, never rejected.
    engine_settings_helper = text("src/main/java/com/Regalia/EngineSettingsHelper.java")
    check("round-79 import skips read-only metadata keys",
          'KEY_ENGINE_NAME = "engine.name"' in engine_settings_helper
          and 'KEY_ENGINE_PATH = "engine.path"' in engine_settings_helper
          and "read-only metadata" in engine_settings_helper)
    # v1.2.3 round-79 (ROB-09 / CodeRabbit PR#60): rename partial failure must
    #   be observable — false with a distinct log line, and the JS failure
    #   branch refreshes the list.
    pgn_cache_manager = text("src/main/java/com/Regalia/PgnCacheManager.java")
    check("round-79 partial rename reports failure",
          "PGN renamed but tags lost/failed" in pgn_cache_manager
          and "getBuffer().length()" in pgn_cache_manager)

    allowed_exact = {
        # v1.2.4 round-172 (C1): the round-171 .uploads/ prefix was too wide (any new file
        #   there passed the gate). Narrowed to the single review PDF left by PR #80;
        #   other .uploads/* paths are out of scope again. No new check() call.
        '.uploads/cc8c7238-612d-417a-a1b5-a80b54f929a3_Re_ [YDW99_Regalia] feat_ Regalia 提交后正确性检查 (PR #77).pdf',
        ".github/workflows/codeql.yml", ".github/workflows/mobsf.yml", ".github/dependabot.yml", ".github/README.license",
        # round-97 (R97-X2): RANGE REGISTRATION for the GitHub-recognised
        #   README and its screenshot assets. These are documentation only
        #   and MUST be pushed directly (.github/ is skipped by the upload
        #   channel); without this entry a direct push fails OUT_OF_SCOPE.
        #   Not a security relaxation — check() counts stay 27 / 38.
        ".github/README.md",
        # v1.2.3 round-79: the unzip upload channel (ROB-06) and the repo-hygiene
        #   / comment-correction files join the allowed set this round.
        ".github/workflows/unzip-folder-optimized.yml", ".gitignore", "build.gradle", "gradle.properties",
        "src/main/AndroidManifest.xml", "src/main/cpp/CMakeLists.txt",
        "src/main/assets/README.license", "src/main/assets/chess.src/README.license",
        "src/main/assets/chess.src/ui.js",
        "gradlew", "build-chess.py", "src/main/README.license", "src/main/java/.mobsf",
        "src/main/java/com/Regalia/AtomicFileStore.java", "src/main/java/com/Regalia/EngineService.java",
        "src/main/java/com/Regalia/PgnCacheManager.java", "src/main/java/com/Regalia/README.license",
        "src/main/java/com/Regalia/StatsActivity.java", "src/main/java/com/Regalia/StockfishNative.java",
        # v1.2.3 round-81: the allowed-exact set catches up with the reviewed
        #   rounds that postdate the round-77 gate — round-78 RED-02 dropped
        #   ChessApp's no-op integrity call; round-79 touched the ROB-02/03/04
        #   data-integrity and RED-02 documentation files. They were already in
        #   allowed_java; the out-of-scope boundary needs them too.
        "src/main/java/com/Regalia/ChessApp.java",
        "src/main/java/com/Regalia/EngineSettingsHelper.java",
        "src/main/java/com/Regalia/FileIoHelper.java",
        "src/main/java/com/Regalia/TlsSecurityHelper.java",
        "src/main/assets/chess.html", "src/main/assets/chess.src/ai-bridge.js",
        "verifier/README.md", "verifier/runs/round70-audit.md", "worklog.md",
        # v1.2.4 round-116 (RANGE REGISTRATION): the verifier governance manifest
        #   joins the allowed boundary. Documentation only — no check call is added
        #   and the 27/38 counts are unchanged.
        "verifier/LIVE-MANIFEST.md",
        # v1.2.4 round-85 (PR #64 review): aligned with v11 — stats.html
        #   carries the paste-import invalidation call
        #   (AndroidBridge.statsCancelPendingImports) for the StatsActivity
        #   import-generation guard.
        "src/main/assets/stats.html",
        # v1.2.4 round-188: stats.html is generated from stats.html.tpl and the
        # shared Position Notation / Evaluation Report modules are new sources.
        "src/main/assets/stats.html.tpl",
        "src/main/assets/chess.src/position-notation.js",
        "src/main/assets/chess.src/evaluation-report.js",
        # v1.2.3 round-81: PATCH-NOTES.md landed in the tree with round-79's
        #   delivery-notes convention (patch rounds append per-round sections;
        #   the fixed f783179 base predates it). Allowed explicitly so the
        #   out-of-scope boundary stays meaningful.
        "PATCH-NOTES.md",
        # v1.2.3 round-81: root assets/README.license joined the tree with a
        #   reviewed round (license ledger for the root assets dir); the fixed
        #   f783179 base predates it.
        "assets/README.license",
        "Manual/README.license", "Manual/Regalia-v1.2.3-manual-en.html", "Manual/Regalia-v1.2.3-manual-zh.html",
        "LICENSE&NOTICE.zip",
        # v1.2.4 round-83: version bump + documentation sync — the reviewed
        #   v1.2.4 change set joins the allowed boundary (version single source
        #   of truth, root docs, JS version strings, Java version headers,
        #   renamed manuals, v3 sentinel anchor migration).
        "version.properties", "README.md", "BUILDING.md", "PRIVACY.md",
        "NOTICE", "LICENSES/README.md",
        "src/main/assets/chess.src/game-logic.js", "src/main/assets/chess.src/index.html.tpl",
        "src/main/java/com/Regalia/MainActivity.java", "src/main/java/com/Regalia/ChessWebViewClient.java",
        # v1.2.4 round-86: the verifier's OWN ledger joins the allowed
        #   boundary (it gained the round-86 entry recording the BUNDLE pin
        #   advance and the assert->SystemExit hardening), and the CI workflow
        #   gains the in-workflow verifier_gate job that closes the "verifier
        #   never runs in CI" hole.
        "verifier/README.license", ".github/workflows/android-ci.yml",
        # v1.2.4 round-86: the release-helper workflow's release-notes body
        #   guard (N-1) now writes the body only when it is non-empty and
        #   carries no template marker, and matches the "no release notes"
        #   phrase on word boundaries, case-insensitively. The workflow joins
        #   the allowed boundary alongside the unzip workflow it now depends on.
        ".github/workflows/release-helper.yml",
        "Manual/Regalia-v1.2.4-manual-en.html", "Manual/Regalia-v1.2.4-manual-zh.html",
        "verifier/v3/round54-pr56-triage.js",
        # v1.2.4 round-108 (C-07): RANGE REGISTRATION for config/pmd-ruleset.xml.
        #   The ruleset header carried a stale ACTIVATION instruction telling the
        #   next maintainer to edit pmd.yml — but pmd.yml has referenced this file
        #   since round-68 and the two dead PMD-6 alias references were removed in
        #   the same edit. Left as-is it invites a pointless, risky edit of an
        #   already-verified workflow. Correcting it requires this path to be in the
        #   allowed set; it never was, so the edit would be OUT_OF_SCOPE.
        #   Pure widening — no check( added, 38 statement-level count unchanged.
        #   check("project PMD ruleset preserved", ...) only asserts two substrings
        #   ("rulesets/java/quickstart.xml" and the ControlStatementBraces exclude),
        #   so a comment-only edit cannot break it.
        "config/pmd-ruleset.xml",
        # v1.2.4 round-96 (W0-1 / VER-01): the v1 watchdog harness is
        #   ARCHIVED evidence (LIVE-MANIFEST.md: 44 passed, 2 failed on
        #   current tree). It is preserved for historical regression
        #   reference, not as a living gate. This path is not in any
        #   allowed_prefix and was absent from the fixed-base allowlist,
        #   so editing it would be OUT_OF_SCOPE. RANGE REGISTRATION only
        #   — NOT a security relaxation; check() counts stay 27/38.
        "verifier/v1/eval-stale-harness.js",
        # v1.2.4 round-84 (R77 residual-fix round): the JS modules carrying the
        #   BUG-01 request-epoch invalidation, BUG-02 executeMove validation,
        #   BUG-03 heartbeat guard, BUG-04 byte budget, BUG-09 ep validation
        #   and ROB-08 monotonic clock join the allowed boundary. All five
        #   round-84 Java files are listed in allowed_java above and here so
        #   the out-of-scope boundary keeps covering them.
        "src/main/assets/chess.src/ui-interactions.js", "src/main/assets/chess.src/tablebase.js",
        # v1.2.4 round-186 (P3-1): new shared WebView hardening helper.
        "src/main/java/com/Regalia/WebViewHardening.java",
    # v1.2.4 round-124 (B7/N03): the Chess960 initial state seeds its repetition
    #   count with the canonical position key — RANGE REGISTRATION only, the 38
    #   check() count is unchanged (same shape as the round-97 R97-X2 entry).
    "src/main/assets/chess.src/chess960.js",
        "src/main/assets/chess.src/ui-gameflow.js",
        "src/main/java/com/Regalia/StabilizationHelper.java", "src/main/java/com/Regalia/EngineProcessManager.java",
        "src/main/java/com/Regalia/SafPickerHelper.java", "src/main/java/com/Regalia/JsBridgeGateway.java",
        "src/main/java/com/Regalia/PermissionHelper.java",
        # v1.2.4 round-87 (T-28): the engine-settings field writers now
        #   REPORT whether the value was accepted for persistence, and a
        #   rejected write is reported to the user (see the round-87 ledger).
        "src/main/java/com/Regalia/EngineConfigHelper.java",
        # v1.2.4 round-91: three reviewed paths join the allowed boundary.
        #   RANGE REGISTRATION against the fixed f783179 base (not a
        #   relaxation of any security check); check() counts stay 27/38.
        ".github/workflows/issue-auto-label.yml",
        # v1.2.4 round-108 (C-09 REVERT): this entry was removed in the first
        #   round-108 pass on the reasoning that the file no longer exists, so the
        #   allow-set entry was dead. That was WRONG: the gate compares the CURRENT
        #   tree against the FIXED BASELINE, so a path present in the baseline and
        #   absent now is a DELETION and lands in all_changed — with the entry
        #   removed it became OUT_OF_SCOPE and reddened the gate (CI run
        #   47257976459). The entry must stay until the baseline itself no longer
        #   carries the file.
        ".github/workflows/sonarcloud.yml",
        "src/main/cpp/engine_jni.cpp",
        # v1.2.4 round-91 REGRESSION FIX (CI run #113): round90 registered
        #   these two ISSUE_TEMPLATE paths. The round91 gate was derived
        #   from a base predating that registration and dropped them, so a
        #   direct push rolled the allowlist back and the two files (absent
        #   from fixed base f783179) became OUT_OF_SCOPE. Restore them.
        #   RANGE REGISTRATION only -- not a security relaxation;
        #   check() counts stay 27/38.
        # v1.2.4 round-94 RANGE REGISTRATION against the fixed f783179
        #   base (NOT a security relaxation): round-94 fact-corrects the
        #   network-security-config comment (P1-28) and widens the six
        #   security workflows' push trigger to `upload` (§9.1, P2
        #   downgrade). The old gate derived its allowlist before these
        #   paths were ever touched, so a direct push would make them
        #   OUT_OF_SCOPE. check() counts stay 27/38.
        "src/main/res/xml/network_security_config.xml",
        ".github/workflows/pmd.yml",
        ".github/workflows/semgrep.yml",
        ".github/ISSUE_TEMPLATE/bug_report.yml",
        ".github/ISSUE_TEMPLATE/feature_request.yml",
        # Kimi Code Reviewer 接入 RANGE REGISTRATION against the fixed
        #   f783179 base (NOT a security relaxation). These five paths are
        #   new in this batch: one PR-review workflow, one repo-level
        #   .kimi-review.yml, and three docs/ deployment templates. The
        #   old gate derived its allowlist before they existed, so a PR
        #   carrying them would be OUT_OF_SCOPE. check() counts stay 27/38.
        # v1.2.4 round-112 (wiki CI): the wiki publisher workflow joins the
        #   allowed boundary. RANGE REGISTRATION only — NOT a security
        #   relaxation; the statement-level check() count is unchanged and no
        #   assertion is widened. The App has no workflows: write, so the file
        #   is uploaded by the maintainer; registering it here keeps the next
        #   gate run from going OUT_OF_SCOPE once it lands.
        ".github/workflows/publish-wiki.yml",
        ".github/workflows/kimi-review.yml",
        ".kimi-review.yml",
        "docs/kimi-code-reviewer-setup.md",
        # v1.2.4 round-100: docs/README.license joins the allowed boundary.
        #   RANGE REGISTRATION only - the 27 / 38 check counts are unchanged and
        #   no security assertion is relaxed. docs/ previously had no license
        #   record; see docs/README.license for the classification.
        "docs/README.license",
        # v1.2.4 round-129 (RANGE REGISTRATION): the AI Level glossary row now
        #   carries the 1320..3190 mapping. Documentation only — no check() is
        #   added, the 27 / 38 statement counts are unchanged and no security
        #   assertion is relaxed.
        "UBIQUITOUS_LANGUAGE.md",
        "docs/kimi-code-reviewer-app.env.example",
        "docs/kimi-code-reviewer-app-manifest.json",
        # v1.2.4 round-96 (W3-2 / W5): two new review-record documents.
        #   RANGE REGISTRATION only — NOT a security relaxation; check()
        #   counts stay 27/38 and the fixed-base boundary is unchanged.
        "docs/round96-ROB-01-design-review.md",
        "docs/round96-W5-r67-bench.md",
        # round-98 (W7 RANGE REGISTRATION): full SonarCloud
        #   OPEN/CONFIRMED triage ledger. Documentation only; the
        #   check() counts (27 / 38) are unchanged.
        "docs/round98-sonarcloud-triage.md",
        # v1.2.4 round-108 (RANGE REGISTRATION, second pass): three paths that
        #   round-108 CHANGED are absent from THIS set. The first pass registered
        #   the two Java files in allowed_java only and eco-data.js nowhere at
        #   all -- but the out-of-scope boundary reads allowed_exact +
        #   allowed_prefixes, a DIFFERENT set, so all three stayed invisible until
        #   that boundary was actually reached. CI run 47259145773 aborted earlier,
        #   at check("Java changes are an allowed subset"), and never got here.
        #   A local replay of the gate tree against the fixed f783179 base
        #   reproduced exactly these three OUT_OF_SCOPE lines.
        #   Pure widening -- no check( added, the 38 statement-level count is
        #   unchanged. EngineHealthMonitor.java / HapticManager.java: the C-05a /
        #   C-15 deletions already registered in allowed_java. eco-data.js: the
        #   R-05 cross-module WRITE accessors (setEcoCacheKey / setEcoCacheResult
        #   / setEcoHashMaps) shipped in upload.zip.
        "src/main/java/com/Regalia/EngineHealthMonitor.java",
        "src/main/java/com/Regalia/HapticManager.java",
        "src/main/assets/chess.src/eco-data.js",
        # v1.2.4 round-112 (O-11 / O-12 / O-05 / O-09 RANGE REGISTRATION):
        #   the supply-chain hardening batch touches these paths, so they
        #   join the allowed boundary. RANGE REGISTRATION only -- NOT a
        #   security relaxation: no check call is added (the 27 / 38 statement
        #   counts are unchanged) and no assertion is widened.
        #   O-11: three workflows that were not registered yet
        #   (greetings.yml, stale.yml, summary.yml) now carry SHA-pinned
        #   action references; the other nine workflows were registered
        #   already.
        #   O-12: gradle/wrapper/gradle-wrapper.properties gains the official
        #   Gradle 8.11.1 distribution checksum.
        #   O-05 / O-09: the in-flight round-112 edits to state-store.js and
        #   pgn-standard.js were already in the working tree when this batch
        #   started; without these entries the out-of-scope check cannot
        #   pass.
        ".github/workflows/greetings.yml",
        ".github/workflows/stale.yml",
        ".github/workflows/summary.yml",
        "gradle/wrapper/gradle-wrapper.properties",
        "src/main/assets/chess.src/pgn-standard.js",
        "src/main/assets/chess.src/state-store.js",
        # round-152: exact paths carrying the reviewed R23/D22, PR-template,
        # contributing-guide and security-governance corrections. No new
        # directory prefix and no additional check() call are introduced.
        "proguard-rules.pro",
        ".github/PULL_REQUEST_TEMPLATE-en.md",
        ".github/PULL_REQUEST_TEMPLATE-zh.md",
        "CONTRIBUTING-en.md",
        "CONTRIBUTING-zh.md",
        "SECURITY_FIXES.md",
    }
    # v1.2.3 round-79 (ROB-08 / CodeRabbit PR#60): the heap-dump exclusions
    #   claimed since round-56 actually land in .gitignore this round.
    gitignore_text = text(".gitignore")
    check("heap-dump exclusions landed in .gitignore",
          ".gradle-dumps/" in gitignore_text and "*.hprof" in gitignore_text)
    # v1.2.3 round-79 (ROB-07 residue): match codeql.yml — never persist git
    #   credentials in the MobSF scan workflow either.
    check("MobSF checkout credentials disabled", "persist-credentials: false" in text(".github/workflows/mobsf.yml"))
    allowed_prefixes = (".github/assets/",
                        # round-97 (R97-X2): .github/assets/ holds the
                        #   README screenshot and its license ledger.
                        "verifier/v4/", "verifier/v5/", "verifier/v6/", "verifier/v7/", "verifier/v8/",
                        "verifier/v9/", "verifier/v10/", "verifier/v11/", "verifier/v13/", "verifier/runs/",
                        # v1.2.4 round-112 (wiki CI): docs/wiki/ holds the 18 wiki
                        #   source pages plus their license record; publish-wiki.yml
                        #   mirrors them into the separate wiki repository. A prefix
                        #   rather than 19 exact entries keeps adding a page from
                        #   needing a gate edit. Documentation only — RANGE
                        #   REGISTRATION, the 38 count is unchanged.
                        "docs/wiki/")
    # v1.2.4 round-172 (C1): negative fixture — a synthetic new .uploads file must stay out of scope.
    _uploads_probe = ".uploads/evil.pdf"
    if _uploads_probe in allowed_exact or _uploads_probe.startswith(allowed_prefixes):
        raise SystemExit("round-172 negative fixture failed: " + _uploads_probe + " would pass the gate")
    out_of_scope = sorted(rel for rel in all_changed
                          if rel not in allowed_exact and not rel.startswith(allowed_prefixes))
    # round-95 (W5-1): comment-only edits are fine; ANY effective-XML change
    #   is out of scope. Folded into the existing check, no new check() call.
    _nsc_path = ROOT / "src/main/res/xml/network_security_config.xml"
    # round-97 (A09): a MISSING NSC file must fail too — the old
    #   is_file() guard silently skipped the whole check on deletion.
    _nsc_bad = True
    if _nsc_path.is_file():
        try:
            _nsc_bad = _nsc_effective_sha(_nsc_path.read_bytes()) != _NSC_EFFECTIVE_SHA
        except ET.ParseError:
            _nsc_bad = True
    if _nsc_bad:
        out_of_scope = sorted(out_of_scope + ["src/main/res/xml/network_security_config.xml: effective XML changed"])
    if out_of_scope:
        print("OUT_OF_SCOPE " + "\nOUT_OF_SCOPE ".join(out_of_scope))
    check("no out-of-scope repository changes against fixed base", not out_of_scope)
    check("round-70 audit erratum appended", "round-71 ERRATUM" in text("verifier/runs/round70-audit.md"))
    check("round-71 recovery honesty record", "NOT represented as surviving" in text("verifier/runs/recovery-round71.md"))
    check("round-77 recovery honesty record", "NOT represented as surviving" in text("verifier/runs/recovery-round77.md"))
    check("v9 marked superseded without deleting history", "superseded by v10" in text("verifier/v9/round71-acceptance.md").lower())
    check("round-72 twenty-comment triage exists", (ROOT / "verifier/runs/round72-audit.md").is_file())

    tracked = git_paths("ls-files", "-z")
    # FIX-34: judge the UNION of what this gate tree tracked and what the
    #   commit job is about to force-stage. A path present in the staging
    #   manifest but absent from the gate index means the gate never looked
    #   at it (exactly the --exclude drift of review comment #2): fail closed.
    #   F-04: the collection itself now lives in
    #   forbidden_material_in_candidates(), which is driven with THIS
    #   gate's own predicate -- the gate never decides what is forbidden from
    #   a constant read out of the tree under verification.
    staged = staged_manifest_paths()
    forbidden_tracked, unverified_staged = forbidden_material_in_candidates(
        tracked, staged, is_forbidden_engine_or_signing_path)
    if unverified_staged:
        print("STAGED_NOT_IN_GATE_INDEX " +
              "\nSTAGED_NOT_IN_GATE_INDEX ".join(unverified_staged))
    if forbidden_tracked:
        print("FORBIDDEN_TRACKED_OR_STAGED " +
              "\nFORBIDDEN_TRACKED_OR_STAGED ".join(forbidden_tracked))
    # Keep the check NAME and the total count (38) intact -- see the
    #   FIX-34 header. Only the CONDITION is widened.
    check("no engine or signing material tracked",
          not forbidden_tracked and not unverified_staged)
    engine = ROOT / "src/main/jniLibs/arm64-v8a/libstockfish.so"
    if engine.exists():
        engine_rel = "src/main/jniLibs/arm64-v8a/libstockfish.so"
        untracked = engine_rel not in tracked
        ignored = subprocess.run(["git", "check-ignore", "-q", engine_rel], cwd=ROOT).returncode == 0
        engine_ok = untracked and ignored
    else:
        engine_ok = True
    check("local engine input is absent or untracked and ignored", engine_ok)
    # v1.2.4 round-165 (A04): lightweight static twin check — the two
    #   _pgnFirstGameSplit bodies and their _pgm helper sets must stay in sync.
    _st_text = text("src/main/assets/stats.html")
    _tb_text = text("src/main/assets/chess.src/tablebase.js")
    _fn_re = re.compile(r"function _pgnFirstGameSplit\(text\)\{[\s\S]*?\n\}")
    _st_m = _fn_re.search(_st_text)
    _tb_m = _fn_re.search(_tb_text)
    _helpers_ok = bool(_st_m and _tb_m)
    if _helpers_ok:
        # v1.2.4 round-171 (#8): existence was not enough — each helper body must match
        #   byte-for-byte between the twins, and helpers referenced by a helper join the
        #   closure (recursive).
        _pending = sorted(set(re.findall(r"_pgm[A-Za-z0-9_]*", _tb_m.group(0))))
        _seen = set()
        while _pending and _helpers_ok:
            _name = _pending.pop()
            if _name in _seen:
                continue
            _seen.add(_name)
            _hre = re.compile(r"function " + _name + r"\([\s\S]*?\n\}")
            _hs = _hre.search(_st_text)
            _ht = _hre.search(_tb_text)
            if not _hs or not _ht or _hs.group(0) != _ht.group(0):
                _helpers_ok = False
                break
            for _n in re.findall(r"_pgm[A-Za-z0-9_]*", _ht.group(0)):
                if _n not in _seen:
                    _pending.append(_n)
    check("round-165 PGN splitter twins byte-identical with helper set",
          bool(_helpers_ok and _st_m.group(0) == _tb_m.group(0)))
    # v1.2.4 round-166 (A02): the PGN Worker carries helper sources by name
    #   (`_pgnWorkerSource()` .toString() list). Every top-level helper a carried
    #   function references must itself be carried — a missing helper made every
    #   worker parse fail with "is not defined" and silently fall back to the
    #   synchronous parser (o04 caught `_spaceAfterMoveNumDots`).
    _worker_ok = False
    try:
        _all_fns = set(re.findall(r"^function ([A-Za-z0-9_$]+)\(", _tb_text, re.M))
        _ws_start = _tb_text.index("function _pgnWorkerSource(){")
        _ws_end = _tb_text.index("\n}", _ws_start) + 2
        _worker_text = _tb_text[_ws_start:_ws_end]
        _carried = set(re.findall(r"([A-Za-z0-9_$]+)\.toString\(\)", _worker_text))
        _missing = set()
        for _fname in sorted(_carried):
            _m = re.search(r"function " + re.escape(_fname) + r"\([\s\S]*?\n\}", _tb_text)
            if not _m:
                _missing.add(_fname)
                continue
            _body = re.sub(r"/\*[\s\S]*?\*/", "", _m.group(0))
            _body = "\n".join(_ln.split("//", 1)[0] for _ln in _body.splitlines())
            for _ref in _all_fns:
                if _ref != _fname and re.search(r"\b" + re.escape(_ref) + r"\s*\(", _body):
                    if _ref not in _carried:
                        _missing.add(_ref)
        _worker_ok = bool(_carried) and not _missing
        if _missing:
            print("WORKER_HELPER_MISSING " + ",".join(sorted(_missing)))
    except (ValueError, re.error):
        _worker_ok = False
    check("round-166 PGN worker helper closure complete", _worker_ok)
    if not (checks == 40):
        raise SystemExit("FAIL: " + str(checks))
    print(f"SOURCE-V13-GATE OK ({checks} checks), fixed_base={base}")


if __name__ == "__main__":
    main()
