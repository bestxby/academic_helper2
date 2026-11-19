/**
 * Paper Writing Service
 * - generateRelatedWork: 摘要 → 关键词 → Arxiv 检索 → 中文相关工作综述（带引用）
 * - polishWriting: 写作润色（支持 LaTeX / Word 格式）
 */

const arxiv = require('./crawlers/arxiv');
const { chat } = require('./llm');
const { loadPrompt } = require('../utils/prompt-loader');
const logger = require('../utils/logger');

const SEARCH_TIMEOUT_MS = 25000;
const LLM_TIMEOUT_MS = 120000;
const MAX_KEYWORDS = 3;
const PAPERS_PER_KEYWORD = 5;
const MAX_PAPERS = 12;
const ABSTRACT_LIMIT = 600;

const KEYWORD_PROMPT = `你是学术检索助手。根据用户提供的论文摘要，提取 ${MAX_KEYWORDS} 个以内最核心的英文检索关键词短语（用于 Arxiv 检索），每个短语 2-4 个单词。只返回 JSON 数组，例如 ["large language model agent", "diffusion model"]，不要其他文字。`;

const RELATED_WORK_PROMPT = `你是一名学术写作助手。请根据用户提供的研究摘要和检索到的真实论文（仅含标题与摘要），撰写一段可直接用于论文"相关工作"章节的中文综述，涵盖国内外相关研究进展。

要求：
1. 只能基于提供的论文列表写作，禁止编造论文、作者、结论或数据；提供的论文以国际研究为主，可客观说明这一现状，不得虚构国内文献。
2. 按研究主题组织为 2-4 个段落，主题归类清晰，段落间有逻辑衔接。
3. 正文用 [编号] 引用论文，编号必须与提供的论文编号一致。
4. 结尾简要指出现有研究的不足，并自然引出用户研究工作的价值（1-2 句即可）。
5. 文末附"## 参考文献"章节，按编号列出：作者. 标题. 来源, 年份.
6. 全文 800-1200 字，使用 Markdown，直接输出正文，不要代码块包裹。`;

function searchWithDeadline(promise, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ error: `Arxiv 搜索超时（${ms / 1000}s）` }), ms);
    promise.then(
      (papers) => { clearTimeout(timer); resolve({ papers }); },
      (err) => { clearTimeout(timer); resolve({ error: err.message }); }
    );
  });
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

async function extractKeywords(abstract) {
  const raw = await chat(
    [
      { role: 'system', content: KEYWORD_PROMPT },
      { role: 'user', content: abstract },
    ],
    { tools: false, temperature: 0.2, maxTokens: 256, timeout: 60000 }
  );
  try {
    const keywords = JSON.parse(raw.replace(/```json?\n?/g, '').replace(/```/g, '').trim());
    if (Array.isArray(keywords)) {
      return keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, MAX_KEYWORDS);
    }
  } catch {
    // fall through
  }
  throw new Error('无法从摘要中提取检索关键词，请检查摘要内容');
}

async function generateRelatedWork({ abstract }) {
  if (!abstract || !abstract.trim()) {
    throw new Error('请提供工作摘要');
  }

  const keywords = await extractKeywords(abstract.trim());
  logger.info(`Related work keywords: ${keywords.join(' | ')}`);

  const outcomes = await Promise.all(
    keywords.map((kw) => searchWithDeadline(arxiv.searchPapers(kw, PAPERS_PER_KEYWORD), SEARCH_TIMEOUT_MS))
  );

  const failures = [];
  const papers = [];
  outcomes.forEach((outcome, i) => {
    if (outcome.error) {
      failures.push(`"${keywords[i]}": ${outcome.error}`);
    } else {
      papers.push(...outcome.papers);
    }
  });

  const uniquePapers = dedupePapers(papers).slice(0, MAX_PAPERS);
  if (uniquePapers.length === 0) {
    throw new Error(`未检索到相关论文（${failures.join('; ') || '关键词无匹配结果'}），请调整摘要后重试`);
  }
  if (failures.length) {
    logger.warn(`Related work partial search failure: ${failures.join('; ')}`);
  }

  const papersText = uniquePapers
    .map((p, i) => {
      const year = p.published ? String(p.published).slice(0, 4) : '';
      return `[${i + 1}] 标题: ${p.title}\n作者: ${(p.authors || []).join(', ')}\n年份: ${year}\n来源: arXiv:${p.arxivId || ''}\n摘要: ${(p.abstract || '').slice(0, ABSTRACT_LIMIT)}`;
    })
    .join('\n\n');

  const userMessage = `# 用户研究摘要\n${abstract.trim()}\n\n# 检索到的论文列表（共 ${uniquePapers.length} 篇）\n\n${papersText}`;

  const started = Date.now();
  const text = await chat(
    [
      { role: 'system', content: RELATED_WORK_PROMPT },
      { role: 'user', content: userMessage },
    ],
    { tools: false, temperature: 0.5, maxTokens: 4096, timeout: LLM_TIMEOUT_MS }
  );
  logger.info(`Related work generated in ${((Date.now() - started) / 1000).toFixed(1)}s, ${uniquePapers.length} papers`);

  return { text, papers: uniquePapers, keywords };
}

const POLISH_TYPES = { deai: '去AI化', academic: '学术润色', full: '全面优化' };

function extractPolishedSection(report) {
  const match = report.match(/#{1,4}\s*(?:\d+[.、]?\s*)?润色后(?:的)?文本\s*\n([\s\S]*?)(?=\n#{1,4}\s|\n*$)/);
  return match ? match[1].trim() : report.trim();
}

async function polishWriting({ text, polishType, format = 'word' }) {
  if (!text || text.trim().length === 0) {
    throw new Error('请提供待润色的文本');
  }

  const typeLabel = POLISH_TYPES[polishType] || '全面优化';
  const systemPrompt = loadPrompt('writing-polish-guide');

  const formatInstruction =
    format === 'latex'
      ? '\n\n## 输出格式要求（LaTeX 模式）\n输入为 LaTeX 源码。请保留所有 LaTeX 命令、数学环境、标签与文档结构，仅润色正文文字。直接输出润色后的完整 LaTeX 源码，不要输出检测报告、对照表等其他章节，不要用代码块包裹。'
      : '\n\n## 输出格式要求（Word 模式）\n润色后文本使用纯文本/学术书面语，不要使用 LaTeX 命令或 Markdown 代码块，便于导出 Word。';

  const userContent = [
    `## 润色类型：${typeLabel}`,
    '',
    `## 待润色文本`,
    '',
    text,
    '',
    '请对上述文本进行润色，检测AI痕迹并进行去AI化处理。',
    formatInstruction,
  ].join('\n');

  try {
    const result = await chat(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      { maxTokens: 4096, timeout: LLM_TIMEOUT_MS }
    );
    const polished = format === 'latex' ? result.trim() : extractPolishedSection(result);
    return { result, polished };
  } catch (err) {
    if (err.code === 'LLM_CONFIG_MISSING') throw err;
    logger.error('Writing polish failed', err);
    throw new Error(`写作润色失败: ${err.message}`);
  }
}

module.exports = { generateRelatedWork, polishWriting };