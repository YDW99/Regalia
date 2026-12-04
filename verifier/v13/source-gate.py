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

from source_archive import protected_license_metadata

ROOT = Path(__file__).resolve().parents[2]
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
# Provenance only (never restore these bytes):
#   e2ad32ab...  56,193 B  round-86 interim pin, superseded by manual update
#   88b9bc20...  56,011 B  round-82 pin, main @ a3446ea (pre-merge)
#   f5dc2788...            round-80/81   |   d4bd3cd4...  round-79
EXPECTED_LICENSE_SHA256 = "6deebe3a29e5950fd2e5fb054f0d6ba260e589a6cd3453fce22a3bbb32dda1d1"
checks = 0


# v1.2.4 round-95 (CodeRabbit 07:49): the range registration for
#   src/main/res/xml/network_security_config.xml was meant to allow a COMMENT
#   correction only. Compare the EFFECTIVE XML (comments stripped, whitespace
#   normalised) against the pinned shape, so a change to trust anchors or
#   cleartextTrafficPermitted can never pass the scope check. Comments may
#   change freely. This adds NO check() call: a mismatch is folded into the
#   existing out-of-scope assertion (27/38 counts preserved).
_NSC_EFFECTIVE_SHA = "eec3bc3a30987422e7dac8533ee843dc3dc9572fd70cb9fb3c62da8f49b1388d"

def _nsc_effective_sha(raw: bytes) -> str:
    # round-97 (A08): parse the RAW bytes first. ElementTree ignores
    #   comments, so a genuine comment-only edit still passes, while a
    #   malformed document (e.g. a comment spliced into a tag name) can
    #   no longer be 'washed back' into the pinned effective SHA.
    ET.fromstring(raw)
    s = re.sub(r'<!--.*?-->', '', raw.decode('utf-8'), flags=re.S)
    s = re.sub(r'\s+', ' ', s).strip()
    return hashlib.sha256(s.encode('utf-8')).hexdigest()

def check(name: str, condition: bool) -> None:
    global checks
    checks += 1
    if not condition:
        raise AssertionError(name)
    print(f"PASS {checks:02d}: {name}")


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
_FORBIDDEN_SUFFIXES = (".so", ".jks", ".keystore")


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
        return set()
    path = Path(raw)
    if not path.is_file():
        raise SystemExit(
            f"FAIL: {_STAGE_MANIFEST_ENV} points to a missing file: {raw}")
    paths: set[str] = set()
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        if not line.startswith(":(literal)"):
            raise SystemExit(
                f"FAIL: unexpected pathspec in stage manifest: {line!r}")
        paths.add(line[len(":(literal)"):])
    return paths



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


def text(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")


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
_FALLBACK_IF = re.compile(r"if\s*\(\s*usingFallbackVersion\s*\)\s*\{")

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
_RO_INTERP = re.compile(
    r"\s*(?:"
    r"computedVersionName|computedVersionCode|versionPropsFile|fallbackReason|missingKeys"
    r"|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\.join\(\s*'(?:[^'\\]|\\.)*'\s*\)"
    r")\s*"
)

# A dangerous token anywhere in a candidate statement refuses the block.
# This is defence-in-depth ON TOP of the strict fullmatch below, not a
# substitute for it (the third review explicitly warned that merely
# extending a bad-word list cannot prove an arbitrary RHS is side-effect free).
_DANGEROUS = re.compile(
    r"\bthrow\b"
    r"|\bnew\s+[A-Z]"
    r"|System\.exit|\bexit\s*\(|ProcessBuilder|Runtime\.getRuntime"
    r"|compileSdk|minSdk|targetSdk|ndkVersion|buildToolsVersion"
    r"|\bdependencies\b|apply\s+plugin|\btasks\s*\.|\btask\s+\w+"
    r"|System\.setProperty|\bdelete\s*\(|\bexec\s*\{|fileTree\s*\("
    r"|debugFlag\s*=|ext\.|\bSystem\s*\.|\bRuntime\s*\."
)

# Def statement START -- used ONLY to begin a logical group, never to
# accept/ignore the statement. The FULL group is validated below.
_DIAG_START = re.compile(r"def\s+(?:missingKeys|fallbackReason)\s*=")

# Continuation lines may only extend an EXISTING group. A standalone line
# starting with `"` / `?` / `:` is therefore never silently skipped.
_CONT_START = ("?", ":", ".", "+", "&&", "||", ",")

# After interpolations are replaced by __RO_INTERP__, these are the ONLY two
# diagnostic statements allowed. The COMPLETE right-hand side is pinned:
# renaming a variable, adding `; something`, or changing the expression shape
# fails fullmatch and keeps the block in the comparison.
_DIAG_MISSINGKEYS = re.compile(
    r"def missingKeys = !versionPropsFile\.exists\(\)\s*"
    r"\? \[\]\s*"
    r": requiredVersionKeys\.findAll \{ key -> "
    r"!versionProps\.getProperty\(key\)\?\.trim\(\) \}"
)
_DIAG_FALLBACKREASON = re.compile(
    r"def fallbackReason = !versionPropsFile\.exists\(\)\s*"
    r"\? \"version\.properties NOT FOUND at __RO_INTERP__\"\s*"
    r": \"version\.properties is INCOMPLETE — missing or blank: "
    r"__RO_INTERP__\""
)

# FIX-40: the OUTPUT SINK is captured, not counted. Gradle's default log
#   level hides logger.info, so swapping println -> logger.info must be
#   visible to check 12 even when the message text is byte-identical.
#   The literal may contain `__RO_INTERP__` (verified above) or a backslash
#   escape such as `\${...}` (FIX-39: NOT an interpolation).
_WARNING_STMT = re.compile(
    r"\s*(?P<sink>"
    r"println|printf|print"
    r"|System\.out\.print(?:ln|f)?"
    r"|System\.err\.print(?:ln|f)?"
    r"|logger\.(?:warn|info|error|lifecycle|quiet)"
    r"|log\.(?:warn|info|error)"
    r")\s*(?:\(\s*)?"
    # round-95 (CodeQL, 07:33): the __RO_INTERP__ alternative overlapped
    #   [^\"\\] (every one of its characters matches that class), so
    #   fullmatch on a long run of _RO_INTERP_ could backtrack exponentially.
    #   Dropping the redundant alternative is SEMANTICALLY EQUIVALENT —
    #   __RO_INTERP__ is still matched by [^\"\\] — and keeps FIX-40's
    #   println -> logger.info detection intact.
    r"(?:\"(?:[^\"\\]|\\.)*\"|'(?:[^'\\]|\\.)*')"
    r"(?:\s*\))?\s*;?\s*"
)


def _replace_readonly_interpolations(text: str):
    r"""Return (clean_text, ok, bodies).

    FIX-39: a backslash-escaped dollar (`\\${...}`) is LITERAL text in a
    Groovy GString -- Groovy does not interpolate it. Copy every backslash
    together with the character it escapes, so `\$` can never start an
    interpolation. Only an UNESCAPED `${` is brace-matched and required to
    fullmatch _RO_INTERP; its body is returned for the secondary dangerous
    token scan. A malformed / unverifiable interpolation returns ok=False.
    `bodies` is returned so the caller can apply that scan ONLY to
    interpolation code -- never to free-form warning text.

    round-99 (CodeRabbit C7): Groovy ALSO interpolates the BRACELESS form
    `$name` / `$name.prop` inside a double-quoted GString. The old extractor
    only saw `${...}`, so `println "$computedVersionCode.toString()"` produced
    NO interpolation body, passed _WARNING_STMT unchanged and was normalised
    as if the diagnostic were byte-identical -- a real build-configuration
    change became invisible to check 12 (fail-open). We now collect the
    braceless form, apply the SAME _RO_INTERP whitelist, and return ok=False
    for anything unrecognised so the ORIGINAL block stays in the comparison.
    Escaped `\$` and normal `${...}` keep their existing behaviour.
    """
    out = []
    bodies = []
    i, n = 0, len(text)
    while i < n:
        # FIX-39: consume backslash escapes FIRST. `\${...}` is literal;
        #   `\\${...}` is a literal backslash followed by a REAL interpolation
        #   (the second `${` is still seen on the next iteration).
        if text[i] == "\\" and i + 1 < n:
            out.append(text[i:i + 2])
            i += 2
            continue
        if text[i:i + 2] == "${":
            depth = 1
            j = i + 2
            while j < n and depth:
                if text[j] == "{":
                    depth += 1
                elif text[j] == "}":
                    depth -= 1
                elif text[j] == "\\":
                    j += 1
                j += 1
            if depth:
                return "", False, []
            body = text[i + 2:j - 1]
            if not _RO_INTERP.fullmatch(body):
                return "", False, []
            bodies.append(body)
            out.append("__RO_INTERP__")
            i = j
            continue
        # round-99 / C7: BRACELESS GString interpolation `$name` / `$name.prop`.
        #   A bare `$` followed by whitespace, a quote or punctuation is plain
        #   text and is copied verbatim. Anything that LOOKS like an identifier
        #   must fullmatch the same _RO_INTERP whitelist, or the whole block is
        #   refused (ok=False) so it keeps its ORIGINAL text in the comparison.
        if text[i] == "$" and i + 1 < n and (text[i + 1].isalpha() or text[i + 1] == "_"):
            j = i + 1
            while j < n and (text[j].isalnum() or text[j] == "_"):
                j += 1
            while j + 1 < n and text[j] == "." and (text[j + 1].isalpha() or text[j + 1] == "_"):
                j += 1
                while j < n and (text[j].isalnum() or text[j] == "_"):
                    j += 1
            body = text[i + 1:j]
            if not _RO_INTERP.fullmatch(body):
                return "", False, []
            bodies.append(body)
            out.append("__RO_INTERP__")
            i = j
            continue
        out.append(text[i])
        i += 1
    return "".join(out), True, bodies


def _group_statements(body: str):
    """Group lines into logical statements. A continuation prefix can ONLY
    extend the most recent group; it can never create a standalone ignored
    line. Returns a list of single strings (or None if unbalanced)."""
    groups = []
    for raw in body.splitlines():
        line = raw.strip()
        if not line:
            continue
        if groups and line.startswith(_CONT_START):
            groups[-1].append(line)
        else:
            groups.append([line])
    # Verify brace/paren/bracket balance of each merged statement.
    for g in groups:
        s = " ".join(g)
        pairs = {")": "(", "]": "[", "}": "{"}
        stack = []
        quote = None
        k = 0
        while k < len(s):
            ch = s[k]
            if quote:
                if ch == "\\":
                    k += 2
                    continue
                if ch == quote:
                    quote = None
            elif ch in ('"', "'"):
                quote = ch
            elif ch in "([{":
                stack.append(ch)
            elif ch in ")]}":
                if not stack or stack.pop() != pairs[ch]:
                    return None
            k += 1
        if quote or stack:
            return None
    return [" ".join(g) for g in groups]


def _fallback_block_end(text: str, brace: int):
    """Index of the `}` closing the `{` at `brace`.

    String-literal aware: a `}` inside a warning message must NOT close the
    block early. `"${...}"` interpolations are consumed as one unit so their
    braces do not corrupt the depth counter. Returns None for an unbalanced
    block (the caller then leaves it untouched, which fails the comparison).
    """
    depth = 0
    i, n = brace, len(text)
    while i < n:
        ch = text[i]
        if ch in ('"', "'"):
            quote = ch
            i += 1
            while i < n:
                if text[i] == "\\":
                    i += 2
                    continue
                if quote == '"' and text[i:i + 2] == "${":
                    i += 2
                    level = 1
                    while i < n and level:
                        if text[i] == "{":
                            level += 1
                        elif text[i] == "}":
                            level -= 1
                        elif text[i] == "\\":
                            i += 1
                        i += 1
                    continue
                if text[i] == quote:
                    i += 1
                    break
                i += 1
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return None


def _normalize_fallback_warnings(effective: str) -> str:
    """Normalize ONLY fully verified diagnostic blocks.

    For each `if (usingFallbackVersion) { ... }`:
      * group the body into logical statements;
      * validate EVERY (unescaped) interpolation as read-only;
      * every statement must fullmatch a pure warning print or one of the
        two complete diagnostic `def` forms;
      * warnings contribute ONE token each that KEEPS THE OUTPUT SINK
        (FIX-40), so both the statement COUNT and the logging method/level
        still participate in the comparison; only the message body is free;
      * diagnostic defs stay invisible to the token stream (so the fixed
        base remains comparable) but a DUPLICATE def name refuses
        normalization (FIX-41);
      * ANYTHING else -> print a diagnostic and leave the ENTIRE block
        verbatim. The fixed base carries the original block, so check 12
        sees the executable difference and rejects it.
    """
    matches = list(_FALLBACK_IF.finditer(effective))
    if not matches:
        return effective
    result = effective
    # From the END backwards so earlier offsets remain valid.
    for match in reversed(matches):
        brace = match.end() - 1
        end = _fallback_block_end(result, brace)
        if end is None:
            continue
        body = result[brace + 1:end]
        statements = _group_statements(body)
        if statements is None:
            print("FALLBACK_BLOCK_NOT_NORMALIZED: unbalanced statement inside "
                  "if (usingFallbackVersion)")
            continue
        sinks = []
        seen_defs = set()
        # round-89 (CodeRabbit 11:06): a diagnostic def can be REMOVED while
        #   its interpolation survives in a warning. The old code only
        #   rejected DUPLICATE defs, so deleting `def fallbackReason` produced
        #   the same five <WARNING:println> tokens and check 12 stayed green --
        #   yet Groovy reads an unbound variable on the fallback path at
        #   configuration time. Collect local references and require every
        #   referenced diagnostic local to be defined in this very block.
        referenced_defs = set()
        verified = True
        for stmt in statements:
            clean, ok, interp_bodies = _replace_readonly_interpolations(stmt)
            if not ok:
                verified = False
                break
            for body in interp_bodies:
                for name in ("missingKeys", "fallbackReason"):
                    if re.search(r"\b" + name + r"\b", body):
                        referenced_defs.add(name)
            # Interpolation bodies ARE executable code: secondary scan here.
            # _RO_INTERP.fullmatch is the primary guarantee; this is only
            # defence-in-depth if the whitelist is ever relaxed.
            if any(_DANGEROUS.search(body) for body in interp_bodies):
                verified = False
                break
            warning = _WARNING_STMT.fullmatch(clean)
            if warning:
                # Do NOT scan _DANGEROUS over `clean`: the literal warning
                # text is FREE-FORM. A message mentioning "compileSdk" or a
                # legitimate `System.out.println` must still be allowed.
                sinks.append(warning.group("sink"))
                continue
            # Anything that is not a pure warning print is CODE. Scan it.
            if _DANGEROUS.search(clean):
                verified = False
                break
            if _DIAG_MISSINGKEYS.fullmatch(clean):
                # FIX-41: Groovy rejects a second `def missingKeys` in the
                #   same scope at configuration time; hiding it would let a
                #   build-breaking change slip past check 12.
                if "missingKeys" in seen_defs:
                    verified = False
                    break
                seen_defs.add("missingKeys")
                continue
            if _DIAG_FALLBACKREASON.fullmatch(clean):
                if "fallbackReason" in seen_defs:
                    verified = False
                    break
                seen_defs.add("fallbackReason")
                continue
            # Same-line `; something()`, renamed def, standalone string,
            # assignment, extra call, unknown statement...
            verified = False
            break
        # round-89: every referenced diagnostic local MUST have a definition
        #   in this block. `computedVersionName`, `versionPropsFile` etc. are
        #   script-level bindings and are deliberately NOT tracked here.
        undefined = sorted(referenced_defs - seen_defs)
        if undefined:
            print("FALLBACK_BLOCK_NOT_NORMALIZED: warning references undefined "
                  "diagnostic local(s): " + ", ".join(undefined))
            verified = False
        if not verified:
            print("FALLBACK_BLOCK_NOT_NORMALIZED: an unverified or dangerous "
                  "statement is present inside if (usingFallbackVersion); the "
                  "whole block keeps participating in the build.gradle comparison")
            continue
        normalized = ("if (usingFallbackVersion) {"
                      + "".join("\n<WARNING:" + sink + ">" for sink in sinks)
                      + "\n}")
        result = result[:match.start()] + normalized + result[end + 1:]
    return result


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


def _continues_line(line: str) -> bool:
    """True when a natural line ends with an ODD number of backslashes — the
    Java Properties continuation marker."""
    count = 0
    for character in reversed(line):
        if character != "\\":
            break
        count += 1
    return count % 2 == 1


def _properties_natural_lines(source: str) -> list[str]:
    """v1.2.3 round-82 (CodeRabbit PR#60 Minor): java.util.Properties ends a
    natural line ONLY at CR, LF, or CRLF — str.splitlines() additionally
    splits on vertical tab, form feed, U+001C..U+001E, NEL, U+2028 and
    U+2029. A '#' followed by a form feed inserted before an active property
    made splitlines() see a lone comment line plus the property line (the
    filter dropped the '#' line and kept the property — effective form
    unchanged), while Properties reads ONE natural line starting with '#'
    — the whole property silently left the effective form as a comment.
    Split on exactly the three terminators so the comparison sees the real
    configuration.
    """
    return re.split(r"\r\n|\r|\n", source)


def effective_properties(source: str) -> str:
    """v1.2.3 round-80 (CodeRabbit PR#60 re-review): the EFFECTIVE form of a
    Java-properties file — comment lines (# / !) and blank lines removed, every
    active key=value line kept verbatim. Round-79 asserted gradle.properties
    with substring checks: keeping
    `org.gradle.java.installations.auto-download=false` in a comment while
    adding an ACTIVE `...=true` passed the gate while the configuration had
    actually changed. The effective comparison rejects that and still lets the
    round-79 comment corrections through.

    v1.2.3 round-81 (CodeRabbit PR#60 #3): comment recognition now works on
    LOGICAL lines, not natural lines. A natural line ending in an odd number
    of backslashes continues the logical line — java.util.Properties folds the
    following natural lines into the property VALUE, even when they begin with
    '#' (gradle.properties' org.gradle.jvmargs is written with backslash
    continuations). The round-80 filter dropped any natural line starting
    with '#', so a `# note` inserted AFTER a continuation backslash vanished
    from the effective form on both sides of the comparison while the parsed
    value actually changed (every JVM arg after the note left the property)
    — the gate would have waved real configuration changes through. Natural
    lines inside a continuation are now kept verbatim; the # / ! test applies
    only to the FIRST natural line of each logical line, so independent
    comment edits still pass unchanged.

    v1.2.3 round-82 (CodeRabbit PR#60 Minor): natural lines are split ONLY on
    the three Properties terminators (see _properties_natural_lines), and the
    blank/comment test strips only the whitespace Properties itself skips
    before a comment marker — space, tab, and form feed — instead of
    str.strip()/lstrip(), which treat vertical tab / U+001C as leading
    whitespace and misclassify lines Properties reads as active keys.
    Independent comment edits still pass unchanged.
    """
    kept: list[str] = []
    continuing = False
    for line in _properties_natural_lines(source):
        first = line.lstrip(" \t\f")
        if continuing:
            # Natural line inside a logical line's value — never a comment;
            # kept verbatim so value changes stay visible to the comparison.
            kept.append(line)
        elif first and first[0] not in "#!":
            kept.append(line)
        else:
            # A comment or blank first natural line starts nothing; it also
            # terminates any dangling continuation state conservatively.
            continuing = False
            continue
        continuing = _continues_line(line)
    return "\n".join(kept)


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


def v124_bump_normalize(effective: str) -> str:
    """v1.2.4 round-83: the ONLY sanctioned effective-form difference against
    the fixed base is the release version bump itself — the two fallback
    literals (VERSION_PATCH ?: "4", VERSION_BUILD ?: "124") and the fallback
    warning string. Mapping exactly these three edits back to their base
    forms keeps every dependency, task and other configuration line guarded;
    any other effective change still fails the comparison."""
    return (effective
            .replace('?: "4").toInteger()', '?: "3").toInteger()')
            .replace('?: "124").toInteger()', '?: "123").toInteger()')
            .replace('USING FALLBACK VERSION 1.2.4', 'USING FALLBACK VERSION 1.2.3'))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default=os.environ.get("REGALIA_R77_BASE"),
                        help="fixed external f783179 source tree; never the current HEAD")
    args = parser.parse_args()
    if not args.base:
        raise SystemExit("REGALIA_R77_BASE or --base is required")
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
    check("unchanged build dependencies and configuration", all(text(rel) == base_text(rel) for rel in build_files))
    check("build.gradle effective dependencies and configuration unchanged",
          v124_bump_normalize(effective_gradle_script(text("build.gradle"))) == effective_gradle_script(base_text("build.gradle")))
    check("gradle.properties effective configuration unchanged",
          effective_properties(text("gradle.properties")) == effective_properties(base_text("gradle.properties")))
    build = text("build.gradle")
    check("SDK/NDK contract", all(s in build for s in ('compileSdk 35', 'minSdk 23', 'targetSdk 35', 'ndkVersion "27.2.12479018"')))
    version = text("version.properties")
    components = {k: int(v) for k, v in re.findall(r"(?m)^(VERSION_(?:MAJOR|MINOR|PATCH|BUILD))=(\d+)$", version)}
    computed_code = max(components.get("VERSION_BUILD", 0), components.get("VERSION_MAJOR", 0) * 10000 + components.get("VERSION_MINOR", 0) * 100 + components.get("VERSION_PATCH", 0))
    version_name = f"{components.get('VERSION_MAJOR')}.{components.get('VERSION_MINOR')}.{components.get('VERSION_PATCH')}"
    # v1.2.4 round-83: release pin follows the current version (10203/1.2.3 -> 10204/1.2.4).
    check("version contract", computed_code == 10204 and version_name == "1.2.4")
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
    check("mixed license count updated", "java/*.java (16 files, Mixed AGPL v3 and GPL v3; see per-file ledger)" in text("src/main/README.license"))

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
        # v1.2.4 round-85 (PR #64 review): aligned with v11 — stats.html
        #   carries the paste-import invalidation call
        #   (AndroidBridge.statsCancelPendingImports) for the StatsActivity
        #   import-generation guard.
        "src/main/assets/stats.html",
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
        # v1.2.4 round-96 (W0-1 / VER-01): the v1 watchdog harness is a
        #   LIVING test that must express round-94's dual-clock semantics.
        #   This path is not in any allowed_prefix and was absent from the
        #   fixed-base allowlist, so editing it would be OUT_OF_SCOPE.
        #   RANGE REGISTRATION only — NOT a security relaxation; check()
        #   counts stay 27/38.
        "verifier/v1/eval-stale-harness.js",
        # v1.2.4 round-84 (R77 residual-fix round): the JS modules carrying the
        #   BUG-01 request-epoch invalidation, BUG-02 executeMove validation,
        #   BUG-03 heartbeat guard, BUG-04 byte budget, BUG-09 ep validation
        #   and ROB-08 monotonic clock join the allowed boundary. All five
        #   round-84 Java files are listed in allowed_java above and here so
        #   the out-of-scope boundary keeps covering them.
        "src/main/assets/chess.src/ui-interactions.js", "src/main/assets/chess.src/tablebase.js",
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
        ".github/workflows/kimi-review.yml",
        ".kimi-review.yml",
        "docs/kimi-code-reviewer-setup.md",
        # v1.2.4 round-100: docs/README.license joins the allowed boundary.
        #   RANGE REGISTRATION only - the 27 / 38 check counts are unchanged and
        #   no security assertion is relaxed. docs/ previously had no license
        #   record; see docs/README.license for the classification.
        "docs/README.license",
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
                        "verifier/v9/", "verifier/v10/", "verifier/v11/", "verifier/v13/", "verifier/runs/")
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
    staged = staged_manifest_paths()
    unverified_staged = sorted(p for p in staged if p not in tracked)
    if unverified_staged:
        print("STAGED_NOT_IN_GATE_INDEX " +
              "\nSTAGED_NOT_IN_GATE_INDEX ".join(unverified_staged))
    candidates = sorted(tracked | staged)
    forbidden_tracked = [p for p in candidates
                         if is_forbidden_engine_or_signing_path(p)]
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
    if not (checks == 38):
        raise SystemExit("FAIL: " + str(checks))
    print(f"SOURCE-V13-GATE OK ({checks} checks), fixed_base={base}")


if __name__ == "__main__":
    main()
