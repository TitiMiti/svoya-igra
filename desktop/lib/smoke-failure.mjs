const stages = new Set(['options', 'data-directory', 'application', 'startup', 'packaged-resources', 'backend-start', 'host-auth-and-origin', 'save-board', 'public-secrecy', 'bundled-ffprobe-zip-import', 'stop-and-restart']);
const errors = new Set(['Desktop startup failed', 'Packaged runtime smoke failed']);
const codes = new Set(['EACCES', 'EPERM', 'ENOENT', 'EADDRINUSE', 'ETIMEDOUT', 'ERR_ASSERTION', 'ERR_IPC_CHANNEL_CLOSED', 'DESKTOP_READY_TIMEOUT', 'DESKTOP_SPAWN_FAILED', 'DESKTOP_CHILD_EXITED']);

export function sanitizeSmokeFailure(original) {
  return {
    ok: false,
    error: errors.has(original?.error) ? original.error : 'Installed application smoke failed',
    stage: stages.has(original?.stage) ? original.stage : 'unknown',
    ...(codes.has(original?.code) ? { code: original.code } : {}),
  };
}