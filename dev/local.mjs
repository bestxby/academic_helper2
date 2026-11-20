// 本地测试服务器：运行真实的 functions/routes.mjs（Node 20+）
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { application } from '../functions/routes.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (existsSync(resolve(root, '.env'))) {
  for (const line of readFileSync(resolve(root, '.env'), 'utf-8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const env = (name) => {
  const aliases = {
    DEFAULT_LLM_API_KEY: 'LLM_API_KEY',
    DEFAULT_LLM_BASE_URL: 'LLM_API_BASE_URL',
    DEFAULT_LLM_MODEL: 'LLM_MODEL',
    SCHOLAR_MIRROR_URL: 'GOOGLE_SCHOLAR_MIRROR_URL',
  };
  return process.env[name] || (aliases[name] ? process.env[aliases[name]] : undefined);
};

const handle = application({ env });

const server = createServer(async (incoming, outgoing) => {
  try {
    const url = new URL(incoming.url, `http://${incoming.headers.host}`);
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const request = new Request(url, {
      method: incoming.method,
      headers: incoming.headers,
      ...(['GET', 'HEAD'].includes(incoming.method) ? {} : { body: Buffer.concat(chunks) }),
      duplex: 'half',
    });
    const response = await handle({ request });
    outgoing.writeHead(response.status, { ...Object.fromEntries(response.headers), 'cache-control': 'no-store' });
    if (response.body) {
      for await (const chunk of Readable.fromWeb(response.body)) outgoing.write(chunk);
    }
    outgoing.end();
  } catch (error) {
    console.error('Local server error:', error);
    outgoing.writeHead(500, { 'content-type': 'application/json' });
    outgoing.end(JSON.stringify({ error: 'local_failure' }));
  }
});

const port = Number(process.env.LOCAL_FUNCTION_PORT || 8000);
server.listen(port, '127.0.0.1', () => {
  console.log(`Local function fixture: http://127.0.0.1:${port}/functions/v1/app/api/health`);
});