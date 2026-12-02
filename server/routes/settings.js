const express = require('express');
const router = express.Router();
const { getLlmConfig, saveLlmConfig, clearLlmConfig, maskApiKey } = require('../services/user-storage');
const { chat, llmContext } = require('../services/llm');
const logger = require('../utils/logger');
const config = require('../config');

router.use('/llm', (req, res, next) => {
  if (!config.publicDemo) return next();
  if (req.method === 'GET' && req.path === '/') {
    return res.json({ managed: true, configured: true, model: config.llm.model });
  }
  return res.status(403).json({ error: '公网体验使用站点统一配置的模型。' });
});

// 读取当前用户的 LLM 配置（key 掩码显示，不回传明文）
router.get('/llm', (req, res) => {
  const cfg = getLlmConfig(req.user);
  res.json({
    configured: !!(cfg && cfg.apiKey),
    apiKeyMasked: cfg ? maskApiKey(cfg.apiKey) : '',
    baseUrl: cfg ? cfg.baseUrl : '',
    model: cfg ? cfg.model : '',
    isInitial: !!req.user.is_initial,
  });
});

// 保存当前用户的 LLM 配置（存到用户自己的文件夹）
router.put('/llm', (req, res) => {
  try {
    const { apiKey, baseUrl, model } = req.body || {};
    if (!apiKey || !apiKey.trim()) {
      return res.status(400).json({ error: '请提供 API Key' });
    }
    if (baseUrl && !/^https?:\/\//.test(baseUrl.trim())) {
      return res.status(400).json({ error: 'Base URL 需以 http(s):// 开头' });
    }
    const saved = saveLlmConfig(req.user.id, { apiKey, baseUrl, model });
    res.json({
      success: true,
      configured: true,
      apiKeyMasked: maskApiKey(saved.apiKey),
      baseUrl: saved.baseUrl,
      model: saved.model,
    });
  } catch (err) {
    logger.error('Save LLM config error', err);
    res.status(500).json({ error: '保存配置失败' });
  }
});

// 清除配置（初始账号回落到 .env 默认配置）
router.delete('/llm', (req, res) => {
  clearLlmConfig(req.user.id);
  const cfg = getLlmConfig(req.user);
  res.json({
    success: true,
    configured: !!(cfg && cfg.apiKey),
    apiKeyMasked: cfg ? maskApiKey(cfg.apiKey) : '',
    baseUrl: cfg ? cfg.baseUrl : '',
    model: cfg ? cfg.model : '',
  });
});

// 测试连接：优先用请求体里的临时配置，否则用已保存配置
router.post('/llm/test', async (req, res) => {
  const { apiKey, baseUrl, model } = req.body || {};
  const saved = getLlmConfig(req.user);
  const testConfig = {
    apiKey: (apiKey || '').trim() || (saved ? saved.apiKey : ''),
    baseUrl: (baseUrl || '').trim() || (saved ? saved.baseUrl : ''),
    model: (model || '').trim() || (saved ? saved.model : ''),
  };
  if (!testConfig.apiKey) {
    return res.status(400).json({ error: '请先填写 API Key' });
  }
  try {
    await llmContext.run({ userId: req.user.id, llmConfig: testConfig }, () =>
      chat([{ role: 'user', content: '请回复"ok"' }], {
        tools: false,
        maxTokens: 8,
        temperature: 0,
        timeout: 30000,
      })
    );
    res.json({ success: true, message: '连接成功' });
  } catch (err) {
    logger.warn(`用户 ${req.user.id} 测试 LLM 连接失败: ${err.message}`);
    res.status(400).json({ error: `连接失败: ${err.message}` });
  }
});

module.exports = router;
