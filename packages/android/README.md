# Android

The core AAR supports `arm64-v8a` and `x86_64` on Android 7.0 (API 24) and newer. The optional Python AAR supports `arm64-v8a` only and runs CPython 3.15.3 inside a separate `:superbean_python` service process. The host app and worker exchange BCPL frames over two pipes. During foreground plugin calls the service binds with `BIND_IMPORTANT` and unbinds as soon as the reply arrives. On timeout, the host kills the worker process while preserving the last committed result and spawns a fresh worker on the next load.

## Build and Integration

Download `superbean-android-maven.tar.gz` from the [GitHub Releases](https://github.com/MikeChongCan/superbean/releases) page (published by the **Canary** and **Release** workflows), or run `packages/android/build-ci --release-only` on Linux with Android SDK 36 and NDK. Release artifacts strictly exclude `superbean-qa.apk` and third-party GPL test fixtures, and verify 16 KB ELF load-segment and APK alignment for every shared library.

Extract the archive and add the `maven` directory to your Gradle repositories and declare:

```groovy
implementation 'io.github.mikechongcan.superbean:superbean-core:0.2.0'
// Optional: add when Python plugins are required.
implementation 'io.github.mikechongcan.superbean:superbean-python:0.2.0'
```

Acquire a tree URI via the system folder picker and construct `SafFileSource(contentResolver, treeUri)`. Call `AndroidLedger.load("/ledger/main.bean", source)` from a coroutine, then call suspending helpers `errors()`, `accounts()`, `directives()`, and `query()`. Pass `children = true` to `accounts()` for rolled-up parent balances. Call `close()` when finished with a snapshot.

To enable Python, pass a `PythonRunner` pointing to trusted plugins stored in private app storage. Use one runner per concurrent load (at most one Python worker process runs at a time per app). If prestart finds the worker busy, startup retries when the first Python plugin runs; loads without Python still release the worker.

Generate edits with `append(draft)` and write them via `source.apply(edit)`, which checks the original file's SHA-256 before writing. Local files are replaced via temporary file rename. SAF writes require providers that support create, rename, and delete: the original file is kept as a backup until the new file's name and contents are verified. If post-publish verification fails, both files are preserved and named in the error.

SAF pairs staging, backup, and journal files with a single random identifier using fixed-length filenames. The journal stores the original filename, staging file ID, and content digest. Before listing, accessing, or writing a directory, if the original filename is absent and a unique pair exists, the backup is restored. If the original file already exists, both it and the backup are kept and only verified staging/journal files are cleaned up. Legacy staging filenames containing the original name remain supported. Recovery failures affect only the impacted filename. Because SAF does not offer cross-app atomic replace, avoid editing the same file concurrently in another app.

## Sample App and Device Checks

`superbean-sample.apk` opens system folders or a bundled editable sample ledger with a Python plugin. It displays diagnostics, balances, transactions, BQL query results, and allows appending a SHA-256-checked transaction.

`superbean-qa.apk` contains conformance fixtures and third-party test plugins for device QA only (never for release distribution). With an ARM64 device attached:

```sh
packages/android/device-test superbean-qa.apk android-qa.log
```

The script verifies the app is not already installed, runs checks covering core and Python loading, edits, cancellation, timeout kill/restart, 20-run P95 timings, 10,000-transaction loads, and baseline JSON comparisons, and uninstalls the QA app afterward.

The sample app enables Python only for its bundled ledger; user-selected folders load with the core library only.
