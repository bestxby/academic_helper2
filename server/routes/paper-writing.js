const express = require('express');
const router = express.Router();
const upload = require('../middleware/upload');
const { generateWritingPlan, reviewPaper, polishWriting, generatePaper } = require('../services/paper-writing');
const logger = require('../utils/logger');

// 论文写作助手 — 生成写作规划
router.post('/plan', async (req, res) => {
  try {
    const { paperType, discipline, title, background, method } = req.body;
    const result = await generateWritingPlan({ paperType, discipline, title, background, method });
    res.json(result);
  } catch (err) {
    logger.error('Paper writing plan endpoint error', err);
    res.status(err.code === 'LLM_CONFIG_MISSING' ? 400 : 500).json({ error: err.message, code: err.code });
  }
});

// 论文评审 — 上传 PDF 进行评审
router.post('/review', upload.array('files', 5), async (req, res) => {
  try {
    const result = await reviewPaper(req.files);
    res.json(result);
  } catch (err) {
    logger.error('Paper review endpoint error', err);
    res.status(err.code === 'LLM_CONFIG_MISSING' ? 400 : 500).json({ error: err.message, code: err.code });
  }
});

// 写作润色 — 文本润色与去AI化
router.post('/polish', async (req, res) => {
  try {
    const { text, polishType } = req.body;
    const result = await polishWriting({ text, polishType });
    res.json(result);
  } catch (err) {
    logger.error('Writing polish endpoint error', err);
    res.status(err.code === 'LLM_CONFIG_MISSING' ? 400 : 500).json({ error: err.message, code: err.code });
  }
});

// 完整论文生成 — 使用 academic-paper 流水线
router.post('/generate', async (req, res) => {
  try {
    const {
      topic,
      paperType,
      discipline,
      targetJournal,
      citationFormat,
      outputFormat,
      language,
      wordCount,
      existingMaterials,
    } = req.body;
    const result = await generatePaper({
      topic,
      paperType,
      discipline,
      targetJournal,
      citationFormat,
      outputFormat,
      language,
      wordCount,
      existingMaterials,
    });
    res.json(result);
  } catch (err) {
    logger.error('Paper generation endpoint error', err);
    res.status(err.code === 'LLM_CONFIG_MISSING' ? 400 : 500).json({ error: err.message, code: err.code });
  }
});

module.exports = router;
