// 本地探针：生成最小 PDF，验证 vendor/pdf.mjs（unpdf）与 extractPdfText
import pdfParse from '../functions/vendor/pdf.mjs';
import { extractPdfText } from '../functions/lib/docformat.mjs';
import { buildMinimalPdf } from './minimal-pdf.mjs';

const bytes = buildMinimalPdf([
  'References',
  '[1] Vaswani A, et al. Attention is All You Need. NeurIPS 2017.',
  '[2] Devlin J, et al. BERT: Pre-training of Deep Bidirectional Transformers. NAACL 2019.',
]);

const t0 = Date.now();
const result = await pdfParse(bytes);
console.log(`vendor pdfParse: ${Date.now() - t0}ms, numpages=${result.numpages}`);
console.log('text:', JSON.stringify(result.text));

const t1 = Date.now();
const text = await extractPdfText(bytes);
console.log(`extractPdfText: ${Date.now() - t1}ms, len=${text.length}`);
if (!text.includes('Attention is All You Need')) {
  console.error('FAIL: expected text not found');
  process.exit(1);
}
console.log('PDF probe OK');