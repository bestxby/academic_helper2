const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const config = require('./config');
const logger = require('./utils/logger');

const app = express();

// Middleware
app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (mobile apps, curl, etc.)
    if (!origin) return callback(null, true);
    // Allow localhost and LAN IPs
    if (
      origin.includes('localhost') ||
      origin.includes('127.0.0.1') ||
      /^https?:\/\/(10|172\.(1[6-9]|2\d|3[01])|192\.168)\./.test(origin)
    ) {
      return callback(null, true);
    }
    // Also allow configured client URL
    if (origin === config.clientUrl) return callback(null, true);
    callback(null, true);
  },
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Ensure data directories exist
[config.paths.uploads, config.paths.vectorStore].forEach((dir) => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
});

// Routes
const authRoutes = require('./routes/auth');
const settingsRoutes = require('./routes/settings');
const crawlRoutes = require('./routes/crawl');
const innovationRoutes = require('./routes/innovation');
const referenceRoutes = require('./routes/reference');
const paperWritingRoutes = require('./routes/paper-writing');
const jobRoutes = require('./routes/jobs');
const paperCompassRoutes = require('./routes/paper-compass');
const { authRequired } = require('./middleware/auth');
const { seedInitialUser } = require('./db');
const { migrateLegacyUploads, usersBaseDir } = require('./services/user-storage');

// 初始化账号体系：创建初始账号并迁移历史上传文件
if (!fs.existsSync(usersBaseDir)) fs.mkdirSync(usersBaseDir, { recursive: true });
const initialUser = seedInitialUser();
if (initialUser) migrateLegacyUploads(initialUser.id);

app.use('/api/auth', authRoutes);
app.use('/api/settings', authRequired, settingsRoutes);
app.use('/api/crawl', authRequired, crawlRoutes);
app.use('/api/innovation', authRequired, innovationRoutes);
app.use('/api/reference', authRequired, referenceRoutes);
app.use('/api/paper-writing', authRequired, paperWritingRoutes);
app.use('/api/jobs', authRequired, jobRoutes);
app.use('/api/paper-compass', authRequired, paperCompassRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Serve static files in production
const clientDist = path.resolve(__dirname, '../client/dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

// Error handler
app.use((err, req, res, next) => {
  logger.error('Unhandled error', err);
  res.status(500).json({ error: err.message || '服务器内部错误' });
});

const server = app.listen(config.port, config.host, () => {
  logger.info(`Server running on http://${config.host}:${config.port}`);
  if (config.host === '0.0.0.0') {
    const nets = require('os').networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const net of nets[name]) {
        if (net.family === 'IPv4' && !net.internal) {
          logger.info(`  LAN: http://${net.address}:${config.port}`);
        }
      }
    }
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    logger.error(`Port ${config.port} is already in use. Please free the port or change PORT in .env`);
    process.exit(1);
  }
  throw err;
});

module.exports = app;
