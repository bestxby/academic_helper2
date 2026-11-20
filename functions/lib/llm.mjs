import { AppError } from './http.mjs';

// Qwen3 混合思考模型默认开启思考会大幅拉长耗时，关闭以降低延迟
const thinkingOff = (model) => (/qwen3/i.test(model || '') ? { enable_thinking: false } : {});

async function callApi(llmConfig, body, timeout, signal) {
  const url = `${llmConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const timeoutSignal = AbortSignal.timeout(timeout || 120000);
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${llmConfig.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal,
    });
  } catch (err) {
    throw new Error(`LLM 调用失败: ${err.name === 'TimeoutError' ? '请求超时' : err.message}`);
  }
  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const data = await response.json();
      detail = data.error?.message || data.message || detail;
    } catch {
      // non-JSON error body
    }
    throw new Error(`LLM 调用失败: ${detail}`);
  }
  return response.json();
}

export async function chat(messages, options = {}, llmConfig = null) {
  if (!llmConfig || !llmConfig.apiKey) {
    throw new AppError('LLM_CONFIG_MISSING', 400, '尚未配置 API Key，请先到「设置」页面配置你的 API Key');
  }
  const model = options.model || llmConfig.model || 'gpt-4o';
  const body = {
    model,
    messages,
    temperature: options.temperature ?? 0.7,
    max_tokens: options.maxTokens,
    stream: false,
    ...thinkingOff(model),
  };
  const data = await callApi(llmConfig, body, options.timeout, options.signal);
  return data.choices?.[0]?.message?.content ?? '';
}

// 流式调用：逐 token 回调 onDelta，返回完整文本
export async function chatStream(messages, options = {}, llmConfig = null, onDelta = null, signal = null) {
  if (!llmConfig || !llmConfig.apiKey) {
    throw new AppError('LLM_CONFIG_MISSING', 400, '尚未配置 API Key，请先到「设置」页面配置你的 API Key');
  }
  const model = options.model || llmConfig.model || 'gpt-4o';
  const body = {
    model,
    messages,
    temperature: options.temperature ?? 0.7,
    max_tokens: options.maxTokens,
    stream: true,
    ...thinkingOff(model),
  };
  const url = `${llmConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const timeoutSignal = AbortSignal.timeout(options.timeout || 120000);
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${llmConfig.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal,
    });
  } catch (err) {
    throw new Error(`LLM 调用失败: ${err.name === 'TimeoutError' ? '请求超时' : err.message}`);
  }
  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const data = await response.json();
      detail = data.error?.message || data.message || detail;
    } catch {
      // non-JSON error body
    }
    throw new Error(`LLM 调用失败: ${detail}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let full = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') continue;
      let data;
      try {
        data = JSON.parse(payload);
      } catch {
        continue;
      }
      const delta = data.choices?.[0]?.delta?.content;
      if (delta) {
        full += delta;
        if (onDelta) onDelta(delta);
      }
    }
  }
  if (!full.trim()) throw new Error('LLM 返回为空，请重试');
  return full;
}