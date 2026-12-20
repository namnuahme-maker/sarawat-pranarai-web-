/**
 * 🌐 SARAWAT PRANARAI - CENTRAL COMMAND WEB SERVER
 * เว็บแดชบอร์ดศูนย์บัญชาการสารวัตรนักเรียน โรงเรียนพระนารายณ์
 * Modular Express Entrypoint (routes/, middleware/, services/, lib/)
 */

require('dotenv').config();

process.on('uncaughtException', (err) => {
  console.error('[WEB FATAL] Uncaught Exception:', err?.stack || err);
});
process.on('unhandledRejection', (reason, promise) => {
  console.error('[WEB WARN] Unhandled Rejection at:', promise, 'reason:', reason);
});

const express = require('express');
const cors = require('cors');
const path = require('path');

let wsTransport = null;
try {
  wsTransport = require('ws');
  if (!globalThis.WebSocket) {
    globalThis.WebSocket = wsTransport;
  }
} catch (e) {}

const { createClient } = require('@supabase/supabase-js');
const { uploadToGoogleDrive, downloadFromGoogleDrive } = require('./services/gdrive_service');
const { custodyOrFilter, isSchoolCustodyItem } = require('./lib/school_custody');
const {
  DEFAULT_WEB_URL,
  DEFAULT_BOT_URL,
  getWebDashboardUrl,
  getBotServiceUrl
} = require('./lib/shared_core');
const { createAuthMiddleware } = require('./middleware/auth');
const { createSseService } = require('./services/sse');
const { registerMemberRoutes } = require('./routes/members');
const { registerCaseRoutes } = require('./routes/cases');
const { registerCardRoutes } = require('./routes/cards');
const { registerLostFoundRoutes } = require('./routes/lostFound');
const { registerAttendanceRoutes } = require('./routes/attendance');
const { registerAnalyticsRoutes } = require('./routes/analytics');
const { registerDispatchRoutes } = require('./routes/dispatch');
const { registerSearchRoutes } = require('./routes/search');
const { registerPhotoBgRoutes } = require('./routes/photoBg');
const { registerRecruitmentRoutes } = require('./routes/recruitment');
const { registerPrivacyAuditRoutes } = require('./routes/privacyAudit');

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 10001;

// Helper: สร้าง Supabase Client แบบปลอดภัย ป้องกัน Server Crash เมื่อขาดการตั้งค่า ENV
function createSafeSupabaseClient(url, key, context = 'WEB') {
  const cleanUrl = String(url || '').trim();
  const cleanKey = String(key || '').trim();
  if (cleanUrl && cleanKey) {
    try {
      const options = {
        auth: { persistSession: false, autoRefreshToken: false }
      };
      if (wsTransport) {
        options.realtime = { transport: wsTransport };
      }
      const client = createClient(cleanUrl, cleanKey, options);
      console.log(`[${context}] ✅ เชื่อมต่อ Supabase สำเร็จ: ${cleanUrl.substring(0, 25)}...`);
      return client;
    } catch (e) {
      console.error(`[${context}] ⚠️ ไม่สามารถเชื่อมต่อ Supabase:`, e.message);
    }
  } else {
    console.warn(`[${context}] ⚠️ ขาดค่า SUPABASE_URL หรือ SUPABASE_SERVICE_ROLE_KEY - ใช้งาน Safe Mock Fallback`);
  }

  const dummyChain = {
    select: () => dummyChain,
    insert: () => dummyChain,
    update: () => dummyChain,
    delete: () => dummyChain,
    eq: () => dummyChain,
    neq: () => dummyChain,
    in: () => dummyChain,
    is: () => dummyChain,
    or: () => dummyChain,
    order: () => dummyChain,
    limit: () => dummyChain,
    range: () => dummyChain,
    single: async () => ({ data: null, error: new Error('Supabase unconfigured') }),
    maybeSingle: async () => ({ data: null, error: null }),
    then: (resolve) => resolve({ data: [], error: null })
  };

  return {
    from: () => dummyChain,
    storage: {
      from: () => ({
        upload: async () => ({ data: null, error: new Error('Supabase storage unconfigured') }),
        getPublicUrl: () => ({ data: { publicUrl: '' } }),
        remove: async () => ({ data: null, error: null })
      })
    }
  };
}

// เชื่อมต่อ Supabase Database
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = createSafeSupabaseClient(supabaseUrl, supabaseKey, 'WEB');

// Shared Thursday/Duty helpers & HMAC token helpers live in ./lib/shared_core.

// =============================================================
// 🔐 DISCORD OAUTH2 AUTHENTICATION & SESSION CONFIGURATION

const auth = createAuthMiddleware({ supabase, webRoot: __dirname });
const { broadcastWebEvent, registerSseRoutes } = createSseService({
  requireAuth: auth.requireAuth,
  hasSupabaseConfig: Boolean(supabaseUrl && supabaseKey)
});

const ALLOWED_CORS_ORIGINS = new Set([
  DEFAULT_WEB_URL,
  'https://sarawat-pranarai-web.onrender.com',
  'https://sarawat-pranarai-web-.onrender.com',
  DEFAULT_BOT_URL,
  getWebDashboardUrl(),
  getBotServiceUrl(),
  'http://localhost:10001',
  'http://localhost:10000'
]);

app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    const normalized = String(origin).replace(/\/$/, '');
    if (ALLOWED_CORS_ORIGINS.has(normalized) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalized)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: true
}));
app.use((req, res, next) => { res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin'); next(); });
app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ limit: '100mb', extended: true }));

// Static assets & public entry pages
app.use('/assets', express.static(path.join(__dirname, 'public', 'assets')));
app.use('/uploads', express.static(path.join(__dirname, 'public', 'uploads')));
app.get('/favicon.ico', (req, res) => res.sendFile(path.join(__dirname, 'public', 'favicon.ico')));
app.get(['/crop', '/crop.html'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'crop.html')));
app.get(['/attendance-checkin', '/attendance-checkin.html'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'attendance-checkin.html')));

// Authentication routes + global page/API auth gates
auth.registerAuthRoutes(app);

// SSE realtime event stream + public Supabase presence check
registerSseRoutes(app);

// Domain route modules
const casesHelpers = registerCaseRoutes(app, { supabase, auth, broadcastWebEvent, uploadToGoogleDrive, webRoot: __dirname });
const cardsHelpers = registerCardRoutes(app, { supabase, auth, uploadToGoogleDrive, downloadFromGoogleDrive, webRoot: __dirname });
const lostFoundHelpers = registerLostFoundRoutes(app, { supabase, auth, broadcastWebEvent, uploadToGoogleDrive, custodyOrFilter, isSchoolCustodyItem, webRoot: __dirname });
const attendanceHelpers = registerAttendanceRoutes(app, { supabase, auth, broadcastWebEvent, uploadToGoogleDrive, webRoot: __dirname });
const dispatchHelpers = registerDispatchRoutes(app, { supabase, auth, broadcastWebEvent, webRoot: __dirname });
const memberHelpers = registerMemberRoutes(app, {
  supabase,
  auth,
  broadcastWebEvent,
  uploadToGoogleDrive,
  webRoot: __dirname,
  getAttendanceData: attendanceHelpers.getAttendanceData,
  getCasesCache: casesHelpers.getCasesCache,
  getLostFoundData: lostFoundHelpers.getLostFoundData,
  getDispatchLogsFromCache: dispatchHelpers.getDispatchLogsFromCache
});
registerAnalyticsRoutes(app, { supabase, auth, getAttendanceData: attendanceHelpers.getAttendanceData, getCasesCache: casesHelpers.getCasesCache, getLostFoundData: lostFoundHelpers.getLostFoundData, getAcademicPeriod: memberHelpers.getAcademicPeriod, fallbackRosters: attendanceHelpers.ATTENDANCE_FALLBACK_ROSTERS });
registerSearchRoutes(app, { supabase, auth, getCasesCache: casesHelpers.getCasesCache, getLostFoundData: lostFoundHelpers.getLostFoundData, getDispatchLogsFromCache: dispatchHelpers.getDispatchLogsFromCache });
registerPhotoBgRoutes(app, { supabase, auth });
registerRecruitmentRoutes(app, { supabase, auth, broadcastWebEvent, uploadToGoogleDrive, webRoot: __dirname });
registerPrivacyAuditRoutes(app, { supabase, auth });

// HTML page routes
app.get(['/analytics', '/analytics.html', '/stats-overview', '/records'], auth.requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'analytics.html'));
});
app.get(['/executive-brief', '/executive-brief.html', '/report-brief'], auth.requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'executive-brief.html'));
});
app.get(['/lost-found', '/lost-found.html'], auth.requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'lost-found.html'));
});
app.get(['/bodycam-upload', '/bodycam-upload.html'], auth.requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'bodycam-upload.html'));
});
app.get(['/verify', '/verify.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'verify.html'));
});
app.get(['/card-studio', '/card-studio.html', '/card', '/card.html'], auth.requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'card-studio.html'));
});
app.get(['/dashboard', '/dashboard.html', '/app', '/console'], auth.requireAuth, (req, res) => {
  res.redirect('/');
});
app.get(['/attendance-sheet', '/attendance-sheet.html', '/print-attendance'], auth.requireAuth, (req, res) => {
  const shift = req.query.shift || 'M';
  res.redirect(`/attendance-scan?shift=${shift}`);
});
app.get(['/attendance-scan', '/attendance-scan.html', '/scan-attendance'], auth.requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'attendance-scan.html'));
});
app.get(['/landing', '/landing.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'landing.html'));
});
app.get(['/', '/index.html'], auth.requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Static assets & remaining public files (after explicit redirects)
app.use(express.static(path.join(__dirname, 'public'), { index: false }));
app.get('*', auth.requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

if (require.main === module) {
  app.listen(PORT, async () => {
    console.log(`[SARAWAT-WEB] 🌐 Dashboard Online on http://localhost:${PORT}`);
    try {
      await cardsHelpers.syncLayoutConfigFromSupabase();
    } catch (e) {}
  });
}

module.exports = { app };
