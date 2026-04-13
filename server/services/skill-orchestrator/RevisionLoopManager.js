/**
 * RevisionLoopManager - Manages revision loops with max iteration limits
 *
 * Tracks revision iterations and determines when to continue or stop.
 */

const logger = require('../../utils/logger');

/**
 * Check if a verdict indicates revision is needed
 */
function verdictIndicatesRevision(verdict) {
  if (!verdict) return true; // Default to revision if unknown

  const upperVerdict = verdict.toUpperCase();

  // Accept verdicts - no revision needed
  if (upperVerdict === 'ACCEPT' ||
      upperVerdict === 'PASS' ||
      upperVerdict === 'APPROVED') {
    return false;
  }

  // Reject verdicts - typically stop pipeline
  if (upperVerdict === 'REJECT' || upperVerdict === 'REJECTED') {
    return false;
  }

  // Revision verdicts - revision needed
  if (upperVerdict.includes('MINOR') ||
      upperVerdict.includes('MAJOR') ||
      upperVerdict.includes('REVISION') ||
      upperVerdict === 'REVISE') {
    return true;
  }

  // Unknown - default to revision to be safe
  return true;
}

class RevisionLoopManager {
  /**
   * @param {number} maxIterations - Maximum revision iterations allowed
   */
  constructor(maxIterations = 2) {
    this.maxIterations = maxIterations;
    this.currentIteration = 0;
    this.phaseLoops = new Map(); // Track per-phase loops
    this.history = []; // Track revision history
  }

  /**
   * Check if another revision is allowed
   * @returns {boolean}
   */
  canRevise() {
    return this.currentIteration < this.maxIterations;
  }

  /**
   * Record a revision iteration
   * @param {Object} output - Agent output from this iteration
   * @param {number} phaseId - Current phase ID
   */
  recordIteration(output, phaseId = null) {
    this.currentIteration++;

    if (phaseId !== null) {
      const current = this.phaseLoops.get(phaseId) || 0;
      this.phaseLoops.set(phaseId, current + 1);
    }

    this.history.push({
      iteration: this.currentIteration,
      phaseId: phaseId,
      verdict: output?.artifacts?.get('verdict') ||
               output?.content?.match(/Verdict:\s*(\w+)/i)?.[1],
      timestamp: new Date().toISOString()
    });

    logger.info(`Revision loop iteration recorded: ${this.currentIteration}/${this.maxIterations}`);
  }

  /**
   * Determine if we should revise based on verdict
   * @param {string} verdict - Decision verdict (Accept, Minor Revision, Major Revision, Reject)
   * @returns {Object} Decision object
   */
  shouldRevise(verdict) {
    const needsRevision = verdictIndicatesRevision(verdict);

    const decision = {
      proceed: true,
      revise: false,
      stop: false,
      reason: '',
      iteration: this.currentIteration,
      maxIterations: this.maxIterations
    };

    if (!needsRevision) {
      // Accept, Pass, Reject - stop the loop
      decision.revise = false;
      decision.stop = verdict?.toUpperCase() === 'REJECT';
      decision.reason = verdict?.toUpperCase() === 'REJECT'
        ? 'Paper rejected'
        : 'Revision accepted or passed';
      return decision;
    }

    // Revision needed
    if (this.canRevise()) {
      decision.revise = true;
      decision.reason = `${verdict} - proceeding with revision`;
    } else {
      // Max iterations reached
      decision.revise = false;
      decision.proceed = true; // But continue pipeline, not abort
      decision.reason = 'Max revision iterations reached - acknowledging as limitations';
    }

    return decision;
  }

  /**
   * Reset for a new revision cycle (e.g., new pipeline run)
   */
  reset() {
    this.currentIteration = 0;
    this.phaseLoops.clear();
    this.history = [];
  }

  /**
   * Reset only for a specific phase
   * @param {number} phaseId - Phase ID to reset
   */
  resetPhase(phaseId) {
    const current = this.phaseLoops.get(phaseId) || 0;
    this.currentIteration = Math.max(0, this.currentIteration - current);
    this.phaseLoops.delete(phaseId);
  }

  /**
   * Get iteration count for a specific phase
   * @param {number} phaseId - Phase ID
   * @returns {number}
   */
  getPhaseIterations(phaseId) {
    return this.phaseLoops.get(phaseId) || 0;
  }

  /**
   * Get remaining revision iterations
   * @returns {number}
   */
  getRemainingIterations() {
    return Math.max(0, this.maxIterations - this.currentIteration);
  }

  /**
   * Get revision history
   * @returns {Array}
   */
  getHistory() {
    return [...this.history];
  }

  /**
   * Check if we're at max iterations
   * @returns {boolean}
   */
  isAtMaxIterations() {
    return this.currentIteration >= this.maxIterations;
  }

  /**
   * Serialize state for job queue persistence
   * @returns {Object}
   */
  serialize() {
    return {
      maxIterations: this.maxIterations,
      currentIteration: this.currentIteration,
      phaseLoops: Array.from(this.phaseLoops.entries()),
      history: this.history
    };
  }

  /**
   * Restore from serialized state
   * @param {Object} data - Serialized state
   */
  restore(data) {
    if (data) {
      this.maxIterations = data.maxIterations ?? 2;
      this.currentIteration = data.currentIteration ?? 0;
      this.phaseLoops = new Map(data.phaseLoops || []);
      this.history = data.history || [];
    }
  }
}

module.exports = RevisionLoopManager;
