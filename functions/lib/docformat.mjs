import { extractRawText } from '../vendor/mammoth.mjs';
import JSZip from '../vendor/jszip.mjs';
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from '../vendor/docx.mjs';
import pdfParse from '../vendor/pdf.mjs';
import { AppError } from './http.mjs';

const decoder = new TextDecoder('utf-8', { fatal: false });
const encoder = new TextEncoder();

export async function parseUploadedDoc(bytes, originalName) {
  const ext = (originalName.match(/\.[^.]+$/) || [''])[0].toLowerCase();
  if (ext === '.docx') {
    const { value } = await extractRawText({ arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
    return { text: value.trim(), format: 'word' };
  }
  if (ext === '.tex') {
    return { text: decoder.decode(bytes), format: 'latex' };
  }
  if (ext === '.txt' || ext === '.md') {
    return { text: decoder.decode(bytes), format: 'word' };
  }
  throw new AppError('UNSUPPORTED_DOC', 400, '仅支持 .tex / .docx / .txt / .md 文件');
}

export async function extractPdfText(bytes) {
  const { text } = await pdfParse(bytes);
  return text;
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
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

export function markdownToLatexBody(markdown, { citations = false } = {}) {
  const lines = markdown.split(/\r?\n/);
  const out = [];

  const renderText = (text) => {
    const t = stripInlineMarkdown(text);
    if (citations) {
      return t
        .split(/(\[\d+\])/g)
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

export function wrapLatexDocument(body, title) {
  const titleBlock = title ? `\\title{${escapeLatex(title)}}\n\\date{}\n\\maketitle\n` : '';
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

export function buildBibtex(papers) {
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

function markdownToDocxParagraphs(markdown) {
  const paragraphs = [];
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) continue;

    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      const level = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][heading[1].length - 1];
      paragraphs.push(new Paragraph({ text: stripInlineMarkdown(heading[2]), heading: level }));
      continue;
    }
    const list = line.match(/^\s*[-*]\s+(.*)$/);
    if (list) {
      paragraphs.push(new Paragraph({ children: [new TextRun(stripInlineMarkdown(list[1]))], bullet: { level: 0 } }));
      continue;
    }
    paragraphs.push(new Paragraph({ children: [new TextRun(stripInlineMarkdown(line))], spacing: { after: 120 } }));
  }
  return paragraphs;
}

export async function buildDocxBytes(content, title) {
  const children = [];
  if (title) children.push(new Paragraph({ text: title, heading: HeadingLevel.TITLE }));
  children.push(...markdownToDocxParagraphs(content));
  const doc = new Document({ sections: [{ children }] });
  return base64ToBytes(await Packer.toBase64String(doc));
}

export async function buildLatexExport(content, { title, papers, latexSource = false }) {
  let body;
  if (latexSource) {
    body = content;
  } else if (papers?.length) {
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
    return {
      bytes: await zip.generateAsync({ type: 'uint8array' }),
      filename: 'related-work-latex.zip',
      contentType: 'application/zip',
    };
  }
  return { bytes: encoder.encode(tex), filename: 'document.tex', contentType: 'application/x-tex' };
}