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

"""Round-72 source gate with an independent pre-round-71 comparison baseline."""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import re
import subprocess
import sys
import xml.etree.ElementTree as ET

from source_archive import protected_license_metadata

DEFAULT_BASE = "f78317919818a02c1fa169a99b85cad6ebf8a1fe"
ROUND72_START = "a245de549b473812aa36f0158f3f8b1a98a4a3e5"
ROOT = Path(__file__).resolve().parents[2]
checks = 0


def check(name: str, condition: bool) -> None:
    global checks
    checks += 1
    if not condition:
        raise AssertionError(name)
    print(f"PASS {checks:02d}: {name}")


def git(*args: str, text: bool = True):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=text)


def git_paths(*args: str) -> set[str]:
    """v1.2.3 round-79 (CodeRabbit PR#60 #25): read NUL-separated raw paths.

    git quotes-and-escapes unusual pathnames in its text output; splitlines()
    keeps the ESCAPED text, so such a path never matched an allowlist and the
    gate mis-rejected a legitimate commit (e.g. a verifier/v11/说明.md added
    inside the allowed prefix). Callers place "-z" at its correct position in
    the argument list; entries are decoded with os.fsdecode, which round-trips
    arbitrary bytes exactly.
    """
    raw = subprocess.check_output(["git", *args], cwd=ROOT)
    return {os.fsdecode(entry) for entry in raw.split(b"\0") if entry}


def manifest_permissions(source: str) -> set[tuple[str, str, str]]:
    """v1.2.3 round-79 (CodeRabbit PR#60 #24): parse the manifest as XML.

    Compares the permission ELEMENTS — both uses-permission and
    uses-permission-sdk-23, with android:maxSdkVersion where present — instead
    of regexing only <uses-permission android:name="...">, which left an added
    sdk-23-only permission element invisible to the comparison (Android
    honors it on API 23+).
    """
    root = ET.fromstring(source)
    android = "{http://schemas.android.com/apk/res/android}"
    found: set[tuple[str, str, str]] = set()
    for tag in ("uses-permission", "uses-permission-sdk-23"):
        for element in root.iter(tag):
            name = element.get(f"{android}name") or element.get("name") or ""
            max_sdk = element.get(f"{android}maxSdkVersion") or element.get("maxSdkVersion")
            found.add((tag, name, "" if max_sdk is None else str(max_sdk)))
    return found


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
    # v1.2.4 round-87 (T-38): the FALLBACK-VERSION WARNING is a diagnostic,
    #   not configuration -- it only prints to the console and cannot change
    #   what the build produces. Its wording is therefore normalized away, so
    #   a corrected warning (the round-87 change names the computed version
    #   and the missing keys instead of a hard-coded "1.2.4") does not read as
    #   a configuration change. The block's PRESENCE is still compared, and
    #   every dependency, plugin and configuration line around it stays
    #   guarded -- a real change (a different compileSdk, a different NDK, a
    #   new dependency) still fails this check.
    #   The block is located by BRACE MATCHING (a regular expression cannot
    #   span it: the GStrings carry "${...}" interpolations whose braces
    #   would end the match early) and replaced by one canonical token.
    _match = re.search(r"if\s*\(\s*usingFallbackVersion\s*\)\s*\{", effective)
    if _match:
        _depth = 0
        _end = None
        for _index in range(_match.end() - 1, len(effective)):
            if effective[_index] == "{":
                _depth += 1
            elif effective[_index] == "}":
                _depth -= 1
                if _depth == 0:
                    _end = _index
                    break
        if _end is not None:
            effective = (effective[:_match.start()]
                         + "if (usingFallbackVersion) { <WARNING> }"
                         + effective[_end + 1:])
    return effective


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


def text(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")


def base_text(base: str, rel: str) -> str:
    return subprocess.check_output(["git", "show", f"{base}:{rel}"], cwd=ROOT).decode("utf-8")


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
    parser.add_argument("--base", default=os.environ.get("REGALIA_R71_BASE", DEFAULT_BASE),
                        help="pre-change commit; never defaults to current HEAD")
    args = parser.parse_args()
    base = git("rev-parse", "--verify", args.base + "^{commit}").strip()
    current_head = git("rev-parse", "HEAD").strip()
    check("comparison baseline is independent of current HEAD", base != current_head)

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
    pmd = text("config/pmd-ruleset.xml")
    check("project PMD ruleset preserved", "rulesets/java/quickstart.xml" in pmd and '<exclude name="ControlStatementBraces"/>' in pmd)

    byte_files = ("settings.gradle", "gradle/wrapper/gradle-wrapper.properties")
    check("unchanged build dependencies and configuration",
          all(text(rel) == base_text(base, rel) for rel in byte_files)
          and v124_bump_normalize(effective_gradle_script(text("build.gradle"))) == effective_gradle_script(base_text(base, "build.gradle"))
          and effective_properties(text("gradle.properties")) == effective_properties(base_text(base, "gradle.properties")))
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
          == manifest_permissions(base_text(base, "src/main/AndroidManifest.xml")))

    ledger = text("src/main/java/com/Regalia/README.license")
    round71 = ledger.split("v1.2.3 round-68", 1)[0]
    agpl = ("ChessApp", "ChessWebViewClient", "EngineService", "MainActivity", "RootDetector", "StabilizationHelper", "TlsSecurityHelper")
    gpl = ("EngineConfigHelper", "EngineHealthMonitor", "EngineProcessManager", "EngineSettingsHelper", "FileIoHelper", "HapticManager", "JsBridgeGateway", "PermissionHelper", "PgnCacheManager", "SafPickerHelper", "StatsActivity", "StockfishNative")
    check("AGPL seven-file ledger", "AGPL v3 (7)" in round71 and all(name in round71 for name in agpl))
    check("GPL twelve-file ledger", "GPL v3 (12)" in round71 and all(name in round71 for name in gpl))
    check("mixed license correction", "java/*.java (15 files, Mixed AGPL v3 and GPL v3; see per-file ledger)" in text("src/main/README.license"))

    license_path = ROOT / "LICENSE&NOTICE.zip"
    check("current protected license archive exists and is nonempty", license_path.is_file() and license_path.stat().st_size > 0)
    try:
        license_size, license_digest = protected_license_metadata(ROOT)
        license_ok = True
    except Exception:
        license_ok = False
    check("current protected license archive bounded scan and CRC; no historical size/hash lock", license_ok)
    print(f"CURRENT_LICENSE bytes={license_size} sha256={license_digest}")

    mobsf = text("src/main/java/.mobsf")
    active = [line for line in mobsf.splitlines() if line.strip() and not line.lstrip().startswith("#")]
    check("MobSF comment-only config and review boundary", not active and all(s in mobsf for s in ("postJsCallbackDirect", "callbackEventName", "already marked statement", "PV moves", "0/259")))
    old_names = ("_clearRestartInProgress", "_createEngineExecutor", "_safeExecute", "_compensateRacedStop", "_resetEngineRuntimeState", "_postJsCallbackDirect", "_callbackEventName", "_isHttpUrl", "_handleUrlOverride", "_applyImmersiveMode", "_applyLegacyImmersive", "_buildNotificationWithContent")
    changed_java = "".join(text(f"src/main/java/com/Regalia/{name}.java") for name in ("StockfishNative", "StatsActivity", "EngineService"))
    check("old Java identifiers absent", not any(re.search(r"(?<![A-Za-z0-9_$])" + re.escape(name) + r"(?![A-Za-z0-9_$])", changed_java) for name in old_names))

    # v1.2.3 round-81: -G. keeps only CONTENT differences — the round-77+
    #   source zips carry 0755 for every file while the GitHub baseline trees
    #   store 0644 for sources, so pure mode changes (0 insertions, 0 deletions)
    #   flooded the diff with files whose bytes are identical.
    java_diff = git_paths("diff", "--name-only", "-z", "-G.", base, "--", "src/main/java/com/Regalia")
    java_untracked = git_paths("ls-files", "--others", "--exclude-standard", "-z", "--", "src/main/java/com/Regalia")
    # v1.2.3 round-81: allowed-java set aligned with verifier/v13's boundary —
    #   rounds 77-81 reviewed: AtomicFileStore (new), PgnCacheManager,
    #   EngineSettingsHelper, FileIoHelper, TlsSecurityHelper (round-79),
    #   ChessApp (round-78 RED-02). v11 previously froze the round-72 set.
    allowed_java = {
        "src/main/java/com/Regalia/StockfishNative.java", "src/main/java/com/Regalia/StatsActivity.java",
        "src/main/java/com/Regalia/EngineService.java", "src/main/java/com/Regalia/README.license",
        "src/main/java/com/Regalia/AtomicFileStore.java", "src/main/java/com/Regalia/PgnCacheManager.java",
        "src/main/java/com/Regalia/EngineSettingsHelper.java", "src/main/java/com/Regalia/FileIoHelper.java",
        "src/main/java/com/Regalia/TlsSecurityHelper.java", "src/main/java/com/Regalia/ChessApp.java",
        # v1.2.4 round-83: version-header comment bumps only (no behavior change).
        "src/main/java/com/Regalia/MainActivity.java",
        "src/main/java/com/Regalia/ChessWebViewClient.java",
        # v1.2.4 round-84 (R77 residual-fix round): BUG-08/11/12/13,
        #   ROB-09/14, RED-02 fixes — thread contracts, JNI containment,
        #   UCI whitelist narrowing, dead-validator removal, private-dir
        #   permission semantics (see the aligned v13 gate for the full map).
        "src/main/java/com/Regalia/StabilizationHelper.java",
        "src/main/java/com/Regalia/EngineProcessManager.java",
        "src/main/java/com/Regalia/SafPickerHelper.java",
        "src/main/java/com/Regalia/JsBridgeGateway.java",
        "src/main/java/com/Regalia/PermissionHelper.java",
        # v1.2.4 round-87 (T-28): the engine-settings field writers now
        #   REPORT whether the value was accepted for persistence, and a
        #   rejected write is reported to the user (see the round-87 ledger).
        "src/main/java/com/Regalia/EngineConfigHelper.java",
    }
    check("Java changes are an allowed subset, not an exact working-tree set", (java_diff | java_untracked) <= allowed_java)

    allowed_exact = {
        ".github/workflows/codeql.yml", ".github/workflows/mobsf.yml", ".github/dependabot.yml", ".github/README.license",
        "gradlew", "src/main/README.license", "src/main/java/.mobsf", "src/main/java/com/Regalia/EngineService.java",
        "verifier/v9/round71-acceptance.md",
        "src/main/java/com/Regalia/README.license", "src/main/java/com/Regalia/StatsActivity.java",
        "src/main/java/com/Regalia/StockfishNative.java", "verifier/README.md", "verifier/runs/round70-audit.md",
        "worklog.md", "Manual/README.license", "Manual/Regalia-v1.2.3-manual-en.html", "Manual/Regalia-v1.2.3-manual-zh.html",
        "LICENSE&NOTICE.zip",  # Manual updates are allowed; never restore the old bytes.
        # v1.2.3 round-81: reviewed rounds 77-80 additions (aligned with v13):
        #   unzip channel workflow, repo-hygiene files, build-config comment
        #   corrections, rebuilt web bundle and manuals, engine-staging tooling.
        ".github/workflows/unzip-folder-optimized.yml", ".gitignore", "build.gradle", "gradle.properties",
        "src/main/AndroidManifest.xml", "src/main/cpp/CMakeLists.txt",
        "src/main/assets/README.license", "src/main/assets/chess.src/README.license",
        "src/main/assets/chess.src/ui.js", "src/main/assets/chess.html", "src/main/assets/chess.src/ai-bridge.js",
        "verifier/runs/round70-audit.md", "build-chess.py", "src/main/README.license",
        "src/main/java/com/Regalia/AtomicFileStore.java", "src/main/java/com/Regalia/PgnCacheManager.java",
        "src/main/java/com/Regalia/ChessApp.java", "src/main/java/com/Regalia/EngineSettingsHelper.java",
        # v1.2.4 round-87 (T-28): the engine-settings persistence now reports
        #   its failures (see the round-87 ledger).
        "src/main/java/com/Regalia/EngineConfigHelper.java",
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
        "src/main/java/com/Regalia/FileIoHelper.java", "src/main/java/com/Regalia/TlsSecurityHelper.java",
        "PATCH-NOTES.md", "assets/README.license",
        # v1.2.4 round-83: version bump + documentation sync — the reviewed
        #   v1.2.4 change set joins the allowed boundary (version single source
        #   of truth, root docs, JS version strings, Java version headers,
        #   renamed manuals, v3 sentinel anchor migration).
        "version.properties", "README.md", "BUILDING.md", "PRIVACY.md",
        "NOTICE", "LICENSES/README.md",
        "src/main/assets/chess.src/game-logic.js", "src/main/assets/chess.src/index.html.tpl",
        "src/main/java/com/Regalia/MainActivity.java", "src/main/java/com/Regalia/ChessWebViewClient.java",
        "Manual/Regalia-v1.2.4-manual-en.html", "Manual/Regalia-v1.2.4-manual-zh.html",
        "verifier/v3/round54-pr56-triage.js",
        # v1.2.4 round-84 (R77 residual-fix round): the BUG-01/02/03/04/09,
        #   ROB-08/BUG-06/10, FUNC-02/03/04 JS-side fixes and the five
        #   round-84 Java files join the allowed boundary (aligned with v13).
        "src/main/assets/chess.src/ui-interactions.js", "src/main/assets/chess.src/tablebase.js",
        "src/main/assets/chess.src/ui-gameflow.js",
        # v1.2.4 round-85 (PR #64 review): StatsActivity's import-generation
        #   guard required one stats.html line — the paste-import handler
        #   now calls the statsCancelPendingImports bridge method so a late
        #   file-read callback cannot overwrite freshly pasted content.
        "src/main/assets/stats.html",
        "src/main/java/com/Regalia/StabilizationHelper.java", "src/main/java/com/Regalia/EngineProcessManager.java",
        "src/main/java/com/Regalia/SafPickerHelper.java", "src/main/java/com/Regalia/JsBridgeGateway.java",
        "src/main/java/com/Regalia/PermissionHelper.java",
    }
    allowed_prefixes = ("verifier/v11/", "verifier/runs/round72", "verifier/runs/recovery-round72", "verifier/runs/v11-", "verifier/runs/2026",
                        # v1.2.3 round-81: every verifier version is a living tool;
                        # runs/ history stays append-only.
                        "verifier/v4/", "verifier/v5/", "verifier/v6/", "verifier/v7/", "verifier/v8/",
                        "verifier/v9/", "verifier/v10/", "verifier/v13/", "verifier/runs/")
    changed = git_paths("diff", "--name-only", "-z", "-G.", base)
    untracked = git_paths("ls-files", "--others", "--exclude-standard", "-z")
    all_changed = changed | untracked

    def index_mode(path: str) -> str | None:
        entry = git("ls-files", "-s", "--", path).strip()
        return entry.split()[0] if entry else None

    def tree_mode(revision: str, path: str) -> str | None:
        entry = git("ls-tree", revision, "--", path).strip()
        return entry.split()[0] if entry else None

    def inherited_unchanged(path: str) -> bool:
        try:
            inherited = subprocess.check_output(["git", "show", f"{ROUND72_START}:{path}"], cwd=ROOT)
            if (ROOT / path).read_bytes() != inherited:
                return False
        except (subprocess.CalledProcessError, OSError):
            return False
        # v1.2.3 round-79 (CodeRabbit PR#60 #26): content equality alone let a
        #   mode-only change (100644 -> 100755) pass as "unchanged" — git lists
        #   the path as changed while read_bytes() still equals the blob. The
        #   gate now requires BOTH the content and the index/tree mode to
        #   match the starting commit; unchanged content AND mode still pass.
        return index_mode(path) == tree_mode(ROUND72_START, path)

    out_of_scope = sorted(
        path for path in all_changed
        if path not in allowed_exact and not path.startswith(allowed_prefixes)
        and not inherited_unchanged(path)
    )
    check("no out-of-scope repository changes against fixed base", not out_of_scope)
    check("round-70 audit erratum appended", "round-71 ERRATUM" in text("verifier/runs/round70-audit.md"))
    check("recovery honesty record", "NOT represented as surviving" in text("verifier/runs/recovery-round71.md"))
    check("v9 marked superseded without deleting history", "superseded by v10" in text("verifier/v9/round71-acceptance.md").lower())
    check("round-72 twenty-comment triage exists", (ROOT / "verifier/runs/round72-audit.md").is_file())

    tracked = git_paths("ls-files", "-z")
    forbidden_tracked = [p for p in tracked if p.lower().startswith("src/main/jnilibs/") or p.endswith("libstockfish.so") or p.lower().endswith((".jks", ".keystore")) or p in ("keystore-info.txt", "keystore.properties", "local.properties")]
    check("no engine or signing material tracked", not forbidden_tracked)
    if not (checks == 27):
        raise SystemExit("FAIL: " + str(checks))
    print(f"SOURCE-V11-GATE OK ({checks} checks), fixed_base={base}")


if __name__ == "__main__":
    main()
