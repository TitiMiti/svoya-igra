import type { Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'socket.io';

/** Parent/child IPC is local to the packaged desktop app and contains no credential. */
export function desktopLifecycle(httpServer: HttpServer, io: Server) {
  function send(message: Record<string, unknown>, sent?: () => void) {
    if (process.connected && process.send) process.send(message, () => sent?.());
    else sent?.();
  }
  let stopping = false;
  function stop() {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => process.exit(0), 3000);
    deadline.unref();
    io.close(() => process.exit(0));
  }
  process.on('message', message => {
    if (message && typeof message === 'object' && 'type' in message && message.type === 'svoya:stop') stop();
  });
  process.once('disconnect', stop);
  if (process.send && !process.connected) stop();
  httpServer.once('error', (error: NodeJS.ErrnoException) => {
    process.exitCode = 1;
    io.close();
    send({ type: 'svoya:error', code: error.code ?? 'LISTEN_ERROR' }, () => process.exit(1));
    setTimeout(() => process.exit(1), 100).unref();
  });
  return () => {
    if (!stopping) send({ type: 'svoya:ready', port: (httpServer.address() as AddressInfo).port, instanceId: process.env.DESKTOP_INSTANCE_ID });
  };
}