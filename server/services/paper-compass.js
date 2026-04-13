/**
 * Paper Compass Service - Prerequisite learning path generator for papers
 *
 * Takes arXiv ID/link/PDF, produces an actionable prerequisite learning path.
 */

const path = require('path');
const fs = require('fs');
const config = require('../config');
const logger = require('../utils/logger');

// Paper compass skill path
const PAPER_COMPASS_SKILL = path.join(config.paths.skills, 'paper-compass', 'paper-compass');

// Template paths
const TEMPLATE_ZH = path.join(PAPER_COMPASS_SKILL, 'references', 'template.zh.md');
const TEMPLATE_EN = path.join(PAPER_COMPASS_SKILL, 'references', 'template.en.md');
const MEMORY_FORMAT = path.join(PAPER_COMPASS_SKILL, 'references', 'memory-format.md');
const RESOURCE_SOURCING = path.join(PAPER_COMPASS_SKILL, 'references', 'resource-sourcing.md');

/**
 * Normalize paper input to arXiv ID
 */
function normalizeArxivInput(input) {
  // Already just an ID like "2010.11929"
  if (/^\d{4}\.\d{4,5}$/.test(input)) {
    return { type: 'arxiv-id', id: input };
  }

  // arXiv URL formats
  const absMatch = input.match(/arxiv\.org\/abs\/(\d+\.\d+)/);
  if (absMatch) return { type: 'arxiv-id', id: absMatch[1] };

  const pdfMatch = input.match(/arxiv\.org\/pdf\/(\d+\.\d+)/);
  if (pdfMatch) return { type: 'arxiv-id', id: pdfMatch[1] };

  const htmlMatch = input.match(/arxiv\.org\/html\/(\d+\.\d+)/);
  if (htmlMatch) return { type: 'arxiv-id', id: htmlMatch[1] };

  // Local PDF
  if (input.endsWith('.pdf') && fs.existsSync(input)) {
    return { type: 'local-pdf', path: input };
  }

  return { type: 'unknown', raw: input };
}

/**
 * Parse memory file and classify user knowledge
 */
function parseMemory(memoryContent) {
  const levels = {
    mastered: [],
    familiar: [],
    basic: [],
    unknown: []
  };

  if (!memoryContent) return levels;

  const lines = memoryContent.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    // Format: "- Concept: level" or "- [x] Concept" or "| Concept | level |"
    let concept = null;
    let level = 'unknown';

    // Checklist format: "- [x] Concept" or "- [ ] Concept"
    const checklistMatch = trimmed.match(/^-\s*\[([ x])\]\s*(.+)/);
    if (checklistMatch) {
      concept = checklistMatch[2].trim();
      level = checklistMatch[1] === 'x' ? 'familiar' : 'unknown';
    }

    // Table format: "| Concept | level |"
    const tableMatch = trimmed.match(/^\|\s*([^|]+)\s*\|\s*(\w+)\s*\|/);
    if (tableMatch && !checklistMatch) {
      concept = tableMatch[1].trim();
      level = tableMatch[2].toLowerCase();
    }

    // Simple format: "- Concept: level" or "- Concept - level"
    if (!concept) {
      const simpleMatch = trimmed.match(/^-\s*(.+?)(?::\s*|\s+-\s+)(mastered|familiar|basic|unknown)$/i);
      if (simpleMatch) {
        concept = simpleMatch[1].trim();
        level = simpleMatch[2].toLowerCase();
      }
    }

    if (concept && levels[level]) {
      levels[level].push(concept);
    }
  }

  return levels;
}

/**
 * Generate timestamp-based filename
 */
function generateFilename(title, lang = 'zh') {
  const timestamp = new Date().toISOString().slice(0, 19).replace(/[:-]/g, '').replace('T', '--');
  const shortTitle = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 30);
  const suffix = lang === 'zh' ? 'learnpath' : 'learnpath';
  return `${timestamp}--paper-compass-${shortTitle}__${suffix}.md`;
}

/**
 * Get skill metadata
 */
function getSkillInfo() {
  return {
    name: 'paper-compass',
    description: 'Build prerequisite learning paths before reading a paper. Extract concepts, anchor evidence to sections, rank order and difficulty, recommend resources.',
    user_invocable: true,
    lang_param: true,
    memory_param: true,
    skillPath: PAPER_COMPASS_SKILL
  };
}

module.exports = {
  PAPER_COMPASS_SKILL,
  TEMPLATE_ZH,
  TEMPLATE_EN,
  MEMORY_FORMAT,
  RESOURCE_SOURCING,
  normalizeArxivInput,
  parseMemory,
  generateFilename,
  getSkillInfo
};
