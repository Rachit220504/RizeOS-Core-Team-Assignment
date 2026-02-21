const { asyncHandler } = require('../../utils/asyncHandler');
const nftService = require('../../services/nft.service');

exports.mintCredential = asyncHandler(async (req, res) => {
  const { credential_type, metadata, chain } = req.body;
  const nft = await nftService.mintCredential(req.user.id, { credential_type, metadata, chain });
  res.status(201).json({ status: 'success', data: nft });
});

exports.verifyCredential = asyncHandler(async (req, res) => {
  const result = await nftService.verifyCredential(req.params.token_id);
  res.json({ status: 'success', data: result });
});

exports.listMyNFTs = asyncHandler(async (req, res) => {
  const nfts = await nftService.getByUser(req.user.id);
  res.json({ status: 'success', data: nfts });
});

exports.uploadMetadata = asyncHandler(async (req, res) => {
  const cid = await nftService.uploadToIPFS(req.body);
  res.json({ status: 'success', data: { ipfs_cid: cid, uri: `ipfs://${cid}` } });
});

exports.getPublicCredentials = asyncHandler(async (req, res) => {
  const nfts = await nftService.getByWallet(req.params.wallet_address);
  res.json({ status: 'success', data: nfts });
});
