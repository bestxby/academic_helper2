// 冒烟测试（无账号 + SSE 版）：node dev/smoke.mjs （需先启动 dev/local.mjs）
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMinimalPdf } from './minimal-pdf.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envMap = {};
if (existsSync(resolve(root, '.env'))) {
  for (const line of readFileSync(resolve(root, '.env'), 'utf-8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m) envMap[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const BASE = 'http://127.0.0.1:8000/functions/v1/app/api';
let passed = 0, failed = 0;

async function call(method, path, { body, form, llmConfig } = {}) {
  const headers = {};
  if (llmConfig) headers['X-LLM-Config'] = encodeURIComponent(JSON.stringify(llmConfig));
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  return fetch(`${BASE}${path}`, { method, headers, body: payload });
}

// 消费 SSE：返回 { status, contentType, events, done, error, json }
async function callSSE(method, path, { body, form, llmConfig, onEvent } = {}) {
  const res = await call(method, path, { body, form, llmConfig });
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream')) {
    let json = null;
    try { json = await res.json(); } catch { /* ignore */ }
    return { status: res.status, contentType, events: [], done: null, error: null, json };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const events = [];
  let done = null, error = null;
  const handleFrame = (frame) => {
    const lines = frame.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim());
    if (!lines.length) return;
    let ev;
    try { ev = JSON.parse(lines.join('\n')); } catch { return; }
    if (ev.type === 'done') done = ev;
    else if (ev.type === 'error') error = ev;
    else { events.push(ev); if (onEvent) onEvent(ev); }
  };
  while (true) {
    const { done: eof, value } = await reader.read();
    if (eof) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) !== -1) { handleFrame(buf.slice(0, idx)); buf = buf.slice(idx + 2); }
  }
  if (buf.trim()) handleFrame(buf);
  return { status: res.status, contentType, events, done, error, json: null };
}

function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

// 1. 健康检查 + 鉴权路由已移除
let res = await call('GET', '/health');
let data = await res.json();
check('health', res.status === 200 && data.status === 'ok');

res = await call('POST', '/auth/login', { body: { username: 'x', password: 'y' } });
check('auth-routes-removed-404', res.status === 404);

// 2. 默认配置展示
res = await call('GET', '/settings/llm');
data = await res.json();
check('settings-defaults', res.status === 200 && !!data.baseUrl && !!data.model && !JSON.stringify(data).includes(envMap.LLM_API_KEY || '___none___'), JSON.stringify(data));

// 3. 连接测试（空 body → 回落默认 Key）
if (envMap.LLM_API_KEY) {
  res = await call('POST', '/settings/llm/test', { body: {} });
  data = await res.json();
  check('llm-test-default-key', res.status === 200 && data.success === true, JSON.stringify(data).slice(0, 200));
} else {
  res = await call('POST', '/settings/llm/test', { body: {} });
  check('llm-test-no-key-400', res.status === 400);
}

// 4. X-LLM-Config 头覆盖：坏 Key → SSE error 事件（证明头被采用）
let sse = await callSSE('POST', '/paper-writing/polish', {
  body: { text: 'This is a test sentence for polishing.', polishType: 'academic', format: 'word' },
  llmConfig: { apiKey: 'sk-invalid-key-for-test', baseUrl: envMap.LLM_API_BASE_URL, model: envMap.LLM_MODEL },
});
check('header-override-bad-key', sse.status === 200 && sse.error && /失败/.test(sse.error.error || ''), JSON.stringify(sse.error || sse.json || {}).slice(0, 150));

// 5. Arxiv 检索（JSON 快路径）
res = await call('POST', '/crawl/search', { body: { query: 'large language model agent', sources: ['arxiv'], maxResults: 3 } });
data = await res.json();
check('crawl-search-arxiv', res.status === 200 && (data.results?.arxiv?.length || 0) > 0, JSON.stringify(data.errors || {}).slice(0, 200));

// 6. 导出 docx / latex zip / latex source
res = await call('POST', '/paper-writing/export', { body: { content: '# 标题\n\n这是一段测试文本 [1]。\n\n- 列表项', format: 'docx', title: '测试文档' } });
const docxBytes = new Uint8Array(await res.arrayBuffer());
check('export-docx', res.status === 200 && docxBytes.length > 1000 && docxBytes[0] === 0x50 && docxBytes[1] === 0x4b);

res = await call('POST', '/paper-writing/export', { body: { content: '# 标题\n\n正文 [1] 引用。', format: 'latex', title: '测试', papers: [{ title: 'A Paper', authors: ['A Author'], published: '2024-01-01', arxivId: '2401.00001' }] } });
const zipBytes = new Uint8Array(await res.arrayBuffer());
check('export-latex-zip', res.status === 200 && zipBytes[0] === 0x50 && res.headers.get('content-disposition').includes('related-work-latex.zip'));

res = await call('POST', '/paper-writing/export', { body: { content: '\\section{Hi}\nSome $x^2$ text.', format: 'latex', latexSource: true } });
const texText = await res.text();
check('export-latex-source', res.status === 200 && texText.includes('\\section{Hi}') && texText.includes('ctexart'));

// 7. parse-doc 回环
const form = new FormData();
form.append('file', new Blob([docxBytes]), 'roundtrip.docx');
res = await call('POST', '/paper-writing/parse-doc', { form });
data = await res.json();
check('parse-doc-docx-roundtrip', res.status === 200 && data.format === 'word' && data.text.includes('这是一段测试文本'));

// 8. 参考文献空列表 → JSON 400（流前校验）
res = await call('POST', '/reference/check', { body: { references: [] } });
check('reference-check-empty-400', res.status === 400);

// 9. 参考文献单条 → SSE result + done（本地镜像不可达时为 error 状态条目）
sse = await callSSE('POST', '/reference/check', { body: { references: ['Vaswani A, et al. Attention is All You Need. NeurIPS 2017'] } });
check('reference-check-sse', sse.status === 200 && sse.events.some((e) => e.type === 'result') && sse.done && sse.done.total === 1, JSON.stringify(sse.error || {}).slice(0, 150));

if (envMap.LLM_API_KEY) {
  // 10. 真实润色（SSE done）
  sse = await callSSE('POST', '/paper-writing/polish', { body: { text: 'Our method is very good and it utilizes a lot of novel techniques to achieve amazing results.', polishType: 'academic', format: 'word' } });
  check('polish-sse', sse.status === 200 && sse.done && !!sse.done.polished, JSON.stringify(sse.error || {}).slice(0, 150));

  // 11. 真实报告（SSE papers + delta 流 + done）
  let deltas = 0;
  sse = await callSSE('POST', '/crawl/report', {
    body: { query: 'large language model', sources: ['arxiv'], maxResults: 3 },
    onEvent: (ev) => { if (ev.type === 'delta') deltas++; },
  });
  check('report-sse-stream', sse.status === 200 && sse.events.some((e) => e.type === 'papers') && deltas > 5 && sse.done && (sse.done.report || '').length > 200, `deltas=${deltas} ${JSON.stringify(sse.error || {}).slice(0, 150)}`);

  // 12. PDF 参考文献提取 + 验证（unpdf 解析 → LLM 提取 → 逐条检查）
  const pdfBytes = buildMinimalPdf([
    'References',
    '[1] Vaswani A, et al. Attention is All You Need. NeurIPS 2017.',
  ]);
  const pdfForm = new FormData();
  pdfForm.append('file', new Blob([pdfBytes], { type: 'application/pdf' }), 'refs.pdf');
  sse = await callSSE('POST', '/reference/check-pdf', { form: pdfForm });
  check('reference-check-pdf-sse', sse.status === 200
    && sse.events.some((e) => e.type === 'progress' && e.stage === 'extract-refs')
    && sse.done && sse.done.total >= 1, JSON.stringify(sse.error || sse.events).slice(0, 200));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);