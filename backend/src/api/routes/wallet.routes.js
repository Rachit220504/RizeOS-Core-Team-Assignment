const router = require('express').Router();
const { body, param } = require('express-validator');
const { authenticate } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const WalletModel = require('../../models/Wallet');
const { asyncHandler } = require('../../utils/asyncHandler');

router.use(authenticate);

// List user's wallets
router.get('/', asyncHandler(async (req, res) => {
  const wallets = await WalletModel.findByUser(req.user.id);
  res.json({ status: 'success', data: wallets });
}));

// Link a new wallet
router.post('/',
  [
    body('address').notEmpty().withMessage('Wallet address required'),
    body('chain').isIn(['ethereum', 'polygon', 'solana']).withMessage('Invalid chain'),
    body('label').optional().trim().isLength({ max: 100 }),
    validate,
  ],
  asyncHandler(async (req, res) => {
    const wallet = await WalletModel.link(req.user.id, req.body);
    res.status(201).json({ status: 'success', data: wallet });
  })
);

// Set primary wallet
router.patch('/:id/primary',
  [param('id').isUUID(), validate],
  asyncHandler(async (req, res) => {
    await WalletModel.setPrimary(req.user.id, req.params.id);
    res.json({ status: 'success', message: 'Primary wallet updated' });
  })
);

// Unlink a wallet
router.delete('/:id',
  [param('id').isUUID(), validate],
  asyncHandler(async (req, res) => {
    await WalletModel.unlink(req.user.id, req.params.id);
    res.status(204).send();
  })
);

module.exports = router;
