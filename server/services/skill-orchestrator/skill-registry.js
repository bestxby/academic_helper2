/**
 * SkillRegistry - Central registry for loaded skills (singleton with caching)
 *
 * Provides skill loading with caching to avoid re-parsing SKILL.md files.
 */

const path = require('path');
const SkillLoader = require('./SkillLoader');
const config = require('../../config');

class SkillRegistry {
  constructor() {
    this.skills = new Map();
    this.skillLoader = SkillLoader;
  }

  /**
   * Get skill by path, loading if not cached
   * @param {string} skillPath - Path relative to skills directory or absolute path
   * @returns {Object} Parsed skill definition
   */
  getSkill(skillPath) {
    // Resolve to absolute path
    let absolutePath;
    if (path.isAbsolute(skillPath)) {
      absolutePath = skillPath;
    } else if (skillPath.startsWith('skills/')) {
      absolutePath = path.join(config.paths.skills, skillPath.slice(7));
    } else {
      absolutePath = path.join(config.paths.skills, skillPath);
    }

    // Check cache
    if (this.skills.has(absolutePath)) {
      return this.skills.get(absolutePath);
    }

    // Load and cache
    const skill = SkillLoader.load(absolutePath);
    this.skills.set(absolutePath, skill);
    return skill;
  }

  /**
   * Get skill by name (searches loaded skills)
   * @param {string} name - Skill name
   * @returns {Object|null} Parsed skill definition or null
   */
  getSkillByName(name) {
    for (const skill of this.skills.values()) {
      if (skill.name === name) {
        return skill;
      }
    }
    return null;
  }

  /**
   * Get skill by trigger keyword
   * @param {string} keyword - Trigger keyword
   * @returns {Object|null} Matching skill or null
   */
  getSkillByKeyword(keyword) {
    for (const skill of this.skills.values()) {
      if (skill.triggerKeywords && skill.triggerKeywords.includes(keyword)) {
        return skill;
      }
    }
    return null;
  }

  /**
   * Preload a skill into cache
   * @param {string} skillPath - Path to skill directory
   * @returns {Object} Parsed skill definition
   */
  preload(skillPath) {
    return this.getSkill(skillPath);
  }

  /**
   * Preload common skills
   */
  preloadCommon() {
    const basePath = config.paths.skills;

    // Preload academic-research-skills
    try {
      this.preload(path.join(basePath, 'academic-research-skills-main', 'deep-research'));
      this.preload(path.join(basePath, 'academic-research-skills-main', 'academic-paper'));
      this.preload(path.join(basePath, 'academic-research-skills-main', 'academic-paper-reviewer'));
    } catch (e) {
      console.warn('Failed to preload academic-research-skills:', e.message);
    }

    // Preload research-writing-skill
    try {
      this.preload(path.join(basePath, 'research-writing-skill-main'));
      this.preload(path.join(basePath, 'research-writing-skill-main', 'skills', 'writing-core'));
    } catch (e) {
      console.warn('Failed to preload research-writing-skill:', e.message);
    }

    // Preload paper-compass
    try {
      this.preload(path.join(basePath, 'paper-compass', 'paper-compass'));
    } catch (e) {
      console.warn('Failed to preload paper-compass:', e.message);
    }
  }

  /**
   * Clear the registry cache
   */
  clearCache() {
    this.skills.clear();
  }

  /**
   * Get all loaded skills
   * @returns {Object[]} Array of skill definitions
   */
  getAllSkills() {
    return Array.from(this.skills.values());
  }

  /**
   * Check if a skill is loaded
   * @param {string} skillPath - Path to skill
   * @returns {boolean}
   */
  isLoaded(skillPath) {
    let absolutePath;
    if (path.isAbsolute(skillPath)) {
      absolutePath = skillPath;
    } else {
      absolutePath = path.join(config.paths.skills, skillPath);
    }
    return this.skills.has(absolutePath);
  }
}

// Singleton instance
const registry = new SkillRegistry();

module.exports = registry;
