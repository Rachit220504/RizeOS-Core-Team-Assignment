const multer = require('multer');
const { AppError } = require('../utils/AppError');

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const ALLOWED_DOC_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];

function createUpload({ allowedTypes, maxSizeMB = 5, fieldName }) {
  const storage = multer.memoryStorage();

  const fileFilter = (req, file, cb) => {
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new AppError(`Invalid file type: ${file.mimetype}`, 400), false);
    }
  };

  const upload = multer({
    storage,
    fileFilter,
    limits: { fileSize: maxSizeMB * 1024 * 1024 },
  });

  return upload.single(fieldName);
}

// Avatar upload (images only, 2MB)
const uploadAvatar = createUpload({
  allowedTypes: ALLOWED_IMAGE_TYPES,
  maxSizeMB: 2,
  fieldName: 'avatar',
});

// Resume upload (PDF/DOCX, 5MB)
const uploadResume = createUpload({
  allowedTypes: ALLOWED_DOC_TYPES,
  maxSizeMB: 5,
  fieldName: 'resume',
});

// Multer error handler wrapper
function handleUploadError(uploadMiddleware) {
  return (req, res, next) => {
    uploadMiddleware(req, res, (err) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return next(new AppError('File too large', 400));
        }
        return next(new AppError(`Upload error: ${err.message}`, 400));
      }
      if (err) return next(err);
      next();
    });
  };
}

module.exports = {
  uploadAvatar: handleUploadError(uploadAvatar),
  uploadResume: handleUploadError(uploadResume),
};
