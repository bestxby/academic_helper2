const express = require('express');
const router = express.Router();
const upload = require('../middleware/upload');
const { generateRelatedWork, polishWriting } = require('../services/paper-writing');
const { parseUploadedDoc, buildDocxBuffer, buildLatexExport } = require('../services/document-format');
const logger = require('../utils/logger');

function handleError(res, err, label) {
  logger.error(label, err);
  res.status(err.code === 'LLM_CONFIG_MISSING' ? 400 : 500).json({ error: err.message, code: err.code });
}

// 相关工作生成 — 摘要 → Arxiv 检索 → 中文综述（带引用）
router.post('/related-work', async (req, res) => {
  try {
    const { abstract } = req.body;
    const result = await generateRelatedWork({ abstract });
    res.json(result);
  } catch (err) {
    handleError(res, err, 'Related work endpoint error');
  }
});

// 写作润色 — 支持 LaTeX / Word 格式
router.post('/polish', async (req, res) => {
  try {
    const { text, polishType, format } = req.body;
    const result = await polishWriting({ text, polishType, format });
    res.json(result);
  } catch (err) {
    handleError(res, err, 'Writing polish endpoint error');
  }
});

// 解析上传的 .tex / .docx / .txt / .md 文件为文本
router.post('/parse-doc', upload.docUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: '请上传文件' });
    }
    const result = await parseUploadedDoc(req.file.path, req.file.originalname);
    res.json(result);
  } catch (err) {
    handleError(res, err, 'Parse doc endpoint error');
  }
});

// 导出 LaTeX (.tex / .zip 含 .bib) 或 Word (.docx)
router.post('/export', async (req, res) => {
  try {
    const { content, format, title, papers, latexSource } = req.body;
    if (!content || !content.trim()) {
      return res.status(400).json({ error: '导出内容为空' });
    }

    let output;
    if (format === 'latex') {
      output = await buildLatexExport(content, { title, papers, latexSource });
    } else if (format === 'docx') {
      output = {
        buffer: await buildDocxBuffer(content, title),
        filename: 'document.docx',
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      };
    } else {
      return res.status(400).json({ error: '不支持的导出格式（latex / docx）' });
    }

    res.setHeader('Content-Type', output.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${output.filename}"`);
    res.send(output.buffer);
  } catch (err) {
    handleError(res, err, 'Export endpoint error');
  }
});

module.exports = router;