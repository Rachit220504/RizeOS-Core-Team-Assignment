const router = require('express').Router();
const { body } = require('express-validator');
const { authenticate, authorize } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const { uploadAvatar } = require('../../middleware/upload');
const ctrl = require('../controllers/user.controller');

router.use(authenticate);

router.get('/me',           ctrl.getMe);
router.patch('/me',
  [body('name').optional().trim().isLength({ min: 2, max: 60 }), validate],
  ctrl.updateMe
);
router.delete('/me',        ctrl.deleteMe);
router.put('/me/avatar',    uploadAvatar, ctrl.uploadAvatar);
router.get('/:id/profile',  ctrl.getPublicProfile);

// Admin-only
router.get('/',             authorize('admin'), ctrl.listUsers);
router.patch('/:id/role',   authorize('admin'), ctrl.setRole);

module.exports = router;
