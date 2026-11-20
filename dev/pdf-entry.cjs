// 打包入口：固定 pdf.js 版本，避免 pdf-parse 的动态 require
const PDFJS = require('../node_modules/pdf-parse/lib/pdf.js/v1.10.100/build/pdf.js');
PDFJS.disableWorker = true;

function renderPage(pageData) {
  return pageData.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false })
    .then((textContent) => {
      let lastY;
      let text = '';
      for (const item of textContent.items) {
        if (lastY == item.transform[5] || !lastY) text += item.str;
        else text += '\n' + item.str;
        lastY = item.transform[5];
      }
      return text;
    });
}

async function pdfParse(dataBuffer, max = 0) {
  const doc = await PDFJS.getDocument(dataBuffer);
  const counter = max <= 0 ? doc.numPages : Math.min(max, doc.numPages);
  let text = '';
  for (let i = 1; i <= counter; i++) {
    const pageText = await doc.getPage(i).then(renderPage).catch(() => '');
    text = `${text}\n\n${pageText}`;
  }
  const result = { numpages: doc.numPages, text };
  doc.destroy();
  return result;
}

module.exports = pdfParse;