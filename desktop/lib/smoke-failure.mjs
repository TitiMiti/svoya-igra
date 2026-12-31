const stages = new Set(['options', 'data-directory', 'application', 'startup', 'credential-preflight', 'packaged-resources', 'backend-start', 'backend-resources', 'backend-credentials', 'backend-port', 'backend-spawn', 'backend-readiness', 'host-auth-and-origin', 'save-board', 'public-secrecy', 'bundled-ffprobe-zip-import', 'stop-and-restart']);
const errors = new Set(['Desktop startup failed', 'Packaged runtime smoke failed', 'Windows credential preflight failed']);
const codes = new Set(['EACCES', 'EPERM', 'ENOENT', 'EADDRINUSE', 'ETIMEDOUT', 'ERR_ASSERTION', 'ERR_IPC_CHANNEL_CLOSED', 'DESKTOP_READY_TIMEOUT', 'DESKTOP_SPAWN_FAILED', 'DESKTOP_CHILD_EXITED', 'DESKTOP_PORTS_UNAVAILABLE', 'DESKTOP_CREDENTIAL_HELPER_INVALID', 'DESKTOP_IDENTITY_COMMAND_FAILED', 'DESKTOP_IDENTITY_PARSE_FAILED', 'DESKTOP_ACL_COMMAND_FAILED', 'DESKTOP_ACL_PRIVILEGE_REQUIRED', 'DESKTOP_ACL_SHARING_VIOLATION', 'DESKTOP_ACL_ACCESS_DENIED', 'DESKTOP_ACL_IDENTITY_UNMAPPED', 'DESKTOP_ACL_CONSTRUCTOR_FAILED', 'DESKTOP_ACL_ARGUMENT_INVALID', 'DESKTOP_ACL_SET_FAILED', 'DESKTOP_ACL_METHOD_FAILED', 'DESKTOP_ACL_OWNER_MISMATCH', 'DESKTOP_ACL_NOT_PROTECTED', 'DESKTOP_ACL_NOT_OWNER_ONLY', 'DESKTOP_CREDENTIAL_PLATFORM_INVALID', 'DESKTOP_CREDENTIAL_READBACK_FAILED', 'DESKTOP_CREDENTIAL_REUSE_FAILED', 'DESKTOP_CREDENTIAL_CLEANUP_FAILED', 'DESKTOP_CREDENTIAL_DIRECTORY_INVALID', 'DESKTOP_CREDENTIAL_FILE_INVALID']);

export function classifyAclFailure(stderr) {
  // Match fixed system signatures in memory. Never return captured text,
  // paths, identity values, the PowerShell script or a raw exception message.
  const text = typeof stderr === 'string' ? stderr : '';
  if (/PrivilegeNotHeldException|SeSecurityPrivilege|\b0x80070522\b|-2147023582\b/i.test(text)) return 'DESKTOP_ACL_PRIVILEGE_REQUIRED';
  if (/sharing violation|used by another process|ERROR_SHARING_VIOLATION|\b0x80070020\b|-2147024864\b/i.test(text)) return 'DESKTOP_ACL_SHARING_VIOLATION';
  if (/UnauthorizedAccessException|AccessDenied|PermissionDenied|\b0x80070005\b|-2147024891\b/i.test(text)) return 'DESKTOP_ACL_ACCESS_DENIED';
  if (/IdentityNotMappedException|\b0x80070534\b|-2147023564\b/i.test(text)) return 'DESKTOP_ACL_IDENTITY_UNMAPPED';
  if (/CannotFindAppropriateCtor|ConstructorInvokedThrowException|Microsoft\.PowerShell\.Commands\.NewObjectCommand/i.test(text)) return 'DESKTOP_ACL_CONSTRUCTOR_FAILED';
  if (/ArgumentException|ParameterBindingException|NamedParameterNotFound|\b0x80070057\b|-2147024809\b/i.test(text)) return 'DESKTOP_ACL_ARGUMENT_INVALID';
  if (/Microsoft\.PowerShell\.Commands\.SetAclCommand/i.test(text)) return 'DESKTOP_ACL_SET_FAILED';
  if (/MethodInvocationException|RuntimeException/i.test(text)) return 'DESKTOP_ACL_METHOD_FAILED';
  return 'DESKTOP_ACL_COMMAND_FAILED';
}

export function sanitizeSmokeFailure(original) {
  return {
    ok: false,
    error: errors.has(original?.error) ? original.error : 'Installed application smoke failed',
    stage: stages.has(original?.stage) ? original.stage : 'unknown',
    ...(codes.has(original?.code) ? { code: original.code } : {}),
  };
}