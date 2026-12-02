const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { homedir } = require('node:os');
const { db, changePassword } = require('../server/db');

const root = path.join(__dirname, '..');
const secretPath = path.join(homedir(), '.config', 'researchpilot', 'public-demo.json');
const envPath = path.join(root, '.env');
const admin = db.prepare('SELECT id, username FROM users WHERE is_initial=1').get();
if (!admin) throw new Error('请先初始化项目的管理员账号。');

const password = randomBytes(24).toString('base64url');
const inviteCode = randomBytes(24).toString('base64url');
const settings = {
  PUBLIC_DEMO: '1',
  REGISTER_INVITE_CODE: inviteCode,
  MAX_ACTIVE_RESEARCH_JOBS: '2',
};
const previous = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
const lines = previous.filter(line => !Object.keys(settings).some(key =>
  new RegExp('^\\s*(?:export\\s+)?' + key + '\\s*=').test(line)
));
for (const [key, value] of Object.entries(settings)) lines.push(key + '=' + value);

fs.mkdirSync(path.dirname(secretPath), { recursive: true, mode: 0o700 });
fs.writeFileSync(secretPath, JSON.stringify({ admin: admin.username, password, inviteCode }, null, 2) + '\n',
  { flag: 'wx', mode: 0o600 });
const staging = fs.mkdtempSync(path.join(root, '.public-demo-'));
try {
  const stagedEnv = path.join(staging, '.env');
  fs.writeFileSync(stagedEnv, lines.join('\n') + '\n', { mode: 0o600 });
  changePassword(admin.id, password);
  fs.renameSync(stagedEnv, envPath);
} finally {
  fs.rmSync(staging, { recursive: true });
}
console.log('凭据保存在 ' + secretPath);

