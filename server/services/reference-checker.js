const axios = require('axios');
const cheerio = require('cheerio');
const config = require('../config');
const logger = require('../utils/logger');

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

async function checkReference(referenceText) {
  try {
    const query = extractSearchQuery(referenceText);
    const url = `${config.googleScholar.mirrorUrl}scholar`;

    const response = await axios.get(url, {
      params: { q: `"${query}"`, hl: 'zh-CN' },
      headers: { 'User-Agent': USER_AGENT },
      timeout: 15000,
    });

    const $ = cheerio.load(response.data);
    const firstResult = $('.gs_r.gs_or.gs_scl').first();

    if (firstResult.length === 0) {
      return {
        query,
        original: referenceText,
        status: 'not_found',
        message: '未在 Google Scholar 中找到匹配结果',
      };
    }

    const title = firstResult.find('.gs_rt a').text().trim();
    const metaText = firstResult.find('.gs_a').text();
    const citedByEl = firstResult.find('.gs_fl a').filter((_, a) => {
      return $(a).text().includes('被引用') || $(a).text().includes('Cited by');
    });
    const citedBy =
      parseInt(citedByEl.text().replace(/\D/g, ''), 10) || 0;
    const link = firstResult.find('.gs_rt a').attr('href') || '';

    const citeLink = firstResult.find('.gs_fl a').filter((_, a) => {
      return $(a).text().includes('引用') && !$(a).text().includes('被引用');
    });

    let bibtex = '';
    if (citeLink.length > 0) {
      try {
        bibtex = await fetchBibtex($, firstResult);
      } catch (_) {
        // bibtex fetch is best-effort
      }
    }

    const similarity = computeSimilarity(query.toLowerCase(), title.toLowerCase());
    const status = similarity > 0.6 ? 'found' : 'uncertain';

    return {
      query,
      original: referenceText,
      status,
      found: {
        title,
        meta: metaText,
        citedBy,
        link,
        bibtex,
      },
      message:
        status === 'found'
          ? '已确认：在 Google Scholar 中找到匹配结果'
          : '存疑：找到部分匹配但标题相似度较低',
    };
  } catch (err) {
    logger.error('Reference check failed', err);
    return {
      original: referenceText,
      status: 'error',
      message: `检查失败: ${err.message}`,
    };
  }
}

async function checkReferences(references) {
  const results = [];
  for (const ref of references) {
    const result = await checkReference(ref);
    results.push(result);
    await sleep(2000 + Math.random() * 2000);
  }
  return results;
}

function extractSearchQuery(text) {
  const cleaned = text
    .replace(/\[\d+\]\s*/, '')
    .replace(/\(\d{4}\)/, '')
    .replace(/,\s*vol\..*$/i, '')
    .replace(/,\s*pp\..*$/i, '')
    .trim();

  const parts = cleaned.split(/[.,]/);
  const titleCandidate = parts
    .find((p) => p.trim().length > 20) || parts[0];

  return titleCandidate.trim().slice(0, 200);
}

function computeSimilarity(a, b) {
  const setA = new Set(a.split(/\s+/));
  const setB = new Set(b.split(/\s+/));
  const intersection = new Set([...setA].filter((x) => setB.has(x)));
  const union = new Set([...setA, ...setB]);
  return intersection.size / union.size;
}

async function fetchBibtex($, resultEl) {
  // Best-effort: Google Scholar cite dialog requires JS, so we return empty
  return '';
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = { checkReference, checkReferences };
