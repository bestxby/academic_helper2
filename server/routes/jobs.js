/**
 * Job API Routes - Async job management for skill pipelines
 */

const express = require('express');
const router = express.Router();
const { jobManager, JOB_STATUS } = require('../services/skill-orchestrator');
const logger = require('../utils/logger');

// 只允许访问自己的 job
function getOwnedJob(req, res) {
  const job = jobManager.getJob(req.params.id);
  if (!job || job.userId !== req.user.id) {
    res.status(404).json({ error: 'Job not found' });
    return null;
  }
  return job;
}

/**
 * GET /api/jobs - List current user's jobs
 */
router.get('/', (req, res) => {
  try {
    const { status, type } = req.query;
    const jobs = jobManager.listJobs({ status, type, userId: req.user.id });
    res.json({ jobs });
  } catch (err) {
    logger.error('List jobs error', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/jobs/:id - Get job status
 */
router.get('/:id', (req, res) => {
  try {
    const job = getOwnedJob(req, res);
    if (!job) return;
    res.json(job);
  } catch (err) {
    logger.error('Get job error', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/jobs/:id/result - Get job result
 */
router.get('/:id/result', (req, res) => {
  try {
    const job = getOwnedJob(req, res);
    if (!job) return;

    if (job.status !== JOB_STATUS.COMPLETED) {
      return res.json({
        status: job.status,
        message: 'Job not yet completed',
        confirmationInfo: job.confirmationInfo || null
      });
    }

    res.json({
      status: job.status,
      result: job.result
    });
  } catch (err) {
    logger.error('Get job result error', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/jobs/:id/confirm - Confirm or reject a paused job
 */
router.post('/:id/confirm', async (req, res) => {
  try {
    if (!getOwnedJob(req, res)) return;
    const { confirmed, adjustments } = req.body;

    const result = await jobManager.confirmJob(req.params.id, {
      confirmed: confirmed !== false, // Default to true
      adjustments: adjustments || {}
    });

    res.json({
      success: true,
      result
    });
  } catch (err) {
    logger.error('Confirm job error', err);
    res.status(err.code === 'LLM_CONFIG_MISSING' ? 400 : 500).json({ error: err.message, code: err.code });
  }
});

/**
 * DELETE /api/jobs/:id - Cancel/delete a job
 */
router.delete('/:id', (req, res) => {
  try {
    if (!getOwnedJob(req, res)) return;

    jobManager.cancelJob(req.params.id);

    res.json({
      success: true,
      message: 'Job cancelled'
    });
  } catch (err) {
    logger.error('Cancel job error', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
