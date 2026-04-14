/**
 * SkillLoader - Parses SKILL.md files to extract structured skill definitions
 *
 * Parses:
 * - YAML frontmatter (name, version, description)
 * - Agent roster table (name -> definition file mapping)
 * - Phase sequence with agent assignments
 * - Checkpoint rules
 * - Reference files
 */

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

// Simple markdown table parser
function parseMarkdownTable(content) {
  const lines = content.split('\n');
  const table = [];
  let header = null;
  let inTable = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Check for table separator
    if (trimmed.match(/^\|[\s\-|]+\|$/)) {
      if (header) {
        inTable = true;
      }
      continue;
    }

    // Check if it's a table row (starts and ends with |)
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const cells = trimmed.slice(1, -1).split('|').map(c => c.trim());
      if (!header) {
        header = cells;
      } else if (inTable) {
        const row = {};
        header.forEach((h, i) => {
          row[h] = cells[i];
        });
        table.push(row);
      }
    } else if (inTable) {
      // End of table
      inTable = false;
      header = null;
    }
  }

  return table;
}

/**
 * Parse agent roster table from SKILL.md content
 * Table format: | # | Agent | Role | Phase |
 */
function parseAgentRoster(content) {
  const agents = new Map();
  const table = parseMarkdownTable(content);

  for (const row of table) {
    if (row['#'] && row['Agent']) {
      // Strip markdown formatting (backticks, bold/italic markers) from agent names
      // Use [`*~] to preserve underscores in agent names like bibliography_agent
      const agentName = row['Agent'].replace(/[`*~]/g, '').trim();
      const role = row['Role'] ? row['Role'].replace(/[`*~]/g, '').trim() : '';
      const phase = row['Phase'] ? row['Phase'].replace(/[`*~]/g, '').trim() : '';

      agents.set(agentName, {
        name: agentName,
        role: role,
        phase: phase,
        definitionFile: `agents/${agentName.replace(/_agent$/, '')}_agent.md`
      });
    }
  }

  return agents;
}

/**
 * Parse phase sequence from SKILL.md content
 * Extracts phases from the Orchestration Workflow ASCII flowchart
 */
function parsePhaseSequence(content) {
  const phases = [];
  const phasePattern = /=== Phase (\d+): (\w+) ===([\s\S]*?)(?==== Phase|\n\n[^=\n]+?\n===|$)/g;
  let match;

  while ((match = phasePattern.exec(content)) !== null) {
    const phaseNum = parseInt(match[1]);
    const phaseName = match[2].trim();
    const phaseContent = match[3];

    // Extract agents mentioned in this phase
    const agentRefs = [];
    const agentPattern = /\[(\w+_agent)\]/g;
    let agentMatch;
    while ((agentMatch = agentPattern.exec(phaseContent)) !== null) {
      agentRefs.push(agentMatch[1]);
    }

    // Check for checkpoint
    const hasCheckpoint = phaseContent.includes('CHECKPOINT');
    const checkpointType = hasCheckpoint ? 'devil_advocate' : null;

    // Check for user confirmation
    const hasUserConfirmation = phaseContent.includes('User confirmation') ||
                                phaseContent.includes('User confirms');

    // Check for parallel execution
    const hasParallel = phaseContent.includes('Parallel') ||
                        phaseContent.includes('parallel');

    phases.push({
      id: phaseNum,
      name: phaseName,
      agents: agentRefs,
      checkpoint: hasCheckpoint ? { type: checkpointType } : null,
      userConfirmation: hasUserConfirmation,
      parallel: hasParallel
    });
  }

  // Sort by phase number
  phases.sort((a, b) => a.id - b.id);
  return phases;
}

/**
 * Parse checkpoint rules from content
 */
function parseCheckpointRules(content) {
  const rules = [];
  const checkpointPattern = /CHECKPOINT (\d+).*?verdict:\s*(PASS\s*\/\s*)?([A-Z]+(?:\s*\/\s*[A-Z]+)*)/gi;
  let match;

  while ((match = checkpointPattern.exec(content)) !== null) {
    const phase = parseInt(match[1]);
    const verdicts = match[3].split(/\s*\/\s*/).map(v => v.trim());

    rules.push({
      phase: phase,
      type: 'devil_advocate',
      expectedVerdicts: verdicts,
      verdictField: 'verdict'
    });
  }

  return rules;
}

/**
 * Parse trigger keywords from SKILL.md
 */
function parseTriggerKeywords(content) {
  const keywords = [];

  // Look for trigger keywords section
  const triggerMatch = content.match(/## Trigger Conditions([\s\S]*?)(?=##|\Z)/);
  if (triggerMatch) {
    const triggerContent = triggerMatch[1];

    // Extract English keywords
    const englishMatch = triggerContent.match(/\*\*English\*\*:\s*([^\n]+)/i);
    if (englishMatch) {
      const kwList = englishMatch[1].split(/,\s*/);
      keywords.push(...kwList);
    }

    // Extract Chinese keywords
    const chineseMatch = triggerContent.match(/\*\*[\u4e00-\u9fa5]+\*\*:\s*([^\n]+)/i);
    if (chineseMatch) {
      const kwList = chineseMatch[1].split(/,\s*/);
      keywords.push(...kwList);
    }
  }

  return keywords;
}

/**
 * Parse reference files table from SKILL.md
 */
function parseReferenceFiles(content) {
  const references = new Map();

  const refMatch = content.match(/## Reference Files([\s\S]*?)(?=##|\Z)/);
  if (refMatch) {
    const table = parseMarkdownTable(refMatch[1]);
    for (const row of table) {
      if (row['Reference'] && row['Purpose']) {
        const refPath = row['Reference'];
        if (!refPath.startsWith('/')) {
          references.set(row['Purpose'].trim(), refPath);
        }
      }
    }
  }

  return references;
}

/**
 * Parse template files from SKILL.md
 */
function parseTemplates(content) {
  const templates = new Map();

  const templateMatch = content.match(/## Templates([\s\S]*?)(?=##|\Z)/);
  if (templateMatch) {
    const table = parseMarkdownTable(templateMatch[1]);
    for (const row of table) {
      if (row['Template'] && row['Purpose']) {
        templates.set(row['Template'].trim(), row['Purpose'].trim());
      }
    }
  }

  return templates;
}

/**
 * Parse revision loop rules from content
 */
function parseRevisionLoops(content) {
  const loops = [];

  // Find revision-related phases (Phase 6 in academic-paper)
  const revisionPattern = /Phase (\d+).*?Max.*?(\d+).*?revision/gi;
  let match;

  while ((match = revisionPattern.exec(content)) !== null) {
    loops.push({
      phase: parseInt(match[1]),
      maxIterations: parseInt(match[2])
    });
  }

  return loops;
}

/**
 * Main SkillLoader class
 */
class SkillLoader {
  /**
   * Load and parse a SKILL.md file
   * @param {string} skillDir - Path to skill directory (e.g., skills/academic-research-skills-main/deep-research)
   * @returns {Object} Parsed skill definition
   */
  static load(skillDir) {
    const skillPath = path.join(skillDir, 'SKILL.md');

    if (!fs.existsSync(skillPath)) {
      throw new Error(`SKILL.md not found at ${skillPath}`);
    }

    const content = fs.readFileSync(skillPath, 'utf-8');

    // Parse YAML frontmatter
    let metadata = {};
    const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---/);
    if (frontmatterMatch) {
      try {
        metadata = yaml.load(frontmatterMatch[1]) || {};
      } catch (e) {
        console.warn(`Failed to parse YAML frontmatter in ${skillPath}: ${e.message}`);
      }
    }

    // Get main content (after frontmatter)
    const mainContent = frontmatterMatch ? content.slice(frontmatterMatch[0].length).trim() : content;

    // Parse structured data
    const agents = parseAgentRoster(mainContent);
    const phases = parsePhaseSequence(mainContent);
    const checkpointRules = parseCheckpointRules(mainContent);
    const revisionLoops = parseRevisionLoops(mainContent);
    const references = parseReferenceFiles(mainContent);
    const templates = parseTemplates(mainContent);

    // Extract description from first paragraph if not in frontmatter
    const description = metadata.description ||
                       mainContent.match(/^#\s+(.+)/)?.[1] ||
                       '';

    return {
      name: metadata.name || path.basename(skillDir),
      description: description,
      version: metadata.version || metadata.metadata?.version || '1.0',
      basePath: skillDir,
      agents: agents,
      phases: phases,
      checkpointRules: checkpointRules,
      revisionLoops: revisionLoops,
      references: references,
      templates: templates,
      triggerKeywords: parseTriggerKeywords(mainContent)
    };
  }

  /**
   * Get the path to an agent definition file
   * @param {Object} skill - Skill definition
   * @param {string} agentName - Name of the agent
   * @returns {string} Absolute path to agent definition file
   */
  static getAgentPath(skill, agentName) {
    const agentDef = skill.agents.get(agentName);
    if (!agentDef) {
      throw new Error(`Agent ${agentName} not found in skill ${skill.name}`);
    }
    return path.join(skill.basePath, agentDef.definitionFile);
  }

  /**
   * Get all agent paths for a specific phase
   * @param {Object} skill - Skill definition
   * @param {number} phaseId - Phase ID
   * @returns {string[]} Array of agent definition file paths
   */
  static getAgentsForPhase(skill, phaseId) {
    const phase = skill.phases.find(p => p.id === phaseId);
    if (!phase) return [];

    return phase.agents.map(agentName => {
      const agentDef = skill.agents.get(agentName);
      return agentDef ? path.join(skill.basePath, agentDef.definitionFile) : null;
    }).filter(Boolean);
  }
}

module.exports = SkillLoader;
