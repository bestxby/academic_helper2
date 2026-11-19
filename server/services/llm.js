const OpenAI = require('openai');
const { AsyncLocalStorage } = require('async_hooks');
const config = require('../config');
const logger = require('../utils/logger');

// 每个请求/任务的用户上下文：{ userId, llmConfig: { apiKey, baseUrl, model } }
const llmContext = new AsyncLocalStorage();

const clientCache = new Map();

function getContextConfig() {
  const store = llmContext.getStore();
  if (!store || !store.llmConfig || !store.llmConfig.apiKey) {
    const err = new Error('尚未配置 API Key，请先到「设置」页面配置你的 API Key');
    err.code = 'LLM_CONFIG_MISSING';
    throw err;
  }
  return store.llmConfig;
}

function getClient() {
  const cfg = getContextConfig();
  const cacheKey = `${cfg.baseUrl}|${cfg.apiKey}`;
  let client = clientCache.get(cacheKey);
  if (!client) {
    client = new OpenAI({ baseURL: cfg.baseUrl, apiKey: cfg.apiKey });
    clientCache.set(cacheKey, client);
  }
  return client;
}

function getModel() {
  return getContextConfig().model || config.llm.model;
}

/**
 * Tool definitions for function calling
 */
const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'arxiv_search_papers',
      description: 'Search for papers on arXiv by ID, keyword, or date range',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Search query - can be arXiv ID (e.g., "2408.08927"), keywords, or title'
          },
          date_from: {
            type: 'string',
            description: 'Start date for search (format: YYYY-MM-DD)'
          },
          date_to: {
            type: 'string',
            description: 'End date for search (format: YYYY-MM-DD)'
          },
          max_results: {
            type: 'integer',
            description: 'Maximum number of results to return',
            default: 5
          }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the web for information',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'The search query'
          }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'web_fetch',
      description: 'Fetch content from a URL',
      parameters: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: 'The URL to fetch'
          },
          prompt: {
            type: 'string',
            description: 'What to extract from the page'
          }
        },
        required: ['url', 'prompt']
      }
    }
  }
];

/**
 * Execute a tool call by name with provided arguments
 */
async function executeTool(toolName, toolArgs) {
  switch (toolName) {
    case 'arxiv_search_papers': {
      const { query, date_from, date_to, max_results = 5 } = toolArgs;
      const isArxivId = /^\d{4}\.\d{4,5}$/.test(query);
      let url;
      if (isArxivId) {
        url = `${config.arxiv.apiUrl}?id_list=${query}&max_results=${max_results}`;
      } else {
        url = `${config.arxiv.apiUrl}?search_query=all:${encodeURIComponent(query)}&max_results=${max_results}`;
      }
      if (date_from) url += `&start_date=${date_from}`;
      if (date_to) url += `&end_date=${date_to}`;
      const response = await fetch(url);
      const text = await response.text();
      return text;
    }
    case 'web_search': {
      const { query } = toolArgs;
      return `Web search for: ${query}`;
    }
    case 'web_fetch': {
      const { url, prompt } = toolArgs;
      const response = await fetch(url);
      const text = await response.text();
      return text.slice(0, 10000);
    }
    default:
      throw new Error(`Unknown tool: ${toolName}`);
  }
}

/**
 * Parse MiniMax XML tool call format
 * Format: <invoke name="tool_name">\n<parameter name="param">value</parameter>\n</invoke>
 */
function parseMinimaxToolCall(content) {
  const invokeMatch = content.match(/<invoke name="([^"]+)">/);
  if (!invokeMatch) return null;

  const toolName = invokeMatch[1];
  const args = {};

  const paramMatches = content.matchAll(/<parameter name="([^"]+)">([^<]*)<\/parameter>/g);
  for (const match of paramMatches) {
    const paramName = match[1];
    let paramValue = match[2].trim();

    // Try to parse as JSON (for complex types), otherwise use string
    try {
      args[paramName] = JSON.parse(paramValue);
    } catch {
      args[paramName] = paramValue;
    }
  }

  return { toolName, args };
}

/**
 * Handle tool calls in a message and return updated messages
 */
async function handleToolCalls(response, messages) {
  const choice = response.choices[0];
  const message = choice.message;

  // Check for OpenAI-style tool_calls
  if (message.tool_calls && message.tool_calls.length > 0) {
    logger.info(`LLM requested ${message.tool_calls.length} tool call(s)`);

    // Add assistant message with tool calls once, before any tool results
    messages.push({
      role: 'assistant',
      content: message.content || '',
      tool_calls: message.tool_calls
    });

    for (const toolCall of message.tool_calls) {
      const toolName = toolCall.function.name;

      try {
        const toolArgs = JSON.parse(toolCall.function.arguments);
        logger.info(`Executing tool: ${toolName}`, toolArgs);
        const result = await executeTool(toolName, toolArgs);

        messages.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          content: result
        });
      } catch (err) {
        logger.error(`Tool execution failed: ${toolName}`, err);
        messages.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          content: `Error: ${err.message}`
        });
      }
    }

    // Recursive call to get final response after tool results
    const nextResponse = await getClient().chat.completions.create({
      model: getModel(),
      messages,
      temperature: 0.3,
      max_tokens: 8000,
      tools: TOOL_DEFINITIONS
    });

    return handleToolCalls(nextResponse, messages);
  }

  // Check for MiniMax XML-style tool calls in content
  if (message.content && message.content.includes('<invoke name="')) {
    logger.info('Detected MiniMax XML tool call format');

    const toolCall = parseMinimaxToolCall(message.content);
    if (toolCall) {
      // Add the assistant message
      messages.push({
        role: 'assistant',
        content: message.content
      });

      logger.info(`Executing tool: ${toolCall.toolName}`, toolCall.args);

      try {
        const result = await executeTool(toolCall.toolName, toolCall.args);

        // Add tool result as user message (MiniMax format)
        messages.push({
          role: 'user',
          content: `<Result>\n${result}\n</Result>`
        });

        // Recursive call to get final response
        const nextResponse = await getClient().chat.completions.create({
          model: getModel(),
          messages,
          temperature: 0.3,
          max_tokens: 8000,
          tools: TOOL_DEFINITIONS
        });

        return handleToolCalls(nextResponse, messages);
      } catch (err) {
        logger.error(`Tool execution failed: ${toolCall.toolName}`, err);
      }
    }
  }

  // No tool calls, return the content
  return message.content;
}

async function chat(messages, options = {}) {
  try {
    const client = getClient();
    const requestOptions = {
      model: options.model || getModel(),
      messages,
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens,
      stream: options.stream || false,
    };

    // Add tools if not streaming and not explicitly disabled
    if (!requestOptions.stream && options.tools !== false) {
      requestOptions.tools = TOOL_DEFINITIONS;
    }

    const response = await client.chat.completions.create(
      requestOptions,
      options.timeout ? { timeout: options.timeout } : undefined
    );

    if (options.stream) {
      return response;
    }

    if (options.tools === false) {
      return response.choices[0].message.content;
    }

    // Handle tool calls recursively
    return await handleToolCalls(response, messages);
  } catch (err) {
    if (err.code === 'LLM_CONFIG_MISSING') throw err;
    logger.error('LLM API call failed', err);
    throw new Error(`LLM 调用失败: ${err.message}`);
  }
}

async function chatStream(messages, options = {}) {
  return chat(messages, { ...options, stream: true });
}

module.exports = { chat, chatStream, TOOL_DEFINITIONS, llmContext };