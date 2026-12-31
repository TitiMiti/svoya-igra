import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn, execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import { initializeData } from '../lib/data.mjs';
import { sanitizeSmokeFailure } from '../lib/smoke-failure.mjs';
const { extractFile } = createRequire(import.meta.url)('@electron/asar');
const desktop = fileURLToPath(new URL('../', import.meta.url));
const release = path.join(desktop, 'release');
const fixture = await fs.mkdtemp(path.join(desktop, '.runtime', 'installed app with spaces '));
const data = path.join(fixture, 'private game data');
const reportFile = path.join(fixture, 'result.json');
const files = await fs.readdir(release);
async function reportFailure() {
  let original;
  try { original = JSON.parse(await fs.readFile(reportFile, 'utf8')); } catch { /* No report if failure preceded app startup. */ }
  const safe = sanitizeSmokeFailure(original);
  console.error(JSON.stringify(safe));
  await fs.writeFile(path.join(release, `smoke-failure-${process.platform}-${process.arch}.json`), JSON.stringify(safe, null, 2));
}
async function macMinimumVersion(install, inspection) {
  const capture = promisify(execFile);
  const { stdout } = await capture('plutil', ['-extract', 'LSMinimumSystemVersion', 'raw', '-o', '-', path.join(install, 'Contents', 'Info.plist')]);
  const advertised = stdout.trim();
  const numeric = value => {
    assert(/^\d+(?:\.\d+){0,2}$/.test(value), 'Invalid macOS minimum version');
    const [major, minor = 0, patch = 0] = value.split('.').map(Number);
    return major * 1000000 + minor * 1000 + patch;
  };
  let bundled = '0', machFiles = 0;
  await fs.mkdir(inspection);
  const magic = new Set([0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca]);
  async function inspect(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) { await inspect(file); continue; }
      if (!entry.isFile()) continue; // Do not follow framework or foreign symlinks.
      const handle = await fs.open(file, 'r');
      const header = Buffer.alloc(4);
      let bytesRead;
      try { ({ bytesRead } = await handle.read(header, 0, 4, 0)); } finally { await handle.close(); }
      if (bytesRead !== 4 || !magic.has(header.readUInt32BE())) continue;
      // otool parses a final "(GPU)" as an archive member even with execFile.
      // Inspect a byte-for-byte copy with a plain basename; never alter or skip
      // the installed Mach-O, including Electron's helper executables.
      const copy = path.join(inspection, `macho-${machFiles}`);
      await fs.copyFile(file, copy);
      let commands;
      try { ({ stdout: commands } = await capture('otool', ['-l', copy], { maxBuffer: 2 * 1024 * 1024 })); }
      finally { await fs.rm(copy, { force: true }); }
      let found = false;
      for (const command of commands.split(/Load command \d+/)) {
        const minimum = /\bcmd LC_BUILD_VERSION\b/.test(command) ? command.match(/^\s*minos ([\d.]+)\s*$/m)?.[1] : /\bcmd LC_VERSION_MIN_MACOSX\b/.test(command) ? command.match(/^\s*version ([\d.]+)\s*$/m)?.[1] : null;
        if (!minimum) continue;
        found = true; if (numeric(minimum) > numeric(bundled)) bundled = minimum;
      }
      assert(found, 'Bundled Mach-O has no macOS minimum version'); machFiles++;
    }
  }
  await inspect(install);
  await fs.rmdir(inspection);
  console.log(JSON.stringify({ macMinimumSystemVersion: advertised, macBundledMinimum: bundled, machFiles }));
  assert(machFiles >= 2, 'Expected bundled Electron and ffprobe Mach-O files');
  assert.equal(advertised, '15.0');
  assert(numeric(advertised) >= numeric(bundled), 'App minimum is below a bundled Mach-O minimum');
  return { advertised, bundled };
}
async function run(executable, args, settings = {}, expectedCode = 0, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { stdio: 'inherit', windowsHide: true, ...settings });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Native artifact test timed out')); }, timeoutMs);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', code => { clearTimeout(timer); code === expectedCode ? resolve() : reject(new Error(`Native artifact returned ${code}, expected ${expectedCode}`)); });
  });
}
let executable, install, artifact;
if (process.platform === 'win32') {
  artifact = files.find(name => name.endsWith('.exe'));
  assert(artifact); install = path.join(fixture, 'installed');
  await run(path.join(release, artifact), ['/S', '/D=' + install]);
  executable = path.join(install, 'svoya-igra.exe');
} else if (process.platform === 'darwin') {
  artifact = files.find(name => name.endsWith('.dmg'));
  assert(artifact); const mount = path.join(fixture, 'mounted');
  await fs.mkdir(mount);
  await run('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, path.join(release, artifact)]);
  const app = (await fs.readdir(mount)).find(name => name.endsWith('.app'));
  assert(app); install = path.join(fixture, app);
  await fs.cp(path.join(mount, app), install, { recursive: true, verbatimSymlinks: true });
  await run('hdiutil', ['detach', mount]);
  const binaries = await fs.readdir(path.join(install, 'Contents', 'MacOS'));
  assert.equal(binaries.length, 1); executable = path.join(install, 'Contents', 'MacOS', binaries[0]);
} else {
  artifact = files.find(name => name.endsWith('.AppImage'));
  assert(artifact); await fs.chmod(path.join(release, artifact), 0o755);
  await run(path.join(release, artifact), ['--appimage-extract'], { cwd: fixture, stdio: 'ignore' });
  install = path.join(fixture, 'squashfs-root'); executable = path.join(install, 'AppRun');
}
const headless = process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])] : [];
const unmarked = path.join(fixture, 'existing unmarked data');
const refusedReport = path.join(fixture, 'refused.json');
await fs.mkdir(unmarked);
await fs.writeFile(path.join(unmarked, 'keep.txt'), 'Existing user files must remain unchanged.\n');
await run(executable, ['--smoke-test', '--localhost', '--data-dir=' + unmarked, '--smoke-report=' + refusedReport, ...headless], {}, 1, 15000);
assert.deepEqual(await fs.readdir(unmarked), ['keep.txt']);
assert.equal(await fs.readFile(path.join(unmarked, 'keep.txt'), 'utf8'), 'Existing user files must remain unchanged.\n');
assert.deepEqual(JSON.parse(await fs.readFile(refusedReport, 'utf8')), { ok: false, error: 'Desktop startup failed', stage: 'data-directory' });
try { await run(executable, ['--smoke-test', '--localhost', '--data-dir=' + data, '--smoke-report=' + reportFile, ...headless]); }
catch (error) { await reportFailure(); throw error; }
const report = JSON.parse(await fs.readFile(reportFile, 'utf8'));
assert(report.ok, JSON.stringify(report));
assert(report.packaged); assert(report.resources.includes(install));
report.checks.unmarkedDataRefusal = true;
if (process.platform === 'darwin') {
  const minimum = await macMinimumVersion(install, path.join(fixture, 'mach-o-inspection'));
  report.macMinimumSystemVersion = minimum.advertised; report.macBundledMinimum = minimum.bundled;
  report.checks.macMinimumVersion = true;
}
// Test the exact packaged helper through the installed Electron executable on
// every native runner, without introducing a destructive product test flag.
const helperFile = path.join(fixture, 'packaged-full-cleanup.mjs');
const asar = path.join(install, ...(process.platform === 'darwin' ? ['Contents', 'Resources'] : ['resources']), 'app.asar');
const helperBytes = extractFile(asar, 'lib/full-cleanup.mjs');
assert.deepEqual(helperBytes, await fs.readFile(path.join(desktop, 'lib', 'full-cleanup.mjs')));
await fs.writeFile(helperFile, helperBytes);
const cleanupData = path.join(fixture, 'full cleanup data');
const outside = path.join(fixture, 'outside cleanup sentinel');
await initializeData(cleanupData); await fs.mkdir(outside);
await fs.writeFile(path.join(outside, 'keep.txt'), 'Outside files must remain unchanged.\n');
for (const name of ['boards', 'media', 'desktop-profile']) {
  await fs.mkdir(path.join(cleanupData, name));
  await fs.writeFile(path.join(cleanupData, name, 'owned.txt'), 'Owned fixture.\n');
}
await fs.writeFile(path.join(cleanupData, 'host-access.txt'), 'Disposable fixture credential.\n');
await fs.writeFile(path.join(cleanupData, 'keep.txt'), 'Foreign root file.\n');
if (process.platform !== 'win32') await fs.symlink(outside, path.join(cleanupData, 'foreign-link'));
const proof = path.join(fixture, 'cleanup-parent.json');
const controller = path.join(fixture, 'cleanup-controller.mjs');
const bundledNode = process.platform === 'linux' ? path.join(install, 'svoya-igra') : executable;
await fs.writeFile(controller, `
import fs from 'node:fs/promises';
import path from 'node:path';
import { prepareFullCleanup } from ${JSON.stringify(pathToFileURL(helperFile).href)};
const directory = ${JSON.stringify(cleanupData)};
const handle = await fs.open(path.join(directory, 'desktop-profile', 'owned.txt'), 'r+');
const helper = await prepareFullCleanup(directory, ${JSON.stringify(bundledNode)});
await helper.commit();
await new Promise(resolve => setTimeout(resolve, 300));
await handle.stat();
await fs.access(path.join(directory, 'desktop-profile', 'owned.txt'));
await fs.writeFile(${JSON.stringify(proof)}, JSON.stringify({ readyBeforeExit: true, dataIntactWhileParentAlive: true, helperPid: helper.pid }));
process.exit(0);
`);
await run(process.execPath, [controller], {}, 0, 15000);
const cleanupProof = JSON.parse(await fs.readFile(proof, 'utf8'));
assert(cleanupProof.readyBeforeExit && cleanupProof.dataIntactWhileParentAlive);
assert(Number.isSafeInteger(cleanupProof.helperPid) && cleanupProof.helperPid > 1);
async function helperAlive() {
  try { process.kill(cleanupProof.helperPid, 0); } catch (error) { if (error.code === 'ESRCH') return false; throw error; }
  // A terminated Unix orphan may await its init reaper; it holds no handles.
  if (process.platform === 'linux') {
    const stat = await fs.readFile(`/proc/${cleanupProof.helperPid}/stat`, 'utf8').catch(() => '');
    if (!stat || stat.slice(stat.lastIndexOf(')') + 2).startsWith('Z ')) return false;
  }
  return true;
}
const cleanupDeadline = Date.now() + 15000;
while (await helperAlive() && Date.now() < cleanupDeadline) await new Promise(resolve => setTimeout(resolve, 100));
assert.equal(await helperAlive(), false, 'Bundled cleanup helper did not terminate');
assert.deepEqual((await fs.readdir(cleanupData)).sort(), process.platform === 'win32' ? ['keep.txt'] : ['foreign-link', 'keep.txt']);
assert.equal(await fs.readFile(path.join(cleanupData, 'keep.txt'), 'utf8'), 'Foreign root file.\n');
assert.equal(await fs.readFile(path.join(outside, 'keep.txt'), 'utf8'), 'Outside files must remain unchanged.\n');
report.checks.bundledFullCleanup = true;
report.checks.fullCleanupPreservesForeignFiles = true;
if (process.platform === 'win32') {
  const uninstaller = (await fs.readdir(install)).find(name => /^Uninstall.*\.exe$/i.test(name));
  assert(uninstaller); await run(path.join(install, uninstaller), ['/S']);
  for (let attempt = 0; attempt < 100; attempt++) {
    try { await fs.access(executable); } catch { break; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  await assert.rejects(fs.access(executable));
  report.checks.nsisInstallUninstall = true;
} else {
  // This is the documented .app/AppImage removal model, scoped to a disposable
  // extracted artifact. It is not a claim that a system .deb was installed.
  await fs.rm(install, { recursive: true, force: true });
  report.checks.portableRemoval = true;
}
await fs.access(path.join(data, '.svoya-desktop-owned.json'));
assert((await fs.readdir(path.join(data, 'boards'))).some(name => name.endsWith('.json')));
report.checks.uninstallPreservesData = true;
report.artifact = artifact;
await fs.writeFile(path.join(release, `smoke-${process.platform}-${process.arch}.json`), JSON.stringify(report, null, 2));
console.log(`Packaged ${process.platform}/${process.arch} runtime, media ZIP, persistence and removal: PASS`);