import { checked } from './lan/process.mjs';

// Compose validates interpolation even for down. These placeholders configure
// no running service and allow stopping without retrieving the private code.
await checked('docker', ['compose', 'down'], { inherit: true, env: {
  ...process.env, HOST_PASSCODE: 'unused-for-compose-down', SHARE_ORIGIN: 'http://localhost:3001',
} });