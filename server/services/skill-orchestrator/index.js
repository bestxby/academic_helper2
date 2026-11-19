/**
 * Skill Orchestrator - Main entry point
 *
 * Exports:
 * - SkillOrchestrator class
 * - SkillRegistry singleton
 * - JobManager for async task handling
 * - SkillLoader utility
 */

const path = require('path');
const SkillOrchestrator = require('./SkillOrchestrator');
const SkillLoader = require('./SkillLoader');
const skillRegistry = require('./skill-registry');
const { llmContext } = require('../llm');
const logger = require('../../utils/logger');

/**
 * Job states
 */
const JOB_STATUS = {
  PENDING: 'pending',
  RUNNING: 'running',
  AWAITING_CONFIRMATION: 'awaiting_confirmation',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled'
};

/**
 * JobManager - Manages async job execution with user confirmation support
 *
 * Handles:
 * - Creating background jobs for long-running skill pipelines
 * - Tracking job state
 * - Managing user confirmation gates
 * - Job persistence (in-memory for now)
 */
class JobManager {
  constructor() {
    this.jobs = new Map();
    this.orchestrator = new SkillOrchestrator();
  }

  /**
   * Generate a unique job ID
   */
  generateJobId() {
    return `job_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /**
   * Create a new job
   * @param {Object} request - Job request
   * @returns {string} Job ID
   */
  createJob(request) {
    const jobId = this.generateJobId();
    const store = llmContext.getStore() || {};

    const job = {
      id: jobId,
      type: request.type, // 'paper-writing', 'research', 'review', etc.
      skillPath: request.skillPath,
      userMessage: request.userMessage,
      mode: request.mode || 'full',
      options: request.options || {},
      context: request.context || {},
      userId: request.userId ?? store.userId ?? null,
      llmConfig: request.llmConfig || store.llmConfig || null,
      status: JOB_STATUS.PENDING,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      result: null,
      error: null,
      confirmationInfo: null
    };

    this.jobs.set(jobId, job);
    return jobId;
  }

  /**
   * Start a job (begin execution)
   * @param {string} jobId - Job ID
   * @returns {Promise<Object>} Job result (may be paused for confirmation)
   */
  async startJob(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) {
      throw new Error(`Job not found: ${jobId}`);
    }

    if (job.status !== JOB_STATUS.PENDING && job.status !== JOB_STATUS.AWAITING_CONFIRMATION) {
      throw new Error(`Job cannot start: status is ${job.status}`);
    }

    job.status = JOB_STATUS.RUNNING;
    job.updatedAt = new Date().toISOString();

    try {
      const result = await llmContext.run(
        { userId: job.userId, llmConfig: job.llmConfig },
        () => this.orchestrator.orchestrate({
          skillPath: job.skillPath,
          userMessage: job.userMessage,
          mode: job.mode,
          options: job.options,
          context: job.context,
          onCheckpoint: (checkpointResult) => {
            // Handle checkpoint - pause for user confirmation
            if (checkpointResult.requiresUserConfirmation) {
              job.status = JOB_STATUS.AWAITING_CONFIRMATION;
              job.confirmationInfo = {
                checkpoint: checkpointResult,
                pausedAt: new Date().toISOString()
              };
              job.updatedAt = new Date().toISOString();
            }
          }
        })
      );

      if (result.paused) {
        // Job paused for confirmation
        job.status = JOB_STATUS.AWAITING_CONFIRMATION;
        job.confirmationInfo = {
          checkpoint: result.pauseInfo.checkpointResult,
          state: result.pauseInfo,
          pausedAt: new Date().toISOString()
        };
        job.result = result;
      } else if (result.completed) {
        job.status = JOB_STATUS.COMPLETED;
        job.result = result;
      } else {
        job.status = JOB_STATUS.FAILED;
        job.error = result.error || 'Unknown error';
      }

      job.updatedAt = new Date().toISOString();
      return result;

    } catch (error) {
      job.status = JOB_STATUS.FAILED;
      job.error = error.message;
      job.updatedAt = new Date().toISOString();
      logger.error(`Job ${jobId} failed:`, error);
      throw error;
    }
  }

  /**
   * Get job status
   * @param {string} jobId - Job ID
   * @returns {Object} Job status and info
   */
  getJob(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) {
      return null;
    }

    return {
      id: job.id,
      type: job.type,
      userId: job.userId,
      status: job.status,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      error: job.error,
      confirmationInfo: job.confirmationInfo,
      completed: job.status === JOB_STATUS.COMPLETED,
      canConfirm: job.status === JOB_STATUS.AWAITING_CONFIRMATION
    };
  }

  /**
   * Get job result
   * @param {string} jobId - Job ID
   * @returns {Object|null} Job result
   */
  getJobResult(jobId) {
    const job = this.jobs.get(jobId);
    return job?.result || null;
  }

  /**
   * Confirm or reject a paused job
   * @param {string} jobId - Job ID
   * @param {Object} confirmation - Confirmation response
   * @param {boolean} confirmation.confirmed - Whether user confirmed
   * @param {Object} confirmation.adjustments - Any adjustments from user
   * @returns {Promise<Object>} Updated result
   */
  async confirmJob(jobId, confirmation) {
    const job = this.jobs.get(jobId);
    if (!job) {
      throw new Error(`Job not found: ${jobId}`);
    }

    if (job.status !== JOB_STATUS.AWAITING_CONFIRMATION) {
      throw new Error(`Job is not awaiting confirmation: ${job.status}`);
    }

    // Resume the orchestrator with the serialized state
    const serializedState = job.confirmationInfo.state;

    // Add user confirmation to context
    serializedState.options = serializedState.options || {};
    serializedState.options.userConfirmation = confirmation;

    try {
      // Create a new orchestrator with the previous state
      const result = await llmContext.run(
        { userId: job.userId, llmConfig: job.llmConfig },
        () => this.orchestrator.resume(serializedState, confirmation)
      );

      if (result.completed) {
        job.status = JOB_STATUS.COMPLETED;
        job.result = result;
      } else {
        // Something went wrong
        job.status = JOB_STATUS.FAILED;
        job.error = 'Resume failed';
      }

      job.updatedAt = new Date().toISOString();
      return result;

    } catch (error) {
      job.status = JOB_STATUS.FAILED;
      job.error = error.message;
      job.updatedAt = new Date().toISOString();
      throw error;
    }
  }

  /**
   * Cancel a job
   * @param {string} jobId - Job ID
   */
  cancelJob(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) {
      throw new Error(`Job not found: ${jobId}`);
    }

    if (job.status === JOB_STATUS.COMPLETED || job.status === JOB_STATUS.FAILED) {
      throw new Error(`Cannot cancel job with status: ${job.status}`);
    }

    job.status = JOB_STATUS.CANCELLED;
    job.updatedAt = new Date().toISOString();
  }

  /**
   * Delete a job
   * @param {string} jobId - Job ID
   */
  deleteJob(jobId) {
    this.jobs.delete(jobId);
  }

  /**
   * List all jobs
   * @param {Object} filter - Optional filter
   * @returns {Array} List of jobs
   */
  listJobs(filter = {}) {
    let jobs = Array.from(this.jobs.values());

    if (filter.userId !== undefined && filter.userId !== null) {
      jobs = jobs.filter(j => j.userId === filter.userId);
    }

    if (filter.status) {
      jobs = jobs.filter(j => j.status === filter.status);
    }

    if (filter.type) {
      jobs = jobs.filter(j => j.type === filter.type);
    }

    return jobs.map(j => ({
      id: j.id,
      type: j.type,
      status: j.status,
      createdAt: j.createdAt,
      updatedAt: j.updatedAt
    }));
  }
}

// Singleton instance
const jobManager = new JobManager();

/**
 * Preload common skills on startup
 */
try {
  skillRegistry.preloadCommon();
  logger.info('Skill registry preloaded');
} catch (e) {
  logger.warn('Failed to preload skill registry:', e.message);
}

module.exports = {
  SkillOrchestrator,
  SkillLoader,
  skillRegistry,
  jobManager,
  JOB_STATUS,
  default: SkillOrchestrator
};
