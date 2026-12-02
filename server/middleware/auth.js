const { getSessionUser } = require('../db');
const { getLlmConfig } = require('../services/user-storage');
const { llmContext } = require('../services/llm');
const config = require('../config');

function authRequired(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  const user = getSessionUser(token);
  if (!user) {
    return res.status(401).json({ error: '未登录或登录已过期', code: 'UNAUTHORIZED' });
  }
  req.user = user;
  req.token = token;
  const llmConfig = config.publicDemo ? null : getLlmConfig(user);
  llmContext.run({ userId: user.id, llmConfig }, () => next());
}

module.exports = { authRequired };
