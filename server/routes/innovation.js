const express = require('express');
const router = express.Router();
const upload = require('../middleware/upload');
const { analyzeInnovation } = require('../services/innovation');
const logger = require('../utils/logger');

// 上传 PDF 并分析创新点
router.post('/analyze', upload.array('files', 10), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: '请上传至少一个 PDF 文件' });
    }

    const filePaths = req.files.map((f) => f.path);
    const result = await analyzeInnovation(filePaths);

    res.json({
      analysis: result,
      filesProcessed: req.files.length,
      fileNames: req.files.map((f) => f.originalname),
    });
  } catch (err) {
    logger.error('Innovation analysis endpoint error', err);
    res.status(err.code === 'LLM_CONFIG_MISSING' ? 400 : 500).json({ error: err.message, code: err.code });
  }
});

module.exports = router;
