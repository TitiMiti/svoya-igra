# Desktop build and release

Desktop packaging is isolated in `desktop/`; it does not change the source/developer LAN launcher or VPS deployment. Use Node.js 22.12+ and the native platform's compiler to build. End users do not need any of these tools.

## Reproducible inputs and layout

- `desktop/package-lock.json` pins Electron and electron-builder. Electron 45 installs its runtime through the explicit `install:electron` build command; this never runs on application startup.
- `ffmpeg-source.json` pins the official FFmpeg 9.0.3 tarball by SHA-256. Its detached signature was verified against official FFmpeg release key `FCF986EA15E6E293A5644F10B4322F04D67658D8` when selecting the source.
- `scripts/ffprobe.sh` builds a separate LGPL-2.1-or-later ffprobe with GPL/nonfree/version3, external autodetection, networking, encoders and muxers disabled. It keeps decoding/parsing required for strict validation. Build configuration and log are distributed, not only a link to a moving upstream branch. Windows uses a statically linked MinGW build; Unix uses standard system C/zlib SDK libraries.
- `prepare:runtime` stages only `backend/dist`, `backend/public`, production backend dependencies, a platform ffprobe and license notices. It never includes `.env`, source checkout data or a credential. Backend dependencies currently have no native `.node` runtime modules; Electron and build tooling contain their own platform binaries.
- Electron JS/preload/launcher are in `app.asar`; child bootstrap, backend/deps/static files, ffprobe and notices are under `resources/` outside ASAR. All user data is outside installation/resources and persists independently.

## Local build

```bash
npm ci --prefix backend
npm ci --prefix frontend
npm ci --prefix desktop
npm run install:electron --prefix desktop
npm run build
npm run build:ffprobe --prefix desktop
npm test --prefix backend
npm test --prefix desktop
npm run prepare:runtime --prefix desktop
npm run dist --prefix desktop
node desktop/scripts/native-smoke.mjs
npm run checksums --prefix desktop
```

FFmpeg requires a C compiler, make, shell, tar and zlib development files on the **build machine**. Windows CI provides MSYS2/MinGW; macOS uses the platform SDK. Linux builds target the declared Ubuntu baseline. These tools are not downloaded on app startup or installed on the player's computer.

Linux x64 packages require glibc 2.35 or newer, matching the inspected native ffprobe ELF requirement and Ubuntu 22.04 build baseline. Ubuntu 22.04+ and Debian 12+ are supported targets; musl-based Alpine is not. The Debian package explicitly requires `libc6 (>= 2.35)` in addition to all nine existing Electron desktop dependencies.

The macOS packages require macOS 15 or newer on both architectures. This matches the native runner baseline and the bundled ffprobe's inspected Mach-O deployment target. `minimumSystemVersion: '15.0'` sets the application's advertised minimum accordingly; Electron's own lower minimum does not determine compatibility of the complete package. Native smoke reads the installed app's Info.plist and every regular Mach-O file's deployment target, without following symlinks, and rejects an advertised minimum below any bundled minimum.

On Windows, run the build from MSYS2 MINGW64 with `/mingw64/bin` first in `PATH` and run `export FFMPEG_BASH="$(cygpath -m /usr/bin/bash.exe)"` before the commands above. The build uses that explicit shell and keeps MSYS2 argument conversion enabled for the native compiler's temporary paths. A failed configure prints only the last 160 diagnostic lines and still fails the build. Linux CI installs a build-host `ffmpeg` solely to generate backend test media; the application continues to ship its own separately built LGPL ffprobe.

Before compilation, Windows CI runs the same desktop credential loader and canonical credential commands in a new disposable temp directory under the runner's Node. It privately checks code creation, readback and reuse, then verifies that the owner matches the current user and that a protected DACL grants exactly that user's FullControl. It deletes only its own fixture. Only this synthetic preflight supplies a command-failure observer: it records actual PowerShell exit status/output in at most 8 KiB, redacting the fixture/profile paths, all SIDs and any known fixture code. Command arguments contain a SID, path and fixed ACL types, never the code; creation generates the code after ACL setup. Production has no observer and retains finite-only diagnostics. The installed-application smoke remains required because this early check does not exercise Electron's Node runtime.

Both credential setup and its read-only preflight verification launch the absolute Windows PowerShell 5.1 executable with `PSModulePath` restricted to its own trusted `%SystemRoot%\System32\WindowsPowerShell\v1.0\Modules`. All case variants of inherited module-path keys are removed, so a parent PowerShell 7 shell cannot make `Set-Acl` autoload its incompatible module. Other environment settings and the owner-only ACL command remain unchanged.

`native-smoke.mjs` runs the actual release artifact: silent per-user NSIS install/uninstall on Windows, read-only DMG mount then copied `.app` on macOS, extracted AppImage on Linux. It uses disposable paths with spaces, real bundled Electron/Node and ffprobe, authenticated HTTP, a valid ZIP containing an original silent PCM WAV, rejected hostile origin, private public-board projection, stop/restart and persisted data. Reports contain no host code. Linux portable removal is tested; a system `.deb` install/uninstall is not claimed by that test. For a manually supplied packaged executable, the same native test mode is:

```text
<app> --smoke-test --localhost --data-dir=<absolute disposable directory> --smoke-report=<absolute result.json>
```

Smoke requires all three options, never modifies firewall rules and autoquits. Normal startup also does not modify firewall rules. On Linux a headless graphical backend may use `--ozone-platform=headless`; root-only container test environments may need a Chromium sandbox exception for the smoke process, which is not a supported production launch mode. Production launcher renderers explicitly enable sandbox, context isolation and web security.

Native smoke also rejects a nonempty unmarked data directory with a bounded nonzero exit and unchanged sentinel. A separate disposable full-cleanup fixture extracts the helper module from the installed ASAR, compares its exact bytes with source and launches its worker through the installed Electron executable. Its controller proves the helper is ready and data remains intact while the parent holds a profile file open, then exits. The supervisor verifies helper termination, removal of fixed owned paths and preservation of foreign root files and an outside sentinel. This tests bundled Node/helper behavior on every runner; it is not a claim that every OS-specific file-lock or graphical confirmation scenario was exercised.

## CI and release coordination

`Desktop builds` uses native Windows x64, macOS Intel x64, macOS Apple Silicon arm64 and Linux x64 standard hosted runners. A runner architecture mismatch fails rather than silently publishing the wrong architecture. Actions are pinned to immutable revisions. No paid runner, signing account or auto-updater is configured.

Push/PR builds produce reviewable Actions artifacts. `workflow_dispatch` with an **empty** `draft_tag` does the same. A coordinated dispatch with `draft_tag=desktop-v<desktop package version>` creates a **draft** only after all native matrix builds and artifact smoke tests succeed. It attaches installers, per-platform smoke reports/notices, exact corresponding FFmpeg source, the build script and SHA256SUMS. The full application source is associated with that exact tag. It never automatically publishes the release.

If an installer builds but its smoke fails, the job still fails. CI prints and saves only allowlisted failure status/error/stage/code fields, then uploads the already built installer with source/notices as a one-day `desktop-failed-smoke-*` diagnostic artifact. It never uploads the temporary game data or host code. These diagnostic artifacts are not release evidence; a failed matrix prevents the draft job from running.

Before a draft dispatch, coordinate version, source commit, tag and repository push with the integrator. Review native reports, checksums, packaged source/resources, licenses, IPC boundaries and data cleanup. The ffprobe archive must be attached to the same release; a modern upstream source link alone does not satisfy distribution obligations. Include Windows static zlib's license. A rebuilt ffprobe must continue to pass real ZIP/media validation.

The draft is a concrete review target; final publication is a separate coordinated action after checks and security review. Do not claim physical Windows/macOS firewall prompts, SmartScreen, Gatekeeper or downloaded-file quarantine were tested just because a native CI executable launched. These builds are unsigned; document that limitation without teaching OS-protection bypasses.

## Security boundaries

Only the local fixed launcher document receives the minimal preload bridge. Main validates the exact main-frame URL and webContents before handling an allowlisted action. The renderer cannot choose executable paths, shell commands, URLs or deletion paths. It cannot navigate to remote content, open new windows, attach webviews or request browser permissions. Existing game pages run in the system browser and have no Electron bridge.

The backend runs as a direct owned child using this app's Electron in `ELECTRON_RUN_AS_NODE` mode. Its environment is built from a small OS allowlist and explicit configuration, excluding inherited Node injection options and ambient server credentials. Readiness is an IPC message tied to an instance ID, not an arbitrary healthy service on the chosen port. Port binding races fail/retry safely. Stop/quit and IPC disconnect close the owned child; unrelated listeners/processes remain untouched.

Desktop mode supplies exact actual-port Host/Origin allowlists and selected private LAN CIDR to the backend; forwarded headers are never trusted for that policy. Production VPS behavior remains unchanged without the explicit desktop environment. The code is created privately by the existing credential helper and is only shown/copied after an explicit local action. It never appears in URLs, public state, readiness reports or persisted launcher logs.

Data deletion requires stopped state, a typed confirmation and a native confirmation. Clearing questions removes only fixed game entries while the app stays open. The separate full-data action prepares a self-contained builtins-only Node helper, then quits. The helper captures its real parent's PID and acknowledges readiness before quit; it waits for parent exit (30 seconds maximum) before removing the fixed game entries and `desktop-profile`, then its own marker/lock and an empty root. It never recursively deletes the whole data directory. Ownership, canonical path and marker are rechecked before removals; symlink/special-file roots are refused before any deletion. Unknown root files and symlink targets remain.

The helper source is passed directly to the bundled executable, with a restricted environment and no shell, external helper file or runtime imports after readiness. A validated active cleanup lock blocks a concurrent relaunch; a validated dead-helper lock is recoverable. Filesystem retries are bounded. A failure before cleanup acknowledgement leaves the app open; a post-quit failure preserves the ownership marker, releases its lock and records a fixed generic failure message for a native notification on the next launch. Successful cleanup leaves no result file. Tests cover parent-exit ordering, outside sentinels, symlink refusal, aborted preparation, stale locks and a real permission failure/retry under a non-root Unix user.

Installers preserve data by default; complete data removal is an explicit in-app action before OS uninstall. They never uninstall global Node/Python/Docker or create broad cleanup jobs. Shared OS caches such as fontconfig are not treated as this app's data.