import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const release = process.argv[2] ? path.resolve(process.argv[2]) : fileURLToPath(new URL('../release/', import.meta.url));
const entries = (await fs.readdir(release, { withFileTypes: true })).filter(entry => entry.isFile() && !['SHA256SUMS.txt', 'latest.yml', 'latest-mac.yml', 'latest-linux.yml'].includes(entry.name)).sort((a,b) => a.name.localeCompare(b.name));
await fs.writeFile(path.join(release, 'SHA256SUMS.txt'), (await Promise.all(entries.map(async entry => `${createHash('sha256').update(await fs.readFile(path.join(release, entry.name))).digest('hex')}  ${entry.name}`))).join('\n') + '\n');