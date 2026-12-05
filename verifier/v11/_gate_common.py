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

"""v1.2.4 round-109 (7.6): the normalizer / validator mechanism shared by
verifier/v11/source-gate.py and verifier/v13/source-gate.py.

Every name here was byte-identical in both gates before the extraction. The
per-gate parts stay where they are on purpose: check() and the checks counter
(the 27 / 38 statement-level contract), effective_gradle_script(), git(),
git_paths(), manifest_permissions() and main() all differ between the two
generations and MUST NOT be unified here.

v1.2.4 round-112 (F-04): the forbidden-suffix CONTRACT and the candidate
collection join that shared mechanism. Both gates had grown a byte-identical
262-line copy of the same mechanism; the copy is gone and the single
implementation below is PARAMETERIZED: each gate passes its OWN suffix
tuple and its OWN predicate, so the shared code never decides what is
refused -- it only carries the mechanism.
"""
from __future__ import annotations

import hashlib
import re
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Callable

ROOT = Path(__file__).resolve().parents[2]
_CONT_START = ("?", ":", ".", "+", "&&", "||", ",")
_DANGEROUS = re.compile(
    r"\bthrow\b"
    r"|\bnew\s+[A-Z]"
    r"|System\.exit|\bexit\s*\(|ProcessBuilder|Runtime\.getRuntime"
    r"|compileSdk|minSdk|targetSdk|ndkVersion|buildToolsVersion"
    r"|\bdependencies\b|apply\s+plugin|\btasks\s*\.|\btask\s+\w+"
    r"|System\.setProperty|\bdelete\s*\(|\bexec\s*\{|fileTree\s*\("
    r"|debugFlag\s*=|ext\.|\bSystem\s*\.|\bRuntime\s*\."
)
_DIAG_FALLBACKREASON = re.compile(
    r"def fallbackReason = !versionPropsFile\.exists\(\)\s*"
    r"\? \"version\.properties NOT FOUND at __RO_INTERP__\"\s*"
    r": \"version\.properties is INCOMPLETE — missing or blank: "
    r"__RO_INTERP__\""
)
_DIAG_MISSINGKEYS = re.compile(
    r"def missingKeys = !versionPropsFile\.exists\(\)\s*"
    r"\? \[\]\s*"
    r": requiredVersionKeys\.findAll \{ key -> "
    r"!versionProps\.getProperty\(key\)\?\.trim\(\) \}"
)
_DIAG_START = re.compile(r"def\s+(?:missingKeys|fallbackReason)\s*=")
_FALLBACK_IF = re.compile(r"if\s*\(\s*usingFallbackVersion\s*\)\s*\{")
_NSC_EFFECTIVE_SHA = "eec3bc3a30987422e7dac8533ee843dc3dc9572fd70cb9fb3c62da8f49b1388d"
_RO_INTERP = re.compile(
    r"\s*(?:"
    r"computedVersionName|computedVersionCode|versionPropsFile|fallbackReason|missingKeys"
    r"|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\.join\(\s*'(?:[^'\\]|\\.)*'\s*\)"
    r")\s*"
)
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
def _continues_line(line: str) -> bool:
    """True when a natural line ends with an ODD number of backslashes — the
    Java Properties continuation marker."""
    count = 0
    for character in reversed(line):
        if character != "\\":
            break
        count += 1
    return count % 2 == 1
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
def _ends_inside_single_line_string(line: str) -> bool:
    """True when line ends while still inside a PLAIN Groovy string literal.

    round-110 (CodeRabbit PR#68): a plain '...' / "..." string may not span a
    newline -- Groovy rejects it at parse time. The statement grouper joins a
    continuation line onto the previous one with a single space, which DELETES
    that newline and turns the illegal form into a legal-looking one; both gates
    then emit the same <WARNING:...> token and check 12 stays green on a
    build-breaking change. Triple-quoted strings MAY legally span lines and are
    therefore NOT counted.
    """
    i, n = 0, len(line)
    quote = None
    while i < n:
        ch = line[i]
        if quote is None:
            triple = line[i:i + 3]
            if triple in ('"""', "'''"):
                quote = triple
                i += 3
                continue
            if ch in ('"', "'"):
                quote = ch
                i += 1
                continue
            i += 1
            continue
        if len(quote) == 3:
            if line.startswith(quote, i):
                quote = None
                i += 3
                continue
            if ch == "\\":
                i += 2
                continue
            i += 1
            continue
        if ch == "\\":
            i += 2
            continue
        if ch == quote:
            quote = None
        i += 1
    return quote in ('"', "'")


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
    # round-110 (CR-C1): a merged group must not have joined a line that ends
    #   inside a plain string literal -- the join deletes the newline that made
    #   the form illegal, so the normalizer would accept a build-breaking edit.
    for g in groups:
        for line in g[:-1]:
            if _ends_inside_single_line_string(line):
                return None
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
        # round-109 (B-04): record the ORDER of the diagnostic defs. FIX-41
        #   rejects duplicates and FIX-44 rejects deletions, but a REORDER is
        #   invisible to a set -- and Groovy resolves a `def` local only after
        #   its declaration, so swapping the two turns ${fallbackReason} into an
        #   unbound property (MissingPropertyException at configuration time).
        def_order: list[str] = []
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
                def_order.append("missingKeys")
                continue
            if _DIAG_FALLBACKREASON.fullmatch(clean):
                if "fallbackReason" in seen_defs:
                    verified = False
                    break
                seen_defs.add("fallbackReason")
                def_order.append("fallbackReason")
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
        # round-109 (B-04): require the observed def order to be a subsequence
        #   of the canonical ("missingKeys", "fallbackReason"). An empty order
        #   (the fixed f783179 baseline has no diagnostic defs at all) passes.
        _canonical = ("missingKeys", "fallbackReason")
        _it = iter(_canonical)
        if not all(name in _it for name in def_order):
            print("FALLBACK_BLOCK_NOT_NORMALIZED: diagnostic def order is not a "
                  "subsequence of " + ", ".join(_canonical) + ": "
                  + ", ".join(def_order))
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
def _nsc_effective_sha(raw: bytes) -> str:
    # round-97 (A08): parse the RAW bytes first. ElementTree ignores
    #   comments, so a genuine comment-only edit still passes, while a
    #   malformed document (e.g. a comment spliced into a tag name) can
    #   no longer be 'washed back' into the pinned effective SHA.
    ET.fromstring(raw)
    s = re.sub(r'<!--.*?-->', '', raw.decode('utf-8'), flags=re.S)
    s = re.sub(r'\s+', ' ', s).strip()
    return hashlib.sha256(s.encode('utf-8')).hexdigest()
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
    quote = None          # round-110 (CR-C2): None | '"' | "'"
    while i < n:
        ch = text[i]
        # round-110 (CR-C2): track the string state so a bare dollar sign can be
        #   judged against the string type it appears in.
        if quote is None and ch in ('"', "'"):
            quote = ch
            out.append(ch)
            i += 1
            continue
        if quote is not None and ch == quote:
            quote = None
            out.append(ch)
            i += 1
            continue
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
        # round-110 (CR-C2): an UNESCAPED dollar sign inside a DOUBLE-quoted string
        #   that starts neither a brace interpolation nor an identifier one is a
        #   Groovy parse error ("illegal string body character after dollar sign").
        #   The old code copied it verbatim, _WARNING_STMT then accepted the
        #   statement and both gates emitted the same token -- a build-breaking edit
        #   stayed invisible. Refuse the whole block so the ORIGINAL text is
        #   compared. A dollar sign inside a SINGLE-quoted string is literal and
        #   stays allowed.
        if ch == "$" and quote == '"':
            return "", False, []
        out.append(text[i])
        i += 1
    return "".join(out), True, bodies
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
def text(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")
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


# ---------------------------------------------------------------------------
# v1.2.4 round-112 (F-04): the forbidden-suffix contract and the candidate
# collection -- shared by verifier/v11/source-gate.py and
# verifier/v13/source-gate.py.
#
# TRUST BOUNDARY: each gate defines its OWN suffix tuple IN PLACE (the
# trusted side of the boundary) and passes it in here together with the
# sibling source_archive set, which belongs to the tree UNDER VERIFICATION
# and may therefore only ever be READ -- to detect drift, never to decide
# what the gate refuses. Weakening source_archive.py therefore cannot make
# the gate accept a .p12; adding a suffix there makes the gate refuse to
# run at all.
# ---------------------------------------------------------------------------


def _parse_stage_manifest(manifest: str) -> set[str]:
    """The `:(literal)` paths carried by a stage manifest.

    Split out of the gates' staged_manifest_paths() so the F-04
    negative-space tests can exercise the parser in memory, without a
    manifest file on disk.
    """
    paths: set[str] = set()
    for line in manifest.splitlines():
        if not line.strip():
            continue
        if not line.startswith(":(literal)"):
            raise SystemExit(
                f"FAIL: unexpected pathspec in stage manifest: {line!r}")
        paths.add(line[len(":(literal)"):])
    return paths


def forbidden_suffix_contract_violations(
        gate_suffixes: tuple[str, ...],
        archive_suffixes: tuple[str, ...]) -> list[str]:
    """Suffixes source_archive.py forbids but the gate's own set misses.

    `gate_suffixes` is the trusted, in-place tuple of the calling gate;
    `archive_suffixes` is the set read from the sibling source_archive
    module, i.e. from the tree under verification. Only the DIFFERENCE is
    reported -- the gate never adopts the archive's set.
    """
    return sorted(set(archive_suffixes) - set(gate_suffixes))


def assert_forbidden_suffix_contract(
        gate_suffixes: tuple[str, ...],
        archive_suffixes: tuple[str, ...]) -> None:
    """Fail closed when the gate's suffix set stops covering source_archive's.

    A STATIC contract, not a per-tree assertion: it adds NO statement-level
    assertion, so the 27 / 38 counts stay exactly as they are. `raise
    SystemExit` (not `assert`) so `python -O` cannot strip the guard -- the
    repo convention since round-59.
    """
    violations = forbidden_suffix_contract_violations(gate_suffixes,
                                                      archive_suffixes)
    if violations:
        raise SystemExit(
            "FAIL: gate forbidden-suffix set does not cover source_archive: "
            + ", ".join(violations))
    print(f"FORBIDDEN_SUFFIX_CONTRACT ok gate={len(gate_suffixes)} "
          f"source_archive={len(set(archive_suffixes))}")


def forbidden_material_in_candidates(
        tracked: set[str], staged: set[str],
        predicate: Callable[[str], bool]) -> tuple[list[str], list[str]]:
    """The forbidden paths among tracked UNION staged, plus the staged paths
    the gate index never saw.

    The PREDICATE is supplied by the calling gate: it is that gate's own
    `is_forbidden_engine_or_signing_path`, bound to the suffix tuple the
    gate defines in place. The shared mechanism therefore never re-decides
    what is forbidden.
    """
    candidates = sorted(tracked | staged)
    forbidden = [path for path in candidates if predicate(path)]
    unverified = sorted(path for path in staged if path not in tracked)
    return forbidden, unverified
