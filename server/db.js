const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const config = require('./config');
const logger = require('./utils/logger');

const dataDir = path.resolve(__dirname, '../data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'app.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    is_initial INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
`);

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function createUser(username, password, isInitial = false) {
  const salt = crypto.randomBytes(16).toString('hex');
  const info = db
    .prepare('INSERT INTO users (username, password_hash, salt, is_initial, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(username, hashPassword(password, salt), salt, isInitial ? 1 : 0, new Date().toISOString());
  return getUserById(info.lastInsertRowid);
}

function getUserByUsername(username) {
  return db.prepare('SELECT * FROM users WHERE username = ?').get(username);
}

function getUserById(id) {
  return db.prepare('SELECT id, username, is_initial, created_at FROM users WHERE id = ?').get(id);
}

function verifyPassword(user, password) {
  const hash = hashPassword(password, user.salt);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(user.password_hash, 'hex'));
}

const changePassword = db.transaction((userId, password) => {
  const salt = crypto.randomBytes(16).toString('hex');
  const updated = db.prepare('UPDATE users SET password_hash=?, salt=? WHERE id=?')
    .run(hashPassword(password, salt), salt, userId);
  if (!updated.changes) throw new Error('账号不存在');
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
});

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(
    token,
    userId,
    Date.now() + SESSION_TTL_MS
  );
  return token;
}

function getSessionUser(token) {
  if (!token) return null;
  const session = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
  if (!session) return null;
  if (session.expires_at < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return getUserById(session.user_id);
}

function deleteSession(token) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

function seedInitialUser() {
  const count = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (count > 0) {
    const row = db.prepare('SELECT id FROM users WHERE is_initial = 1').get();
    return row ? getUserById(row.id) : null;
  }

  const username = process.env.INITIAL_USERNAME || 'admin';
  let password = process.env.INITIAL_PASSWORD;
  if (config.publicDemo && (!password || password.length < 16)) {
    throw new Error('公网实例首次启动前需配置至少 16 位的 INITIAL_PASSWORD');
  }
  let generated = false;
  if (!password) {
    password = crypto.randomBytes(9).toString('base64url');
    generated = true;
  }
  const user = createUser(username, password, true);
  logger.info(`已创建初始账号: ${username}`);
  if (generated) {
    logger.warn(`初始账号密码（随机生成，仅显示一次）: ${password}`);
    logger.warn('可在 .env 中设置 INITIAL_USERNAME / INITIAL_PASSWORD 后删除 data/app.db 重新初始化');
  }
  return user;
}

module.exports = {
  db,
  createUser,
  getUserByUsername,
  getUserById,
  verifyPassword,
  changePassword,
  createSession,
  getSessionUser,
  deleteSession,
  seedInitialUser,
};
