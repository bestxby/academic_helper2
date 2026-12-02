const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const publicDemo = /^(1|true|yes|on)$/i.test(process.env.PUBLIC_DEMO || '');
const config = {
  publicDemo,
  registerInviteCode: process.env.REGISTER_INVITE_CODE?.trim() || '',
  offline: /^(1|true|yes|on)$/i.test(process.env.RESEARCH_OFFLINE || ''),
  host: publicDemo ? '127.0.0.1' : (process.env.HOST || '0.0.0.0'),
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

  aiService: {
    url: process.env.AI_SERVICE_URL || 'http://127.0.0.1:8001',
  },

  paths: {
    uploads: path.resolve(__dirname, '../../data/uploads'),
    vectorStore: path.resolve(__dirname, '../../data/vector-store'),
    skills: path.resolve(__dirname, '../../skills'),
  },
};

module.exports = config;
