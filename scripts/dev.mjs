import { spawn } from 'node:child_process';

const children = ['backend', 'frontend'].map(dir => spawn('npm', ['run', 'dev', '--prefix', dir], { stdio: 'inherit' }));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  children.forEach(child => child.kill(signal));
});
children.forEach(child => child.on('exit', code => {
  children.forEach(other => { if (other !== child) other.kill('SIGTERM'); });
  process.exitCode = code ?? 1;
}));