const express = require('express');
const router = express.Router();
const upload = require('../middleware/upload');
const { extractText, chunkText } = require('../services/pdf-parser');
const { addDocuments, search, listTables, deleteTable } = require('../services/vector-db');
const { chat } = require('../services/llm');
const { loadPrompt } = require('../utils/prompt-loader');
const logger = require('../utils/logger');

const DEFAULT_TABLE = 'knowledge_base';

// 上传 PDF 到知识库
router.post('/upload', upload.array('files', 20), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: '请上传至少一个 PDF 文件' });
    }

    const tableName = req.body.collection || DEFAULT_TABLE;
    let totalChunks = 0;

    for (const file of req.files) {
      const text = await extractText(file.path);
      const chunks = chunkText(text, 1000, 200);

      const documents = chunks.map((chunk, index) => ({
        text: chunk,
        source: file.originalname,
        page: index + 1,
        metadata: { originalName: file.originalname },
      }));

      const count = await addDocuments(tableName, documents);
      totalChunks += count;
    }

    res.json({
      message: `成功添加 ${req.files.length} 个文件到知识库`,
      totalChunks,
      collection: tableName,
      files: req.files.map((f) => f.originalname),
    });
  } catch (err) {
    logger.error('RAG upload error', err);
    res.status(500).json({ error: err.message });
  }
});

// 知识库问答
router.post('/ask', async (req, res) => {
  try {
    const { question, collection = DEFAULT_TABLE, topK = 5 } = req.body;

    if (!question) {
      return res.status(400).json({ error: '请提供问题' });
    }

    // 1. 检索相关文档片段
    const results = await search(collection, question, topK);

    if (results.length === 0) {
      return res.json({
        answer: '知识库中未找到与您问题相关的资料，请先上传相关文档。',
        references: [],
      });
    }

    // 2. 构建上下文
    const contextText = results
      .map(
        (r, i) =>
          `[资料 ${i + 1}] 来源: ${r.source} | 段落 ${r.page}\n${r.text}`
      )
      .join('\n\n');

    // 3. 调用 LLM
    const systemPrompt = loadPrompt('rag-qa');
    const messages = [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: `参考资料:\n${contextText}\n\n我的问题: ${question}`,
      },
    ];

    const answer = await chat(messages, { temperature: 0.5 });

    res.json({
      answer,
      references: results.map((r) => ({
        source: r.source,
        page: r.page,
        score: r.score,
        snippet: r.text.slice(0, 200) + '...',
      })),
    });
  } catch (err) {
    logger.error('RAG ask error', err);
    res.status(500).json({ error: err.message });
  }
});

// 列出所有知识库集合
router.get('/collections', async (req, res) => {
  try {
    const tables = await listTables();
    res.json({ collections: tables });
  } catch (err) {
    logger.error('List collections error', err);
    res.status(500).json({ error: err.message });
  }
});

// 删除知识库集合
router.delete('/collections/:name', async (req, res) => {
  try {
    await deleteTable(req.params.name);
    res.json({ message: `已删除集合: ${req.params.name}` });
  } catch (err) {
    logger.error('Delete collection error', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
