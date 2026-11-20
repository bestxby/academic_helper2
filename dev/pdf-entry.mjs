// 打包入口：unpdf（serverless 版 pdfjs，内联 worker，兼容 Deno 边缘运行时）
import { extractText, getDocumentProxy } from 'unpdf';

export default async function pdfParse(bytes) {
  // pdfjs 会把 data 的 ArrayBuffer transfer 给 worker（detach 原 buffer），必须传副本
  const data = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes);
  const doc = await getDocumentProxy(data);
  const { text, totalPages } = await extractText(doc, { mergePages: true });
  return { numpages: totalPages, text };
}