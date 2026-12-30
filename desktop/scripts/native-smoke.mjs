import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
const desktop = fileURLToPath(new URL('../', import.meta.url));
const release = path.join(desktop, 'release');
const fixture = await fs.mkdtemp(path.join(desktop, '.runtime', 'installed app with spaces '));
const data = path.join(fixture, 'private game data');
const reportFile = path.join(fixture, 'result.json');
const files = await fs.readdir(release);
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
await run(executable, ['--smoke-test', '--localhost', '--data-dir=' + data, '--smoke-report=' + reportFile, ...headless]);
const report = JSON.parse(await fs.readFile(reportFile, 'utf8'));
assert(report.ok, JSON.stringify(report));
assert(report.packaged); assert(report.resources.includes(install));
report.checks.unmarkedDataRefusal = true;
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