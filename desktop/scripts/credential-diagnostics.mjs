function redact(text, { fixturePaths, profilePaths, knownCodes }) {
  let value = typeof text === 'string' ? text.replaceAll('\0', '') : '';
  for (const [paths, placeholder] of [[fixturePaths, '<fixture>'], [profilePaths, '<profile>']]) {
    const variants = new Set((paths ?? []).filter(path => typeof path === 'string' && path.length).flatMap(path => [path, path.replaceAll('\\', '/'), path.replaceAll('/', '\\')]));
    for (const path of [...variants].sort((a, b) => b.length - a.length)) value = value.replace(new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), placeholder);
  }
  value = value.replace(/\bS-\d+(?:-\d+)+\b/gi, '<sid>');
  for (const code of knownCodes ?? []) if (typeof code === 'string' && code.length) value = value.replaceAll(code, '<code>');
  return value;
}

export function credentialDiagnostic({ file, result, error }, redactions) {
  if (file !== 'powershell.exe') return null;
  const record = {
    event: 'synthetic-windows-credential-failure',
    exitCode: Number.isSafeInteger(result?.code) ? result.code : null,
    stdoutHadNuls: Boolean(result?.stdout?.includes('\0')),
    stderrHadNuls: Boolean(result?.stderr?.includes('\0')),
    stdout: redact(result?.stdout, redactions).slice(0, 4096),
    stderr: redact(result?.stderr, redactions).slice(0, 4096),
    error: redact(error?.stack ?? error?.message, redactions).slice(0, 2048),
  };
  // Bound the complete serialized record, including JSON escaping and newline.
  while (Buffer.byteLength(JSON.stringify(record)) > 8191) {
    const longest = ['stdout', 'stderr', 'error'].sort((a, b) => record[b].length - record[a].length)[0];
    record[longest] = record[longest].slice(0, Math.max(0, record[longest].length - 128));
  }
  return JSON.stringify(record);
}