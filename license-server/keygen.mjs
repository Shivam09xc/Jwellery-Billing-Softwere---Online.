import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALLOWED_PLANS, generateLicenseKey } from './store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbFile = path.join(__dirname, 'data', 'licenses.json');

const planArgIndex = process.argv.indexOf('--plan');
const planDays = planArgIndex >= 0 ? Number(process.argv[planArgIndex + 1]) : 30;

if (!ALLOWED_PLANS.includes(planDays)) {
  console.error(`Usage: node license-server/keygen.mjs --plan <${ALLOWED_PLANS.join('|')}>`);
  process.exit(1);
}

const record = generateLicenseKey(dbFile, planDays);
console.log(JSON.stringify(record, null, 2));
