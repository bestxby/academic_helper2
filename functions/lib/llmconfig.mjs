export function defaultLlmConfig(env) {
  return {
    apiKey: env('DEFAULT_LLM_API_KEY') || '',
    baseUrl: env('DEFAULT_LLM_BASE_URL') || 'https://api.siliconflow.cn/v1',
    model: env('DEFAULT_LLM_MODEL') || 'Qwen/Qwen3-8B',
  };
}

export function requestLlmConfig(request, env) {
  const defaults = defaultLlmConfig(env);
  const raw = request.headers.get('x-llm-config');
  if (!raw) return defaults;
  try {
    const saved = JSON.parse(decodeURIComponent(raw));
    return {
      apiKey: (saved.apiKey || '').trim() || defaults.apiKey,
      baseUrl: (saved.baseUrl || '').trim() || defaults.baseUrl,
      model: (saved.model || '').trim() || defaults.model,
    };
  } catch {
    return defaults;
  }
}

export function maskApiKey(key) {
  if (!key) return '';
  if (key.length <= 8) return '****';
  return `${key.slice(0, 4)}****${key.slice(-4)}`;
}