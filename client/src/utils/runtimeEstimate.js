import measurements from './runtimeMeasurements.json';

const interval = ([low, high]) => Math.round(low / 1000) + '–' + Math.round(high / 1000) + ' 秒';

export function runtimeEstimate(mode) {
  const result = measurements[mode === 'fast' ? 'fast' : 'deep'];
  if (!result) return '用时受文献来源、补搜和模型排队影响';
  return '双 A100 · ' + result.label + '，中间 50% 用时 ' + interval(result.middle50Ms);
}

export const runtimeHardware = '测试配置为两张 A100 80GB，Qwen3.5-122B-A10B 主模型和 Qwen3-30B-A3B 独立核验。笔记本的 API 和检索条件不同，实际用时随配置变化。';
