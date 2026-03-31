const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('./logger');

const promptCache = new Map();

function loadPrompt(skillName) {
  if (promptCache.has(skillName)) {
    return promptCache.get(skillName);
  }

  const filePath = path.join(config.paths.skills, `${skillName}.md`);

  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    promptCache.set(skillName, content);
    return content;
  } catch (err) {
    logger.error(`Failed to load prompt: ${skillName}`, err);
    throw new Error(`Prompt file not found: ${skillName}.md`);
  }
}

function clearCache() {
  promptCache.clear();
}

module.exports = { loadPrompt, clearCache };
