/**
 * CheckpointManager - Evaluates checkpoint gates
 *
 * Handles:
 * - Devil's advocate verdict evaluation (PASS/REVISE/CRITICAL)
 * - User confirmation gates
 * - Revision loop decision
 */

const logger = require('../../utils/logger');

/**
 * Evaluate devil's advocate checkpoint verdict
 */
function evaluateDevilsAdvocate(output, rule) {
  const content = typeof output === 'string' ? output : output.content;
  const artifacts = output.artifacts || new Map();

  // Extract verdict from output
  let verdict = artifacts.get('verdict');

  if (!verdict) {
    // Try to parse from text
    const verdictMatch = content.match(/\*\*Verdict\*\*:\s*(\w+)/i) ||
                         content.match(/Verdict:\s*(\w+)/i) ||
                         content.match(/verdict["\s:]+(\w+)/i);
    if (verdictMatch) {
      verdict = verdictMatch[1].toUpperCase();
    }
  }

  // Check for CRITICAL issues
  const hasCritical = artifacts.get('hasCritical') ||
                      content.includes('CRITICAL') ||
                      content.includes('Critical');

  const result = {
    canProceed: false,
    verdict: verdict || 'UNKNOWN',
    type: 'devil_advocate'
  };

  if (verdict === 'PASS') {
    result.canProceed = true;
    result.feedback = 'Checkpoint passed';
  } else if (verdict === 'REVISE') {
    if (hasCritical && rule.blockingSeverities?.includes('Critical')) {
      result.canProceed = false;
      result.feedback = 'Critical issues found. Must revise before proceeding.';
      result.blockingIssues = extractCriticalIssues(content);
    } else {
      result.canProceed = true;
      result.feedback = 'Suggestions provided but not blocking';
    }
  } else if (verdict === 'BLOCKED' || hasCritical) {
    result.canProceed = false;
    result.feedback = 'Pipeline blocked due to critical issues';
    result.blockingIssues = extractCriticalIssues(content);
  } else {
    // Unknown verdict - for research mode, proceed with caution
    result.canProceed = true;
    result.feedback = 'Unable to determine verdict. Proceeding with caution.';
    result.verdict = 'UNKNOWN';
  }

  return result;
}

/**
 * Extract critical issues from content
 */
function extractCriticalIssues(content) {
  const issues = [];
  const lines = content.split('\n');

  let inCriticalSection = false;
  for (const line of lines) {
    if (line.includes('CRITICAL') || line.includes('Critical')) {
      inCriticalSection = true;
    }

    if (inCriticalSection && line.trim().startsWith('-')) {
      issues.push(line.trim());
    }

    // End of critical section (empty line followed by non-list)
    if (inCriticalSection && line.trim() === '' &&
        lines[lines.indexOf(line) + 1]?.trim().startsWith('#')) {
      inCriticalSection = false;
    }
  }

  return issues;
}

/**
 * Evaluate user confirmation checkpoint
 */
function evaluateUserConfirmation(rule, phaseOutput) {
  return {
    canProceed: false,
    verdict: 'PENDING',
    type: 'user_confirmation',
    requiresUserConfirmation: true,
    confirmationPrompt: rule.prompt ||
      'Please review the output above and confirm to proceed.',
    feedback: null,
    blockingIssues: []
  };
}

/**
 * Evaluate revision loop checkpoint
 */
function evaluateRevisionLoop(output, rule, loopState) {
  const content = typeof output === 'string' ? output : output.content;
  const artifacts = output.artifacts || new Map();

  // Extract revision verdict
  let verdict = artifacts.get('verdict') ||
                content.match(/\*\*Verdict\*\*:\s*(\w+)/i)?.[1] ||
                content.match(/Verdict:\s*(\w+)/i)?.[1];

  // Common verdict patterns for revision decisions
  const acceptVerdicts = ['ACCEPT', 'ACCEPTED', 'PASS', 'APPROVED'];
  const minorRevisionVerdicts = ['MINOR_REVISION', 'MINOR', 'MINOR_REVISE'];
  const majorRevisionVerdicts = ['MAJOR_REVISION', 'MAJOR', 'MAJOR_REVISE'];
  const rejectVerdicts = ['REJECT', 'REJECTED'];

  let decision = 'UNKNOWN';

  if (verdict) {
    const upperVerdict = verdict.toUpperCase();
    if (acceptVerdicts.includes(upperVerdict)) decision = 'ACCEPT';
    else if (minorRevisionVerdicts.some(v => upperVerdict.includes(v))) decision = 'MINOR_REVISION';
    else if (majorRevisionVerdicts.some(v => upperVerdict.includes(v))) decision = 'MAJOR_REVISION';
    else if (rejectVerdicts.includes(upperVerdict)) decision = 'REJECT';
  }

  const result = {
    canProceed: false,
    verdict: decision,
    type: 'revision_loop',
    phase: rule.phase,
    maxIterations: rule.maxIterations,
    currentIteration: loopState.iteration
  };

  if (decision === 'ACCEPT') {
    result.canProceed = true;
    result.feedback = 'Revision accepted. Proceeding to next phase.';
  } else if (decision === 'MINOR_REVISION' || decision === 'MAJOR_REVISION') {
    if (loopState.iteration < rule.maxIterations) {
      result.canProceed = true;
      result.shouldRevise = true;
      result.feedback = `${decision} recommended. Proceeding with revision.`;
    } else {
      result.canProceed = true;
      result.shouldRevise = false;
      result.unresolvedIssues = 'Max revision iterations reached. Acknowledging as limitations.';
      result.feedback = 'Max revision iterations reached. Issues will be noted as limitations.';
    }
  } else if (decision === 'REJECT') {
    result.canProceed = true;
    result.shouldRevise = false;
    result.unresolvedIssues = 'Paper rejected.';
    result.feedback = 'Paper rejected. Proceeding with acknowledgment.';
  } else {
    // Unknown - assume minor revision to be safe
    result.canProceed = true;
    result.shouldRevise = true;
    result.feedback = 'Unable to determine verdict. Proceeding with minor revision.';
  }

  return result;
}

class CheckpointManager {
  constructor() {
    this.logger = logger;
  }

  /**
   * Evaluate a checkpoint gate
   * @param {Object} rule - Checkpoint rule
   * @param {Object} agentOutput - Output from the checkpoint agent
   * @param {Object} context - Execution context
   * @returns {Promise<Object>} Checkpoint evaluation result
   */
  async evaluate(rule, agentOutput, context = {}) {
    try {
      switch (rule.type) {
        case 'devil_advocate':
          return evaluateDevilsAdvocate(agentOutput, rule);

        case 'user_confirmation':
          return evaluateUserConfirmation(rule, agentOutput);

        case 'revision_loop':
          return evaluateRevisionLoop(
            agentOutput,
            rule,
            context.loopState || { iteration: 0 }
          );

        default:
          this.logger.warn(`Unknown checkpoint type: ${rule.type}`);
          return {
            canProceed: true,
            verdict: 'UNKNOWN',
            feedback: `Unknown checkpoint type: ${rule.type}`,
            blockingIssues: []
          };
      }
    } catch (error) {
      this.logger.error('Checkpoint evaluation error:', error);
      return {
        canProceed: false,
        verdict: 'ERROR',
        feedback: `Checkpoint evaluation failed: ${error.message}`,
        blockingIssues: []
      };
    }
  }

  /**
   * Evaluate multiple checkpoint rules for a phase
   * @param {Object[]} rules - Array of checkpoint rules
   * @param {Object} agentOutput - Output from the checkpoint agent
   * @param {Object} context - Execution context
   * @returns {Promise<Object>} Combined evaluation result
   */
  async evaluateMultiple(rules, agentOutput, context = {}) {
    const results = [];

    for (const rule of rules) {
      const result = await this.evaluate(rule, agentOutput, context);
      results.push(result);
    }

    // Return first blocking result, or first result if none are blocking
    const blocking = results.find(r => !r.canProceed);
    return blocking || results[0] || {
      canProceed: true,
      verdict: 'PASS',
      feedback: 'No checkpoints defined'
    };
  }

  /**
   * Check if a checkpoint requires user input
   * @param {Object} result - Checkpoint evaluation result
   * @returns {boolean}
   */
  requiresUserConfirmation(result) {
    return result.type === 'user_confirmation' ||
           result.requiresUserConfirmation === true;
  }

  /**
   * Parse verdict from agent output text
   * @param {string} content - Agent output text
   * @returns {string|null} Extracted verdict
   */
  static parseVerdict(content) {
    const patterns = [
      /\*\*Verdict\*\*:\s*(\w+)/i,
      /Verdict:\s*(\w+)/i,
      /verdict["\s:]+(\w+)/i,
      /\*\*Decision\*\*:\s*(\w+)/i,
      /Decision:\s*(\w+)/i
    ];

    for (const pattern of patterns) {
      const match = content.match(pattern);
      if (match) {
        return match[1].toUpperCase();
      }
    }

    return null;
  }
}

module.exports = CheckpointManager;
