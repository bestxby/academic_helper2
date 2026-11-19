const path = require('path');
const fs = require('fs');
const config = require('../config');
const logger = require('../utils/logger');

const usersBaseDir = path.resolve(__dirname, '../../data/users');

function getUserDir(userId) {
  const dir = path.join(usersBaseDir, String(userId));
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getUserUploadsDir(userId) {
  const dir = path.join(getUserDir(userId), 'uploads');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function llmConfigPath(userId) {
  return path.join(getUserDir(userId), 'llm-config.json');
}

function defaultLlmConfig() {
  return {
    apiKey: config.llm.apiKey || '',
    baseUrl: config.llm.baseUrl || '',
    model: config.llm.model || 'gpt-4o',
  };
}

/**
 * 读取用户自己的 LLM 配置。
 * 初始账号未配置时回落到 .env 默认配置；其他账号返回 null。
 */
function getLlmConfig(user) {
  const file = llmConfigPath(user.id);
  if (fs.existsSync(file)) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf-8'));
      const defaults = defaultLlmConfig();
      return {
        apiKey: saved.apiKey || '',
        baseUrl: saved.baseUrl || defaults.baseUrl,
        model: saved.model || defaults.model,
      };
    } catch (err) {
      logger.error(`读取用户 ${user.id} 的 llm-config.json 失败`, err);
      return null;
    }
  }
  if (user.is_initial) return defaultLlmConfig();
  return null;
}

function saveLlmConfig(userId, { apiKey, baseUrl, model }) {
  const defaults = defaultLlmConfig();
  const data = {
    apiKey: (apiKey || '').trim(),
    baseUrl: (baseUrl || '').trim() || defaults.baseUrl,
    model: (model || '').trim() || defaults.model,
  };
  fs.writeFileSync(llmConfigPath(userId), JSON.stringify(data, null, 2), { mode: 0o600 });
  return data;
}

function clearLlmConfig(userId) {
  const file = llmConfigPath(userId);
  if (fs.existsSync(file)) fs.unlinkSync(file);
}

function maskApiKey(key) {
  if (!key) return '';
  if (key.length <= 8) return '****';
  return `${key.slice(0, 4)}****${key.slice(-4)}`;
}

/**
 * 首次启动时：把旧的公共上传目录迁移到初始账号名下
 */
function migrateLegacyUploads(initialUserId) {
  const legacyDir = config.paths.uploads;
  if (!fs.existsSync(legacyDir)) return;
  const entries = fs.readdirSync(legacyDir);
  if (entries.length === 0) return;
  const targetDir = getUserUploadsDir(initialUserId);
  let moved = 0;
  for (const name of entries) {
    const src = path.join(legacyDir, name);
    if (!fs.statSync(src).isFile()) continue;
    fs.renameSync(src, path.join(targetDir, name));
    moved++;
  }
  if (moved > 0) logger.info(`已将 ${moved} 个历史上传文件迁移到初始账号目录`);
}

module.exports = {
  usersBaseDir,
  getUserDir,
  getUserUploadsDir,
  getLlmConfig,
  saveLlmConfig,
  clearLlmConfig,
  maskApiKey,
  migrateLegacyUploads,
};