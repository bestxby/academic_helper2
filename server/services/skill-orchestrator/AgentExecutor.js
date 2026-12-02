/**
 * AgentExecutor - Executes individual agents
 *
 * Loads agent definitions from .md files, builds system prompts,
 * and calls LLM to execute agent tasks.
 */

const fs = require('fs');
const path = require('path');
const { chat } = require('../llm');
const { loadPrompt } = require('../../utils/prompt-loader');
const logger = require('../../utils/logger');

// Section extraction patterns from agent markdown
const SECTION_PATTERNS = [
  { name: 'role', pattern: /^## Role Definition\n([\s\S]*?)(?=^## |(?![\s\S]))/m },
  { name: 'corePrinciples', pattern: /^## Core Principles\n([\s\S]*?)(?=^## |(?![\s\S]))/m },
  { name: 'process', pattern: /^## Process\n([\s\S]*?)(?=^## |(?![\s\S]))/m },
  { name: 'outputFormat', pattern: /^## Output Format\n([\s\S]*?)(?=^## |(?![\s\S]))/m },
  { name: 'qualityCriteria', pattern: /^## Quality Criteria\n([\s\S]*?)(?=^## |(?![\s\S]))/m },
  { name: 'socraticMode', pattern: /^## Socratic Mode[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m },
  { name: 'antiPatterns', pattern: /^## Anti-Patterns[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m },
  { name: 'synthesisMethods', pattern: /^## Synthesis Methods\n([\s\S]*?)(?=^## |(?![\s\S]))/m },
];

/**
 * Extract a section from agent markdown content
 */
function extractSection(content, sectionName) {
  const entry = SECTION_PATTERNS.find(s => s.name === sectionName);
  if (!entry) return null;

  const match = content.match(entry.pattern);
  if (!match || !match[1]) return null;
  return match[1].trim();
}

/**
 * Parse agent definition from markdown content
 */
function parseAgentDefinition(content) {
  return {
    role: extractSection(content, 'role'),
    corePrinciples: extractSection(content, 'corePrinciples'),
    process: extractSection(content, 'process'),
    outputFormat: extractSection(content, 'outputFormat'),
    qualityCriteria: extractSection(content, 'qualityCriteria'),
    socraticMode: extractSection(content, 'socraticMode'),
    antiPatterns: extractSection(content, 'antiPatterns'),
    synthesisMethods: extractSection(content, 'synthesisMethods'),
    raw: content
  };
}

/**
 * Build system prompt from agent definition
 */
function buildSystemPrompt(agentDef, references = [], context = {}) {
  const parts = [];

  // Role definition (required)
  if (agentDef.role) {
    parts.push(`# Role\n\n${agentDef.role}`);
  }

  // Core principles
  if (agentDef.corePrinciples) {
    parts.push(`\n# Core Principles\n\n${agentDef.corePrinciples}`);
  }

  // Anti-patterns (if any)
  if (agentDef.antiPatterns) {
    parts.push(`\n# Anti-Patterns (Avoid These)\n\n${agentDef.antiPatterns}`);
  }

  // Process steps
  if (agentDef.process) {
    parts.push(`\n# Process\n\n${agentDef.process}`);
  }

  // Socratic mode (if applicable)
  if (agentDef.socraticMode && context.mode === 'socratic') {
    parts.push(`\n# Socratic Mode\n\n${agentDef.socraticMode}`);
  }

  // Synthesis methods (if applicable)
  if (agentDef.synthesisMethods) {
    parts.push(`\n# Synthesis Methods\n\n${agentDef.synthesisMethods}`);
  }

  // Output format (required for most agents)
  if (agentDef.outputFormat) {
    parts.push(`\n# Output Format\n\n${agentDef.outputFormat}`);
  }

  // Quality criteria
  if (agentDef.qualityCriteria) {
    parts.push(`\n# Quality Standards\n\n${agentDef.qualityCriteria}`);
  }

  // References
  if (references.length > 0) {
    parts.push(`\n# Reference Documents\n\n${references.join('\n\n')}`);
  }

  return parts.join('\n');
}

/**
 * Extract artifacts from agent output based on output format
 */
function extractArtifacts(content, agentDef) {
  const artifacts = new Map();

  // For now, just store the raw content as the main artifact
  // In a more sophisticated implementation, we could parse the output format
  // and extract structured data

  artifacts.set('raw', content);

  // Try to extract verdict if present (common in checkpoint agents)
  const verdictMatch = content.match(/\*\*Verdict\*\*:\s*(\w+)/i) ||
                       content.match(/Verdict:\s*(\w+)/i);
  if (verdictMatch) {
    artifacts.set('verdict', verdictMatch[1].toUpperCase());
  }

  // Try to extract severity issues
  const severityMatches = content.match(/🔴\s*\*\*(CRITICAL|Critical)\*\*/gi);
  if (severityMatches) {
    artifacts.set('hasCritical', true);
  }

  return artifacts;
}

class AgentExecutor {
  /**
   * @param {Object} deps - Dependencies
   * @param {Object} deps.llm - LLM client (defaults to imported chat)
   * @param {Object} deps.promptLoader - Prompt loader (defaults to imported loadPrompt)
   */
  constructor(deps = {}) {
    this.llm = deps.llm || chat;
    this.promptLoader = deps.promptLoader || loadPrompt;
  }

  /**
   * Execute a single agent
   * @param {Object} request - Execution request
   * @param {string} request.agentPath - Absolute path to agent .md file
   * @param {string} request.userMessage - Current user input
   * @param {Map<string, any>} request.artifacts - Shared artifacts from previous phases
   * @param {string[]} request.referenceFiles - Array of reference file paths to load
   * @param {Object} request.options - Execution options
   * @param {number} request.options.temperature - LLM temperature
   * @param {number} request.options.maxTokens - Max tokens for LLM
   * @param {string} request.options.mode - Skill mode (full, socratic, quick, etc.)
   * @returns {Promise<Object>} Agent execution result
   */
  async execute(request) {
    const {
      agentPath,
      userMessage,
      artifacts = new Map(),
      referenceFiles = [],
      options = {}
    } = request;

    const startTime = Date.now();

    // Load agent definition
    if (!fs.existsSync(agentPath)) {
      throw new Error(`Agent definition not found: ${agentPath}`);
    }

    const agentContent = fs.readFileSync(agentPath, 'utf-8');
    const agentDef = parseAgentDefinition(agentContent);

    // Load reference files
    const references = [];
    for (const refPath of referenceFiles) {
      try {
        if (fs.existsSync(refPath)) {
          const refContent = fs.readFileSync(refPath, 'utf-8');
          references.push(`## ${path.basename(refPath)}\n\n${refContent}`);
        }
      } catch (e) {
        logger.warn(`Failed to load reference file ${refPath}: ${e.message}`);
      }
    }

    // Build context from previous artifacts
    const contextStr = this.buildContextString(artifacts);

    // Build system prompt
    const systemPrompt = buildSystemPrompt(agentDef, references, {
      mode: options.mode
    });

    // Build messages
    const messages = [
      { role: 'system', content: systemPrompt }
    ];

    // Add context if available
    if (contextStr) {
      messages.push({
        role: 'system',
        content: `\n# Context from Previous Phases\n\n${contextStr}`
      });
    }

    // Add user message
    messages.push({ role: 'user', content: userMessage });

    // Execute LLM call
    try {
      const result = await this.llm(messages, {
        temperature: options.temperature ?? 0.7,
        maxTokens: options.maxTokens ?? 4096
      });

      const duration = Date.now() - startTime;
      const extractedArtifacts = extractArtifacts(result, agentDef);

      return {
        content: result,
        artifacts: extractedArtifacts,
        metadata: {
          agentPath: agentPath,
          duration: duration,
          tokenUsage: null // Could track if LLM returns usage info
        }
      };
    } catch (error) {
      logger.error(`Agent execution failed: ${agentPath}`, error);
      throw error;
    }
  }

  /**
   * Build context string from artifacts
   */
  buildContextString(artifacts) {
    if (!artifacts || artifacts.size === 0) return '';

    const parts = [];

    // If artifacts is a Map
    if (artifacts instanceof Map) {
      for (const [key, value] of artifacts) {
        if (typeof value === 'string') {
          parts.push(`## ${key}\n\n${value}`);
        } else if (typeof value === 'object') {
          parts.push(`## ${key}\n\n${JSON.stringify(value, null, 2)}`);
        }
      }
    } else if (typeof artifacts === 'object') {
      // If artifacts is a plain object
      for (const [key, value] of Object.entries(artifacts)) {
        if (typeof value === 'string') {
          parts.push(`## ${key}\n\n${value}`);
        } else {
          parts.push(`## ${key}\n\n${JSON.stringify(value, null, 2)}`);
        }
      }
    }

    return parts.join('\n\n');
  }

  /**
   * Execute multiple agents in parallel
   * @param {Object[]} requests - Array of execution requests
   * @returns {Promise<Object[]>} Array of execution results
   */
  async executeParallel(requests) {
    const promises = requests.map(req => this.execute(req));
    return Promise.all(promises);
  }
}

module.exports = AgentExecutor;
