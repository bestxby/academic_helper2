const express = require('express');
const { Readable } = require('stream');
const config = require('../config');
const { llmContext } = require('../services/llm');
const logger = require('../utils/logger');

const router = express.Router();
let activeAuxiliaryRequests = 0;

function buildForwardHeaders(req) {
  const headers = {
    'X-User-Id': String(req.user.id),
  };

  const ctx = llmContext.getStore();
  if (!config.offline && !config.publicDemo && ctx?.llmConfig) {
    if (ctx.llmConfig.baseUrl) headers['X-LLM-Base-Url'] = ctx.llmConfig.baseUrl;
    if (ctx.llmConfig.apiKey) headers['X-LLM-Api-Key'] = ctx.llmConfig.apiKey;
    if (ctx.llmConfig.model) headers['X-LLM-Model'] = ctx.llmConfig.model;
  }

  if (req.headers['content-type']) {
    headers['Content-Type'] = req.headers['content-type'];
  }
  if (
    req.headers['content-length'] &&
    !String(req.headers['content-type'] || '').includes('application/json')
  ) {
    headers['Content-Length'] = req.headers['content-length'];
  }
  if (req.headers['last-event-id']) {
    headers['Last-Event-ID'] = String(req.headers['last-event-id']);
  }
  if (req.headers.accept) {
    headers.Accept = req.headers.accept;
  }
  return headers;
}

router.use(async (req, res) => {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(req.path);
  } catch {
    return res.status(400).json({ error: '请求路径编码有误。' });
  }
  const auxiliary = config.publicDemo && req.method === 'POST' &&
    /^\/(?:research\/jobs\/plan|projects\/[^/]+\/(?:search|papers|reading|review))\/?$/i.test(decodedPath);
  if (auxiliary && activeAuxiliaryRequests >= 2) {
    return res.set('Retry-After', '15').status(429).json({ error: '材料处理或自查繁忙，请稍后重试。' });
  }
  if (auxiliary) activeAuxiliaryRequests++;
  const targetUrl = `${config.aiService.url}/v2${req.url}`;
  const controller = new AbortController();

  res.on('close', () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });

  try {
    const fetchOpts = {
      method: req.method,
      headers: buildForwardHeaders(req),
      signal: controller.signal,
    };

    if (!['GET', 'HEAD'].includes(req.method)) {
      const contentType = String(req.headers['content-type'] || '');
      if (contentType.includes('application/json')) {
        fetchOpts.body = JSON.stringify(req.body ?? {});
      } else if (Buffer.isBuffer(req.body)) {
        fetchOpts.body = req.body;
      } else if (req.readable) {
        fetchOpts.body = Readable.toWeb(req);
        fetchOpts.duplex = 'half';
      }
    }

    const upstream = await fetch(targetUrl, fetchOpts);
    const respType = upstream.headers.get('content-type') || '';

    if (respType.includes('text/event-stream') && upstream.body) {
      res.status(upstream.status);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'private, no-store, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const nodeStream = Readable.fromWeb(upstream.body);
      nodeStream.on('error', (err) => {
        if (err.name !== 'AbortError') {
          logger.warn(`SSE upstream error: ${err.message}`);
        }
        if (!res.writableEnded) res.end();
      });
      nodeStream.pipe(res);
      return;
    }

    if (respType.includes('application/pdf') && upstream.body) {
      res.status(upstream.status).type('application/pdf').set('Cache-Control', 'private, no-store');
      const pdf = Readable.fromWeb(upstream.body);
      pdf.on('error', (err) => res.destroy(err));
      pdf.pipe(res);
      return;
    }

    const bodyText = await upstream.text();
    res.status(upstream.status);
    const retryAfter = upstream.headers.get('retry-after');
    if (retryAfter) res.setHeader('Retry-After', retryAfter);
    if (respType) res.setHeader('Content-Type', respType);
    res.send(bodyText);
  } catch (err) {
    if (err.name === 'AbortError') return;
    logger.error(`AI service proxy failed (${req.method} ${targetUrl})`, err);
    if (!res.headersSent) {
      res.status(502).json({ error: `AI 服务不可用: ${err.message}` });
    }
  } finally {
    if (auxiliary) activeAuxiliaryRequests--;
  }
});

module.exports = router;
