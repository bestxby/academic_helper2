const express = require('express');
const router = express.Router();
const arxiv = require('../services/crawlers/arxiv');
const googleScholar = require('../services/crawlers/google-scholar');
const ieee = require('../services/crawlers/ieee');
const { chat } = require('../services/llm');
const { loadPrompt } = require('../utils/prompt-loader');
const logger = require('../utils/logger');

// 搜索论文（多源）
router.post('/search', async (req, res) => {
  try {
    const { query, sources = ['arxiv'], maxResults = 10, dateFrom, dateTo } = req.body;

    if (!query) {
      return res.status(400).json({ error: '请提供搜索关键词' });
    }

    const dateOpts = { dateFrom, dateTo };
    const results = {};
    const errors = {};

    const tasks = sources.map(async (source) => {
      try {
        switch (source) {
          case 'arxiv':
            results.arxiv = await arxiv.searchPapers(query, maxResults, 0, dateOpts);
            break;
          case 'google_scholar':
            results.google_scholar = await googleScholar.searchPapers(query, maxResults, dateOpts);
            break;
          case 'ieee':
            results.ieee = await ieee.searchPapers(query, maxResults, dateOpts);
            break;
          default:
            errors[source] = `不支持的数据源: ${source}`;
        }
      } catch (err) {
        errors[source] = err.message;
        logger.error(`Search failed for source ${source}`, err);
      }
    });

    await Promise.all(tasks);

    res.json({ results, errors });
  } catch (err) {
    logger.error('Search endpoint error', err);
    res.status(500).json({ error: err.message });
  }
});

// 生成调研报告
router.post('/report', async (req, res) => {
  try {
    const { query, sources = ['arxiv'], maxResults = 10, dateFrom, dateTo } = req.body;

    if (!query) {
      return res.status(400).json({ error: '请提供搜索关键词' });
    }

    const dateOpts = { dateFrom, dateTo };

    // 1. 搜索论文
    const allPapers = [];
    const errors = {};

    const tasks = sources.map(async (source) => {
      try {
        let papers = [];
        switch (source) {
          case 'arxiv':
            papers = await arxiv.searchPapers(query, maxResults, 0, dateOpts);
            break;
          case 'google_scholar':
            papers = await googleScholar.searchPapers(query, maxResults, dateOpts);
            break;
          case 'ieee':
            papers = await ieee.searchPapers(query, maxResults, dateOpts);
            break;
        }
        allPapers.push(...papers);
      } catch (err) {
        errors[source] = err.message;
      }
    });

    await Promise.all(tasks);

    if (allPapers.length === 0) {
      return res.status(404).json({
        error: '未找到相关论文',
        errors,
      });
    }

    // 2. 格式化论文信息
    const papersText = allPapers
      .map(
        (p, i) =>
          `[${i + 1}] 标题: ${p.title}\n作者: ${(p.authors || []).join(', ')}\n摘要: ${p.abstract || ''}\n来源: ${p.source}\n年份: ${p.published || p.year || ''}`
      )
      .join('\n\n');

    // 3. 生成报告
    const systemPrompt = loadPrompt('research-report');
    const messages = [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: `研究方向: ${query}\n\n以下是检索到的 ${allPapers.length} 篇论文信息:\n\n${papersText}`,
      },
    ];

    const report = await chat(messages, { temperature: 0.7 });

    res.json({
      report,
      papersCount: allPapers.length,
      papers: allPapers,
      errors,
    });
  } catch (err) {
    logger.error('Report generation error', err);
    res.status(500).json({ error: err.message });
  }
});

// 精确调研报告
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

    const dateOpts = { dateFrom, dateTo };
    const preciseQuery = scenario
      ? `${query} ${scenario}`
      : query;

    // 少而精：每源仅取 5 篇
    const maxResults = 5;
    const allPapers = [];
    const errors = {};

    const tasks = sources.map(async (source) => {
      try {
        let papers = [];
        switch (source) {
          case 'arxiv':
            papers = await arxiv.searchPapers(preciseQuery, maxResults, 0, dateOpts);
            break;
          case 'google_scholar':
            papers = await googleScholar.searchPapers(preciseQuery, maxResults, dateOpts);
            break;
          case 'ieee':
            papers = await ieee.searchPapers(preciseQuery, maxResults, dateOpts);
            break;
        }
        allPapers.push(...papers);
      } catch (err) {
        errors[source] = err.message;
      }
    });

    await Promise.all(tasks);

    if (allPapers.length === 0) {
      return res.status(404).json({ error: '未找到相关论文', errors });
    }

    const papersText = allPapers
      .map(
        (p, i) =>
          `[${i + 1}] 标题: ${p.title}\n作者: ${(p.authors || []).join(', ')}\n摘要: ${p.abstract || ''}\n来源: ${p.source}\n年份: ${p.published || p.year || ''}`
      )
      .join('\n\n');

    const systemPrompt = loadPrompt('precise-research');
    const messages = [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: `关键词: ${query}\n应用场景: ${scenario || '未指定'}\n研究目标: ${goal || '未指定'}\n\n以下是检索到的 ${allPapers.length} 篇高相关论文:\n\n${papersText}`,
      },
    ];

    const report = await chat(messages, { temperature: 0.7 });

    res.json({
      report,
      papersCount: allPapers.length,
      papers: allPapers,
      errors,
    });
  } catch (err) {
    logger.error('Precise report generation error', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
