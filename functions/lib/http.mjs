export class AppError extends Error {
  constructor(code, status, message) {
    super(message || code);
    this.code = code;
    this.status = status;
  }
}

export function json(data, status = 200) {
  return Response.json(data, { status });
}

export async function jsonBody(request, limit = 1_000_000) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    throw new AppError('invalid_input', 400, '请求需为 JSON 格式');
  }
  const reader = request.body?.getReader();
  if (!reader) throw new AppError('invalid_input', 400, '请求体为空');
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new AppError('payload_too_large', 413, '请求内容过长');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new AppError('invalid_input', 400, '请求内容不是有效 JSON');
  }
}