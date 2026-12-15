import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const envPath = path.join(root, '.env');
const mode = String(process.argv[2] || '').toLowerCase();

if (!['mock', 'lenco'].includes(mode)) {
  console.error('Usage: node scripts/set-payment-mode.js mock|lenco');
  process.exit(1);
}
if (!fs.existsSync(envPath)) {
  console.error('Missing .env. Create it from .env.example and configure DATABASE_URL first.');
  process.exit(1);
}

const values = {
  PAYMENT_MODE: mode,
  VITE_PAYMENT_MODE: mode
};
if (mode === 'mock') values.NODE_ENV = 'development';

const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
for (const [key, value] of Object.entries(values)) {
  const prefix = new RegExp(`^\\s*${key}\\s*=`);
  const index = lines.findIndex(line => prefix.test(line));
  const next = `${key}=${value}`;
  if (index >= 0) lines[index] = next;
  else lines.push(next);
}
fs.writeFileSync(envPath, `${lines.join('\n').replace(/\n+$/, '')}\n`, { mode: 0o600 });
console.log(`Payment mode set to ${mode}. Restart the API and web development servers.`);
if (mode === 'mock') console.log('Mock payments are for local development only. Do not use this mode in production.');
