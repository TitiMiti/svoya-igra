import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { access } from 'node:fs/promises';
import { childEnvironment } from './options.mjs';

export async function freePort(preferred, host = '127.0.0.1') {
  for (let port = preferred; port < preferred + 20; port++) {
    const available = await new Promise((resolve, reject) => {
      const server = createServer();
      server.once('error', error => error.code === 'EADDRINUSE' ? resolve(false) : reject(error));
      server.listen(port, host, () => server.close(() => resolve(true)));
    });
    if (available) return port;
  }
  throw Object.assign(new Error('Порты игры заняты. Закройте другую копию игры и повторите запуск.'), { code: 'DESKTOP_PORTS_UNAVAILABLE' });
}
export class GameRuntime extends EventEmitter {
  constructor({ executable, bootstrap, resources, dataDir, loadCredentials, build = 'desktop' }) {
    super(); Object.assign(this, { executable, bootstrap, resources, dataDir, loadCredentials, build });
    this.child = null; this.status = 'stopped'; this.port = null; this.network = null; this.passcode = null;
  }
  snapshot() { return { status: this.status, port: this.port, network: this.network, localOrigin: this.port ? `http://127.0.0.1:${this.port}` : null, lanOrigin: this.port && this.network ? `http://${this.network.address}:${this.port}` : null }; }
  changed() { this.emit('change', this.snapshot()); }
  async start({ preferredPort = 3001, network = null } = {}) {
    if (this.status !== 'stopped') throw new Error('Игра уже запускается или работает.');
    this.status = 'starting'; this.changed();
    let startupStage = 'backend-resources';
    try {
      const entry = path.join(this.resources, 'backend', 'dist', 'index.js');
      const ffprobe = path.join(this.resources, 'bin', process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
      await Promise.all([access(entry), access(ffprobe), access(path.join(this.resources, 'backend', 'public', 'index.html'))]);
      startupStage = 'backend-credentials';
      this.passcode = (await this.loadCredentials(this.dataDir)).passcode;
      this.network = network;
      for (let attempt = 0; attempt < 3; attempt++) {
        startupStage = 'backend-port';
        this.port = await freePort(preferredPort + attempt, network ? '0.0.0.0' : '127.0.0.1');
        const instanceId = randomUUID();
        startupStage = 'backend-spawn';
        const child = spawn(this.executable, [this.bootstrap, entry], {
          cwd: this.dataDir, windowsHide: true,
          env: childEnvironment({ dataDir: this.dataDir, port: this.port, network, passcode: this.passcode, ffprobe, instanceId, build: this.build }),
          stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        });
        this.child = child;
        // Consume output without persisting it. The launcher reports its own
        // bounded errors and never copies arbitrary child output into logs/UI.
        child.stdout?.resume(); child.stderr?.resume();
        this.exited = new Promise(resolve => child.once('close', resolve));
        try {
          startupStage = 'backend-readiness';
          await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(Object.assign(new Error('Игра не запустилась за 30 секунд.'), { code: 'DESKTOP_READY_TIMEOUT' })), 30000);
            const finish = error => {
              clearTimeout(timeout); child.off('message', message); child.off('error', failed); child.off('exit', died);
              error ? reject(error) : resolve();
            };
            const message = value => {
              if (value?.type === 'svoya:ready' && value.instanceId === instanceId && value.port === this.port) finish();
              if (value?.type === 'svoya:error') finish(Object.assign(new Error('Не удалось запустить сервер игры.'), { code: value.code }));
            };
            const failed = () => finish(Object.assign(new Error('Не удалось запустить встроенный runtime.'), { code: 'DESKTOP_SPAWN_FAILED' }));
            const died = () => finish(Object.assign(new Error('Встроенный сервер завершился при запуске.'), { code: 'DESKTOP_CHILD_EXITED' }));
            child.on('message', message); child.once('error', failed); child.once('exit', died);
          });
          if (this.status !== 'starting') throw new Error('Запуск отменён.');
          this.status = 'running';
          child.once('exit', () => {
            if (this.child === child && this.status === 'running') { this.status = 'stopped'; this.port = null; this.passcode = null; this.child = null; this.changed(); }
          });
          this.changed(); return this.snapshot();
        } catch (error) {
          await this.terminate(child);
          if (error.code === 'EADDRINUSE' && attempt < 2) continue;
          throw error;
        }
      }
    } catch (error) {
      if (error && typeof error === 'object') error.desktopStartupStage = startupStage;
      this.status = 'stopped'; this.port = null; this.passcode = null; this.child = null; this.changed(); throw error;
    }
  }
  async terminate(child) {
    if (!child || child.exitCode !== null || child.signalCode) return;
    if (child.connected) child.send({ type: 'svoya:stop' }, () => {});
    const wait = new Promise(resolve => child.once('close', resolve));
    const timer = setTimeout(() => child.kill('SIGTERM'), 4000);
    const force = setTimeout(() => child.kill('SIGKILL'), 7000);
    await wait; clearTimeout(timer); clearTimeout(force);
  }
  async stop() {
    if (this.status === 'stopped') return;
    this.status = 'stopping'; this.changed();
    await this.terminate(this.child);
    this.child = null; this.port = null; this.passcode = null; this.status = 'stopped'; this.changed();
  }
}