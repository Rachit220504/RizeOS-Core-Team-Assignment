const router = require('express').Router();
const { param, body } = require('express-validator');
const { authenticate } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const { asyncHandler } = require('../../utils/asyncHandler');
const SkillModel = require('../../models/Skill');

router.use(authenticate);

// Get skills for a user
router.get('/user/:userId',
  [param('userId').isUUID(), validate],
  asyncHandler(async (req, res) => {
    const skills = await SkillModel.findByUser(req.params.userId);
    res.json({ status: 'success', data: skills });
  })
);

// Add a skill to self
router.post('/',
  [
    body('name').notEmpty().isLength({ max: 100 }),
    body('level').optional().isIn(['beginner', 'intermediate', 'advanced', 'expert']),
    body('category').optional().isLength({ max: 80 }),
    validate,
  ],
  asyncHandler(async (req, res) => {
    const skill = await SkillModel.create(req.user.id, req.body);
    res.status(201).json({ status: 'success', data: skill });
  })
);

// Delete a skill
router.delete('/:id',
  [param('id').isUUID(), validate],
  asyncHandler(async (req, res) => {
    await SkillModel.delete(req.user.id, req.params.id);
    res.status(204).send();
  })
);

// Endorse someone's skill
router.post('/:id/endorse',
  [param('id').isUUID(), validate],
  asyncHandler(async (req, res) => {
    await SkillModel.endorse(req.params.id, req.user.id);
    res.json({ status: 'success', message: 'Skill endorsed' });
  })
);

// Top skills across platform
router.get('/trending', asyncHandler(async (req, res) => {
  const skills = await SkillModel.getTopSkills(20);
  res.json({ status: 'success', data: skills });
}));

module.exports = router;
