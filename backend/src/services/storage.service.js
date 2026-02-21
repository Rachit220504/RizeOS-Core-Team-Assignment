const AWS = require('aws-sdk');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { AppError } = require('../utils/AppError');
const logger = require('../config/logger');

const s3 = new AWS.S3({
  endpoint: process.env.S3_ENDPOINT || undefined,    // Supports MinIO + AWS
  accessKeyId: process.env.S3_ACCESS_KEY,
  secretAccessKey: process.env.S3_SECRET_KEY,
  region: process.env.S3_REGION || 'us-east-1',
  s3ForcePathStyle: !!process.env.S3_ENDPOINT,       // Required for MinIO
});

const BUCKET = process.env.S3_BUCKET;
const ALLOWED_MIME = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
};
const MAX_SIZE = 10 * 1024 * 1024; // 10MB

class StorageService {
  /**
   * Upload a Multer file to S3/MinIO
   * @param {Express.Multer.File} file
   * @param {string} prefix - e.g., 'avatars/userId' or 'resumes/userId'
   * @returns {Promise<string>} - public URL
   */
  async upload(file, prefix) {
    if (!BUCKET) {
      logger.warn('S3_BUCKET not configured — returning mock URL');
      return `https://storage.example.com/${prefix}/${file.originalname}`;
    }

    if (!ALLOWED_MIME[file.mimetype]) {
      throw new AppError(`File type ${file.mimetype} not allowed`, 400);
    }
    if (file.size > MAX_SIZE) {
      throw new AppError('File size exceeds 10MB limit', 400);
    }

    const ext = ALLOWED_MIME[file.mimetype];
    const key = `${prefix}/${uuidv4()}${ext}`;

    await s3.putObject({
      Bucket: BUCKET,
      Key: key,
      Body: file.buffer,
      ContentType: file.mimetype,
      ACL: 'public-read',
      CacheControl: 'max-age=31536000',
    }).promise();

    return process.env.S3_PUBLIC_URL
      ? `${process.env.S3_PUBLIC_URL}/${key}`
      : `https://${BUCKET}.s3.${process.env.S3_REGION || 'us-east-1'}.amazonaws.com/${key}`;
  }

  /**
   * Generate a signed URL for temporary private access
   */
  async getSignedUrl(key, expiresInSeconds = 3600) {
    if (!BUCKET) throw new AppError('Storage not configured', 500);
    return s3.getSignedUrlPromise('getObject', {
      Bucket: BUCKET,
      Key: key,
      Expires: expiresInSeconds,
    });
  }

  /**
   * Delete a file from S3
   */
  async delete(key) {
    if (!BUCKET) return;
    await s3.deleteObject({ Bucket: BUCKET, Key: key }).promise();
  }
}

module.exports = new StorageService();
