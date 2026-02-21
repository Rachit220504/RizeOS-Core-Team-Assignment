const router = require('express').Router();
const { body, query: qv } = require('express-validator');
const { authenticate } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const ctrl = require('../controllers/nft.controller');

router.use(authenticate);

// Mint credential NFT (issues on-chain proof of skill/cert)
router.post('/mint',
  [
    body('credential_type').isIn(['skill', 'certification', 'employment', 'achievement']),
    body('metadata').isObject(),
    body('chain').isIn(['ethereum', 'polygon', 'solana']),
    validate,
  ],
  ctrl.mintCredential
);

// Verify an NFT credential
router.get('/verify/:token_id',       ctrl.verifyCredential);

// List user's credential NFTs
router.get('/my',                     ctrl.listMyNFTs);

// IPFS metadata upload
router.post('/metadata/upload',       ctrl.uploadMetadata);

// NFT marketplace (view public credentials)
router.get('/public/:wallet_address', ctrl.getPublicCredentials);

module.exports = router;
