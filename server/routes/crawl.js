/**
 * Crawl Routes - Paper search and brief report generation
 *
 * 轻量直通流程：多源并行搜索（仅摘要）→ 单次 LLM 生成简要报告。
 * 深度论文分析由论文分析模块负责，此处不做全文抓取与多阶段编排。
 */

const express = require('express');
const router = express.Router();
const { collectPapers, searchBySource, generateReport } = require('../services/research-report');
const logger = require('../utils/logger');

// Search papers (多源、多关键词)
router.post('/search', async (req, res) => {
  try {
    const { query, sources = ['arxiv'], maxResults = 10, dateFrom, dateTo } = req.body;

    if (!query) {
      return res.status(400).json({ error: '请提供搜索关键词' });
    }

    const { results, errors } = await searchBySource(query, sources, maxResults, { dateFrom, dateTo });

    res.json({ results, errors });
  } catch (err) {
    logger.error('Search endpoint error', err);
    res.status(err.code === 'LLM_CONFIG_MISSING' ? 400 : 500).json({ error: err.message, code: err.code });
  }
});

// Generate brief research report (仅摘要，单次 LLM 调用)
router.post('/report', async (req, res) => {
  try {
    const { query, sources = ['arxiv'], maxResults = 10, dateFrom, dateTo } = req.body;

    if (!query) {
      return res.status(400).json({ error: '请提供搜索关键词' });
    }

    const { papers, errors } = await collectPapers(query, sources, maxResults, { dateFrom, dateTo });

    if (papers.length === 0) {
      return res.status(404).json({ error: '未找到相关论文', errors });
    }

    const report = await generateReport({ query, papers });

    res.json({
      report,
      papersCount: papers.length,
      papers,
      errors,
    });
  } catch (err) {
    logger.error('Report generation error', err);
    res.status(err.code === 'LLM_CONFIG_MISSING' ? 400 : 500).json({ error: err.message, code: err.code });
  }
});

// Precise brief report (每源 5 篇，围绕场景与目标)
router.post('/precise-report', async (req, res) => {
  try {
    const {
      query,
      scenario = '',
      goal = '',
      sources = ['arxiv'],
      dateFrom,
      dateTo,
    } = req.body;

    if (!query) {
      return res.status(400).json({ error: '请提供搜索关键词' });
    }

    const { papers, errors } = await collectPapers(query, sources, 5, { dateFrom, dateTo }, scenario);

    if (papers.length === 0) {
      return res.status(404).json({ error: '未找到相关论文', errors });
    }

    const report = await generateReport({ query, papers, scenario, goal });

    res.json({
      report,
      papersCount: papers.length,
      papers,
      errors,
    });
  } catch (err) {
    logger.error('Precise report generation error', err);
    res.status(err.code === 'LLM_CONFIG_MISSING' ? 400 : 500).json({ error: err.message, code: err.code });
  }
});

module.exports = router;