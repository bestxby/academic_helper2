const express = require('express');
const JSZip = require('jszip');
const config = require('../config');
const {
  buildDocxBuffer,
  markdownToLatexBody,
  wrapLatexDocument,
} = require('../services/document-format');
const logger = require('../utils/logger');

const router = express.Router();

router.get('/research/jobs/:jobId/export', async (req, res) => {
  const { jobId } = req.params;
  const format = String(req.query.format || 'md').toLowerCase();
  if (!['md', 'docx', 'latex', 'bibtex'].includes(format)) {
    return res.status(400).json({ error: `不支持的导出格式: ${format}` });
  }

  try {
    const targetUrl = `${config.aiService.url}/v2/research/jobs/${encodeURIComponent(jobId)}/artifacts`;
    const upstream = await fetch(targetUrl, {
      headers: { 'X-User-Id': String(req.user.id) },
      signal: AbortSignal.timeout(15000),
    });
    if (!upstream.ok) {
      const errText = await upstream.text();
      return res.status(upstream.status).send(errText);
    }

    const data = await upstream.json();
    const job = data.job || {};
    const title = job.query || `Research Report ${jobId}`;
    const artifacts = Array.isArray(data.artifacts) ? data.artifacts : [];
    const reportArt = artifacts.find((a) => a.type === 'report_markdown');
    const bibArt = artifacts.find((a) => a.type === 'references_bibtex');
    const reportMd = reportArt?.content || '';
    const bibtex = bibArt?.content || '';

    if (format === 'bibtex') {
      res.setHeader('Content-Type', 'application/x-bibtex; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${jobId}-references.bib"`);
      return res.send(bibtex || '% No verified BibTeX entries available\n');
    }

    if (format === 'md') {
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${jobId}-report.md"`);
      return res.send(reportMd);
    }

    if (format === 'docx') {
      const buf = await buildDocxBuffer(reportMd, title);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${jobId}-report.docx"`);
      return res.send(buf);
    }

    // format === 'latex'
    const withoutRefs = reportMd.replace(/\n#{1,3}\s*(参考资料|参考文献|References)[\s\S]*$/i, '');
    const seenPapers = new Map();
    const evidenceKeys = new Map();
    const bibKeys = new Set(Array.from(bibtex.matchAll(/@\w+\s*\{\s*([^,\s]+),/g), m => m[1]));
    for (const [label, citation] of Object.entries(reportArt?.citation_map || {})) {
      if (!citation.paper_id) continue;
      if (!seenPapers.has(citation.paper_id)) {
        seenPapers.set(citation.paper_id, 'ref' + (seenPapers.size + 1));
      }
      const key = seenPapers.get(citation.paper_id);
      if (bibKeys.has(key)) evidenceKeys.set(label, key);
    }
    const body =
      markdownToLatexBody(withoutRefs, { citations: false }).replace(
        /\[(E\d{2,3})\]/g,
        (tag, label) => evidenceKeys.has(label) ? '\\cite{' + evidenceKeys.get(label) + '} ' + tag : tag
      ) + (bibtex ? '\n\n\\bibliographystyle{unsrt}\n\\bibliography{references}' : '');
    const tex = wrapLatexDocument(body, title);

    if (bibtex) {
      const zip = new JSZip();
      zip.file('report.tex', tex);
      zip.file('references.bib', bibtex);
      const buf = await zip.generateAsync({ type: 'nodebuffer' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${jobId}-latex.zip"`);
      return res.send(buf);
    }

    res.setHeader('Content-Type', 'application/x-tex; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${jobId}-report.tex"`);
    return res.send(tex);
  } catch (err) {
    logger.error(`V2 export failed (jobId=${jobId}, format=${format})`, err);
    return res.status(502).json({ error: `导出失败: ${err.message}` });
  }
});

module.exports = router;
