const axios = require('axios');
const xml2js = require('xml2js');
const { HttpsProxyAgent } = require('https-proxy-agent');
const config = require('../../config');
const logger = require('../../utils/logger');

const proxyUrl = process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
const proxyAgent = proxyUrl ? new HttpsProxyAgent(proxyUrl) : undefined;

async function searchPapers(query, maxResults = 10, start = 0, options = {}) {
  try {
    const trimmed = query.trim();
    const term = /\s/.test(trimmed) ? `"${trimmed}"` : trimmed;
    let searchQuery = `all:${term}`;

    if (options.dateFrom || options.dateTo) {
      const from = options.dateFrom
        ? options.dateFrom.replace(/-/g, '') + '0000'
        : '190001010000';
      const to = options.dateTo
        ? options.dateTo.replace(/-/g, '') + '2359'
        : '209912312359';
      searchQuery += `+AND+submittedDate:[${from}+TO+${to}]`;
    }

    const params = {
      search_query: searchQuery,
      start,
      max_results: maxResults,
      sortBy: 'submittedDate',
      sortOrder: 'descending',
    };

    // Retry with exponential backoff for rate limiting (429)
    let response;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        response = await axios.get(config.arxiv.apiUrl, {
          params,
          timeout: 20000,
          httpsAgent: proxyAgent,
          proxy: false,
        });
        break;
      } catch (reqErr) {
        if (reqErr.response?.status === 429 && attempt < 2) {
          const wait = (attempt + 1) * 3000;
          logger.warn(`Arxiv rate limited (429), retrying in ${wait / 1000}s...`);
          await new Promise((r) => setTimeout(r, wait));
        } else {
          throw reqErr;
        }
      }
    }

    const parsed = await xml2js.parseStringPromise(response.data, {
      explicitArray: false,
    });

    const feed = parsed.feed;
    if (!feed.entry) {
      return [];
    }

    const entries = Array.isArray(feed.entry) ? feed.entry : [feed.entry];

    return entries.map((entry) => {
      const authors = Array.isArray(entry.author)
        ? entry.author.map((a) => a.name)
        : [entry.author.name];

      const categories = Array.isArray(entry.category)
        ? entry.category.map((c) => c.$.term)
        : [entry.category.$.term];

      const pdfLink = Array.isArray(entry.link)
        ? entry.link.find((l) => l.$.title === 'pdf')?.$.href
        : null;

      return {
        title: entry.title.replace(/\s+/g, ' ').trim(),
        authors,
        abstract: entry.summary.replace(/\s+/g, ' ').trim(),
        published: entry.published,
        updated: entry.updated,
        categories,
        arxivId: entry.id.split('/abs/').pop(),
        pdfUrl: pdfLink || '',
        source: 'arxiv',
      };
    });
  } catch (err) {
    logger.error('Arxiv search failed', err);
    throw new Error(`Arxiv 搜索失败: ${err.message}`);
  }
}

module.exports = { searchPapers };
