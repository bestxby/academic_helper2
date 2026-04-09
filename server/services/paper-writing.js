const { chat } = require('./llm');
const { loadPrompt } = require('../utils/prompt-loader');
const logger = require('../utils/logger');
const pdfParser = require('./pdf-parser');

/**
 * 论文写作助手 — 生成论文大纲与写作建议
 */
async function generateWritingPlan(params) {
  const { paperType, discipline, title, background, method } = params;

  if (!title) {
    throw new Error('请提供论文题目');
  }

  const prompt = loadPrompt('paper-writing-guide');

  const userContent = [
    `## 论文信息`,
    `- **论文类型**：${paperType || '未指定'}`,
    `- **学科领域**：${discipline || '未指定'}`,
    `- **论文题目**：${title}`,
    `- **研究背景**：${background || '未提供'}`,
    `- **研究方法**：${method || '未提供'}`,
  ].join('\n');

  try {
    const result = await chat([
      { role: 'system', content: prompt },
      { role: 'user', content: userContent },
    ], { maxTokens: 4096 });

    return { plan: result };
  } catch (err) {
    logger.error('Paper writing plan generation failed', err);
    throw new Error(`论文写作规划生成失败: ${err.message}`);
  }
}

/**
 * 论文评审 — 对上传的 PDF 论文进行多维度评审
 */
async function reviewPaper(files) {
  if (!files || files.length === 0) {
    throw new Error('请上传论文 PDF 文件');
  }

  const prompt = loadPrompt('paper-review-guide');
  const allTexts = [];

  for (const file of files) {
    const { text } = await pdfParser.extractText(file.path);
    allTexts.push(text);
  }

  const combinedText = allTexts.join('\n\n---\n\n');

  // Truncate if too long (keep ~30k chars for context window)
  const maxLen = 30000;
  const truncated = combinedText.length > maxLen
    ? combinedText.slice(0, maxLen) + '\n\n[... 文本过长，已截断 ...]'
    : combinedText;

  try {
    const result = await chat([
      { role: 'system', content: prompt },
      { role: 'user', content: `请评审以下论文：\n\n${truncated}` },
    ], { maxTokens: 4096 });

    return {
      review: result,
      filesProcessed: files.length,
      fileNames: files.map((f) => f.originalname),
    };
  } catch (err) {
    logger.error('Paper review failed', err);
    throw new Error(`论文评审失败: ${err.message}`);
  }
}

/**
 * 写作润色 — 检测 AI 痕迹并润色文本
 */
async function polishWriting(params) {
  const { text, polishType } = params;

  if (!text || text.trim().length === 0) {
    throw new Error('请提供待润色的文本');
  }

  const prompt = loadPrompt('writing-polish-guide');

  const typeLabel = {
    deai: '去AI化',
    academic: '学术润色',
    full: '全面优化',
  }[polishType] || '全面优化';

  const userContent = [
    `## 润色类型：${typeLabel}`,
    '',
    `## 待润色文本`,
    '',
    text,
  ].join('\n');

  try {
    const result = await chat([
      { role: 'system', content: prompt },
      { role: 'user', content: userContent },
    ], { maxTokens: 4096 });

    return { result };
  } catch (err) {
    logger.error('Writing polish failed', err);
    throw new Error(`写作润色失败: ${err.message}`);
  }
}

/**
 * 完整论文生成 — 使用 academic-paper 12-agent 流水线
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

  const prompt = loadPrompt('academic-paper-guide');

  const userContent = [
    `## 论文生成请求`,
    '',
    `### 论文主题`,
    topic,
    '',
    `### 论文类型`,
    paperType,
    '',
    `### 学科领域`,
    discipline,
    '',
    `### 目标期刊`,
    targetJournal || '未指定',
    '',
    `### 引用格式`,
    citationFormat,
    '',
    `### 输出格式`,
    outputFormat,
    '',
    `### 论文语言`,
    language,
    '',
    `### 字数要求`,
    `${wordCount} 字`,
    '',
    `### 已有材料`,
    existingMaterials || '无',
    '',
    `请按 8 阶段流水线生成完整论文。`,
  ].join('\n');

  try {
    const result = await chat([
      { role: 'system', content: prompt },
      { role: 'user', content: userContent },
    ], { maxTokens: 8192 });

    return { paper: result };
  } catch (err) {
    logger.error('Paper generation failed', err);
    throw new Error(`论文生成失败: ${err.message}`);
  }
}

module.exports = { generateWritingPlan, reviewPaper, polishWriting, generatePaper };
