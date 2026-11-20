const API_BASE = '/functions/v1/app/api';
const LLM_CONFIG_KEY = 'llm_config';

export function getLocalLlmConfig() {
  try {
    const raw = localStorage.getItem(LLM_CONFIG_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export const setLocalLlmConfig = (cfg) => localStorage.setItem(LLM_CONFIG_KEY, JSON.stringify(cfg));
export const clearLocalLlmConfig = () => localStorage.removeItem(LLM_CONFIG_KEY);

function llmHeaders() {
  const cfg = getLocalLlmConfig();
  return cfg ? { 'X-LLM-Config': encodeURIComponent(JSON.stringify(cfg)) } : {};
}

async function request(url, options = {}) {
  const response = await fetch(`${API_BASE}${url}`, {
    headers: {
      ...(options.body instanceof FormData
        ? {}
        : { 'Content-Type': 'application/json' }),
      ...llmHeaders(),
    },
    ...options,
  });

  let data;
  try {
    data = await response.json();
  } catch (err) {
    const text = await response.text().catch(() => '');
    const errorMsg = text.slice(0, 200) || `请求失败 (${response.status}) - 非 JSON 响应`;
    throw new Error(errorMsg);
  }

  if (!response.ok) {
    const error = new Error(data.error || `请求失败 (${response.status})`);
    error.status = response.status;
    error.code = data.code;
    throw error;
  }

  return data;
}

// SSE 流式请求：长任务（报告/相关工作/润色/参考文献）逐事件回调，done 事件为最终结果
async function requestSSE(url, body, onEvent) {
  const isForm = body instanceof FormData;
  const response = await fetch(`${API_BASE}${url}`, {
    method: 'POST',
    headers: {
      ...(isForm ? {} : { 'Content-Type': 'application/json' }),
      ...llmHeaders(),
    },
    body: isForm ? body : JSON.stringify(body),
  });

  if (!response.ok) {
    let data = {};
    try {
      data = await response.json();
    } catch {
      // non-JSON error body
    }
    const error = new Error(data.error || `请求失败 (${response.status})`);
    error.status = response.status;
    error.code = data.code;
    throw error;
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream')) {
    return response.json();
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let donePayload = null;
  let streamError = null;

  const handleFrame = (frame) => {
    const dataLines = frame
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim());
    if (dataLines.length === 0) return;
    let event;
    try {
      event = JSON.parse(dataLines.join('\n'));
    } catch {
      return;
    }
    if (event.type === 'done') donePayload = event;
    else if (event.type === 'error') streamError = event;
    else if (onEvent) onEvent(event);
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      handleFrame(buf.slice(0, idx));
      buf = buf.slice(idx + 2);
    }
  }
  if (buf.trim()) handleFrame(buf);

  if (streamError) {
    const error = new Error(streamError.error || '请求失败');
    error.code = streamError.code;
    throw error;
  }
  if (!donePayload) throw new Error('连接中断，未收到完整结果，请重试');
  return donePayload;
}

async function requestBlob(url, body) {
  const response = await fetch(`${API_BASE}${url}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...llmHeaders(),
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    let data = {};
    try {
      data = await response.json();
    } catch {
      // non-JSON error body
    }
    const error = new Error(data.error || `导出失败 (${response.status})`);
    error.status = response.status;
    error.code = data.code;
    throw error;
  }

  const disposition = response.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^";]+)"?/);
  return { blob: await response.blob(), filename: match ? match[1] : 'download' };
}

// 个人设置（默认配置展示 + 连接测试；用户配置存浏览器本地）
export const settingsApi = {
  getLlm: () => request('/settings/llm'),

  testLlm: (config) =>
    request('/settings/llm/test', {
      method: 'POST',
      body: JSON.stringify(config),
    }),
};

// 文献调研
export const crawlApi = {
  search: (params) =>
    request('/crawl/search', {
      method: 'POST',
      body: JSON.stringify(params),
    }),

  generateReport: (params, onEvent) => requestSSE('/crawl/report', params, onEvent),

  preciseReport: (params, onEvent) => requestSSE('/crawl/precise-report', params, onEvent),
};

// 参考文献确认
export const referenceApi = {
  check: (references, onEvent) => requestSSE('/reference/check', { references }, onEvent),

  checkPdf: (file, onEvent) => {
    const formData = new FormData();
    formData.append('file', file);
    return requestSSE('/reference/check-pdf', formData, onEvent);
  },
};

// 论文写作
export const paperWritingApi = {
  relatedWork: (abstract, onEvent) => requestSSE('/paper-writing/related-work', { abstract }, onEvent),

  polishWriting: (text, polishType, format, onEvent) =>
    requestSSE('/paper-writing/polish', { text, polishType, format }, onEvent),

  parseDoc: (file) => {
    const formData = new FormData();
    formData.append('file', file);
    return request('/paper-writing/parse-doc', {
      method: 'POST',
      body: formData,
    });
  },

  exportDoc: (params) => requestBlob('/paper-writing/export', params),
};

// 健康检查
export const healthCheck = () => request('/health');