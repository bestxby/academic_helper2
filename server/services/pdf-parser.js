const fs = require('fs');
const pdfParse = require('pdf-parse');
const logger = require('../utils/logger');

async function extractText(filePath) {
  try {
    const buffer = fs.readFileSync(filePath);
    const data = await pdfParse(buffer);
    return data.text;
  } catch (err) {
    logger.error(`PDF parsing failed: ${filePath}`, err);
    throw new Error(`PDF 解析失败: ${err.message}`);
  }
}

async function extractTextWithMeta(filePath) {
  try {
    const buffer = fs.readFileSync(filePath);
    const data = await pdfParse(buffer);
    return {
      text: data.text,
      numPages: data.numpages,
      info: data.info,
    };
  } catch (err) {
    logger.error(`PDF parsing failed: ${filePath}`, err);
    throw new Error(`PDF 解析失败: ${err.message}`);
  }
}

function chunkText(text, chunkSize = 1000, overlap = 200) {
  const chunks = [];
  let start = 0;

  while (start < text.length) {
    const end = Math.min(start + chunkSize, text.length);
    chunks.push(text.slice(start, end));
    start += chunkSize - overlap;
  }

  return chunks;
}

module.exports = { extractText, extractTextWithMeta, chunkText };
