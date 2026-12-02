const express = require('express');
const { createHash, timingSafeEqual } = require('node:crypto');
const { isIP } = require('node:net');
const router = express.Router();
const db = require('../db');
const { authRequired } = require('../middleware/auth');
const { getUserDir } = require('../services/user-storage');
const logger = require('../utils/logger');
const config = require('../config');

const USERNAME_RE = /^[a-zA-Z0-9_\-\u4e00-\u9fa5]{2,32}$/;

if (config.publicDemo) {
  const attempts = new Map();
  const windowMs = 10 * 60_000;
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
  }, windowMs);
  cleanup.unref();
  router.use(['/login', '/register'], (req, res, next) => {
    if (req.method !== 'POST') return next();
    const forwarded = req.get('CF-Connecting-IP') || '';
    const address = isIP(forwarded) ? forwarded : req.socket.remoteAddress;
    const now = Date.now();
    const entry = attempts.get(address) || {};
    if (!entry.until || entry.until <= now) Object.assign(entry, { count: 0, until: now + windowMs });
    if (entry.count >= 20 || (!attempts.has(address) && attempts.size >= 10_000)) {
      const seconds = Math.max(1, Math.ceil((entry.until - now) / 1000));
      return res.set('Retry-After', String(seconds)).status(429).json({ error: '尝试次数过多，请稍后再试。' });
    }
    entry.count++;
    attempts.set(address, entry);
    next();
  });
}

router.get('/options', (req, res) => {
  res.json({
    publicDemo: config.publicDemo,
    inviteRequired: Boolean(config.registerInviteCode),
    registrationOpen: !config.publicDemo || Boolean(config.registerInviteCode),
  });
});

router.post('/register', (req, res) => {
  try {
    const { username, password, inviteCode } = req.body || {};
    if (config.publicDemo && !config.registerInviteCode) {
      return res.status(403).json({ error: '当前仅开放已有体验账号登录。' });
    }
    if (config.registerInviteCode) {
      const digest = value => createHash('sha256').update(value).digest();
      if (typeof inviteCode !== 'string' || inviteCode.length > 256 ||
          !timingSafeEqual(digest(inviteCode.trim()), digest(config.registerInviteCode))) {
        return res.status(403).json({ error: '请输入有效的体验邀请码。' });
      }
    }
    if (typeof username !== 'string' || !USERNAME_RE.test(username)) {
      return res.status(400).json({ error: '用户名需为 2-32 位字母、数字、下划线、连字符或中文' });
    }
    const minPasswordLength = config.publicDemo ? 10 : 6;
    if (typeof password !== 'string' || password.length < minPasswordLength || password.length > 128) {
      return res.status(400).json({ error: '密码需为 ' + minPasswordLength + '–128 位。' });
    }
    if (db.getUserByUsername(username)) {
      return res.status(409).json({ error: '用户名已被注册' });
    }
    const user = db.createUser(username, password);
    getUserDir(user.id);
    const token = db.createSession(user.id);
    logger.info(`新用户注册: ${username} (id=${user.id})`);
    res.json({ token, user: { id: user.id, username: user.username } });
  } catch (err) {
    logger.error('Register error', err);
    res.status(500).json({ error: '注册失败，请稍后重试' });
  }
});

router.post('/login', (req, res) => {
  try {
    const { username, password } = req.body || {};
    const user = typeof username === 'string' && USERNAME_RE.test(username)
      ? db.getUserByUsername(username) : null;
    if (!user || typeof password !== 'string' || !password || password.length > 128 ||
        !db.verifyPassword(user, password)) {
      return res.status(401).json({ error: '用户名或密码错误' });
    }
    const token = db.createSession(user.id);
    res.json({ token, user: { id: user.id, username: user.username } });
  } catch (err) {
    logger.error('Login error', err);
    res.status(500).json({ error: '登录失败，请稍后重试' });
  }
});

router.post('/logout', authRequired, (req, res) => {
  db.deleteSession(req.token);
  res.json({ success: true });
});

router.get('/me', authRequired, (req, res) => {
  res.json({ user: { id: req.user.id, username: req.user.username } });
});

module.exports = router;
