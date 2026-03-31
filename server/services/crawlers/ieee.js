const axios = require('axios');
const cheerio = require('cheerio');
const config = require('../../config');
const logger = require('../../utils/logger');

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

async function searchPapers(query, maxResults = 10, options = {}) {
  try {
    const url = `${config.ieee.url}/rest/search`;

    const body = {
      newsearch: true,
      queryText: query,
      highlight: true,
      returnFacets: ['ALL'],
      returnType: 'SEARCH',
      rowsPerPage: maxResults,
      pageNumber: 1,
    };

    if (options.dateFrom || options.dateTo) {
      const yearFrom = options.dateFrom ? options.dateFrom.slice(0, 4) : '1900';
      const yearTo = options.dateTo ? options.dateTo.slice(0, 4) : new Date().getFullYear().toString();
      body.ranges = [`${yearFrom}_${yearTo}_Year`];
    }

    const response = await axios.post(
      url,
      body,
      {
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/json',
          Origin: config.ieee.url,
          Referer: `${config.ieee.url}/search/searchresult.jsp`,
        },
        timeout: 15000,
      }
    );

    const records = response.data.records || [];

    return records.map((record) => ({
      title: (record.articleTitle || '').replace(/<[^>]*>/g, ''),
      authors: record.authors
        ? record.authors.map((a) => a.preferredName || a.normalizedName || '')
        : [],
      abstract: (record.abstract || '').replace(/<[^>]*>/g, ''),
      year: record.publicationYear || '',
      doi: record.doi || '',
      publicationTitle: record.publicationTitle || '',
      articleNumber: record.articleNumber || '',
      link: record.documentLink
        ? `${config.ieee.url}${record.documentLink}`
        : '',
      citedBy: record.citationCount || 0,
      source: 'ieee',
    }));
  } catch (err) {
    logger.error('IEEE search failed', err);
    throw new Error(`IEEE 搜索失败: ${err.message}`);
  }
}

module.exports = { searchPapers };
