import { load } from '../vendor/cheerio.mjs';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function extractSearchQuery(text) {
  const cleaned = text
    .replace(/\[\d+\]\s*/, '')
    .replace(/\(\d{4}\)/, '')
    .replace(/,\s*vol\..*$/i, '')
    .replace(/,\s*pp\..*$/i, '')
    .trim();
  const parts = cleaned.split(/[.,]/);
  const titleCandidate = parts.find((p) => p.trim().length > 20) || parts[0];
  return titleCandidate.trim().slice(0, 200);
}

function computeSimilarity(a, b) {
  const setA = new Set(a.split(/\s+/));
  const setB = new Set(b.split(/\s+/));
  const intersection = new Set([...setA].filter((x) => setB.has(x)));
  const union = new Set([...setA, ...setB]);
  return intersection.size / union.size;
}

export async function checkReference(referenceText, mirrorUrl = 'https://scholar.lanfanshu.cn/') {
  try {
    const query = extractSearchQuery(referenceText);
    const params = new URLSearchParams({ q: `"${query}"`, hl: 'zh-CN' });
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
    const firstResult = $('.gs_r.gs_or.gs_scl').first();

    if (firstResult.length === 0) {
      return { query, original: referenceText, status: 'not_found', message: '未在 Google Scholar 中找到匹配结果' };
    }

    const title = firstResult.find('.gs_rt a').text().trim();
    const metaText = firstResult.find('.gs_a').text();
    let citedBy = 0;
    firstResult.find('.gs_fl a').each((_, a) => {
      const t = $(a).text();
      if (t.includes('被引用') || t.includes('Cited by')) citedBy = parseInt(t.replace(/\D/g, ''), 10) || 0;
    });
    const link = firstResult.find('.gs_rt a').attr('href') || '';

    const similarity = computeSimilarity(query.toLowerCase(), title.toLowerCase());
    const status = similarity > 0.6 ? 'found' : 'uncertain';

    return {
      query,
      original: referenceText,
      status,
      found: { title, meta: metaText, citedBy, link, bibtex: '' },
      message:
        status === 'found'
          ? '已确认：在 Google Scholar 中找到匹配结果'
          : '存疑：找到部分匹配但标题相似度较低',
    };
  } catch (err) {
    return { original: referenceText, status: 'error', message: `检查失败: ${err.message}` };
  }
}

export async function checkReferences(references, mirrorUrl, onResult, signal) {
  const results = [];
  for (let i = 0; i < references.length; i++) {
    if (signal?.aborted) break;
    const result = await checkReference(references[i], mirrorUrl);
    results.push(result);
    if (onResult) onResult(result, i);
    if (i < references.length - 1) await sleep(2000 + Math.random() * 2000);
  }
  return results;
}