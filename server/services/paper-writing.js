/**
 * Paper Writing Service - Uses academic-paper and academic-paper-reviewer skills
 *
 * Refactored to use multi-agent skill pipelines:
 * - generateWritingPlan -> academic-paper plan mode
 * - generatePaper -> academic-paper full mode
 * - reviewPaper -> academic-paper-reviewer
 * - polishWriting -> writing-core
 */

const path = require('path');
const { jobManager } = require('./skill-orchestrator');
const config = require('../config');
const pdfParser = require('./pdf-parser');
const logger = require('../utils/logger');

// Skill paths
const ACADEMIC_PAPER_SKILL = path.join(config.paths.skills, 'academic-research-skills-main', 'academic-paper');
const ACADEMIC_PAPER_REVIEWER_SKILL = path.join(config.paths.skills, 'academic-research-skills-main', 'academic-paper-reviewer');
const WRITING_CORE_SKILL = path.join(config.paths.skills, 'research-writing-skill-main', 'skills', 'writing-core');

/**
 * Generate paper writing plan using academic-paper plan mode
 */
async function generateWritingPlan(params) {
  const { paperType, discipline, title, background, method } = params;

  if (!title) {
    throw new Error('请提供论文题目');
  }

  const userMessage = [
    `# 论文写作规划请求`,
    ``,
    `## 论文类型`,
    paperType || '未指定（请根据情况推荐）',
    ``,
    `## 学科领域`,
    discipline || '未指定（请根据题目判断）',
    ``,
    `## 论文题目`,
    title,
    ``,
    `## 研究背景`,
    background || '未提供',
    ``,
    `## 研究方法`,
    method || '未提供',
    ``,
    `请帮我规划论文写作。`
  ].join('\n');

  // Create job for async execution
  const jobId = jobManager.createJob({
    type: 'paper-writing-plan',
    skillPath: ACADEMIC_PAPER_SKILL,
    userMessage,
    mode: 'plan',
    options: {
      temperature: 0.7,
      maxTokens: 4096,
      maxRevisionLoops: 1
    }
  });

  // Start job and wait for result (for sync API)
  const result = await jobManager.startJob(jobId);

  if (!result.success) {
    throw new Error(result.error || '论文写作规划生成失败');
  }

  return {
    jobId,
    plan: result.finalOutput,
    artifacts: Object.fromEntries(result.artifacts || new Map()),
    status: result.completed ? 'completed' : 'paused'
  };
}

/**
 * Review paper using academic-paper-reviewer skill
 */
async function reviewPaper(files) {
  if (!files || files.length === 0) {
    throw new Error('请上传论文 PDF 文件');
  }

  // Extract text from PDFs
  const allTexts = [];
  for (const file of files) {
    try {
      const { text } = await pdfParser.extractText(file.path);
      allTexts.push(text);
    } catch (err) {
      logger.warn(`Failed to extract text from ${file.originalname}: ${err.message}`);
    }
  }

  const combinedText = allTexts.join('\n\n---\n\n');

  // Truncate if too long
  const maxLen = 50000;
  const truncated = combinedText.length > maxLen
    ? combinedText.slice(0, maxLen) + '\n\n[... 文本过长，已截断 ...]'
    : combinedText;

  const userMessage = [
    `# 论文评审请求`,
    ``,
    `请对以下论文进行全面评审：`,
    ``,
    truncated
  ].join('\n');

  // Create job
  const jobId = jobManager.createJob({
    type: 'paper-review',
    skillPath: ACADEMIC_PAPER_REVIEWER_SKILL,
    userMessage,
    mode: 'full',
    options: {
      temperature: 0.7,
      maxTokens: 4096,
      maxRevisionLoops: 1
    }
  });

  const result = await jobManager.startJob(jobId);

  if (!result.success) {
    throw new Error(result.error || '论文评审失败');
  }

  return {
    jobId,
    review: result.finalOutput,
    artifacts: Object.fromEntries(result.artifacts || new Map()),
    filesProcessed: files.length,
    fileNames: files.map((f) => f.originalname),
    status: result.completed ? 'completed' : 'paused'
  };
}

/**
 * Polish writing using writing-core skill
 */
async function polishWriting(params) {
  const { text, polishType } = params;

  if (!text || text.trim().length === 0) {
    throw new Error('请提供待润色的文本');
  }

  const typeLabel = {
    deai: '去AI化',
    academic: '学术润色',
    full: '全面优化'
  }[polishType] || '全面优化';

  // For polish, we can do this synchronously since it's a single agent
  const { chat } = require('./llm');
  const { loadPrompt } = require('../utils/prompt-loader');

  const systemPrompt = loadPrompt('writing-polish-guide');

  const userContent = [
    `## 润色类型：${typeLabel}`,
    '',
    `## 待润色文本`,
    '',
    text,
    '',
    '请对上述文本进行润色，检测AI痕迹并进行去AI化处理。'
  ].join('\n');

  try {
    const result = await chat([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent }
    ], { maxTokens: 4096 });

    return { result };
  } catch (err) {
    logger.error('Writing polish failed', err);
    throw new Error(`写作润色失败: ${err.message}`);
  }
}

/**
 * Generate complete paper using academic-paper full pipeline
 */
async function generatePaper(params) {
  const {
    topic,
    paperType = 'IMRaD',
    discipline = '计算机科学',
    targetJournal,
    citationFormat = 'APA 7',
    outputFormat = 'Markdown',
    language = '中文',
    wordCount = 6000,
    existingMaterials,
  } = params;

  if (!topic) {
    throw new Error('请提供论文主题');
  }

  const userMessage = [
    `# 论文生成请求`,
    ``,
    `## 论文主题`,
    topic,
    ``,
    `## 论文类型`,
    paperType,
    ``,
    `## 学科领域`,
    discipline,
    ``,
    `## 目标期刊`,
    targetJournal || '未指定',
    ``,
    `## 引用格式`,
    citationFormat,
    ``,
    `## 输出格式`,
    outputFormat,
    ``,
    `## 论文语言`,
    language,
    ``,
    `## 字数要求`,
    `${wordCount} 字`,
    ``,
    `## 已有材料`,
    existingMaterials || '无',
    ``,
    `请生成完整论文。`
  ].join('\n');

  // Create job
  const jobId = jobManager.createJob({
    type: 'paper-generate',
    skillPath: ACADEMIC_PAPER_SKILL,
    userMessage,
    mode: 'full',
    options: {
      temperature: 0.7,
      maxTokens: 8192,
      maxRevisionLoops: 2
    }
  });

  const result = await jobManager.startJob(jobId);

  if (!result.success) {
    throw new Error(result.error || '论文生成失败');
  }

  return {
    jobId,
    paper: result.finalOutput,
    artifacts: Object.fromEntries(result.artifacts || new Map()),
    status: result.completed ? 'completed' : 'paused'
  };
}

/**
 * Quick polish using writing-core (synchronous, single agent)
 */
async function quickPolish(text, options = {}) {
  const { chat } = require('./llm');
  const { loadPrompt } = require('../utils/prompt-loader');

  const polishGuide = loadPrompt('writing-polish-guide');

  const systemPrompt = [
    polishGuide,
    '',
    '# 学科专长',
    options.discipline || '通用学术写作'
  ].join('\n');

  const result = await chat([
    { role: 'system', content: systemPrompt },
    { role: 'user', content: text }
  ], { maxTokens: 4096 });

  return result;
}

module.exports = {
  generateWritingPlan,
  reviewPaper,
  polishWriting,
  generatePaper,
  quickPolish
};
