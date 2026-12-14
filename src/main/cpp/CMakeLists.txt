# Copyright (C) 2026 Regalia
#
# Build configuration for the engine JNI bridge shared library.
# This CMake file is original — not derived from DroidFish or any GPL v3 source.
# Note: engine_jni.cpp (built by this file) contains DroidFish-derived code under GPL v3.
#
# AI-GEN: AI assisted
# This code was AI-assisted and has been reviewed for AGPL v3 compliance.
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU Affero General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.

# v1.2.3 round-44 (F8): aligned with build.gradle's pinned `version "3.31.6+"`
#   (previously 3.22.1 — inconsistent with the enforced toolchain floor).
cmake_minimum_required(VERSION 3.31.6)

project("engine_bridge")

# Build the engine JNI bridge as a shared library
add_library(engine_bridge SHARED
    engine_jni.cpp
)

# v1.0.2 REDUNDANCY (audit): removed `dl` link — the dlopen/dlsym engine-loading
# code was deleted from engine_jni.cpp in v1.0.2 (dead since v18.5.0 removed
# engine import). v1.2.3 round-79 (RED-01③) correction: nativeRenice was since
# deleted as well (engine_jni.cpp dropped its JNI binding; StockfishNative
# dropped the declaration) — only nativeChmod remains, which uses only libc
# (sys/stat.h) and liblog. sys/resource.h is no longer included.
target_link_libraries(engine_bridge
    android
    log
)

# Set C++ standard.
# v1.2.3 P1 (Round 17 P1-6): Aligned with build.gradle's `-std=c++20` cppFlag.
#   Previously this declared cxx_std_17 while build.gradle passed -std=c++20
#   via cppFlags — the cppFlag wins on the command line, so the actual build
#   used C++20, but the discrepancy was misleading and could mask real
#   standard-mismatch errors in the future. C++20 is the de-facto standard
#   for NDK r27 + AGP 8.7.3 and is a strict superset of C++17, so this
#   change is behavior-preserving for the existing engine_jni.cpp code.
target_compile_features(engine_bridge PRIVATE cxx_std_20)

# v1.0.8 PHASE 30: Suppress linker warnings when mixing objects with different
# page-alignment requirements; this flag silences false-positive mismatch
# warnings during the transition period.
if(ANDROID)
    target_link_options(engine_bridge PRIVATE
        -Wl,--no-warn-mismatch
    )
endif()

# v1.2.4 round-100 (T-55): 16 KB page-size support for Android 15+ / HyperOS 3.
#   The PHASE 30 comment above claimed "NDK r27 produces 16KB-aligned .so by
#   default". That is FALSE and was disproved by measurement on the round-100
#   release APK: libengine_bridge.so shipped with BOTH PT_LOAD segments at
#   p_align=0x1000 (4 KB), while only libc++_shared.so (NDK-provided) was at
#   0x4000. A 4 KB-only PT_LOAD cannot be mapped on a 16 KB-page device, so the
#   bridge would fail to load there.
#   -z max-page-size=16384 raises the PT_LOAD p_align to 16 KB. It changes no
#   code and no symbol — only segment alignment.
if(ANDROID)
    target_link_options(engine_bridge PRIVATE
        -Wl,-z,max-page-size=16384
    )
endif()

# KNOWN LIMITATION (round-100, cannot be fixed here): libstockfish.so is the
#   OFFICIAL Stockfish sf_19 prebuilt asset, pinned by SHA-256
#   ffd8fc2004d3d19f9fdab95d84c92709aea92e8d3af405eda0b281b23cf1daf8
#   (100,695,968 B) and by the project rule "渠道可变、成员字节不可变".
#   Its PT_LOAD segments are 3x 0x1000 + 1x 0x4000, i.e. NOT 16 KB-clean.
#   Re-linking it would change its bytes and break the engine identity gate,
#   so it is left untouched. Closing that gap requires either an upstream
#   Stockfish rebuild with -z max-page-size=16384 plus a new engine pin, or an
#   explicit project decision to relax the pin. See BUILDING.md.
#   v1.2.4 round-124: measured again — two PT_LOAD segments are not congruent
#   modulo 16384, so the binary lacks NATIVE 16 KB alignment. Android's 16 KB
#   compatibility mode may still load some such apps; that is untested here and
#   not promised. Decision: keep the pinned binary; 16 KB devices are unsupported.
