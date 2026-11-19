const multer = require('multer');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { getUserUploadsDir } = require('../services/user-storage');

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    // authRequired 先于 multer 执行，文件落到当前用户自己的目录
    cb(null, getUserUploadsDir(req.user.id));
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const name = `${uuidv4()}${ext}`;
    cb(null, name);
  },
});

const fileFilter = (req, file, cb) => {
  if (file.mimetype === 'application/pdf') {
    cb(null, true);
  } else {
    cb(new Error('仅支持 PDF 文件'), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
});

module.exports = upload;
