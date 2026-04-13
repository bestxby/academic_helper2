/**
 * SkillOrchestrator - Main orchestrator for multi-agent skill pipelines
 *
 * Executes skill pipelines:
 * - Load skill definition
 * - Execute phases sequentially
 * - Handle parallel/sequential agent execution
 * - Evaluate checkpoints
 * - Manage revision loops
 */

const path = require('path');
const SkillLoader = require('./SkillLoader');
const AgentExecutor = require('./AgentExecutor');
const CheckpointManager = require('./CheckpointManager');
const RevisionLoopManager = require('./RevisionLoopManager');
const ArtifactManager = require('./ArtifactManager');
const skillRegistry = require('./skill-registry');
const logger = require('../../utils/logger');

/**
 * Default options for skill execution
 */
const DEFAULT_OPTIONS = {
  temperature: 0.7,
  maxTokens: 4096,
  maxRevisionLoops: 2,
  timeout: 600000, // 10 minutes
  parallelAgents: true
};

/**
 * Execution state for a skill pipeline
 */
class ExecutionState {
  constructor(skill, options) {
    this.skill = skill;
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.phaseResults = [];
    this.currentPhaseIndex = 0;
    this.artifactManager = new ArtifactManager();
    this.revisionLoopManager = new RevisionLoopManager(this.options.maxRevisionLoops);
    this.checkpointManager = new CheckpointManager();
    this.agentExecutor = new AgentExecutor();
    this.status = 'initialized'; // initialized, running, paused, completed, failed
    this.pauseInfo = null;
    this.error = null;
  }
}

class SkillOrchestrator {
  /**
   * Create a new orchestrator
   * @param {Object} deps - Dependencies (for testing injection)
   */
  constructor(deps = {}) {
    this.registry = deps.registry || skillRegistry;
    this.agentExecutor = deps.agentExecutor || new AgentExecutor();
    this.checkpointManager = deps.checkpointManager || new CheckpointManager();
    this.revisionLoopManager = deps.revisionLoopManager || RevisionLoopManager;
  }

  /**
   * Execute a complete skill pipeline
   * @param {Object} request - Orchestration request
   * @param {string} request.skillPath - Path to skill directory
   * @param {string} request.userMessage - Initial user message
   * @param {string} request.mode - Skill mode (full, quick, socratic, etc.)
   * @param {Object} request.options - Execution options
   * @param {Object} request.context - Initial context (e.g., papers for research)
   * @param {Function} request.onPhaseComplete - Callback when phase completes
   * @param {Function} request.onCheckpoint - Callback when checkpoint reached
   * @returns {Promise<Object>} Orchestration result
   */
  async orchestrate(request) {
    const {
      skillPath,
      userMessage,
      mode = 'full',
      options = {},
      context = {},
      onPhaseComplete,
      onCheckpoint
    } = request;

    const state = new ExecutionState(
      this.registry.getSkill(skillPath),
      options
    );

    state.mode = mode;

    // Merge initial context into artifacts
    if (context.papers) {
      state.artifactManager.set('initialPapers', context.papers);
    }
    if (context.query) {
      state.artifactManager.set('query', context.query);
    }

    try {
      state.status = 'running';

      // Execute phases sequentially
      for (let i = 0; i < state.skill.phases.length; i++) {
        state.currentPhaseIndex = i;
        const phase = state.skill.phases[i];

        logger.info(`Executing Phase ${phase.id}: ${phase.name}`);

        const phaseResult = await this.executePhase(state, phase, userMessage, {
          onCheckpoint
        });

        state.phaseResults.push(phaseResult);

        // Store phase output in artifact manager
        for (const [agentName, output] of Object.entries(phaseResult.agentOutputs)) {
          state.artifactManager.setByPhase(phase.id, agentName, output);
          state.artifactManager.set(`${phase.id}:${agentName}`, output.content);
        }

        // Phase callback
        if (onPhaseComplete) {
          await onPhaseComplete(phase, phaseResult);
        }

        // Check if paused
        if (state.status === 'paused') {
          return {
            success: true,
            paused: true,
            pauseInfo: state.pauseInfo,
            state: this.serializeState(state)
          };
        }

        // Handle revision loop
        if (phaseResult.checkpointResult?.shouldRevise) {
          state.revisionLoopManager.recordIteration(
            phaseResult.checkpointResult,
            phase.id
          );
        }
      }

      state.status = 'completed';

      // Build final output from last phase
      const lastPhase = state.phaseResults[state.phaseResults.length - 1];
      const lastOutputs = Object.values(lastPhase?.agentOutputs || {});
      const finalOutput = lastOutputs.length > 0
        ? lastOutputs[lastOutputs.length - 1].content
        : '';

      return {
        success: true,
        completed: true,
        finalOutput: finalOutput,
        artifacts: state.artifactManager.getAll(),
        phasesExecuted: state.skill.phases.map(p => p.id),
        phaseResults: state.phaseResults.map(pr => ({
          phase: pr.phaseId,
          agents: Object.keys(pr.agentOutputs)
        })),
        revisionLoops: state.revisionLoopManager.getHistory()
      };

    } catch (error) {
      state.status = 'failed';
      state.error = error;
      logger.error(`Skill orchestration failed: ${error.message}`, error);

      return {
        success: false,
        error: error.message,
        phasesExecuted: state.currentPhaseIndex + 1,
        artifacts: state.artifactManager.getAll()
      };
    }
  }

  /**
   * Execute a single phase
   * @param {ExecutionState} state - Current execution state
   * @param {Object} phase - Phase definition
   * @param {string} userMessage - Original user message
   * @param {Object} callbacks - Callbacks
   * @returns {Promise<Object>} Phase result
   */
  async executePhase(state, phase, userMessage, callbacks = {}) {
    const agentOutputs = {};

    // Determine which agents to run for this phase based on mode
    const agentsToRun = this.getAgentsForPhaseAndMode(state, phase);

    if (agentsToRun.length === 0) {
      logger.info(`No agents to run for phase ${phase.id} in ${state.mode} mode`);
      return {
        phaseId: phase.id,
        agentOutputs: {},
        checkpointResult: null
      };
    }

    // Check if phase should run agents in parallel
    if (phase.parallel && state.options.parallelAgents) {
      // Execute agents in parallel
      const requests = agentsToRun.map(agentName => ({
        agentPath: SkillLoader.getAgentPath(state.skill, agentName),
        userMessage: this.buildUserMessage(state, phase, userMessage),
        artifacts: state.artifactManager.buildContext(phase.id),
        referenceFiles: this.getReferenceFiles(state.skill, agentName),
        options: {
          temperature: state.options.temperature,
          maxTokens: state.options.maxTokens,
          mode: state.mode
        }
      }));

      const results = await this.agentExecutor.executeParallel(requests);
      agentsToRun.forEach((agentName, index) => {
        agentOutputs[agentName] = results[index];
      });
    } else {
      // Execute agents sequentially
      for (const agentName of agentsToRun) {
        const output = await this.executeAgent(state, phase, agentName, userMessage);
        agentOutputs[agentName] = output;
      }
    }

    // Evaluate checkpoint if present
    let checkpointResult = null;
    if (phase.checkpoint) {
      const checkpointAgent = phase.checkpoint.agent || agentsToRun[agentsToRun.length - 1];
      const checkpointOutput = agentOutputs[checkpointAgent];

      checkpointResult = await this.checkpointManager.evaluate(
        phase.checkpoint,
        checkpointOutput,
        { loopState: { iteration: state.revisionLoopManager.getPhaseIterations(phase.id) } }
      );

      // Store checkpoint result
      state.artifactManager.setCheckpoint(phase.id, checkpointResult);

      // Check for user confirmation gate
      if (this.checkpointManager.requiresUserConfirmation(checkpointResult)) {
        state.status = 'paused';
        state.pauseInfo = {
          phaseId: phase.id,
          checkpointResult: checkpointResult,
          agentOutputs: agentOutputs
        };

        if (callbacks.onCheckpoint) {
          callbacks.onCheckpoint(checkpointResult);
        }
      }

      // Check if checkpoint blocks pipeline
      if (!checkpointResult.canProceed && !this.checkpointManager.requiresUserConfirmation(checkpointResult)) {
        throw new Error(`Checkpoint failed: ${checkpointResult.feedback}`);
      }
    }

    return {
      phaseId: phase.id,
      agentOutputs: agentOutputs,
      checkpointResult: checkpointResult
    };
  }

  /**
   * Execute a single agent
   */
  async executeAgent(state, phase, agentName, userMessage) {
    const agentPath = SkillLoader.getAgentPath(state.skill, agentName);

    return this.agentExecutor.execute({
      agentPath,
      userMessage: this.buildUserMessage(state, phase, userMessage),
      artifacts: state.artifactManager.buildContext(phase.id),
      referenceFiles: this.getReferenceFiles(state.skill, agentName),
      options: {
        temperature: state.options.temperature,
        maxTokens: state.options.maxTokens,
        mode: state.mode
      }
    });
  }

  /**
   * Build user message for a phase
   */
  buildUserMessage(state, phase, userMessage) {
    // Start with original user message
    let message = userMessage;

    // Add context from previous phases if available
    const contextArtifacts = [];
    for (let p = 1; p < phase.id; p++) {
      const phaseOutput = state.artifactManager.getByPhase(p);
      if (phaseOutput.size > 0) {
        const outputs = [];
        for (const [agentName, output] of phaseOutput) {
          outputs.push(`## Output from ${agentName}\n\n${output.content}`);
        }
        contextArtifacts.push(`### Phase ${p}\n\n${outputs.join('\n\n')}`);
      }
    }

    if (contextArtifacts.length > 0) {
      message = `${userMessage}\n\n---\n\n# Previous Phase Outputs\n\n${contextArtifacts.join('\n\n')}`;
    }

    // Add mode-specific context
    if (state.mode === 'socratic') {
      message = `${message}\n\n[MODE: SOCRATIC - Use guiding questions, do not give direct answers]`;
    }

    return message;
  }

  /**
   * Get agents to run for a specific phase based on mode
   */
  getAgentsForPhaseAndMode(state, phase) {
    // For now, run all agents defined for the phase
    // A more sophisticated implementation would filter based on mode
    return phase.agents || [];
  }

  /**
   * Get reference files for an agent
   */
  getReferenceFiles(skill, agentName) {
    const refFiles = [];
    const agentDef = skill.agents.get(agentName);

    if (!agentDef) return refFiles;

    // Load references from skill's reference files
    // In a more sophisticated implementation, we'd parse the agent markdown
    // and extract specific references needed

    return refFiles;
  }

  /**
   * Resume a paused execution
   * @param {Object} serializedState - Previously serialized state
   * @param {Object} userConfirmation - User's confirmation response
   * @returns {Promise<Object>} Updated result
   */
  async resume(serializedState, userConfirmation) {
    // Restore state
    const state = this.restoreState(serializedState);

    // Apply user confirmation
    if (userConfirmation.confirmed) {
      state.artifactManager.set('userConfirmation', userConfirmation);
    } else {
      // User rejected - handle accordingly
      state.status = 'completed';
      return {
        success: true,
        completed: true,
        finalOutput: 'User cancelled at confirmation gate',
        artifacts: state.artifactManager.getAll()
      };
    }

    // Continue execution
    state.status = 'running';

    // Continue phases after the paused one
    for (let i = state.currentPhaseIndex; i < state.skill.phases.length; i++) {
      state.currentPhaseIndex = i;
      const phase = state.skill.phases[i];

      const phaseResult = await this.executePhase(state, phase, '', {});
      state.phaseResults.push(phaseResult);

      // Store outputs
      for (const [agentName, output] of Object.entries(phaseResult.agentOutputs)) {
        state.artifactManager.setByPhase(phase.id, agentName, output);
      }
    }

    state.status = 'completed';

    const lastPhase = state.phaseResults[state.phaseResults.length - 1];
    const lastOutputs = Object.values(lastPhase?.agentOutputs || {});
    const finalOutput = lastOutputs.length > 0
      ? lastOutputs[lastOutputs.length - 1].content
      : '';

    return {
      success: true,
      completed: true,
      finalOutput: finalOutput,
      artifacts: state.artifactManager.getAll(),
      resumed: true
    };
  }

  /**
   * Serialize execution state for pausing
   */
  serializeState(state) {
    return {
      skillPath: state.skill.basePath,
      mode: state.mode,
      options: state.options,
      currentPhaseIndex: state.currentPhaseIndex,
      status: state.status,
      pauseInfo: state.pauseInfo,
      artifacts: state.artifactManager.serialize(),
      revisionLoops: state.revisionLoopManager.serialize(),
      phaseResults: state.phaseResults.map(pr => ({
        phase: pr.phaseId,
        agents: Object.keys(pr.agentOutputs)
      }))
    };
  }

  /**
   * Restore execution state
   */
  restoreState(data) {
    const state = new ExecutionState(
      this.registry.getSkill(data.skillPath),
      data.options
    );

    state.mode = data.mode;
    state.currentPhaseIndex = data.currentPhaseIndex;
    state.status = data.status;
    state.pauseInfo = data.pauseInfo;

    if (data.artifacts) {
      state.artifactManager.restore(data.artifacts);
    }

    if (data.revisionLoops) {
      state.revisionLoopManager.restore(data.revisionLoops);
    }

    state.phaseResults = data.phaseResults || [];

    return state;
  }
}

module.exports = SkillOrchestrator;
