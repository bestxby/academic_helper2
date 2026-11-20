import { load } from '../vendor/cheerio.mjs';

const ARXIV_API_URL = 'https://export.arxiv.org/api/query';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function arxivSearch(query, maxResults = 10, options = {}) {
  try {
    const trimmed = query.trim();
    const term = /\s/.test(trimmed) ? `"${trimmed}"` : trimmed;
    let searchQuery = `all:${term}`;
    if (options.dateFrom || options.dateTo) {
      const from = options.dateFrom ? options.dateFrom.replace(/-/g, '') + '0000' : '190001010000';
      const to = options.dateTo ? options.dateTo.replace(/-/g, '') + '2359' : '209912312359';
      searchQuery += `+AND+submittedDate:[${from}+TO+${to}]`;
    }
    const params = new URLSearchParams({
      search_query: searchQuery,
      start: '0',
      max_results: String(maxResults),
      sortBy: 'submittedDate',
      sortOrder: 'descending',
    });

    let response;
    for (let attempt = 0; attempt < 3; attempt++) {
      response = await fetch(`${ARXIV_API_URL}?${params}`, { signal: AbortSignal.timeout(20000) });
      if (response.status === 429 && attempt < 2) {
        await sleep((attempt + 1) * 3000);
        continue;
      }
      break;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const xml = await response.text();
    const $ = load(xml, { xmlMode: true });

    const papers = [];
    $('entry').each((_, entry) => {
      const el = $(entry);
      const authors = [];
      el.find('author name').each((_, a) => authors.push($(a).text().trim()));
      const categories = [];
      el.find('category').each((_, c) => categories.push($(c).attr('term')));
      const idUrl = el.find('id').first().text().trim();
      let pdfUrl = '';
      el.find('link').each((_, l) => {
        if ($(l).attr('title') === 'pdf') pdfUrl = $(l).attr('href') || '';
      });
      papers.push({
        title: el.find('title').first().text().replace(/\s+/g, ' ').trim(),
        authors,
        abstract: el.find('summary').first().text().replace(/\s+/g, ' ').trim(),
        published: el.find('published').first().text().trim(),
        updated: el.find('updated').first().text().trim(),
        categories,
        arxivId: idUrl.split('/abs/').pop(),
        pdfUrl,
        source: 'arxiv',
      });
    });
    return papers;
  } catch (err) {
    throw new Error(`Arxiv 搜索失败: ${err.message}`);
  }
}

function parseMetaText(text) {
  const parts = text.split(' - ');
  const authors = parts[0] ? parts[0].split(',').map((a) => a.trim()) : [];
  let year = '';
  let venue = '';
  if (parts[1]) {
    const yearMatch = parts[1].match(/\b(19|20)\d{2}\b/);
    year = yearMatch ? yearMatch[0] : '';
    venue = parts[1].replace(/\b(19|20)\d{2}\b/, '').replace(/,/g, '').trim();
  }
  return { authors, year, venue };
}

export async function scholarSearch(query, maxResults = 10, options = {}, mirrorUrl = 'https://scholar.lanfanshu.cn/') {
  try {
    const results = [];
    const pages = Math.ceil(maxResults / 10);

    for (let page = 0; page < pages; page++) {
      const params = new URLSearchParams({ q: query, start: String(page * 10), hl: 'zh-CN' });
      if (options.dateFrom) params.set('as_ylo', options.dateFrom.slice(0, 4));
      if (options.dateTo) params.set('as_yhi', options.dateTo.slice(0, 4));

      const response = await fetch(`${mirrorUrl}scholar?${params}`, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(15000),
        redirect: 'follow',
      });
      if (response.url.includes('/user/sign-in')) {
        throw new Error('镜像站要求登录，Google Scholar 暂不可用');
      }
      const html = await response.text();
      if (html.includes('/user/sign-in') && html.includes('登录')) {
        throw new Error('镜像站要求登录，Google Scholar 暂不可用');
      }
      const $ = load(html);

      $('.gs_r.gs_or.gs_scl').each((_, el) => {
        if (results.length >= maxResults) return false;
        const titleEl = $(el).find('.gs_rt a');
        const title = titleEl.text().trim();
        const link = titleEl.attr('href') || '';
        const { authors, year, venue } = parseMetaText($(el).find('.gs_a').text());
        const abstract = $(el).find('.gs_rs').text().trim();
        let citedBy = 0;
        $(el).find('.gs_fl a').each((_, a) => {
          const t = $(a).text();
          if (t.includes('被引用') || t.includes('Cited by')) {
            citedBy = parseInt(t.replace(/\D/g, ''), 10) || 0;
          }
        });
        if (title) {
          results.push({ title, authors, abstract, year, venue, citedBy, link, source: 'google_scholar' });
        }
      });

      if (page < pages - 1) await sleep(2000 + Math.random() * 3000);
    }
    return results;
  } catch (err) {
    throw new Error(`Google Scholar 搜索失败: ${err.message}`);
  }
}