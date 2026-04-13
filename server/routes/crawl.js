/**
 * Crawl Routes - Paper search and report generation
 *
 * Refactored to use deep-research skill:
 * - /search - parallel paper search (unchanged)
 * - /report - deep-research full mode
 * - /precise-report - deep-research quick mode
 */

const express = require('express');
const router = express.Router();
const path = require('path');
const arxiv = require('../services/crawlers/arxiv');
const googleScholar = require('../services/crawlers/google-scholar');
const ieee = require('../services/crawlers/ieee');
const { jobManager } = require('../services/skill-orchestrator');
const config = require('../config');
const logger = require('../utils/logger');

// Skill paths
const DEEP_RESEARCH_SKILL = path.join(config.paths.skills, 'academic-research-skills-main', 'deep-research');

// Search papers (多源)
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

// Generate research report using deep-research skill
router.post('/report', async (req, res) => {
  try {
    const { query, sources = ['arxiv'], maxResults = 10, dateFrom, dateTo } = req.body;

    if (!query) {
      return res.status(400).json({ error: '请提供搜索关键词' });
    }

    const dateOpts = { dateFrom, dateTo };

    // 1. Search papers (parallel)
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

    // 2. Format papers for deep-research
    const papersText = allPapers
      .map(
        (p, i) =>
          `[${i + 1}] 标题: ${p.title}\n作者: ${(p.authors || []).join(', ')}\n摘要: ${p.abstract || ''}\n来源: ${p.source}\n年份: ${p.published || p.year || ''}`
      )
      .join('\n\n');

    const userMessage = [
      `# 深度研究请求`,
      ``,
      `## 研究主题`,
      query,
      ``,
      `## 已检索到的论文 (${allPapers.length} 篇)`,
      ``,
      papersText,
      ``,
      `请基于以上论文，进行深度研究，生成结构化的调研报告。`
    ].join('\n');

    // Create job for async execution
    const jobId = jobManager.createJob({
      type: 'research-report',
      skillPath: DEEP_RESEARCH_SKILL,
      userMessage,
      mode: 'full',
      options: {
        temperature: 0.7,
        maxTokens: 8192,
        maxRevisionLoops: 1
      },
      context: {
        papers: allPapers,
        query
      }
    });

    // Start job
    const result = await jobManager.startJob(jobId);

    if (!result.success) {
      return res.status(500).json({
        error: result.error || '调研报告生成失败',
        errors
      });
    }

    res.json({
      jobId,
      report: result.finalOutput,
      papersCount: allPapers.length,
      papers: allPapers,
      artifacts: Object.fromEntries(result.artifacts || new Map()),
      errors,
      status: result.completed ? 'completed' : 'paused'
    });
  } catch (err) {
    logger.error('Report generation error', err);
    res.status(500).json({ error: err.message });
  }
});

// Precise research report using deep-research quick mode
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

    //少而精：每源仅取 5 篇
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

    // Format papers
    const papersText = allPapers
      .map(
        (p, i) =>
          `[${i + 1}] 标题: ${p.title}\n作者: ${(p.authors || []).join(', ')}\n摘要: ${p.abstract || ''}\n来源: ${p.source}\n年份: ${p.published || p.year || ''}`
      )
      .join('\n\n');

    const userMessage = [
      `# 精确调研请求`,
      ``,
      `## 关键词`,
      query,
      ``,
      `## 应用场景`,
      scenario || '未指定',
      ``,
      `## 研究目标`,
      goal || '未指定',
      ``,
      `## 已检索到的高相关论文 (${allPapers.length} 篇)`,
      ``,
      papersText,
      ``,
      `请针对上述应用场景和研究目标，对这 ${allPapers.length} 篇论文进行深度分析，生成精确调研报告。`
    ].join('\n');

    // Create job
    const jobId = jobManager.createJob({
      type: 'precise-report',
      skillPath: DEEP_RESEARCH_SKILL,
      userMessage,
      mode: 'quick',
      options: {
        temperature: 0.7,
        maxTokens: 4096,
        maxRevisionLoops: 1
      },
      context: {
        papers: allPapers,
        query,
        scenario,
        goal
      }
    });

    const result = await jobManager.startJob(jobId);

    if (!result.success) {
      return res.status(500).json({
        error: result.error || '精确调研报告生成失败',
        errors
      });
    }

    res.json({
      jobId,
      report: result.finalOutput,
      papersCount: allPapers.length,
      papers: allPapers,
      artifacts: Object.fromEntries(result.artifacts || new Map()),
      errors,
      status: result.completed ? 'completed' : 'paused'
    });
  } catch (err) {
    logger.error('Precise report generation error', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
