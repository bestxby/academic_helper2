const express = require('express');
const router = express.Router();
const db = require('../db');
const { authRequired } = require('../middleware/auth');
const { getUserDir } = require('../services/user-storage');
const logger = require('../utils/logger');

const USERNAME_RE = /^[a-zA-Z0-9_\-\u4e00-\u9fa5]{2,32}$/;

router.post('/register', (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !USERNAME_RE.test(username)) {
      return res.status(400).json({ error: '用户名需为 2-32 位字母、数字、下划线、连字符或中文' });
    }
    if (!password || password.length < 6) {
      return res.status(400).json({ error: '密码至少 6 位' });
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
    const user = username ? db.getUserByUsername(username) : null;
    if (!user || !password || !db.verifyPassword(user, password)) {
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