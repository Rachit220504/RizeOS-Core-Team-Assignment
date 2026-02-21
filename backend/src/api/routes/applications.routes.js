const router = require('express').Router();
const { param, body } = require('express-validator');
const { authenticate, authorize } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const { asyncHandler } = require('../../utils/asyncHandler');
const ApplicationModel = require('../../models/Application');
const jobService = require('../../services/job.service');

router.use(authenticate);

// Recruiter: view applicants for a job
router.get('/job/:jobId',
  authorize('recruiter', 'admin'),
  [param('jobId').isUUID(), validate],
  asyncHandler(async (req, res) => {
    const applications = await ApplicationModel.listByJob(req.params.jobId, req.user.id);
    res.json({ status: 'success', data: applications });
  })
);

// Recruiter: update application status
router.patch('/:id/status',
  authorize('recruiter', 'admin'),
  [
    param('id').isUUID(),
    body('status').isIn(['pending', 'reviewing', 'interview', 'offer', 'rejected']),
    validate,
  ],
  asyncHandler(async (req, res) => {
    const updated = await jobService.updateApplicationStatus(req.params.id, req.body.status, req.user.id);
    res.json({ status: 'success', data: updated });
  })
);

// Student: withdraw an application
router.patch('/:id/withdraw',
  [param('id').isUUID(), validate],
  asyncHandler(async (req, res) => {
    await ApplicationModel.withdraw(req.params.id, req.user.id);
    res.json({ status: 'success', message: 'Application withdrawn' });
  })
);

module.exports = router;
