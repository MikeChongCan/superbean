# superbean

[![CI](https://github.com/MikeChongCan/superbean/actions/workflows/ci.yml/badge.svg)](https://github.com/MikeChongCan/superbean/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/demo-WebAssembly-1d5c3e.svg)](https://mikechongcan.github.io/superbean/)
[![License: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](LICENSE-MIT)
[![Releases](https://img.shields.io/github/v/release/MikeChongCan/superbean)](https://github.com/MikeChongCan/superbean/releases)

A clean-room Rust implementation of the Beancount v3 ledger engine and BQL query language, dual-licensed under **MIT OR Apache-2.0**.

`superbean` reads Beancount v3 ledgers, matches lots, executes built-in and optional Python plugins, validates balances, produces immutable snapshots, answers BQL queries, and generates SHA-256-guarded source edits. It is designed to embed cleanly in open-source or commercial Rust, CLI, desktop, Apple, Android, and Web/Node software without GPL dependencies.

Compatibility is verified against external black-box runs of Beancount 3.2.3 and beanquery 0.2.0. Parsing, booking, loading, querying, formatting, and single-directive editing are implemented. Known differences—including regular expression limits, input bounds, and display ordering—are documented in [docs/SPEC.md](docs/SPEC.md). Check diagnostics after every load; postings from failed booking steps remain inspectable through `unresolved`.

## Live WebAssembly Demo

Try `superbean` directly in your browser at **[mikechongcan.github.io/superbean](https://mikechongcan.github.io/superbean/)** — 100% local in WebAssembly, with no ledger data uploaded anywhere:

- **Single `.bean` / `.beancount` file**: Live source editing, WASM `format()`, apply & reload, and download.
- **`.zip` repository**: Zero-dependency client-side ZIP extraction (`DecompressionStream('deflate-raw')`) with CRC-32 verification, zip-slip/zip-bomb guards, and automatic top-level root stripping.
- **Local folder**: Chrome/Edge File System Access API (`showDirectoryPicker`, read-only) with automatic `webkitdirectory` fallback for Safari and Firefox.
- **Drag & drop + inspection**: Drop any file, `.zip`, or folder onto the page; inspect rolled-up balances, searchable paginated transactions, BQL presets, and clickable diagnostics jumping to highlighted source lines (plus an optional lazy-loaded Pyodide plugin demo and offline Service Worker caching).

https://github.com/user-attachments/assets/51441d25-ff4e-4c5c-b8cc-437cfd45e198

## Quick Start

Only open trusted ledgers when Python plugins are enabled. Native Python plugins run with the same file and network permissions as the host application. See [docs/PLUGINS.md](docs/PLUGINS.md).

Rust callers can enforce built-in validation even when a ledger sets `option "plugin_processing_mode" "raw"`:

```rust
let request = Request::new(file, roots).with_required_validation();
```

In this mode, default `documents`, `pad`, and `balance` checks always run, supported native plugins run as usual, plugins requiring Python emit diagnostics without aborting the load, and any provided Python runner is ignored.

- **macOS, Linux, and Windows**: Follow [packages/desktop/README.md](packages/desktop/README.md) to unpack the platform archive, then run `./superbean check /path/main.bean` and `./superbean query /path/main.bean "BALANCES"` (`.\superbean.exe` on Windows). The same guide covers the Python wheel and Kotlin/JVM JAR.
- **iOS and macOS**: On an Apple Silicon Mac, run `packages/apple/Scripts/build`, add `packages/apple` as a local Swift package in Xcode, and choose `Superbean` or `SuperbeanWithPython`. See [packages/apple/README.md](packages/apple/README.md).
- **Android**: Build with `packages/android/build-ci` (or CI workflow), add the generated Maven repository, and depend on `superbean-core` and optionally `superbean-python`. See [packages/android/README.md](packages/android/README.md).
- **Browser and Node**: Try the live playground at <https://mikechongcan.github.io/superbean/>, or build locally by following [packages/web/README.md](packages/web/README.md) (`npm ci && npm run build` inside `packages/web`, serve `dist/` with `python3 -m http.server 8080 --bind 127.0.0.1 --directory dist`, and click **Python plugin demo** to verify lazy Pyodide and offline caching). Node callers can import `loadLedger` from `dist/index.js`.

## Build and Check from Source

The core Rust engine and default CLI do not require Python plugins at runtime. For workspace builds that include `superbean-python`, initialize the pinned CPython 3.15.3 toolchain first:

```sh
export CARGO_BUILD_JOBS=6
eval "$(scripts/python-env)"
cargo run --locked -p superbean-cli -- check tests/ledgers/python/PY-1-good.bean
python3 scripts/audit-licenses.py
scripts/check
```

`scripts/check` runs formatting, the automated license firewall, `scripts/test-ci-check`, Clippy (`-D warnings`), workspace tests, baseline tool tests, and saved snapshot verification. `scripts/check-all 100` runs the full cross-platform suite and randomized differential generators on Apple Silicon macOS (requires Xcode, Rust targets, `super-build`, XcodeGen, JDK, Node, Chromium, `uv`, GnuPG, `jq`, and network access).

## Downloads and Releases

- **Stable / RC Releases (`vX.Y.Z`)**: Immutable versioned builds tagged from `main` with `SHA256SUMS.txt` and SLSA build provenance attestations. See [GitHub Releases](https://github.com/MikeChongCan/superbean/releases) and [CHANGELOG.md](CHANGELOG.md).
- **Canary Pre-release (`canary`)**: Rolling pre-release rebuilt automatically after CI passes on every non-documentation commit to `main` (docs-only commits are skipped).
- **Published Assets**:
  - Standalone core CLI (zero Python, 100% MIT/Apache-2.0): `superbean-cli-{macos-arm64,linux-x86_64,linux-aarch64}.tar.gz`, `superbean-cli-windows-x86_64.zip`
  - Desktop bundles with CPython 3.15.3: `superbean-desktop-{macos-arm64,linux-x86_64}.tar.gz`, `superbean-desktop-windows-x86_64.zip`
  - Apple XCFrameworks (`ditto`-archived with SwiftPM checksums in `XCFRAMEWORK_CHECKSUMS.txt`): `SuperbeanFFI.xcframework.zip`, `SuperbeanPythonFFI.xcframework.zip`, `Python.xcframework.zip`, `superbean-apple-swift.tar.gz`
  - Android Maven AARs (release-only, excluding QA fixtures): `superbean-android-maven.tar.gz`, `superbean-sample.apk`
  - Language bindings & Web: `superbean_uniffi-*.whl`, `superbean.jar`, `superbean-web-dist.tar.gz`

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Behavior Specification](docs/SPEC.md)
- [CLI Guide](docs/CLI.md)
- [Python Plugins](docs/PLUGINS.md)
- [Python Runtime Architecture](docs/PYTHON-RUNTIME.md)
- [Canonical JSON Format](docs/CANONICAL_JSON.md)
- [Native Bindings (UniFFI)](crates/uniffi/README.md)
- [Desktop Python Worker](crates/python/README.md)
- [Baseline Conformance Tools](tools/baseline/README.md)
- [Glossary](CONTEXT.md)
- [Changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md)
- [Security Policy](SECURITY.md)

## Privacy and Security

Never commit real personal ledgers. Keep them in `private-ledgers/`, which is ignored by git.

## Licensing

First-party code, documentation, and original fixtures are dual-licensed under either:

- MIT License ([LICENSE-MIT](LICENSE-MIT))
- Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE))

at your option.

Core Rust crates and core WASM have **zero** GPL, LGPL-only, AGPL, or MPL dependencies. Optional UniFFI mobile/JVM/Python bindings use `MPL-2.0` (`uniffi`), and optional Python runtimes use CPython (`PSF-2.0`) or Pyodide (`MPL-2.0`). See [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) for the complete layer-by-layer license breakdown, enforced automatically by `scripts/audit-licenses.py`.
