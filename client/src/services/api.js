const API_BASE = '/api';

async function request(url, options = {}) {
  const response = await fetch(`${API_BASE}${url}`, {
    headers: {
      ...(options.body instanceof FormData
        ? {}
        : { 'Content-Type': 'application/json' }),
    },
    ...options,
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || `请求失败 (${response.status})`);
  }

  return data;
}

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

// RAG 知识库
export const ragApi = {
  upload: (files, collection) => {
    const formData = new FormData();
    files.forEach((file) => formData.append('files', file));
    if (collection) formData.append('collection', collection);
    return request('/rag/upload', {
      method: 'POST',
      body: formData,
    });
  },

  ask: (question, collection, topK) =>
    request('/rag/ask', {
      method: 'POST',
      body: JSON.stringify({ question, collection, topK }),
    }),

  listCollections: () => request('/rag/collections'),

  deleteCollection: (name) =>
    request(`/rag/collections/${name}`, { method: 'DELETE' }),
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
  generatePlan: (params) =>
    request('/paper-writing/plan', {
      method: 'POST',
      body: JSON.stringify(params),
    }),

  generatePaper: (params) =>
    request('/paper-writing/generate', {
      method: 'POST',
      body: JSON.stringify(params),
    }),

  reviewPaper: (files) => {
    const formData = new FormData();
    files.forEach((file) => formData.append('files', file));
    return request('/paper-writing/review', {
      method: 'POST',
      body: formData,
    });
  },

  polishWriting: (text, polishType) =>
    request('/paper-writing/polish', {
      method: 'POST',
      body: JSON.stringify({ text, polishType }),
    }),
};

// 健康检查
export const healthCheck = () => request('/health');
