const OpenAI = require('openai');
const config = require('../config');
const logger = require('../utils/logger');

const client = new OpenAI({
  baseURL: config.llm.baseUrl,
  apiKey: config.llm.apiKey,
});

async function chat(messages, options = {}) {
  try {
    const response = await client.chat.completions.create({
      model: options.model || config.llm.model,
      messages,
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens,
      stream: options.stream || false,
    });

    if (options.stream) {
      return response;
    }

    return response.choices[0].message.content;
  } catch (err) {
    logger.error('LLM API call failed', err);
    throw new Error(`LLM 调用失败: ${err.message}`);
  }
}

async function chatStream(messages, options = {}) {
  return chat(messages, { ...options, stream: true });
}

module.exports = { chat, chatStream };
