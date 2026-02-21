const router = require('express').Router();

router.use('/auth',         require('./auth.routes'));
router.use('/users',        require('./user.routes'));
router.use('/career',       require('./career.routes'));
router.use('/ai',           require('./ai.routes'));
router.use('/nft',          require('./nft.routes'));
router.use('/jobs',         require('./jobs.routes'));
router.use('/wallets',      require('./wallet.routes'));
router.use('/applications', require('./applications.routes'));
router.use('/skills',       require('./skills.routes'));
router.use('/tokens',       require('./token.routes'));

module.exports = router;
