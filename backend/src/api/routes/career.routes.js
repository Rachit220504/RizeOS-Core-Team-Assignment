const router = require('express').Router();
const { authenticate } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const { uploadResume } = require('../../middleware/upload');
const { profileSchema } = require('../../utils/validators');
const ctrl = require('../controllers/career.controller');

router.use(authenticate);

// Career profile (resume data, skills, experience)
router.get('/profile',                ctrl.getProfile);
router.post('/profile',
  [...profileSchema, validate],
  ctrl.upsertProfile
);

// Resume upload
router.put('/resume', uploadResume,   ctrl.uploadResume);

// Portfolio projects
router.get('/projects',               ctrl.listProjects);
router.post('/projects',              ctrl.addProject);
router.put('/projects/:id',           ctrl.updateProject);
router.delete('/projects/:id',        ctrl.deleteProject);

// Certifications
router.post('/certifications',        ctrl.addCertification);
router.get('/certifications',         ctrl.listCertifications);

// Career score / credibility metric
router.get('/score',                  ctrl.getCareerScore);

module.exports = router;
