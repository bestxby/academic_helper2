const { chat } = require('./llm');
const { extractText, chunkText } = require('./pdf-parser');
const { loadPrompt } = require('../utils/prompt-loader');
const logger = require('../utils/logger');

async function analyzeInnovation(filePaths) {
  try {
    const systemPrompt = loadPrompt('innovation-points');
    const allTexts = [];

    for (const filePath of filePaths) {
      const text = await extractText(filePath);
      allTexts.push(text);
    }

    const combinedText = allTexts.join('\n\n---\n\n');

    const maxChars = 30000;
    const truncatedText =
      combinedText.length > maxChars
        ? combinedText.slice(0, maxChars) + '\n\n[... 文本已截断 ...]'
        : combinedText;

    const messages = [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: `请分析以下参考文献内容，找出可能的创新点：\n\n${truncatedText}`,
      },
    ];

    const result = await chat(messages, { temperature: 0.8 });
    return result;
  } catch (err) {
    logger.error('Innovation analysis failed', err);
    throw new Error(`创新点分析失败: ${err.message}`);
  }
}

module.exports = { analyzeInnovation };
