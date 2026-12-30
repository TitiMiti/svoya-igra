import { pathToFileURL } from 'node:url';
// The only executable path comes from the signed-in user's installed app,
// selected by main; never from renderer IPC, a URL, a board or the cwd.
if (!process.connected || process.argv.length !== 3 || !process.env.DESKTOP_INSTANCE_ID) process.exit(1);
await import(pathToFileURL(process.argv[2]).href);