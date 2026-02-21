const router = require('express').Router();
const { param } = require('express-validator');
const { authenticate, authorize } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const { createJobSchema, jobQuerySchema } = require('../../utils/validators');
const ctrl = require('../controllers/jobs.controller');

// Public job board
router.get('/', [...jobQuerySchema, validate], ctrl.listJobs);
router.get('/:id', [param('id').isUUID(), validate], ctrl.getJob);

// Authenticated routes
router.use(authenticate);
router.post('/:id/apply',      ctrl.applyToJob);
router.get('/applications/me', ctrl.myApplications);

// Employer routes
router.post('/',
  authorize('recruiter', 'admin'),
  [...createJobSchema, validate],
  ctrl.createJob
);
router.patch('/:id',    authorize('recruiter', 'admin'), ctrl.updateJob);
router.delete('/:id',   authorize('recruiter', 'admin'), ctrl.deleteJob);

module.exports = router;
