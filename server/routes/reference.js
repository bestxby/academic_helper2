const express = require('express');
const router = express.Router();
const upload = require('../middleware/upload');
const { checkReferences } = require('../services/reference-checker');
const { extractText } = require('../services/pdf-parser');
const { chat } = require('../services/llm');
const { loadPrompt } = require('../utils/prompt-loader');
const logger = require('../utils/logger');

// 直接提交参考文献列表进行确认
router.post('/check', async (req, res) => {
  try {
    const { references } = req.body;

    if (!references || !Array.isArray(references) || references.length === 0) {
      return res.status(400).json({ error: '请提供参考文献列表（数组格式）' });
    }

    const results = await checkReferences(references);

    // 用 LLM 生成标准引用格式
    const systemPrompt = loadPrompt('reference-check');
    const foundRefs = results.filter((r) => r.status === 'found');

    let formattedResults = results;

    if (foundRefs.length > 0) {
      const refsText = foundRefs
        .map(
          (r, i) =>
            `[${i + 1}] 原文: ${r.original}\n搜索结果: ${r.found?.title || ''} | ${r.found?.meta || ''}`
        )
        .join('\n\n');

      const messages = [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: `请为以下已确认的参考文献生成标准引用格式（GB/T 7714 和 BibTeX）:\n\n${refsText}`,
        },
      ];

      const formatResult = await chat(messages, { temperature: 0.3 });

      formattedResults = results.map((r) => ({
        ...r,
        formattedCitations: r.status === 'found' ? formatResult : null,
      }));
    }

    res.json({
      total: references.length,
      found: results.filter((r) => r.status === 'found').length,
      uncertain: results.filter((r) => r.status === 'uncertain').length,
      notFound: results.filter((r) => r.status === 'not_found').length,
      results: formattedResults,
    });
  } catch (err) {
    logger.error('Reference check endpoint error', err);
    res.status(err.code === 'LLM_CONFIG_MISSING' ? 400 : 500).json({ error: err.message, code: err.code });
  }
});

// 从 PDF 中提取并确认参考文献
router.post('/check-pdf', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: '请上传 PDF 文件' });
    }

    const text = await extractText(req.file.path);

    // 用 LLM 提取参考文献列表
    const extractMessages = [
      {
        role: 'system',
        content:
          '你是一个参考文献提取助手。请从论文文本中提取所有参考文献条目，每条一行，以 JSON 数组格式返回。只返回 JSON 数组，不要其他文字。',
      },
      {
        role: 'user',
        content: `请从以下论文文本中提取参考文献列表:\n\n${text.slice(-8000)}`,
      },
    ];

    const extractedJson = await chat(extractMessages, { temperature: 0.1 });

    let references;
    try {
      references = JSON.parse(
        extractedJson.replace(/```json?\n?/g, '').replace(/```/g, '').trim()
      );
    } catch {
      return res.status(422).json({
        error: '无法从 PDF 中提取参考文献列表',
        raw: extractedJson,
      });
    }

    if (!Array.isArray(references) || references.length === 0) {
      return res.status(404).json({ error: '未从 PDF 中找到参考文献' });
    }

    const results = await checkReferences(references.slice(0, 20));

    res.json({
      total: references.length,
      checked: results.length,
      found: results.filter((r) => r.status === 'found').length,
      uncertain: results.filter((r) => r.status === 'uncertain').length,
      notFound: results.filter((r) => r.status === 'not_found').length,
      results,
    });
  } catch (err) {
    logger.error('Reference check-pdf endpoint error', err);
    res.status(err.code === 'LLM_CONFIG_MISSING' ? 400 : 500).json({ error: err.message, code: err.code });
  }
});

module.exports = router;
