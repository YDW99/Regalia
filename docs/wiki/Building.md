# 从源码构建

> **适用范围**：v1.2.4 (versionCode 10204) · `upload` 分支 @ `7906f616`
> **事实来源**：`build.gradle`、`build-chess.py`、`version.properties`
> **最后核对**：2026-12-05 · 核对方式：`grep -nE "compileSdk|minSdk|ndkVersion|abiFilters" build.gradle`

<!-- AI-GEN: AI assisted. This document was AI-assisted and has been
     reviewed for AGPL v3 compliance. -->

## 一句话结论

构建 = 放好引擎二进制 → 生成 `chess.html` → `./gradlew assembleRelease`。引擎二进制**不在仓库里**，必须先下载。

## 环境要求

| 项 | 版本 | 来源 |
|---|---|---|
| JDK | **17**（`build.gradle` 的 `sourceCompatibility`/`targetCompatibility` 均为 `JavaVersion.VERSION_17`） | `build.gradle` |
| Gradle | 8.11.1（wrapper 自带，无需预装） | `gradle/wrapper/gradle-wrapper.properties` |
| Android SDK | API 35（Android 15）；本项目实际构建用 **Build-Tools 35.0.0** | `build.gradle` |
| NDK | 27.2.12479018 | `build.gradle` `ndkVersion` |
| CMake | 3.31.6 | — |
| 架构 | 仅 `arm64-v8a` | `build.gradle` `abiFilters` |

> ⚠️ `gradle.properties` 只声明 `org.gradle.java.installations.auto-detect=true` / `auto-download=false`，**不钉 JDK 版本**；语言级由 `build.gradle` 的 `JavaVersion.VERSION_17` 决定。若 `javac` 版本不符，构建会在 `compileReleaseJavaWithJavac` 阶段失败——先确认 `java -version`。
>
> ⚠️ **Gradle 会「假成功」（round-110 实测）**：从上一轮复制工作树后，`assembleRelease` 可能报 `BUILD SUCCESSFUL` 但 **APK 完全没重编**（sha 与 mtime 都没变）。**必须核对 APK 的 sha256 / mtime / 新符号三者**，不能只看 `BUILD SUCCESSFUL`。

## 三步构建

### 1. 放置引擎二进制

引擎**不在仓库内**，`src/main/jniLibs/` 目录当前不存在。下载 Stockfish 19 的 arm64-universal 版本：

```bash
# 官方 sf_19 发布页的 arm64 通用包（sf_17 起不再分变体）
https://github.com/official-stockfish/Stockfish/releases/download/sf_19/stockfish-android-arm64-universal.tar.gz
```

解压后把可执行文件改名为 `libstockfish.so` 放到：

```
src/main/jniLibs/arm64-v8a/libstockfish.so
```

**必须改名**：Android 的 `System.loadLibrary` / `nativeLibraryDir` 按 `.so` 约定解析，该文件其实就是 Stockfish 的 ELF 可执行文件。

引擎指纹（`verifier/v13/source_archive.py` 钉住的值）：

```
SHA-256  ffd8fc2004d3d19f9fdab95d84c92709aea92e8d3af405eda0b281b23cf1daf8
大小    100,695,968 字节
```

### 2. 生成 `chess.html`

```bash
python3 build-chess.py
```

**跑两次，结果必须逐字节一致**——这是构建契约的一部分，脚本据此保证可复现：

```bash
cp src/main/assets/chess.html /tmp/c.html
python3 build-chess.py
cmp /tmp/c.html src/main/assets/chess.html && echo "确定性 OK"
```

### 3. 构建 APK

```bash
./gradlew assembleRelease
```

产物在 `build/outputs/apk/release/`。

Debug 构建带 `.debug` applicationId 与 `-debug` 版本名后缀，**可与 release 版本共存安装**。

## 签名

Release 构建**没有密钥时直接失败**（不会静默产出 unsigned APK）。配置方式二选一：

**环境变量**（推荐，不落盘）：

```bash
export RELEASE_KEYSTORE_PATH=/path/to/release.keystore
export RELEASE_KEYSTORE_PASSWORD=...
export RELEASE_KEY_ALIAS=...
export RELEASE_KEY_PASSWORD=...
```

**或** `keystore.properties` 文件（已在 `.gitignore` 中）：

```properties
releaseKeystorePath=/path/to/release.keystore
releaseKeystorePassword=...
releaseKeyAlias=...
releaseKeyPassword=...
```

若两者都没有，构建会打印明确错误提示，而不是给出一个让人困惑的 "keystore load error"。

> **签名密钥换过**：v1.2.3 round-21 起发布签名证书已更换，指纹与旧版本不同。Android 不允许跨签名证书原地升级。**只有在安装器明确报签名不匹配时**，才需要先卸载旧版再装新版——卸载会删除本地数据（存档、PGN 缓存、设置），请先导出。

## 源码包不含什么

源码 ZIP 会排除机器相关与生成物：

- `build/`、`.gradle/`、`.cxx/` —— 构建输出与缓存
- `local.properties` —— 你的 SDK 路径
- `lint-baseline.xml` —— 首次 `lintVitalRelease` 时重新生成
- `src/main/jniLibs/` —— 引擎二进制（见上文步骤 1）
- `*.keystore`、`keystore.properties` —— 签名材料
- `.git/`、`.idea/` —— VCS / IDE 元数据

**`version.properties` 会被包含**——它只含版本分量、无密钥，且是版本号的唯一真源。

## 排障

| 症状 | 原因与处理 |
|---|---|
| `keystore load error` | 密钥未配置。设 `RELEASE_*` 环境变量或建 `keystore.properties` |
| `CMake/ninja "manifest still dirty after 100 tries"` | 源文件时间戳在未来（常见于用 `unzip` 解压保留了错误时间）。修正文件时间戳 |
| `compileReleaseJavaWithJavac` 失败 | JDK 版本不符，见上文环境要求 |
| 构建产物与 `chess.html` 不一致 | `chess.html` 是生成物。跑 `python3 build-chess.py` 重新生成后再构建 |
| `adb install` 报签名不匹配 | 见上文「签名」段落 |

## 版本号

`version.properties` 是版本号的唯一真源：

```
VERSION_MAJOR=1
VERSION_MINOR=2
VERSION_PATCH=4
VERSION_BUILD=124
```

`build.gradle` 计算：`versionCode = max(VERSION_BUILD, MAJOR*10000 + MINOR*100 + PATCH)` = `max(124, 10204)` = **10204**，`versionName` = **1.2.4**。这样设计保证 versionCode **永不回退**（应用商店会拒绝非单调递增的 versionCode）。

## 相关页面

- [架构](Architecture) · [代码地图](Code-Map) · [验证与门禁](Verification)
- [贡献指南](Contributing) · [发布索引](Releases)
