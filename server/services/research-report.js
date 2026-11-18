const arxiv = require('./crawlers/arxiv');
const googleScholar = require('./crawlers/google-scholar');
const llm = require('./llm');
const logger = require('../utils/logger');

const SEARCH_TIMEOUT_MS = 25000;
const LLM_TIMEOUT_MS = 120000;
const MAX_PAPERS = 30;
const ABSTRACT_LIMIT = 600;

const SOURCE_SEARCHERS = {
  arxiv: (query, maxResults, dateOpts) => arxiv.searchPapers(query, maxResults, 0, dateOpts),
  google_scholar: (query, maxResults, dateOpts) => googleScholar.searchPapers(query, maxResults, dateOpts),
};

function searchWithDeadline(promise, ms, source) {
  return new Promise((resolve) => {
    const timer = setTimeout(
      () => resolve({ error: `${source} 搜索超时（${ms / 1000}s）` }),
      ms
    );
    promise.then(
      (papers) => { clearTimeout(timer); resolve({ papers }); },
      (err) => { clearTimeout(timer); resolve({ error: err.message }); }
    );
  });
}

function splitKeywords(query) {
  const parts = query
    .split(/[,，;；]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set(parts.length ? parts : [query.trim()])];
}

function dedupePapers(papers) {
  const seen = new Set();
  return papers.filter((p) => {
    const key = (p.title || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function searchBySource(query, sources, maxResults, dateOpts, suffix = '') {
  const keywords = splitKeywords(query);
  const results = {};
  const errors = {};

  const tasks = sources.map(async (source) => {
    const searcher = SOURCE_SEARCHERS[source];
    if (!searcher) {
      errors[source] = `不支持的数据源: ${source}`;
      return;
    }

    const searches = keywords.map((kw) =>
      searchWithDeadline(
        searcher(suffix ? `${kw} ${suffix}` : kw, maxResults, dateOpts),
        SEARCH_TIMEOUT_MS,
        source
      )
    );
    const outcomes = await Promise.all(searches);

    const papers = [];
    const failures = [];
    outcomes.forEach((outcome, i) => {
      if (outcome.error) {
        failures.push(`"${keywords[i]}": ${outcome.error}`);
      } else {
        papers.push(...outcome.papers);
      }
    });

    results[source] = dedupePapers(papers);
    if (failures.length === keywords.length) {
      errors[source] = failures.join('; ');
      logger.error(`Search failed for source ${source}: ${errors[source]}`);
    } else if (failures.length) {
      logger.warn(`Partial search failure for ${source}: ${failures.join('; ')}`);
    }
  });

  await Promise.all(tasks);
  return { results, errors };
}

async function collectPapers(query, sources, maxResults, dateOpts, suffix = '') {
  const { results, errors } = await searchBySource(query, sources, maxResults, dateOpts, suffix);
  const papers = dedupePapers(Object.values(results).flat()).slice(0, MAX_PAPERS);
  return { papers, errors };
}

function formatPapers(papers) {
  return papers
    .map((p, i) => {
      const abstract = (p.abstract || '').slice(0, ABSTRACT_LIMIT);
      const year = p.published ? String(p.published).slice(0, 4) : p.year || '';
      return `[${i + 1}] 标题: ${p.title}\n作者: ${(p.authors || []).join(', ')}\n年份: ${year}\n来源: ${p.source}\n摘要: ${abstract}`;
    })
    .join('\n\n');
}

const REPORT_SYSTEM_PROMPT = `你是一名学术研究助手。仅根据用户提供的论文标题与摘要，撰写一份简要的中文调研报告。禁止请求论文全文，禁止编造摘要之外的具体结论。

报告使用 Markdown，结构如下：
## 研究概况
## 主要研究方向
（将论文归类为 2-4 个方向，每个方向简述核心思路，并用 [编号] 引用对应论文）
## 方法与趋势
## 研究空白与机会
## 参考文献
（按编号列出：标题. 作者. 年份. 来源.）

全文控制在 1000-1500 字，语言精炼，直接输出报告正文。`;

async function generateReport({ query, papers, scenario, goal, maxTokens = 8000 }) {
  const keywords = splitKeywords(query);
  const focus = scenario || goal
    ? `\n## 应用场景\n${scenario || '未指定'}\n\n## 研究目标\n${goal || '未指定'}\n\n请围绕上述场景与目标组织分析。`
    : '';

  const userMessage = `# 调研主题\n${keywords.join('、')}${focus}\n\n# 论文列表（共 ${papers.length} 篇，仅含摘要）\n\n${formatPapers(papers)}`;

  logger.info(`Generating brief report: ${papers.length} papers, query="${query}"`);
  const started = Date.now();

  const report = await llm.chat(
    [
      { role: 'system', content: REPORT_SYSTEM_PROMPT },
      { role: 'user', content: userMessage },
    ],
    { tools: false, timeout: LLM_TIMEOUT_MS, maxTokens, temperature: 0.5 }
  );

  logger.info(`Brief report generated in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  return report;
}

module.exports = { collectPapers, searchBySource, splitKeywords, generateReport };