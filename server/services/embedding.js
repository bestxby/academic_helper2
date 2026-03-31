const OpenAI = require('openai');
const config = require('../config');
const logger = require('../utils/logger');

const client = new OpenAI({
  baseURL: config.embedding.baseUrl,
  apiKey: config.embedding.apiKey,
});

async function getEmbedding(text) {
  try {
    const response = await client.embeddings.create({
      model: config.embedding.model,
      input: text,
    });
    return response.data[0].embedding;
  } catch (err) {
    logger.error('Embedding API call failed', err);
    throw new Error(`Embedding 调用失败: ${err.message}`);
  }
}

async function getEmbeddings(texts) {
  try {
    const response = await client.embeddings.create({
      model: config.embedding.model,
      input: texts,
    });
    return response.data.map((d) => d.embedding);
  } catch (err) {
    logger.error('Batch embedding API call failed', err);
    throw new Error(`批量 Embedding 调用失败: ${err.message}`);
  }
}

module.exports = { getEmbedding, getEmbeddings };
