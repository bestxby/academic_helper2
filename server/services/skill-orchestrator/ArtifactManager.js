/**
 * ArtifactManager - Manages artifact passing between phases and agents
 *
 * Stores outputs from each agent/phase so subsequent phases can access them.
 */

class ArtifactManager {
  constructor() {
    this.artifacts = new Map();
    this.phaseArtifacts = new Map();
    this.metadata = new Map();
  }

  /**
   * Store an artifact
   * @param {string} key - Artifact key
   * @param {any} value - Artifact value
   */
  set(key, value) {
    this.artifacts.set(key, value);
  }

  /**
   * Get an artifact by key
   * @param {string} key - Artifact key
   * @returns {any} Artifact value or undefined
   */
  get(key) {
    return this.artifacts.get(key);
  }

  /**
   * Get all artifacts
   * @returns {Map<string, any>} All artifacts
   */
  getAll() {
    return new Map(this.artifacts);
  }

  /**
   * Store an artifact with phase context
   * @param {number} phaseId - Phase ID
   * @param {string} agentName - Agent name
   * @param {any} output - Agent output
   */
  setByPhase(phaseId, agentName, output) {
    const key = `${phaseId}:${agentName}`;
    this.artifacts.set(key, output);

    if (!this.phaseArtifacts.has(phaseId)) {
      this.phaseArtifacts.set(phaseId, new Map());
    }
    this.phaseArtifacts.get(phaseId).set(agentName, output);
  }

  /**
   * Get artifacts from a specific phase
   * @param {number} phaseId - Phase ID
   * @returns {Map<string, any>} Map of agentName -> output
   */
  getByPhase(phaseId) {
    return this.phaseArtifacts.get(phaseId) || new Map();
  }

  /**
   * Get the latest artifact from a specific phase
   * @param {number} phaseId - Phase ID
   * @returns {any} Latest artifact from that phase
   */
  getLatestFromPhase(phaseId) {
    const phaseMap = this.phaseArtifacts.get(phaseId);
    if (!phaseMap) return null;

    // Return the last added artifact
    const values = Array.from(phaseMap.values());
    return values[values.length - 1];
  }

  /**
   * Set metadata for a phase
   * @param {number} phaseId - Phase ID
   * @param {string} key - Metadata key
   * @param {any} value - Metadata value
   */
  setPhaseMetadata(phaseId, key, value) {
    const metaKey = `${phaseId}:${key}`;
    this.metadata.set(metaKey, value);
  }

  /**
   * Get metadata for a phase
   * @param {number} phaseId - Phase ID
   * @param {string} key - Metadata key
   * @returns {any} Metadata value
   */
  getPhaseMetadata(phaseId, key) {
    return this.metadata.get(`${phaseId}:${key}`);
  }

  /**
   * Check if an artifact exists
   * @param {string} key - Artifact key
   * @returns {boolean}
   */
  has(key) {
    return this.artifacts.has(key);
  }

  /**
   * Clear all artifacts (for new pipeline run)
   */
  clear() {
    this.artifacts.clear();
    this.phaseArtifacts.clear();
    this.metadata.clear();
  }

  /**
   * Get checkpoint result for a phase
   * @param {number} phaseId - Phase ID
   * @returns {Object|null} Checkpoint result
   */
  getCheckpoint(phaseId) {
    return this.getPhaseMetadata(phaseId, 'checkpoint');
  }

  /**
   * Set checkpoint result for a phase
   * @param {number} phaseId - Phase ID
   * @param {Object} result - Checkpoint result
   */
  setCheckpoint(phaseId, result) {
    this.setPhaseMetadata(phaseId, 'checkpoint', result);
  }

  /**
   * Build context object for next agent execution
   * @param {number} currentPhase - Current phase ID
   * @returns {Object} Context object with all previous artifacts
   */
  buildContext(currentPhase) {
    const context = {
      allArtifacts: this.getAll(),
      previousPhases: []
    };

    // Include outputs from all previous phases
    for (let p = 1; p < currentPhase; p++) {
      const phaseOutput = this.getByPhase(p);
      if (phaseOutput.size > 0) {
        context.previousPhases.push({
          phase: p,
          outputs: Object.fromEntries(phaseOutput)
        });
      }
    }

    return context;
  }

  /**
   * Serialize artifacts for storage (e.g., in job queue)
   * @returns {Object} Serialized artifacts
   */
  serialize() {
    return {
      artifacts: Array.from(this.artifacts.entries()),
      phaseArtifacts: Array.from(this.phaseArtifacts.entries()).map(
        ([k, v]) => [k, Array.from(v.entries())]
      ),
      metadata: Array.from(this.metadata.entries())
    };
  }

  /**
   * Restore artifacts from serialized state
   * @param {Object} data - Serialized artifacts
   */
  restore(data) {
    if (data.artifacts) {
      this.artifacts = new Map(data.artifacts);
    }
    if (data.phaseArtifacts) {
      this.phaseArtifacts = new Map(
        data.phaseArtifacts.map(([k, v]) => [k, new Map(v)])
      );
    }
    if (data.metadata) {
      this.metadata = new Map(data.metadata);
    }
  }
}

module.exports = ArtifactManager;
