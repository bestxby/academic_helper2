import { AppError, json, jsonBody } from './lib/http.mjs';
import { sseResponse } from './lib/sse.mjs';
import { defaultLlmConfig, requestLlmConfig, maskApiKey } from './lib/llmconfig.mjs';
import { chat } from './lib/llm.mjs';
import { searchBySource, collectPapers, generateReport } from './lib/research.mjs';
import { generateRelatedWork, polishWriting } from './lib/writing.mjs';
import { checkReferences } from './lib/reference.mjs';
import { parseUploadedDoc, extractPdfText, buildDocxBytes, buildLatexExport } from './lib/docformat.mjs';
import { PROMPTS } from './lib/prompts.mjs';

const ROUTE_PREFIX = /^\/(?:functions\/v1\/)?(?:app|app-d[0-9a-f]{32})(?=\/|$)/;
const UPLOAD_LIMIT = 20 * 1024 * 1024;

export function application({ env }) {
  const envFn = typeof env === 'function' ? env : () => undefined;
  const mirrorUrl = () => envFn('SCHOLAR_MIRROR_URL') || 'https://scholar.lanfanshu.cn/';

  async function uploadedFile(request) {
    const form = await request.formData();
    const file = form.get('file');
    if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
      throw new AppError('MISSING_FILE', 400, '请上传文件');
    }
    if (file.size > UPLOAD_LIMIT) throw new AppError('payload_too_large', 413, '文件过大（限 20MB）');
    return { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name || 'upload' };
  }

  async function handle(request, path) {
    if (path === '/api/health' && request.method === 'GET') {
      return json({ status: 'ok', service: 'achelper', timestamp: new Date().toISOString() });
    }

    // ---- 设置（默认配置展示 + 连接测试；用户配置存浏览器本地） ----
    if (path === '/api/settings/llm' && request.method === 'GET') {
      const cfg = defaultLlmConfig(envFn);
      return json({
        configured: !!cfg.apiKey,
        apiKeyMasked: maskApiKey(cfg.apiKey),
        baseUrl: cfg.baseUrl,
        model: cfg.model,
      });
    }

    if (path === '/api/settings/llm/test' && request.method === 'POST') {
      const { apiKey, baseUrl, model } = await jsonBody(request);
      const defaults = defaultLlmConfig(envFn);
      const testConfig = {
        apiKey: (apiKey || '').trim() || defaults.apiKey,
        baseUrl: (baseUrl || '').trim() || defaults.baseUrl,
        model: (model || '').trim() || defaults.model,
      };
      if (!testConfig.apiKey) throw new AppError('invalid_input', 400, '请先填写 API Key');
      try {
        await chat([{ role: 'user', content: '请回复"ok"' }], { maxTokens: 8, temperature: 0, timeout: 30000 }, testConfig);
        return json({ success: true, message: '连接成功' });
      } catch (err) {
        throw new AppError('llm_test_failed', 400, `连接失败: ${err.message}`);
      }
    }

    // ---- 文献调研 ----
    if (path === '/api/crawl/search' && request.method === 'POST') {
      const { query, sources = ['arxiv'], maxResults = 10, dateFrom, dateTo } = await jsonBody(request);
      if (!query) throw new AppError('invalid_input', 400, '请提供搜索关键词');
      const { results, errors } = await searchBySource(query, sources, maxResults, { dateFrom, dateTo }, '', mirrorUrl());
      return json({ results, errors });
    }

    if ((path === '/api/crawl/report' || path === '/api/crawl/precise-report') && request.method === 'POST') {
      const body = await jsonBody(request);
      const { query, sources = ['arxiv'], dateFrom, dateTo } = body;
      if (!query) throw new AppError('invalid_input', 400, '请提供搜索关键词');
      const precise = path === '/api/crawl/precise-report';
      const scenario = precise ? body.scenario || '' : '';
      const goal = precise ? body.goal || '' : '';
      const maxResults = precise ? 5 : body.maxResults || 10;
      const llmConfig = requestLlmConfig(request, envFn);
      return sseResponse(async (send, signal) => {
        const { papers, errors } = await collectPapers(query, sources, maxResults, { dateFrom, dateTo }, scenario, mirrorUrl());
        if (papers.length === 0) {
          send({ type: 'error', error: '未找到相关论文', code: 'NO_PAPERS', errors });
          return;
        }
        send({ type: 'papers', papers, errors });
        const report = await generateReport(
          { query, papers, scenario, goal, onDelta: (text) => send({ type: 'delta', text }), signal },
          llmConfig
        );
        send({ type: 'done', report, papersCount: papers.length, papers, errors });
      });
    }

    // ---- 论文写作 ----
    if (path === '/api/paper-writing/related-work' && request.method === 'POST') {
      const { abstract } = await jsonBody(request);
      if (!abstract || !abstract.trim()) throw new AppError('MISSING_ABSTRACT', 400, '请提供工作摘要');
      const llmConfig = requestLlmConfig(request, envFn);
      return sseResponse(async (send, signal) => {
        const data = await generateRelatedWork(
          {
            abstract,
            onProgress: (p) => send({ type: 'progress', ...p }),
            onDelta: (text) => send({ type: 'delta', text }),
            signal,
          },
          llmConfig
        );
        send({ type: 'done', ...data });
      });
    }

    if (path === '/api/paper-writing/polish' && request.method === 'POST') {
      const { text, polishType, format } = await jsonBody(request);
      if (!text || !text.trim()) throw new AppError('MISSING_TEXT', 400, '请提供待润色的文本');
      const llmConfig = requestLlmConfig(request, envFn);
      return sseResponse(async (send, signal) => {
        send({ type: 'progress', stage: 'polish' });
        const data = await polishWriting({ text, polishType, format, signal }, llmConfig);
        send({ type: 'done', ...data });
      });
    }

    if (path === '/api/paper-writing/parse-doc' && request.method === 'POST') {
      const { bytes, name } = await uploadedFile(request);
      return json(await parseUploadedDoc(bytes, name));
    }

    if (path === '/api/paper-writing/export' && request.method === 'POST') {
      const { content, format, title, papers, latexSource } = await jsonBody(request, 4_000_000);
      if (!content || !content.trim()) throw new AppError('invalid_input', 400, '导出内容为空');
      let output;
      if (format === 'latex') {
        output = await buildLatexExport(content, { title, papers, latexSource });
      } else if (format === 'docx') {
        output = {
          bytes: await buildDocxBytes(content, title),
          filename: 'document.docx',
          contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        };
      } else {
        throw new AppError('invalid_input', 400, '不支持的导出格式（latex / docx）');
      }
      return new Response(output.bytes, {
        headers: {
          'content-type': output.contentType,
          'content-disposition': `attachment; filename="${output.filename}"`,
        },
      });
    }

    // ---- 参考文献确认 ----
    if (path === '/api/reference/check' && request.method === 'POST') {
      const { references } = await jsonBody(request);
      if (!references || !Array.isArray(references) || references.length === 0) {
        throw new AppError('invalid_input', 400, '请提供参考文献列表（数组格式）');
      }
      const llmConfig = requestLlmConfig(request, envFn);
      return sseResponse(async (send, signal) => {
        const results = await checkReferences(
          references,
          mirrorUrl(),
          (result, index) => send({ type: 'result', index, result }),
          signal
        );
        const foundRefs = results.filter((r) => r.status === 'found');
        let formattedResults = results;
        if (foundRefs.length > 0) {
          send({ type: 'progress', stage: 'format' });
          const refsText = foundRefs
            .map((r, i) => `[${i + 1}] 原文: ${r.original}\n搜索结果: ${r.found?.title || ''} | ${r.found?.meta || ''}`)
            .join('\n\n');
          const formatResult = await chat(
            [
              { role: 'system', content: PROMPTS['reference-check'] },
              { role: 'user', content: `请为以下已确认的参考文献生成标准引用格式（GB/T 7714 和 BibTeX）:\n\n${refsText}` },
            ],
            { temperature: 0.3, signal },
            llmConfig
          );
          formattedResults = results.map((r) => ({
            ...r,
            formattedCitations: r.status === 'found' ? formatResult : null,
          }));
        }
        send({
          type: 'done',
          total: references.length,
          found: results.filter((r) => r.status === 'found').length,
          uncertain: results.filter((r) => r.status === 'uncertain').length,
          notFound: results.filter((r) => r.status === 'not_found').length,
          results: formattedResults,
        });
      });
    }

    if (path === '/api/reference/check-pdf' && request.method === 'POST') {
      const { bytes } = await uploadedFile(request);
      const llmConfig = requestLlmConfig(request, envFn);
      return sseResponse(async (send, signal) => {
        send({ type: 'progress', stage: 'extract-pdf' });
        const text = await extractPdfText(bytes);
        send({ type: 'progress', stage: 'extract-refs' });
        const extractedJson = await chat(
          [
            {
              role: 'system',
              content: '你是一个参考文献提取助手。请从论文文本中提取所有参考文献条目，以 JSON 字符串数组返回，每个元素是一条完整参考文献的纯文本。只返回 JSON 数组，不要其他文字。示例：["Vaswani A, et al. Attention is All You Need. NeurIPS 2017", "Devlin J, et al. BERT: Pre-training of Deep Bidirectional Transformers. NAACL 2019"]',
            },
            { role: 'user', content: `请从以下论文文本中提取参考文献列表:\n\n${text.slice(-8000)}` },
          ],
          { temperature: 0.1, signal },
          llmConfig
        );
        let references;
        const cleaned = extractedJson.replace(/```json?\n?/g, '').replace(/```/g, '').trim();
        try {
          references = JSON.parse(cleaned);
        } catch {
          // 小模型可能在 JSON 数组外包裹说明文字，截取首个 [...] 块再试
          const match = cleaned.match(/\[[\s\S]*\]/);
          try {
            references = match ? JSON.parse(match[0]) : null;
          } catch {
            references = null;
          }
        }
        if (!Array.isArray(references)) {
          send({ type: 'error', error: '无法从 PDF 中提取参考文献列表', code: 'PARSE_FAILED' });
          return;
        }
        // 小模型可能返回对象数组而非字符串数组，统一归一化为文本
        references = references
          .map((r) => {
            if (typeof r === 'string') return r.trim();
            if (r && typeof r === 'object') {
              return Object.values(r).filter((v) => typeof v === 'string' || typeof v === 'number').join(', ');
            }
            return String(r ?? '');
          })
          .filter(Boolean);
        if (references.length === 0) {
          send({ type: 'error', error: '未从 PDF 中找到参考文献', code: 'NO_REFS' });
          return;
        }
        send({ type: 'progress', stage: 'check', total: Math.min(references.length, 20) });
        const results = await checkReferences(
          references.slice(0, 20),
          mirrorUrl(),
          (result, index) => send({ type: 'result', index, result }),
          signal
        );
        send({
          type: 'done',
          total: references.length,
          checked: results.length,
          found: results.filter((r) => r.status === 'found').length,
          uncertain: results.filter((r) => r.status === 'uncertain').length,
          notFound: results.filter((r) => r.status === 'not_found').length,
          results,
        });
      });
    }

    throw new AppError('not_found', 404, '接口不存在');
  }

  return async ({ request }) => {
    try {
      const url = new URL(request.url);
      const path = url.pathname.replace(ROUTE_PREFIX, '') || '/';
      return await handle(request, path);
    } catch (err) {
      if (err instanceof AppError) return json({ error: err.message, code: err.code }, err.status);
      console.error('Unhandled route error:', err);
      return json({ error: err.message || '服务器内部错误' }, 500);
    }
  };
}