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
    const error = new Error(data.error || `请求失败 (${response.status})`);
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
  register: (username, password) =>
    request('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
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
