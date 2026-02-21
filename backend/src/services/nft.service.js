const { query } = require('../config/database');
const { AppError } = require('../utils/AppError');
const logger = require('../config/logger');

// IPFS via Pinata
let pinata;
try {
  const PinataClient = require('pinata-sdk');
  pinata = new PinataClient(process.env.PINATA_API_KEY, process.env.PINATA_SECRET_KEY);
} catch {
  logger.warn('Pinata SDK not available — IPFS uploads disabled');
}

class NFTService {
  async mintCredential(userId, { credential_type, metadata, chain }) {
    // 1. Upload metadata to IPFS
    const ipfsCid = await this.uploadToIPFS({
      name: metadata.name || `RizeOS Credential - ${credential_type}`,
      description: metadata.description,
      attributes: metadata.attributes || [],
      credential_type,
      issued_by: 'RizeOS',
      issued_at: new Date().toISOString(),
      ...metadata,
    });

    // 2. Store credential record
    const { rows } = await query(
      `INSERT INTO nft_credentials
         (user_id, credential_type, chain, ipfs_cid, metadata, status)
       VALUES ($1,$2,$3,$4,$5,'pending')
       RETURNING *`,
      [userId, credential_type, chain, ipfsCid, JSON.stringify(metadata)]
    );

    // 3. In production: queue actual on-chain minting job here
    // await mintQueue.add({ credentialId: rows[0].id });

    return {
      ...rows[0],
      ipfs_uri: `ipfs://${ipfsCid}`,
      ipfs_gateway_url: `https://gateway.pinata.cloud/ipfs/${ipfsCid}`,
    };
  }

  async verifyCredential(tokenId) {
    const { rows } = await query(
      `SELECT nc.*, u.name AS owner_name, u.wallet_address
       FROM nft_credentials nc
       JOIN users u ON u.id = nc.user_id
       WHERE nc.token_id = $1`,
      [tokenId]
    );
    if (!rows[0]) throw new AppError('Credential not found', 404);

    return {
      ...rows[0],
      verified: rows[0].status === 'minted',
      ipfs_uri: `ipfs://${rows[0].ipfs_cid}`,
    };
  }

  async getByUser(userId) {
    const { rows } = await query(
      `SELECT id, credential_type, chain, token_id, ipfs_cid,
              status, metadata, created_at
       FROM nft_credentials WHERE user_id = $1 ORDER BY created_at DESC`,
      [userId]
    );
    return rows.map((r) => ({
      ...r,
      ipfs_uri: `ipfs://${r.ipfs_cid}`,
      ipfs_gateway_url: `https://gateway.pinata.cloud/ipfs/${r.ipfs_cid}`,
    }));
  }

  async getByWallet(walletAddress) {
    const { rows } = await query(
      `SELECT nc.id, nc.credential_type, nc.chain, nc.token_id, nc.ipfs_cid,
              nc.status, nc.metadata, nc.created_at,
              u.name AS owner_name
       FROM nft_credentials nc
       JOIN users u ON u.id = nc.user_id
       JOIN wallets w ON w.user_id = u.id
       WHERE w.address = $1 AND nc.status = 'minted'
       ORDER BY nc.created_at DESC`,
      [walletAddress.toLowerCase()]
    );
    return rows;
  }

  async uploadToIPFS(metadata) {
    if (!pinata) {
      // Dev fallback: return mock CID
      logger.warn('IPFS upload skipped — no Pinata config');
      return `mock-cid-${Date.now()}`;
    }
    const result = await pinata.pinJSONToIPFS(metadata, {
      pinataMetadata: { name: `rizeos-${Date.now()}` },
    });
    return result.IpfsHash;
  }
}

module.exports = new NFTService();
