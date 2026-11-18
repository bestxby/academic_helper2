const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const config = {
  host: process.env.HOST || '0.0.0.0',
  port: process.env.PORT || 3000,
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',

  llm: {
    baseUrl: process.env.LLM_API_BASE_URL,
    apiKey: process.env.LLM_API_KEY,
    model: process.env.LLM_MODEL || 'gpt-4o',
  },

  arxiv: {
    apiUrl: process.env.ARXIV_API_URL || 'https://export.arxiv.org/api/query',
  },

  googleScholar: {
    mirrorUrl: process.env.GOOGLE_SCHOLAR_MIRROR_URL || 'https://scholar.lanfanshu.cn/',
  },

  paths: {
    uploads: path.resolve(__dirname, '../../data/uploads'),
    vectorStore: path.resolve(__dirname, '../../data/vector-store'),
    skills: path.resolve(__dirname, '../../skills'),
  },
};

module.exports = config;
