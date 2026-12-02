import { Cite, plugins } from '@citation-js/core';
import '@citation-js/plugin-bibtex';
import '@citation-js/plugin-csl';
import gb from './gb.csl?raw';
import ieee from './ieee.csl?raw';
import zh from './zh.xml?raw';

const config = plugins.config.get('@csl');
config.styles.add('gb', gb);
config.styles.add('ieee', ieee);
config.locales.add('zh-CN', zh);

function author(name) {
  if (typeof name !== 'string') return name;
  if (/[\u3400-\u9fff]|consortium|group|team/i.test(name)) return { literal: name };
  if (name.includes(',')) {
    const [family, ...parts] = name.split(',');
    return { family: family.trim(), given: parts.join(',').trim() };
  }
  const parts = name.trim().split(/\s+/);
  return { family: parts.pop(), given: parts.join(' ') };
}

export function bibliography(sources, papers, style) {
  const missing = [];
  const entries = sources.map((source, i) => {
    const title = source.paper_title || source.title || '';
    const paper = papers.find(p => p.paper_id === source.paper_id || (title && p.title.toLowerCase() === title.toLowerCase())) || {};
    const s = { ...source, ...paper };
    const meta = String(s.meta || '').split(/\s+[-–]\s+/);
    let names = s.authors || [];
    if (!names.length && s.authors_json) { try { names = JSON.parse(s.authors_json); } catch { names = []; } }
    if (!names.length && meta.length > 1 && !/[…]|\.\.\.|et al\b/i.test(meta[0])) {
      names = meta[0].split(/,\s*/).map(n => n.trim()).filter(Boolean);
    }
    const year = Number(s.year || s.paper_year || s.meta?.match(/\b(19\d{2}|20\d{2})\b/)?.[1]);
    const citedVenue = meta.length > 1 ? meta[1].replace(/,?\s*\b(?:19|20)\d{2}\b\s*$/, '').trim() : '';
    const venue = String(s.venue || (citedVenue.includes('…') || citedVenue.includes('...') ? '' : citedVenue));
    const type = s.type || (/journal|transactions|letters|期刊|学报/i.test(venue) ? 'article-journal'
      : /conference|symposium|proceedings|workshop|会议/i.test(venue) ? 'paper-conference'
      : s.arxiv_id ? 'article' : 'document');
    if (!names.length || !year || !venue || type === 'document') missing.push(i + 1);
    return { id:'ref' + (i+1), 'citation-key':'ref' + (i+1), title:s.title || title, type,
      ...(style === 'bibtex' && type === 'document' && venue ? {note:venue} : {}),
      author:names.map(author), ...(year ? { issued:{ 'date-parts':[[year]] } } : {}),
      ...(venue ? {'container-title':venue} : {}), ...(s.doi ? {DOI:s.doi} : {}),
      ...(s.source_url || s.link ? {URL:s.source_url || s.link} : {}),
      ...(s.arxiv_id ? { archive:'arXiv', archive_location:s.arxiv_id } : {}) };
  });
  const cite = new Cite(entries);
  const text = style === 'bibtex' ? cite.format('bibtex') : cite.format('bibliography', { format:'text', template:style, lang:style === 'gb' ? 'zh-CN' : 'en-US' });
  return { text, warning:missing.length ? '第 ' + missing.join('、') + ' 条的作者、年份、出版信息或文献类型有待核实，请按原文补全。' : '' };
}
