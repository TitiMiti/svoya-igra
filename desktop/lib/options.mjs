import path from 'node:path';

export function optionsFromArgs(args) {
  const options = { smoke: false, localhost: false, dataDir: null, report: null, port: 3001 };
  for (const arg of args) {
    if (arg === '--smoke-test') options.smoke = true;
    if (arg === '--localhost') options.localhost = true;
    if (arg.startsWith('--data-dir=')) options.dataDir = path.resolve(arg.slice(11));
    if (arg.startsWith('--smoke-report=')) options.report = path.resolve(arg.slice(15));
    if (arg.startsWith('--port=')) {
      const value = arg.slice(7);
      if (!/^\d+$/.test(value) || Number(value) < 1024 || Number(value) > 65515) throw new Error('Порт должен быть от 1024 до 65515.');
      options.port = Number(value);
    }
  }
  if (options.smoke && (!options.dataDir || !options.report || !options.localhost)) throw new Error('Для smoke нужны --localhost, --data-dir= и --smoke-report=.');
  return options;
}

export function childEnvironment({ dataDir, port, network, passcode, ffprobe, instanceId, build }, parent = process.env) {
  // Deliberately do not inherit NODE_OPTIONS, NODE_PATH, Electron flags, server
  // credentials, dotenv paths or arbitrary runtime configuration from the cwd.
  const env = {};
  for (const name of ['SystemRoot', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'LANG', 'LC_ALL', 'PATH']) {
    if (parent[name] !== undefined) env[name] = parent[name];
  }
  const origins = [`http://localhost:${port}`, `http://127.0.0.1:${port}`, `http://[::1]:${port}`];
  if (network) origins.push(`http://${network.address}:${port}`);
  return {
    ...env, ELECTRON_RUN_AS_NODE: '1', NODE_ENV: 'production',
    HOST: network ? '0.0.0.0' : '127.0.0.1', PORT: String(port),
    DATA_DIR: dataDir, HOST_PASSCODE: passcode, FFPROBE_PATH: ffprobe,
    DESKTOP_ALLOWED_ORIGINS: JSON.stringify(origins), ...(network ? { DESKTOP_LAN_CIDR: network.cidr } : {}),
    DESKTOP_INSTANCE_ID: instanceId, LAUNCHER_MANAGED: 'true', BUILD_SHA: build,
    SHARE_ORIGIN: network ? `http://${network.address}:${port}` : '',
  };
}