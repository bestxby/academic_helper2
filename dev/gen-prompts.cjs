// 重新生成 functions/lib/prompts.mjs：node dev/gen-prompts.cjs
const { loadPrompt } = require('../server/utils/prompt-loader');
const fs = require('fs');
const path = require('path');

const names = ['writing-polish-guide', 'reference-check'];
const entries = names.map((n) => `  ${JSON.stringify(n)}: ${JSON.stringify(loadPrompt(n))}`).join(',\n');
const out = `// 由 dev/gen-prompts.cjs 生成：内嵌解析后的提示词\nexport const PROMPTS = {\n${entries}\n};\n`;
fs.writeFileSync(path.resolve(__dirname, '../functions/lib/prompts.mjs'), out);
console.log('prompts.mjs written:', out.length, 'chars');