/**
 * Paper Compass Routes - API endpoints for prerequisite learning path generation
 */

const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const pc = require('../services/paper-compass');
const { chat } = require('../services/llm');
const logger = require('../utils/logger');
const upload = require('../middleware/upload');
const pdfParser = require('../services/pdf-parser');

/**
 * GET /api/paper-compass - Get skill info
 */
router.get('/', (req, res) => {
  res.json(pc.getSkillInfo());
});

/**
 * POST /api/paper-compass/analyze - Generate learning path for a paper
 * Supports:
 * - arXiv ID (string): "2010.11929" or "https://arxiv.org/abs/2010.11929"
 * - PDF file upload (multipart, fieldname: "files")
 * - Both arXiv ID and PDF for hybrid analysis
 */
router.post('/analyze', upload.array('files', 10), async (req, res, next) => {
  try {
    logger.info('Paper Compass: received analyze request', {
      body: req.body,
      files: req.files ? req.files.map(f => ({ originalname: f.originalname, mimetype: f.mimetype })) : []
    });

    const { paperInput, memoryPath, lang = 'zh', outputPath } = req.body;
    const files = req.files;

    // Check for arXiv input
    const hasArxivInput = paperInput && paperInput.trim().length > 0;
    // Check for PDF upload
    const hasPdfUpload = files && files.some(f => f.mimetype === 'application/pdf');

    if (!hasArxivInput && !hasPdfUpload) {
      logger.warn('Paper Compass: missing input, hasArxivInput=false, hasPdfUpload=false');
      return res.status(400).json({
        error: '请提供 arXiv ID/链接 或上传 PDF 文件'
      });
    }

    logger.info(`Paper Compass: input validation passed, hasArxivInput=${hasArxivInput}, hasPdfUpload=${hasPdfUpload}`);

    // Determine primary input
    let primaryInput = null;
    let normalized = null;

    if (hasArxivInput) {
      primaryInput = paperInput.trim();
      normalized = pc.normalizeArxivInput(primaryInput);
      logger.info(`Paper Compass: arXiv input, type=${normalized.type}, id=${normalized.id || 'N/A'}`);
    } else if (hasPdfUpload) {
      // Use first PDF as input
      const pdfPath = files.find(f => f.mimetype === 'application/pdf').path;
      primaryInput = pdfPath;
      normalized = { type: 'local-pdf', path: pdfPath };
      logger.info(`Paper Compass: PDF input, path=${pdfPath}`);
    }

    // Load memory if provided (restricted to safe user or skill directories)
    let memoryLevels = { mastered: [], familiar: [], basic: [], unknown: [] };
    if (memoryPath) {
      const resolvedMemory = path.resolve(String(memoryPath));
      const { getUserDir } = require('../services/user-storage');
      const allowedRoots = [
        req.user?.id ? path.resolve(getUserDir(req.user.id)) : null,
        path.resolve(__dirname, '../../skills/paper-compass'),
      ].filter(Boolean);
      const isAllowed = allowedRoots.some(
        (root) => resolvedMemory === root || resolvedMemory.startsWith(root + path.sep)
      );
      if (!isAllowed) {
        logger.warn(`Paper Compass: rejected unsafe memoryPath=${memoryPath}`);
        return res.status(403).json({ error: '不允许访问该 memoryPath 路径' });
      }
      if (fs.existsSync(resolvedMemory)) {
        const memoryContent = fs.readFileSync(resolvedMemory, 'utf-8');
        memoryLevels = pc.parseMemory(memoryContent);
        logger.info(`Paper Compass: loaded memory, mastered=${memoryLevels.mastered.length}, familiar=${memoryLevels.familiar.length}`);
      }
    }

    // Get template
    const templatePath = lang === 'en' ? pc.TEMPLATE_EN : pc.TEMPLATE_ZH;
    const template = fs.readFileSync(templatePath, 'utf-8');

    logger.info(`Paper Compass: calling buildAnalysisPrompt, hasPdfUpload=${hasPdfUpload}, filesCount=${files ? files.length : 0}, normalized.type=${normalized.type}`);

    // Build analysis prompt
    const prompt = await buildAnalysisPrompt(normalized, memoryLevels, lang, template, hasPdfUpload ? files : null);

    logger.info(`Paper Compass: prompt built, paperTitle=${prompt.paperTitle}, messages length=${prompt.messages.length}`);

    // Call LLM
    const result = await chat(prompt.messages, prompt.options);

    res.json({
      success: true,
      report: result,
      normalizedInput: normalized,
      memoryLoaded: !!memoryPath,
      inputType: normalized.type,
      filesUploaded: hasPdfUpload ? files.length : 0
    });

  } catch (err) {
    logger.error('Paper Compass analysis error', err);
    // Return structured error so client can show meaningful message
    res.status(err.code === 'LLM_CONFIG_MISSING' ? 400 : 500).json({
      error: err.message || '服务器内部错误',
      code: err.code,
      type: err.name || 'Error',
      stack: process.env.NODE_ENV === 'development' ? err.stack : undefined
    });
  }
});

/**
 * Fetch arXiv paper content: metadata + PDF text
 */
async function fetchArxivPaperContent(arxivId) {
  const axios = require('axios');
  const os = require('os');
  const crypto = require('crypto');

  // Step 1: Try to get metadata from arXiv HTML abstract page (more reliable than API)
  let title = '';
  let authors = [];
  let abstract = '';
  let published = '';
  let categories = [];

  try {
    const absUrl = `https://arxiv.org/abs/${arxivId}`;
    const response = await axios.get(absUrl, {
      timeout: 30000,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AcademicHelper/1.0)' }
    });

    const html = response.data;

    // Parse title: <h1 class="title mathjax">...</h1>
    const titleMatch = html.match(/<h1[^>]*class="title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i);
    if (titleMatch) {
      title = titleMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    }

    // Parse authors: <div class="authors">...</div>
    const authorsMatch = html.match(/<div[^>]*class="authors"[^>]*>([\s\S]*?)<\/div>/i);
    if (authorsMatch) {
      const authorMatches = authorsMatch[1].matchAll(/<a[^>]*>([^<]+)<\/a>/gi);
      for (const m of authorMatches) {
        authors.push(m[1].trim());
      }
    }

    // Parse abstract: <blockquote class="abstract mathjax">...</blockquote>
    const abstractMatch = html.match(/<blockquote[^>]*class="abstract[^"]*"[^>]*>([\s\S]*?)<\/blockquote>/i);
    if (abstractMatch) {
      abstract = abstractMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/^Abstract:\s*/, '').trim();
    }

    // Parse submitted date
    const dateMatch = html.match(/<div[^>]*class="dateline"[^>]*>([\s\S]*?)<\/div>/i);
    if (dateMatch) {
      published = dateMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    }

    logger.info(`Fetched arXiv ${arxivId} metadata from HTML: title="${title.slice(0, 50)}", authors=${authors.length}`);
  } catch (err) {
    logger.warn(`Failed to fetch arXiv HTML for ${arxivId}: ${err.message}`);
  }

  // Step 2: Download PDF and extract text
  let pdfText = '';
  const tmpFile = path.join(os.tmpdir(), `arxiv-${arxivId}-${crypto.randomBytes(4).toString('hex')}.pdf`);

  try {
    const pdfUrl = `https://arxiv.org/pdf/${arxivId}.pdf`;
    logger.info(`Downloading PDF from ${pdfUrl}`);
    const pdfResponse = await axios.get(pdfUrl, { responseType: 'arraybuffer', timeout: 120000 });
    fs.writeFileSync(tmpFile, pdfResponse.data);

    pdfText = await pdfParser.extractText(tmpFile);
    logger.info(`Extracted ${pdfText.length} chars from PDF for ${arxivId}`);
  } catch (err) {
    logger.warn(`PDF download/parse failed for ${arxivId}: ${err.message}`);
  } finally {
    try { fs.unlinkSync(tmpFile); } catch (_) {}
  }

  if (!title && !abstract) {
    throw new Error(`无法获取 arXiv 论文 ${arxivId} 的内容`);
  }

  return {
    title: title || `arXiv:${arxivId}`,
    authors,
    abstract,
    published,
    categories,
    pdfText
  };
}

/**
 * Build the analysis prompt for LLM
 */
async function buildAnalysisPrompt(normalized, memoryLevels, lang, template, files = null) {
  const isZh = lang === 'zh';

  const systemPrompt = isZh
    ? `你是 Paper Compass，一个专为学术论文学习路径规划的工具。
核心原则：
1. 信息不足时必须明确标注，不得虚构
2. 每个必学概念必须有证据锚点 [Section] "quote"
3. 按依赖顺序排列：基础 -> 桥接 -> 论文特有
4. 语言：输出使用中文`
    : `You are Paper Compass, a tool for academic paper learning path planning.
Core principles:
1. Mark insufficient information clearly, never fabricate
2. Every must-learn concept must have evidence anchor [Section] "quote"
3. Order by dependency: foundation -> bridge -> paper-specific
4. Language: Output in English`;

  // Fetch arXiv paper content or extract from uploaded PDF
  let paperContent = '';
  let paperMeta = {};

  if (normalized.type === 'arxiv-id') {
    // Fetch from arXiv: metadata + PDF text
    try {
      const fetched = await fetchArxivPaperContent(normalized.id);
      paperMeta = {
        title: fetched.title,
        authors: fetched.authors,
        abstract: fetched.abstract,
        published: fetched.published
      };
      const maxChars = 50000;
      paperContent = fetched.pdfText.slice(0, maxChars) + (fetched.pdfText.length > maxChars ? '\n\n[... 文本已截断 ...]' : '');
      logger.info(`Fetched arXiv paper ${normalized.id}, PDF text length: ${fetched.pdfText.length}`);
    } catch (err) {
      logger.warn(`Failed to fetch arXiv paper ${normalized.id}: ${err.message}`);
      // Fall back to metadata only
      paperMeta = { id: normalized.id };
    }
  } else if (files && files.length > 0) {
    // Extract from uploaded PDF
    const pdfFile = files.find(f => f.mimetype === 'application/pdf');
    if (pdfFile) {
      try {
        const pdfText = await pdfParser.extractText(pdfFile.path);
        const maxChars = 50000;
        paperContent = pdfText.slice(0, maxChars) + (pdfText.length > maxChars ? '\n\n[... 文本已截断 ...]' : '');
      } catch (err) {
        logger.warn(`Failed to extract PDF text: ${err.message}`);
        paperContent = '';
      }
    }
  }

  const metaText = paperMeta.title
    ? `\n\n## 论文元数据\n- 标题: ${paperMeta.title}\n- 作者: ${(paperMeta.authors || []).join(', ')}\n- 摘要: ${paperMeta.abstract || 'N/A'}\n- 发布: ${paperMeta.published || 'N/A'}`
    : '';

  let userMessage = isZh
    ? `# 论文先修罗盘请求

## 输入信息
- 论文来源: ${normalized.type === 'arxiv-id' ? `arXiv:${normalized.id}` : normalized.path || normalized.raw}
- 语言模式: ${lang}
- 记忆文件: ${JSON.stringify(memoryLevels)}
${metaText}
## 输出模板
${template}

## 任务
请按照上述模板，为指定论文生成完整的先修罗盘报告。
`
    : `# Paper Compass Request

## Input
- Source: ${normalized.type === 'arxiv-id' ? `arXiv:${normalized.id}` : normalized.path || normalized.raw}
- Language: ${lang}
- Memory: ${JSON.stringify(memoryLevels)}
${metaText}
## Template
${template}

## Task
Generate a complete Paper Compass report following the template above.
`;

  // Add PDF content if available
  if (paperContent) {
    userMessage += `\n\n## 论文内容（从PDF提取）\n\n${paperContent}`;
  }

  return {
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage }
    ],
    options: {
      temperature: 0.3,
      maxTokens: 8000
    },
    paperTitle: (paperMeta.title || normalized.id || 'paper').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30)
  };
}

module.exports = router;
