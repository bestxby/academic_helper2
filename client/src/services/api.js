const API_BASE = '/api';
const TOKEN_KEY = 'auth_token';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (token) => localStorage.setItem(TOKEN_KEY, token);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

async function request(url, options = {}) {
  const token = getToken();
  const response = await fetch(`${API_BASE}${url}`, {
    headers: {
      ...(options.body instanceof FormData
        ? {}
        : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...options,
  });

  let data;
  try {
    data = await response.json();
  } catch (err) {
    // Server returned non-JSON response (likely HTML error page)
    const text = await response.text().catch(() => '');
    const errorMsg = text.slice(0, 200) || `请求失败 (${response.status}) - 非 JSON 响应`;
    throw new Error(errorMsg);
  }

  if (!response.ok) {
    if (response.status === 401 && !url.startsWith('/auth/')) {
      clearToken();
      window.dispatchEvent(new Event('auth:expired'));
    }
    const error = new Error(data.error || (typeof data.detail === 'string' && data.detail)
      || `请求失败 (${response.status})`);
    error.status = response.status;
    error.code = data.code;
    throw error;
  }

  return data;
}

async function requestBlob(url, body) {
  const token = getToken();
  const response = await fetch(`${API_BASE}${url}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    if (response.status === 401) {
      clearToken();
      window.dispatchEvent(new Event('auth:expired'));
    }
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

// 账号
export const authApi = {
  options: () => request('/auth/options'),
  register: (username, password, inviteCode) =>
    request('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password, inviteCode }),
    }),

  login: (username, password) =>
    request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),

  logout: () => request('/auth/logout', { method: 'POST' }),

  me: () => request('/auth/me'),
};

// 个人设置（API Key 等）
export const settingsApi = {
  getLlm: () => request('/settings/llm'),

  saveLlm: (config) =>
    request('/settings/llm', {
      method: 'PUT',
      body: JSON.stringify(config),
    }),

  clearLlm: () => request('/settings/llm', { method: 'DELETE' }),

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

  generateReport: (params) =>
    request('/crawl/report', {
      method: 'POST',
      body: JSON.stringify(params),
    }),

  preciseReport: (params) =>
    request('/crawl/precise-report', {
      method: 'POST',
      body: JSON.stringify(params),
    }),
};

// 创新点分析
export const innovationApi = {
  analyze: (files) => {
    const formData = new FormData();
    files.forEach((file) => formData.append('files', file));
    return request('/innovation/analyze', {
      method: 'POST',
      body: formData,
    });
  },
};

// 参考文献确认
export const referenceApi = {
  check: (references) =>
    request('/reference/check', {
      method: 'POST',
      body: JSON.stringify({ references }),
    }),

  checkPdf: (file) => {
    const formData = new FormData();
    formData.append('file', file);
    return request('/reference/check-pdf', {
      method: 'POST',
      body: formData,
    });
  },
};

// 论文写作
export const paperWritingApi = {
  relatedWork: (abstract) =>
    request('/paper-writing/related-work', {
      method: 'POST',
      body: JSON.stringify({ abstract }),
    }),

  polishWriting: (text, polishType, format) =>
    request('/paper-writing/polish', {
      method: 'POST',
      body: JSON.stringify({ text, polishType, format }),
    }),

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

// 论文分析（创新点分析 + 论文先修罗盘）
export const paperCompassApi = {
  analyze: (params) => {
    // params: { paperInput?, files?, memoryPath?, lang? }
    const formData = new FormData();
    if (params.paperInput) formData.append('paperInput', params.paperInput);
    if (params.memoryPath) formData.append('memoryPath', params.memoryPath);
    if (params.lang) formData.append('lang', params.lang);
    if (params.files) {
      params.files.forEach((file) => formData.append('files', file));
    }
    return request('/paper-compass/analyze', {
      method: 'POST',
      body: formData,
    });
  },
};

// V2 深度科研调研与智能文献库 API
export const v2Api = {
  listProjects: () => request('/v2/projects'),

  createProject: (title, topic = '') =>
    request('/v2/projects', {
      method: 'POST',
      body: JSON.stringify({ title, topic }),
    }),

  paperFile: async (project, paper, signal, version) => {
    const token = getToken();
    const res = await fetch(
      `${API_BASE}/v2/projects/${encodeURIComponent(project)}/papers/${encodeURIComponent(paper)}/file${version ? "?version=" + encodeURIComponent(version) : ""}`,
      { headers: { Authorization: `Bearer ${token}` }, signal }
    );
    if (!res.ok) throw new Error('原 PDF 暂不可用，可查看证据原句或重新上传文件。');
    return res.blob();
  },

  previewPlan: payload => request('/v2/research/jobs/plan', { method: 'POST', body: JSON.stringify(payload) }),
  saveReading: (project, entry) => request('/v2/projects/' + project + '/reading', { method: 'POST', body: JSON.stringify(entry) }),
  notes: project => request('/v2/projects/' + project + '/notes'),
  addNote: (project, kind, body) => request('/v2/projects/' + project + '/notes', { method: 'POST', body: JSON.stringify({ kind, body }) }),
  review: (project, text, sources) => request('/v2/projects/' + project + '/review', { method:'POST', body:JSON.stringify({ text, sources }) }),
  reproduction: (project, paper, version) => request('/v2/projects/' + project + '/papers/' + paper + '/reproduction?version=' + encodeURIComponent(version)),
  listProjectPapers: (projectId) => request(`/v2/projects/${projectId}/papers`),

  uploadProjectPaper: (projectId, file, meta = {}) => {
    const formData = new FormData();
    formData.append('file', file);
    if (meta.title) formData.append('title', meta.title);
    if (meta.arxiv_id) formData.append('arxiv_id', meta.arxiv_id);
    if (meta.doi) formData.append('doi', meta.doi);
    if (meta.year) formData.append('year', String(meta.year));
    return request(`/v2/projects/${projectId}/papers`, {
      method: 'POST',
      body: formData,
    });
  },

  searchProjectPapers: (projectId, query, topK = 8, paperIds = []) =>
    request(`/v2/projects/${projectId}/search`, {
      method: 'POST',
      body: JSON.stringify({ query, top_k: topK, paper_ids: paperIds }),
    }),

  listJobs: () => request('/v2/research/jobs'),

  createJob: (payload) =>
    request('/v2/research/jobs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getJob: (jobId) => request(`/v2/research/jobs/${jobId}`),

  cancelJob: (jobId) =>
    request(`/v2/research/jobs/${jobId}/cancel`, {
      method: 'POST',
    }),

  getJobArtifacts: (jobId) => request(`/v2/research/jobs/${jobId}/artifacts`),

  getEvidence: (evidenceId) => request(`/v2/evidence/${encodeURIComponent(evidenceId)}`),

  exportJob: async (jobId, format = 'md') => {
    const token = getToken();
    const response = await fetch(
      `${API_BASE}/v2/research/jobs/${encodeURIComponent(jobId)}/export?format=${encodeURIComponent(format)}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (!response.ok) {
      let msg = `导出失败 (${response.status})`;
      try {
        const err = await response.json();
        msg = err.error || err.detail || msg;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    const disposition = response.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="?([^";]+)"?/);
    return {
      blob: await response.blob(),
      filename: match ? match[1] : `${jobId}.${format}`,
    };
  },

  streamJobEvents: async (jobId, { onEvent, onError, onClose, signal, lastEventId } = {}) => {
    const token = getToken();
    const headers = {
      Accept: 'text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(lastEventId ? { 'Last-Event-ID': String(lastEventId) } : {}),
    };

    try {
      const response = await fetch(
        `${API_BASE}/v2/research/jobs/${encodeURIComponent(jobId)}/events`,
        { headers, signal }
      );
      if (!response.ok || !response.body) {
        throw new Error(`SSE 连接失败 (${response.status})`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() || '';

        for (const block of blocks) {
          const lines = block.split(/\r?\n/);
          let dataStr = '';
          for (const ln of lines) {
            if (ln.startsWith('data:')) {
              dataStr += ln.slice(5).trimStart();
            }
          }
          if (!dataStr) continue;
          try {
            const parsed = JSON.parse(dataStr);
            onEvent?.(parsed);
          } catch {
            // ignore keepalive comments
          }
        }
      }
      onClose?.();
    } catch (err) {
      if (err.name === 'AbortError') return;
      onError?.(err);
    }
  },
};
