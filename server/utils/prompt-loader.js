const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('./logger');

const promptCache = new Map();
const MAX_REF_DEPTH = 2; // Prevent infinite loops from circular references

/**
 * Recursively resolve skill references in prompt content.
 * Handles two formats:
 * 1. Single-line: "> xxx参考：`path/to/file.md`"
 * 2. Multi-line: "> xxx参考：" followed by ">   - `path`" lines
 * The referenced file content is loaded and embedded inline.
 */
function resolveReferences(content, currentPath, depth) {
  if (depth > MAX_REF_DEPTH) {
    return content;
  }

  // Helper to resolve a single reference path to absolute
  function resolvePath(refPath, refFilePath) {
    let absolutePath;
    if (refPath.startsWith('skills/')) {
      // refPath is like "skills/research-writing-skill-main/SKILL.md"
      // Strip "skills/" and join with skills base dir
      absolutePath = path.join(config.paths.skills, refPath.slice(7));
    } else if (refPath.startsWith('/')) {
      // Absolute path
      absolutePath = refPath;
    } else {
      // Relative path - resolve from current file's directory
      absolutePath = path.join(path.dirname(refFilePath), refPath);
    }
    return path.normalize(absolutePath);
  }

  // Helper to load and resolve a referenced file
  function loadReferencedFile(refPath, refFilePath) {
    const absolutePath = resolvePath(refPath, refFilePath);
    if (!fs.existsSync(absolutePath)) {
      logger.warn(`Referenced file not found: ${absolutePath}`);
      return null;
    }
    try {
      let refContent = fs.readFileSync(absolutePath, 'utf-8');
      return resolveReferences(refContent, absolutePath, depth + 1);
    } catch (err) {
      logger.warn(`Failed to load referenced file ${absolutePath}: ${err.message}`);
      return null;
    }
  }

  // Pattern 1: Multi-line references (must be processed first)
  // Matches: "> Title参考：" followed by ">   - `path`" lines
  const multiLinePattern = />\s*(.+?)参考：\s*\n((?:>+\s*[-*]\s*`[^`]+`\n*)+)/g;

  let resolved = content;
  let match;

  while ((match = multiLinePattern.exec(content)) !== null) {
    const [fullMatch, refName] = match;
    // Extract all paths from the multi-line block
    const pathPattern = /`([^`]+)`/g;
    const paths = [];
    let pathMatch;
    while ((pathMatch = pathPattern.exec(match[2])) !== null) {
      paths.push(pathMatch[1]);
    }

    // Load all referenced files and combine
    let combinedContent = '';
    const loadedFiles = [];
    for (const refPath of paths) {
      const refContent = loadReferencedFile(refPath, currentPath);
      if (refContent !== null) {
        combinedContent += refContent + '\n\n';
        loadedFiles.push(refPath);
      }
    }

    if (loadedFiles.length > 0) {
      const sectionMarker = `\n\n---\n## 【参考】${refName.trim()}\n（来源：${loadedFiles.join(', ')}）\n\n`;
      const sectionEnd = '\n--- 【参考内容结束】\n\n';
      resolved = resolved.replace(fullMatch, sectionMarker + combinedContent + sectionEnd);
    }
  }

  // Pattern 2: Single-line references with backticks on same line
  // Matches: "> xxx参考：`path/to/file.md`"
  const singleLinePattern = />\s*(.+?)参考：\s*`([^`]+)`/g;

  while ((match = singleLinePattern.exec(resolved)) !== null) {
    const [, refName, refPath] = match;
    const refContent = loadReferencedFile(refPath, currentPath);

    if (refContent !== null) {
      const absolutePath = resolvePath(refPath, currentPath);
      const sectionMarker = `\n\n---\n## 【参考】${refName.trim()}\n（来源：${path.relative(config.paths.skills, absolutePath)}）\n\n`;
      const sectionEnd = '\n--- 【参考内容结束】\n\n';
      resolved = resolved.replace(match[0], sectionMarker + refContent + sectionEnd);
    }
  }

  return resolved;
}

function loadPrompt(skillName, depth = 0) {
  // Use a cache key that includes depth to avoid caching resolved content at wrong depth
  const cacheKey = depth === 0 ? skillName : `${skillName}:${depth}`;

  if (promptCache.has(cacheKey)) {
    return promptCache.get(cacheKey);
  }

  const filePath = path.join(config.paths.skills, `${skillName}.md`);

  try {
    let content = fs.readFileSync(filePath, 'utf-8');

    // Resolve skill file references (only at top level, depth=0)
    if (depth < MAX_REF_DEPTH) {
      content = resolveReferences(content, filePath, depth);
    }

    promptCache.set(cacheKey, content);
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
