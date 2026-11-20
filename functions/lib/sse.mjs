// SSE 流式响应：长任务绕过网关 60s 缓冲超时；心跳保活，客户端断开时中止上游
export function sseResponse(run) {
  const encoder = new TextEncoder();
  const abort = new AbortController();
  let heartbeat = null;
  let closed = false;

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event) => {
        if (closed) return false;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
          return true;
        } catch {
          closed = true;
          return false;
        }
      };
      heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(': hb\n\n'));
        } catch {
          closed = true;
        }
      }, 10000);
      try {
        await run(send, abort.signal);
      } catch (err) {
        send({ type: 'error', error: err?.message || '服务器内部错误', code: err?.code });
      } finally {
        closed = true;
        clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
    cancel() {
      closed = true;
      clearInterval(heartbeat);
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      'x-accel-buffering': 'no',
    },
  });
}