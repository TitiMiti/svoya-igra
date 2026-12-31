import path from 'node:path';
import { credentials } from './lan/credentials.mjs';
import { execute } from './lan/process.mjs';
import { classifyAclFailure } from './smoke-failure.mjs';
import { powerShellEnvironment } from './windows-powershell.mjs';

export function credentialExecutable(file) {
  if (process.platform !== 'win32') throw Object.assign(new Error('Unexpected credential subprocess'), { code: 'DESKTOP_CREDENTIAL_HELPER_INVALID' });
  const system = process.env.SystemRoot ?? 'C:\\Windows';
  if (!path.isAbsolute(system) || !['whoami.exe', 'powershell.exe'].includes(file)) throw Object.assign(new Error('Invalid system credential helper'), { code: 'DESKTOP_CREDENTIAL_HELPER_INVALID' });
  return path.join(system, 'System32', file === 'powershell.exe' ? 'WindowsPowerShell/v1.0/powershell.exe' : file);
}

export async function loadDesktopCredentials(directory, { onCommandFailure } = {}) {
  const observeFailure = async failure => {
    // Only the synthetic CI preflight supplies this observer. Production has
    // no observer and never logs command output. Diagnostics cannot change
    // whether the original credential operation succeeds or fails.
    if (typeof onCommandFailure === 'function') { try { await onCommandFailure(failure); } catch { /* Keep the original failure. */ } }
  };
  try { return await credentials(directory, undefined, { run: async (file, args) => {
    let result;
    try { result = await execute(credentialExecutable(file), args, file === 'powershell.exe' ? { env: powerShellEnvironment() } : {}); }
    catch (error) { await observeFailure({ file, error }); throw error; }
    if (result.code !== 0) await observeFailure({ file, result });
    if (result.code !== 0) throw Object.assign(new Error('Credential system command failed'), { code: file === 'whoami.exe' ? 'DESKTOP_IDENTITY_COMMAND_FAILED' : classifyAclFailure(result.stderr) });
    return result;
  } }); }
  catch (error) {
    const codes = new Map([
      ['Не удалось определить владельца файла кода.', 'DESKTOP_IDENTITY_PARSE_FAILED'],
      ['Не удалось закрыть доступ к файлу кода ведущего.', 'DESKTOP_ACL_COMMAND_FAILED'],
      ['Каталог данных должен быть обычной приватной папкой.', 'DESKTOP_CREDENTIAL_DIRECTORY_INVALID'],
      ['Каталог данных принадлежит другому пользователю.', 'DESKTOP_CREDENTIAL_DIRECTORY_INVALID'],
      ['Небезопасный файл кода ведущего.', 'DESKTOP_CREDENTIAL_FILE_INVALID'],
      ['Файл кода повреждён; сохраните в нём один код длиной не менее 12 символов.', 'DESKTOP_CREDENTIAL_FILE_INVALID'],
    ]);
    if (!error?.code && codes.has(error?.message)) error.code = codes.get(error.message);
    throw error;
  }
}