const fs = require('fs');
const path = require('path');
const mammoth = require('mammoth');
const JSZip = require('jszip');
const { Document, Packer, Paragraph, TextRun, HeadingLevel } = require('docx');

async function parseUploadedDoc(filePath, originalName) {
  const ext = path.extname(originalName).toLowerCase();
  if (ext === '.docx') {
    const { value } = await mammoth.extractRawText({ path: filePath });
    return { text: value.trim(), format: 'word' };
  }
  if (ext === '.tex') {
    return { text: fs.readFileSync(filePath, 'utf-8'), format: 'latex' };
  }
  if (ext === '.txt' || ext === '.md') {
    return { text: fs.readFileSync(filePath, 'utf-8'), format: 'word' };
  }
  throw new Error('仅支持 .tex / .docx / .txt / .md 文件');
}

function escapeLatex(text) {
  return text
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%$#_{}])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}');
}

function stripInlineMarkdown(text) {
  return text
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
}

// Markdown → LaTeX 正文；[n] 引用转为 \cite{refn}
function markdownToLatexBody(markdown, { citations = false } = {}) {
  const lines = markdown.split(/\r?\n/);
  const out = [];

  const renderText = (text) => {
    let t = stripInlineMarkdown(text);
    if (citations) {
      const parts = t.split(/(\[\d+\])/g);
      return parts
        .map((p) => (/^\[\d+\]$/.test(p) ? `\\cite{ref${p.slice(1, -1)}}` : escapeLatex(p)))
        .join('');
    }
    return escapeLatex(t);
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      out.push('');
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      const cmd = ['section', 'subsection', 'subsubsection'][heading[1].length - 1];
      out.push(`\\${cmd}*{${renderText(heading[2])}}`);
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) continue;
    const list = line.match(/^\s*[-*]\s+(.*)$/);
    if (list) {
      out.push(`\\noindent\\textbullet~${renderText(list[1])}\\par`);
      continue;
    }
    out.push(renderText(line));
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function wrapLatexDocument(body, title) {
  const titleBlock = title
    ? `\\title{${escapeLatex(title)}}\n\\date{}\n\\maketitle\n`
    : '';
  return [
    '\\documentclass[12pt]{ctexart}',
    '\\usepackage[margin=2.5cm]{geometry}',
    '\\usepackage{amsmath,amssymb}',
    '\\usepackage{cite}',
    '\\begin{document}',
    titleBlock,
    body,
    '\\end{document}',
    '',
  ].join('\n');
}

function buildBibtex(papers) {
  return papers
    .map((p, i) => {
      const year = p.year || (p.published ? String(p.published).slice(0, 4) : '');
      const authors = (p.authors || []).join(' and ');
      const id = p.arxivId ? `arXiv:${p.arxivId}` : p.source || '';
      return [
        `@article{ref${i + 1},`,
        `  title={{${p.title || ''}}},`,
        `  author={${authors}},`,
        `  journal={arXiv preprint ${id}},`,
        `  year={${year}},`,
        '}',
      ].join('\n');
    })
    .join('\n\n');
}

// Markdown → docx 段落
function markdownToDocxParagraphs(markdown) {
  const paragraphs = [];
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) continue;

    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      const level = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][
        heading[1].length - 1
      ];
      paragraphs.push(
        new Paragraph({ text: stripInlineMarkdown(heading[2]), heading: level })
      );
      continue;
    }
    const list = line.match(/^\s*[-*]\s+(.*)$/);
    if (list) {
      paragraphs.push(
        new Paragraph({ children: [new TextRun(stripInlineMarkdown(list[1]))], bullet: { level: 0 } })
      );
      continue;
    }
    paragraphs.push(
      new Paragraph({ children: [new TextRun(stripInlineMarkdown(line))], spacing: { after: 120 } })
    );
  }
  return paragraphs;
}

async function buildDocxBuffer(content, title) {
  const children = [];
  if (title) {
    children.push(new Paragraph({ text: title, heading: HeadingLevel.TITLE }));
  }
  children.push(...markdownToDocxParagraphs(content));
  const doc = new Document({ sections: [{ children }] });
  return Packer.toBuffer(doc);
}

async function buildLatexExport(content, { title, papers, latexSource = false }) {
  let body;
  if (latexSource) {
    body = content;
  } else if (papers?.length) {
    // 参考文献交由 .bib 管理，去掉 Markdown 中的文献列表章节
    const withoutRefs = content.replace(/\n#{1,3}\s*(参考文献|References)[\s\S]*$/i, '');
    body =
      markdownToLatexBody(withoutRefs, { citations: true }) +
      '\n\n\\bibliographystyle{plain}\n\\bibliography{references}';
  } else {
    body = markdownToLatexBody(content);
  }
  const tex = wrapLatexDocument(body, title);

  if (papers?.length) {
    const zip = new JSZip();
    zip.file('related-work.tex', tex);
    zip.file('references.bib', buildBibtex(papers));
    return { buffer: await zip.generateAsync({ type: 'nodebuffer' }), filename: 'related-work-latex.zip', contentType: 'application/zip' };
  }
  return { buffer: Buffer.from(tex, 'utf-8'), filename: 'document.tex', contentType: 'application/x-tex' };
}

module.exports = {
  parseUploadedDoc,
  markdownToLatexBody,
  wrapLatexDocument,
  buildBibtex,
  buildDocxBuffer,
  buildLatexExport,
};