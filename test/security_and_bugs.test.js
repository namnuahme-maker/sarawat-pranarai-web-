'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WEB_ROOT = path.join(__dirname, '..');
const BOT_ROOT = path.join(WEB_ROOT, '..', 'bot');
const WEB_SHARED_PATH = path.join(WEB_ROOT, 'lib', 'shared_core.js');
const BOT_SHARED_PATH = path.join(BOT_ROOT, 'lib', 'shared_core.js');

test('M1: shared_core.js exists in web and matches bot copy byte-for-byte', () => {
  assert.ok(fs.existsSync(WEB_SHARED_PATH), 'web/lib/shared_core.js must exist');
  if (fs.existsSync(BOT_SHARED_PATH)) {
    const webCode = fs.readFileSync(WEB_SHARED_PATH, 'utf8').replace(/\r\n/g, '\n');
    const botCode = fs.readFileSync(BOT_SHARED_PATH, 'utf8').replace(/\r\n/g, '\n');
    assert.equal(webCode, botCode, 'web/lib/shared_core.js and bot/lib/shared_core.js must stay identical');
  }
});

test('M1: shared_core token signing normalizes seconds and legacy milliseconds exp', () => {
  const core = require(WEB_SHARED_PATH);
  const nowSec = Math.floor(Date.now() / 1000);

  const secValid = core.signAuthToken({ id: 'u1', exp: nowSec + 300 });
  assert.equal(core.verifyAuthToken(secValid)?.id, 'u1');

  const secExpired = core.signAuthToken({ id: 'u1', exp: nowSec - 10 });
  assert.equal(core.verifyAuthToken(secExpired), null, 'Expired seconds token must be rejected');

  const msValid = core.signAuthToken({ id: 'u2', exp: Date.now() + 60_000 });
  assert.equal(core.verifyAuthToken(msValid)?.id, 'u2', 'Valid legacy ms token must be accepted');

  const msExpired = core.signAuthToken({ id: 'u2', exp: Date.now() - 5_000 });
  assert.equal(core.verifyAuthToken(msExpired), null, 'Expired legacy ms token must be rejected');

  assert.equal(core.verifyAuthToken(secValid.slice(0, -3) + 'xyz'), null, 'Tampered signature must be rejected');
});

test('M1: isSafeRedirectPath & sanitizeRedirectPath reject open redirects', () => {
  const core = require(WEB_SHARED_PATH);
  assert.equal(core.isSafeRedirectPath('/'), true);
  assert.equal(core.isSafeRedirectPath('/lost-found.html?tab=items'), true);
  assert.equal(core.isSafeRedirectPath('https://evil.example/phish'), false);
  assert.equal(core.isSafeRedirectPath('http://evil.example'), false);
  assert.equal(core.isSafeRedirectPath('//evil.example/login'), false);
  assert.equal(core.isSafeRedirectPath('/\\evil.example'), false);
  assert.equal(core.isSafeRedirectPath('javascript:alert(1)'), false);
  assert.equal(core.sanitizeRedirectPath('https://evil.example'), '/');
  assert.equal(core.sanitizeRedirectPath('/login?redirect=x'), '/');
  assert.equal(core.sanitizeRedirectPath('/analytics.html'), '/analytics.html');
});

test('M1: shared_core exports canonical Render URLs and helpers', () => {
  const core = require(WEB_SHARED_PATH);
  assert.equal(core.DEFAULT_WEB_URL, 'https://sarawat-promax.onrender.com');
  assert.equal(core.DEFAULT_BOT_URL, 'https://sarawat-pranarai-bot.onrender.com');
  assert.equal(core.canonicalDutyDay('Ts'), 'Th');
  assert.equal(core.canonicalDutyDay('TSS'), 'ThS');
  assert.equal(core.canonicalDutyId('tss4'), 'ThS4');
  assert.equal(core.baseDutyDay('ThS'), 'Th');
  assert.ok(core.ROLE_IDS.VERIFIED === '1567570844472053943');
});

function readWebBackendSources() {
  const files = [path.join(WEB_ROOT, 'server.js')];
  for (const dir of ['middleware', 'services', 'routes', 'lib']) {
    const full = path.join(WEB_ROOT, dir);
    if (!fs.existsSync(full)) continue;
    for (const f of fs.readdirSync(full)) {
      if (f.endsWith('.js')) files.push(path.join(full, f));
    }
  }
  return files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
}

test('M1: web/server.js removes SUPABASE_SERVICE_ROLE_KEY leak and provides SSE /api/events', () => {
  const serverCode = readWebBackendSources();
  const startIdx = serverCode.indexOf("app.get('/api/config/supabase-env'");
  assert.notEqual(startIdx, -1, '/api/config/supabase-env route must exist or be handled');
  const routeSlice = serverCode.slice(startIdx, startIdx + 400);
  assert.equal(routeSlice.includes('SUPABASE_SERVICE_ROLE_KEY'), false, 'Must NEVER expose SUPABASE_SERVICE_ROLE_KEY');
  assert.ok(serverCode.includes("app.get('/api/events'"), 'Must expose SSE endpoint GET /api/events');
  assert.ok(serverCode.includes('broadcastWebEvent'), 'Must have broadcastWebEvent helper');

  const indexHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'index.html'), 'utf8');
  assert.ok(indexHtml.includes("new EventSource('/api/events')"), 'index.html must connect to SSE /api/events');
});

test('M1: web/server.js fixes isLeader snowflake check, CORS, ROLE_VERIFIED, and runtime bugs', () => {
  const serverCode = readWebBackendSources();
  assert.equal(serverCode.includes("r.startsWith('ROLE_HEAD')"), false, 'Must not check fake literal string ROLE_HEAD');
  assert.equal(serverCode.includes('data[0]'), false, 'POST /api/cases must not crash returning undefined data[0]');
  assert.equal(serverCode.includes('1567570843335528578'), false, 'Must not use wrong fallback ROLE_VERIFIED');
  assert.ok(serverCode.includes('requireLeaderOrAdmin'), 'Must define and enforce requireLeaderOrAdmin middleware');
  assert.ok(serverCode.includes('requireAdmin'), 'Must define and enforce requireAdmin middleware');
  assert.ok(serverCode.includes('sanitizeRedirectPath'), 'Must sanitize OAuth & login redirects');
  assert.ok(serverCode.includes('getBotServiceUrl'), 'announceHandoverToDiscord must resolve bot URL cleanly');
});

test('M1: web/server.js protects write/admin endpoints with role middleware', () => {
  const serverCode = readWebBackendSources();
  const protectedRoutes = [
    /app\.post\(['"]\/api\/academic-period['"]\s*,\s*requireAdmin/,
    /app\.patch\(['"]\/api\/cases\/:id['"]\s*,\s*requireLeaderOrAdmin/,
    /app\.post\(['"]\/api\/cases\/:id\/evidence['"]\s*,\s*requireVerifiedOfficer/,
    /app\.post\(['"]\/api\/card-template['"]\s*,\s*requireLeaderOrAdmin/,
    /app\.post\(['"]\/api\/lost-found\/categories['"]\s*,\s*requireLeaderOrAdmin/,
    /app\.delete\(['"]\/api\/lost-found\/categories\/:id['"]\s*,\s*requireLeaderOrAdmin/,
    /app\.post\(['"]\/api\/lost-found\/items['"]\s*,\s*requireVerifiedOfficer/,
    /app\.post\(\[['"]\/api\/lost-found\/killfile['"]\s*,\s*['"]\/api\/lost-found\/reset['"]\]\s*,\s*requireAdmin/,
    /app\.post\(['"]\/api\/attendance\/approve['"]\s*,\s*requireLeaderOrAdmin/
  ];
  for (const rx of protectedRoutes) {
    assert.match(serverCode, rx, `Expected route guard matching ${rx}`);
  }
});

test('M1: Frontend and GDrive bugfixes + unified SQL schema', () => {
  const gdriveCode = fs.readFileSync(path.join(WEB_ROOT, 'services', 'gdrive_service.js'), 'utf8');
  assert.equal(gdriveCode.includes('C:\\\\Users\\\\NAMNUAH'), false, 'gdrive_service must not contain hardcoded personal Windows path');
  assert.equal(gdriveCode.includes('C:/Users/NAMNUAH'), false);

  const lostFoundHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'lost-found.html'), 'utf8');
  assert.ok(
    lostFoundHtml.includes('function showToast') || !lostFoundHtml.includes('showToast('),
    'lost-found.html must define showToast if called'
  );

  const checkinHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'attendance-checkin.html'), 'utf8');
  const catchIdx = checkinHtml.indexOf("fetch('/api/attendance/selfie-submit'");
  assert.notEqual(catchIdx, -1);
  const submitBlock = checkinHtml.slice(catchIdx, catchIdx + 1200);
  const catchPart = submitBlock.slice(submitBlock.indexOf('catch'));
  assert.equal(catchPart.includes('showSuccessAndRedirect()'), false, 'Network catch must NOT fake check-in success');

  const sql = fs.readFileSync(path.join(WEB_ROOT, 'sql', 'supabase_unified_migration.sql'), 'utf8');
  for (const col of ['checkin_time', 'gps_lat', 'gps_lng', 'evidence_photo_url', 'approval_status', 'updated_at', 'gdrive_file_id', 'bot_sessions', 'dispatch_logs']) {
    assert.ok(sql.includes(col), `Unified SQL migration must include ${col}`);
  }
});

test('M3: Frontend UX/UI consolidation, responsive fixes & Discord-Web bridge', () => {
  assert.ok(fs.existsSync(path.join(WEB_ROOT, 'public', 'assets', 'js', 'sarawat-utils.js')), 'sarawat-utils.js must exist');
  assert.equal(fs.existsSync(path.join(WEB_ROOT, 'public', 'assets', 'nav-auth.js')), false, 'Redundant nav-auth.js must be deleted');
  assert.equal(fs.existsSync(path.join(WEB_ROOT, 'public', 'dashboard.html')), false, 'Legacy dashboard.html must be deleted');

  const globalTheme = fs.readFileSync(path.join(WEB_ROOT, 'public', 'assets', 'css', 'global-theme.css'), 'utf8');
  assert.equal(globalTheme.includes('#items-grid > div'), false, 'global-theme.css must not leak #items-grid overrides');
  assert.equal(globalTheme.includes('.bg-midnight-900'), false, 'global-theme.css must not leak .bg-midnight-900');

  const verifyHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'verify.html'), 'utf8');
  assert.ok(verifyHtml.includes('data-public-header="true"'), 'verify.html must mark public header mode');
  assert.equal(verifyHtml.includes('</header>\r\n  </header>') || verifyHtml.includes('</header>\n  </header>'), false);

  const landingHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'landing.html'), 'utf8');
  assert.ok(landingHtml.includes('landing-mobile-nav'), 'landing.html must have mobile nav toggle <1280px');
  assert.equal(landingHtml.includes('tailwind.config ='), false, 'landing.html must not overwrite global tailwind.config');

  const lostFoundHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'lost-found.html'), 'utf8');
  assert.ok(lostFoundHtml.includes('id="modal-new-claim"') && lostFoundHtml.includes('submitNewClaim'), 'lost-found.html must support in-app claim modal');

  const cardStudioHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'card-studio.html'), 'utf8');
  assert.ok(cardStudioHtml.includes('fitStudioDropzone') && cardStudioHtml.includes("cardParams.get('id')"), 'card-studio.html must support ?id= lookup and responsive scale');

  const bodycamHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'bodycam-upload.html'), 'utf8');
  assert.ok(bodycamHtml.includes('bodycamAuthToken') && bodycamHtml.includes('returnToCaseDiscord'), 'bodycam-upload.html must carry auth token & Discord return');

  const entryCode = fs.readFileSync(path.join(WEB_ROOT, 'server.js'), 'utf8');
  const allBackendCode = readWebBackendSources();
  assert.ok(
    entryCode.indexOf('/attendance-sheet') < entryCode.indexOf("path.join(__dirname, 'public'), { index: false }"),
    'public root express.static must come AFTER /attendance-sheet route'
  );
  assert.ok(allBackendCode.includes("user.action === 'bodycam_upload'"), 'auth middleware must scope bodycam_upload tokens');
});

test('M4: web/server.js is modularized into middleware, services, and route files', () => {
  const entryLines = fs.readFileSync(path.join(WEB_ROOT, 'server.js'), 'utf8').split('\n').length;
  assert.ok(entryLines < 250, `Expected slim web/server.js < 250 lines, got ${entryLines}`);
  for (const rel of [
    'middleware/auth.js',
    'services/sse.js',
    'routes/members.js',
    'routes/cases.js',
    'routes/cards.js',
    'routes/lostFound.js',
    'routes/attendance.js',
    'routes/analytics.js',
    'routes/dispatch.js'
  ]) {
    assert.ok(fs.existsSync(path.join(WEB_ROOT, rel)), `Expected module web/${rel}`);
  }
  const { app } = require('../server.js');
  assert.ok(app, 'Modular web/server.js must export Express app');
});
