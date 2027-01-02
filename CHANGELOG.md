# Changelog

All notable changes to `superbean` (`MikeChongCan/superbean`) are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and Semantic Versioning. Release workflows extract the matching `## [X.Y.Z]` section when publishing tagged releases.

## [Unreleased]

## [0.2.0] - 2027-01-02

### Added
- Upgraded the WebAssembly browser demo into a full client-side playground and ledger inspector supporting single `.bean`/`.beancount` files (with live editing, WASM formatting, and download), multi-file `.zip` Beancount repositories (zero-dependency `DecompressionStream('deflate-raw')` extractor with CRC-32, zip-slip, zip-bomb, and root-directory stripping), local folder loading via Chrome/Edge File System Access API (with `webkitdirectory` fallback for Safari/Firefox), and global drag-and-drop.
- Added smart entry file detection and switching, KPI summary strip, searchable/filterable rolled-up balances, paginated searchable transactions, BQL preset queries with `Cmd/Ctrl+Enter` shortcut, numbered source viewer with clickable diagnostic line jumping, and manual light/dark/auto theme toggle.
- Added automated GitHub Pages deployment workflow (`.github/workflows/pages.yml`) publishing the WebAssembly demo to `https://mikechongcan.github.io/superbean/`.
- Added zero-dependency ZIP extraction unit and end-to-end tests (`packages/web/test/zip.test.mjs`) hooked into CI and expanded Playwright browser verification.

## [0.1.1] - 2027-01-01

### Added
- Initial clean-room open-source release of `superbean` dual-licensed under `MIT OR Apache-2.0`.
- Complete Rust ledger engine matching external black-box runs of Beancount 3.2.3 and beanquery 0.2.0 across parsing, booking, validation, formatting, SHA-256-guarded editing, BQL querying, and built-in native plugins.
- Optional Python plugin execution across Desktop (CPython 3.15.3), Apple iOS/macOS, Android (`:superbean_python` service with 16 KB ELF alignment), and Web/Node (Pyodide).
- Automated license firewall (`scripts/audit-licenses.py`) enforcing permissive dependencies across all core crates and isolating `MPL-2.0` strictly to optional `uniffi*` and `pyodide`.
- Multi-platform GitHub-hosted CI covering license auditing, version alignment, Python-free core crate tests (Linux, macOS, Windows), full workspace tests with Clippy, baseline conformance snapshots, Web WASM smoke tests, and Apple SwiftPM core tests.
- Reusable release artifact pipeline publishing standalone core CLI binaries, Python-enabled desktop bundles, Python wheels, Kotlin/JVM JAR, Apple XCFrameworks (`SuperbeanFFI`, `SuperbeanPythonFFI`, `Python`) with SwiftPM checksums, release-only Android Maven AARs (excluding QA fixtures), and Web WASM bundles.
- Automated `canary` rolling pre-release on non-documentation commits to `main` (serialized safely via `refs/locks/canary`) and immutable `vX.Y.Z` stable/RC releases with `SHA256SUMS.txt` and SLSA build provenance attestations.
- Repository governance docs (`CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`) and `.github/dependabot.yml`.

### Fixed
- Fixed Windows virtual-path handling in `file_1_shared_source_contract` and cross-platform hard-link overwrite protection in `superbean-cli` via `same-file`.
- Fixed PEP 440 wheel version normalization for prerelease tags (e.g. `0.2.0-rc.1` → `0.2.0rc1`) and lockfile refreshes in `scripts/bump-version.py`.
- Included the full iOS Python runtime and SwiftPM `Tests/` directory in `superbean-apple-swift.tar.gz`, verified by running `swift test` on the extracted distribution archives.

### Changed
- Renamed project, crates, CLI, packages, bindings, and repository identifiers to `superbean` (`io.github.mikechongcan.superbean`).
- Updated dependencies (`thiserror 2.0.27`, `num-bigint 0.5.1`, `sha2 0.11.3`, `@types/node 26.6.12`, `prettier 3.10.3`, `typescript 7.1.2`, and GitHub Actions).
