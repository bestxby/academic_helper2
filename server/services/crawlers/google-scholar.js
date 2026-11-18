const axios = require('axios');
const cheerio = require('cheerio');
const { HttpsProxyAgent } = require('https-proxy-agent');
const config = require('../../config');
const logger = require('../../utils/logger');

const proxyUrl = process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
const proxyAgent = proxyUrl ? new HttpsProxyAgent(proxyUrl) : undefined;

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

async function searchPapers(query, maxResults = 10, options = {}) {
  try {
    const results = [];
    const pages = Math.ceil(maxResults / 10);

    for (let page = 0; page < pages; page++) {
      const start = page * 10;
      const url = `${config.googleScholar.mirrorUrl}scholar`;

      const params = { q: query, start, hl: 'zh-CN' };
      if (options.dateFrom) params.as_ylo = options.dateFrom.slice(0, 4);
      if (options.dateTo) params.as_yhi = options.dateTo.slice(0, 4);

      const response = await axios.get(url, {
        params,
        headers: { 'User-Agent': USER_AGENT },
        timeout: 15000,
        httpsAgent: proxyAgent,
        proxy: false,
      });

      const finalUrl = response.request?.res?.responseUrl || '';
      if (finalUrl.includes('/user/sign-in')) {
        throw new Error('镜像站要求登录，Google Scholar 暂不可用');
      }

      const $ = cheerio.load(response.data);
      const items = $('.gs_r.gs_or.gs_scl');

      items.each((_, el) => {
        if (results.length >= maxResults) return false;

        const titleEl = $(el).find('.gs_rt a');
        const title = titleEl.text().trim();
        const link = titleEl.attr('href') || '';

        const metaText = $(el).find('.gs_a').text();
        const { authors, year, venue } = parseMetaText(metaText);

        const abstract = $(el).find('.gs_rs').text().trim();

        const citedByEl = $(el).find('.gs_fl a').filter((_, a) => {
          return $(a).text().includes('被引用');
        });
        const citedBy = parseInt(citedByEl.text().replace(/\D/g, ''), 10) || 0;

        if (title) {
          results.push({
            title,
            authors,
            abstract,
            year,
            venue,
            citedBy,
            link,
            source: 'google_scholar',
          });
        }
      });

      if (page < pages - 1) {
        await sleep(2000 + Math.random() * 3000);
      }
    }

    return results;
  } catch (err) {
    logger.error('Google Scholar search failed', err);
    throw new Error(`Google Scholar 搜索失败: ${err.message}`);
  }
}

function parseMetaText(text) {
  const parts = text.split(' - ');
  const authors = parts[0]
    ? parts[0].split(',').map((a) => a.trim())
    : [];

  let year = '';
  let venue = '';

  if (parts[1]) {
    const yearMatch = parts[1].match(/\b(19|20)\d{2}\b/);
    year = yearMatch ? yearMatch[0] : '';
    venue = parts[1].replace(/\b(19|20)\d{2}\b/, '').replace(/,/g, '').trim();
  }

  return { authors, year, venue };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = { searchPapers };
