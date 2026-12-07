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

test('POST /api/members activates web-added officers immediately, auto-assigns duty_id, and wires getUserFromReq', async () => {
  const core = require('../lib/shared_core');
  const express = require('express');
  const http = require('http');
  const { createAuthMiddleware } = require('../middleware/auth');
  const { registerMemberRoutes } = require('../routes/members');

  const insertedPayloads = [];
  const cleanupFilters = [];
  let memberRows = [
    { id: 'u1', duty_id: 'M1', duty_day: 'M', status: 'ACTIVE', discord_id: '111' },
    { id: 'u2', duty_id: 'M2', duty_day: 'M', status: 'ACTIVE', discord_id: '222' }
  ];

  const makeChain = (table) => {
    const state = { table, action: null, filters: [], op: null };
    const exec = async () => {
      if (state.table === 'members' && state.action === 'insert') {
        return { data: state.inserted, error: null };
      }
      if (state.table === 'members' && state.op === 'single_eq_name') {
        return { data: null, error: null };
      }
      if (state.table === 'members' && state.action === 'select') {
        const list = memberRows.filter(r => state.filters.every(([k, op, v]) => {
          if (op === 'eq') return r[k] === v;
          if (op === 'not_null') return r[k] !== null && r[k] !== undefined;
          if (op === 'is_null') return r[k] === null;
          if (op === 'neq') return r[k] !== v;
          return true;
        }));
        return { data: list, error: null };
      }
      if (state.table === 'members' && state.action === 'delete') {
        return { data: [], error: null };
      }
      return { data: [], error: null };
    };
    const chain = {
      select: () => { if (!state.action) state.action = 'select'; return chain; },
      insert: (rows) => {
        state.action = 'insert';
        const row = { id: `new-${insertedPayloads.length + 1}`, ...rows[0] };
        state.inserted = row;
        insertedPayloads.push(row);
        memberRows.push(row);
        return chain;
      },
      update: () => { state.action = 'update'; return chain; },
      delete: () => { state.action = 'delete'; return chain; },
      eq: (k, v) => { state.filters.push([k, 'eq', v]); if (k === 'last_name') state.op = 'single_eq_name'; return chain; },
      neq: (k, v) => { state.filters.push([k, 'neq', v]); if (table === 'members') cleanupFilters.push([k, 'neq', v]); return chain; },
      is: (k, v) => { state.filters.push([k, v === null ? 'is_null' : 'eq', v]); return chain; },
      in: () => chain,
      not: (k, op, v) => { if (op === 'is' && v === null) state.filters.push([k, 'not_null', null]); return chain; },
      maybeSingle: async () => ({ data: null, error: null }),
      single: async () => exec(),
      then: (res, rej) => exec().then(res, rej)
    };
    return chain;
  };
  const mockSupabase = { from: (t) => makeChain(t) };

  const testApp = express();
  testApp.use(express.json());
  const auth = createAuthMiddleware({ supabase: mockSupabase, webRoot: WEB_ROOT });
  const events = [];
  registerMemberRoutes(testApp, {
    supabase: mockSupabase,
    auth,
    broadcastWebEvent: (topic, data) => events.push({ topic, data }),
    uploadToGoogleDrive: async () => ({}),
    webRoot: WEB_ROOT
  });

  const token = core.signAuthToken({
    id: 'teacher_1',
    username: 'TeacherOne',
    role: 'TEACHER',
    isTeacher: true,
    exp: Math.floor(Date.now() / 1000) + 600
  });

  const srv = http.createServer(testApp);
  await new Promise(resolve => srv.listen(0, resolve));
  const { port } = srv.address();
  try {
    // 1. Add regular student with duty_day M and blank duty_id -> must be ACTIVE + M3
    const res1 = await fetch(`http://127.0.0.1:${port}/api/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ first_name: 'สมชาย', last_name: 'รักเรียน', duty_day: 'M' })
    });
    assert.equal(res1.status, 201, `Expected 201, got ${res1.status}`);
    const body1 = await res1.json();
    assert.equal(body1.member.status, 'ACTIVE');
    assert.equal(body1.member.duty_day, 'M');
    assert.equal(body1.member.duty_id, 'M3');
    assert.equal(body1.member.discord_id, null);
    assert.ok(events.some(e => e.topic === 'members'), 'Must broadcast SSE member update');

    // 2. Add teacher -> ACTIVE, duty_day ALL, duty_id null
    const res2 = await fetch(`http://127.0.0.1:${port}/api/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ first_name: 'อาจารย์หนึ่ง', last_name: 'ใจดี', role: 'TEACHER' })
    });
    assert.equal(res2.status, 201);
    const body2 = await res2.json();
    assert.equal(body2.member.status, 'ACTIVE');
    assert.equal(body2.member.duty_day, 'ALL');
    assert.equal(body2.member.duty_id, null);

    // 3. cleanup-unlinked must exclude ACTIVE members
    cleanupFilters.length = 0;
    const res3 = await fetch(`http://127.0.0.1:${port}/api/members/cleanup-unlinked`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
    });
    assert.equal(res3.status, 200);
    assert.ok(
      cleanupFilters.some(([k, op, v]) => k === 'status' && op === 'neq' && v === 'ACTIVE'),
      'cleanup-unlinked must NEVER delete ACTIVE members without Discord'
    );
  } finally {
    srv.close();
  }

  // Also ensure attendance.js destructured getUserFromReq cleanly and index.html protects ACTIVE in selectUnlinkedTestMembers
  const attCode = fs.readFileSync(path.join(WEB_ROOT, 'routes', 'attendance.js'), 'utf8');
  assert.ok(attCode.slice(0, 500).includes('getUserFromReq'), 'attendance.js must destructure getUserFromReq from auth');
  const idxHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'index.html'), 'utf8');
  const fnIdx = idxHtml.indexOf('function selectUnlinkedTestMembers()');
  const fnSlice = idxHtml.slice(fnIdx, fnIdx + 450);
  assert.equal(fnSlice.includes('!m.discord_id ||'), false, 'selectUnlinkedTestMembers must not select ACTIVE members without Discord');
});

test('Bottom-left OS version slide badge, version.json, and public /api/system/version endpoint', async () => {
  const versionPath = path.join(WEB_ROOT, 'version.json');
  assert.ok(fs.existsSync(versionPath), 'web/version.json must exist');
  const versionMeta = JSON.parse(fs.readFileSync(versionPath, 'utf8'));
  assert.equal(versionMeta.osName, 'SARAWAT PRANARAI OS');
  assert.equal(versionMeta.version, 'v2.7.0');
  assert.ok(versionMeta.updatedAt, 'updatedAt must be set');
  assert.equal(versionMeta.updateStartDate, '2026-11-06');
  assert.equal(versionMeta.updateEndDate, '2026-12-01');

  const express = require('express');
  const http = require('http');
  const { createAuthMiddleware } = require('../middleware/auth');
  const { registerAnalyticsRoutes } = require('../routes/analytics');

  const prevNodeEnv = process.env.NODE_ENV;
  const prevPort = process.env.PORT;
  process.env.NODE_ENV = 'production';
  process.env.PORT = '10001';

  const testApp = express();
  const mockSupabase = { from: () => ({ select: () => mockSupabase.from() }) };
  const auth = createAuthMiddleware({ supabase: mockSupabase, webRoot: WEB_ROOT });
  auth.registerAuthRoutes(testApp);
  registerAnalyticsRoutes(testApp, {
    supabase: mockSupabase,
    auth,
    getAttendanceData: () => ({ sessions: [], records: [] }),
    getCasesCache: () => []
  });

  const srv = http.createServer(testApp);
  await new Promise((resolve) => srv.listen(0, resolve));
  const { port } = srv.address();
  try {
    const res = await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: '/api/system/version',
        method: 'GET',
        headers: { Host: 'sarawat-promax.onrender.com' }
      }, (r) => {
        let data = '';
        r.on('data', (c) => { data += c; });
        r.on('end', () => resolve({ status: r.statusCode, body: JSON.parse(data || '{}') }));
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(res.status, 200, `Expected public /api/system/version 200 without auth, got ${res.status}`);
    assert.equal(res.body.success, true);
    assert.equal(res.body.osName, 'SARAWAT PRANARAI OS');
    assert.equal(res.body.version, 'v2.7.0');
    assert.equal(res.body.updateStartDate, '2026-11-06');
    assert.equal(res.body.updateEndDate, '2026-12-01');
    assert.ok(res.body.updatedAt);
  } finally {
    srv.close();
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevPort === undefined) delete process.env.PORT;
    else process.env.PORT = prevPort;
  }

  const badgePath = path.join(WEB_ROOT, 'public', 'assets', 'js', 'version-badge.js');
  assert.ok(fs.existsSync(badgePath), 'web/public/assets/js/version-badge.js must exist');
  const badgeCode = fs.readFileSync(badgePath, 'utf8');
  for (const snippet of ['sarawat-os-version-dock', 'aria-expanded', '@media print', 'prefers-reduced-motion', 'Asia/Bangkok', '/api/system/version', 'Escape']) {
    assert.ok(badgeCode.includes(snippet), `version-badge.js must include ${snippet}`);
  }

  const globalLayout = fs.readFileSync(path.join(WEB_ROOT, 'public', 'assets', 'js', 'global-layout.js'), 'utf8');
  assert.ok(globalLayout.includes('version-badge.js'), 'global-layout.js must load version-badge.js');

  for (const page of ['attendance-scan.html', 'attendance-checkin.html', 'crop.html', 'landing.html', 'login.html']) {
    const html = fs.readFileSync(path.join(WEB_ROOT, 'public', page), 'utf8');
    assert.ok(html.includes('/assets/js/version-badge.js'), `${page} must include /assets/js/version-badge.js`);
  }
  const loginHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'login.html'), 'utf8');
  assert.ok(loginHtml.includes('v2.7.0'), 'login.html must show v2.7.0');
  const landingHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'landing.html'), 'utf8');
  assert.ok(landingHtml.includes('v2.7.0'), 'landing.html must show v2.7.0');
});

function createIntelMockSupabase(tables = {}) {
  const makeChain = (tableName) => {
    const filters = [];
    let lim = null;
    const applyRows = () => {
      let rows = Array.isArray(tables[tableName]) ? tables[tableName].map((r) => ({ ...r })) : [];
      for (const [col, op, val] of filters) {
        if (op === 'eq') rows = rows.filter((r) => String(r[col] ?? '') === String(val ?? ''));
        else if (op === 'neq') rows = rows.filter((r) => String(r[col] ?? '') !== String(val ?? ''));
        else if (op === 'in') rows = rows.filter((r) => Array.isArray(val) && val.includes(r[col]));
        else if (op === 'gte') rows = rows.filter((r) => String(r[col] ?? '') >= String(val ?? ''));
        else if (op === 'lte') rows = rows.filter((r) => String(r[col] ?? '') <= String(val ?? ''));
      }
      if (lim !== null) rows = rows.slice(0, lim);
      return rows;
    };
    const chain = {
      select: () => chain,
      eq: (k, v) => { filters.push([k, 'eq', v]); return chain; },
      neq: (k, v) => { filters.push([k, 'neq', v]); return chain; },
      in: (k, v) => { filters.push([k, 'in', v]); return chain; },
      gte: (k, v) => { filters.push([k, 'gte', v]); return chain; },
      lte: (k, v) => { filters.push([k, 'lte', v]); return chain; },
      order: () => chain,
      limit: (n) => { lim = n; return chain; },
      maybeSingle: async () => {
        const rows = applyRows();
        return { data: rows[0] || null, error: null };
      },
      single: async () => {
        const rows = applyRows();
        return { data: rows[0] || null, error: rows[0] ? null : { message: 'Not found' } };
      },
      then: (res, rej) => Promise.resolve({ data: applyRows(), error: null }).then(res, rej)
    };
    return chain;
  };
  return { from: (t) => makeChain(t) };
}

function httpJson({ port, reqPath, headers = {} }) {
  const http = require('http');
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: reqPath,
      method: 'GET',
      headers: { Host: 'sarawat-promax.onrender.com', ...headers }
    }, (r) => {
      let raw = '';
      r.on('data', (c) => { raw += c; });
      r.on('end', () => {
        let body = {};
        try { body = JSON.parse(raw || '{}'); } catch (e) {}
        resolve({ status: r.statusCode, body });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

test('Officer Service Dossier: GET /api/members/:id/dossier + #card-modal service tab & ?memberId bugfix', async () => {
  const express = require('express');
  const http = require('http');
  const core = require(WEB_SHARED_PATH);
  const { createAuthMiddleware } = require('../middleware/auth');
  const { registerMemberRoutes } = require('../routes/members');

  const prevNodeEnv = process.env.NODE_ENV;
  const prevPort = process.env.PORT;
  process.env.NODE_ENV = 'production';
  process.env.PORT = '10001';

  const mockSupabase = createIntelMockSupabase({
    members: [
      {
        id: 'm-1',
        first_name: 'สมชาย',
        last_name: 'สายตรวจ',
        nickname: 'เอ',
        duty_id: 'TS1',
        duty_day: 'ThS',
        grade_class: 'ม.5/1',
        role: 'MEMBER',
        status: 'ACTIVE',
        phone_number: '0812345678',
        discord_id: 'u-other'
      }
    ],
    attendance_records: [
      { id: 'a1', member_id: 'm-1', duty_id: 'TS1', duty_date: '2026-12-01', status: 'PRESENT', created_at: '2026-12-01T07:30:00Z' },
      { id: 'a2', member_id: 'm-1', duty_id: 'TS1', duty_date: '2026-11-30', status: 'PRESENT', created_at: '2026-11-30T07:30:00Z' },
      { id: 'a3', member_id: 'm-1', duty_id: 'TS1', duty_date: '2026-11-29', status: 'PRESENT', created_at: '2026-11-29T07:30:00Z' },
      { id: 'a4', member_id: 'm-1', duty_id: 'TS1', duty_date: '2026-11-28', status: 'PRESENT', created_at: '2026-11-28T07:30:00Z' },
      { id: 'a5', member_id: 'm-1', duty_id: 'TS1', duty_date: '2026-11-27', status: 'PRESENT', created_at: '2026-11-27T07:30:00Z' }
    ],
    leave_requests: [],
    cases: [
      { id: 'c1', case_id: 'CASE-001', assigned_officer_id: 'm-1', status: 'RESOLVED', category: 'ระเบียบเครื่องแต่งกาย', incident_date_time: '2026-11-30T09:00:00Z' },
      { id: 'c2', case_id: 'CASE-002', assigned_officer_id: 'm-1', status: 'RESOLVED', category: 'ทะเลาะวิวาท', incident_date_time: '2026-11-28T12:00:00Z' },
      { id: 'c3', case_id: 'CASE-003', assigned_officer_id: 'm-1', status: 'RESOLVED', category: 'สูบบุหรี่ไฟฟ้า', incident_date_time: '2026-11-25T15:00:00Z' }
    ],
    lost_items: [
      { id: 'l1', item_code: 'LF-001', title: 'กระเป๋าสตางค์', finder_duty_id: 'TS1', status: 'CLAIMED', created_at: '2026-11-29T10:00:00Z' },
      { id: 'l2', item_code: 'LF-002', title: 'กุญแจรถ', officer_duty_id: 'TS1', status: 'WAITING_OWNER', created_at: '2026-11-26T10:00:00Z' },
      { id: 'l3', item_code: 'LF-003', title: 'บัตรนักเรียน', recorded_by: 'TS1 สมชาย', status: 'CLAIMED', created_at: '2026-11-24T10:00:00Z' }
    ],
    dispatch_logs: [
      { id: 'd1', title: 'คำสั่งตรวจตรา', sender_id: 'u-other', created_at: '2026-12-01T08:00:00Z' }
    ],
    shift_leadership: []
  });

  const testApp = express();
  const auth = createAuthMiddleware({ supabase: mockSupabase, webRoot: WEB_ROOT });
  auth.registerAuthRoutes(testApp);
  registerMemberRoutes(testApp, {
    supabase: mockSupabase,
    auth,
    broadcastWebEvent: () => {},
    uploadToGoogleDrive: async () => ({}),
    webRoot: WEB_ROOT,
    getAttendanceData: () => ({ sessions: [], records: [] }),
    getCasesCache: () => [],
    getLostFoundData: () => ({ items: [], claims: [] }),
    getDispatchLogsFromCache: () => []
  });

  const memberToken = core.signAuthToken({
    id: 'u-member',
    username: 'MemberUser',
    role: 'MEMBER',
    isAdmin: false,
    isLeader: false,
    exp: Math.floor(Date.now() / 1000) + 600
  });

  const srv = http.createServer(testApp);
  await new Promise((resolve) => srv.listen(0, resolve));
  const { port } = srv.address();
  try {
    const unauth = await httpJson({ port, reqPath: '/api/members/m-1/dossier' });
    assert.equal(unauth.status, 401, 'Unauthenticated /api/members/:id/dossier must return 401');

    const res = await httpJson({
      port,
      reqPath: '/api/members/m-1/dossier',
      headers: { Authorization: `Bearer ${memberToken}` }
    });
    assert.equal(res.status, 200, `Expected 200 for dossier, got ${res.status}`);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.member.phone_number, '081-xxx-xxxx', 'Phone must be masked for non-leader non-self');
    assert.equal(res.body.data.stats.present, 5);
    assert.equal(res.body.data.stats.streak, 5);
    assert.equal(res.body.data.stats.onTimeRate, 100);
    assert.equal(res.body.data.stats.casesResolved, 3);
    assert.equal(res.body.data.stats.lostHandled, 3);
    const medalIds = res.body.data.medals.map((m) => m.id);
    assert.ok(medalIds.includes('iron-guard'), 'Must earn iron-guard medal');
    assert.ok(medalIds.includes('case-closer'), 'Must earn case-closer medal');
    assert.ok(medalIds.includes('eagle-eye'), 'Must earn eagle-eye medal');
    assert.ok(Array.isArray(res.body.data.timeline) && res.body.data.timeline.length > 0, 'Must include sorted timeline');
    for (let i = 1; i < res.body.data.timeline.length; i++) {
      const prevTs = new Date(res.body.data.timeline[i - 1].date || 0).getTime();
      const currTs = new Date(res.body.data.timeline[i].date || 0).getTime();
      assert.ok(prevTs >= currTs, 'Timeline must be sorted newest-first');
    }

    const notFound = await httpJson({
      port,
      reqPath: '/api/members/non-existent/dossier',
      headers: { Authorization: `Bearer ${memberToken}` }
    });
    assert.equal(notFound.status, 404, 'Unknown member dossier must return 404');
  } finally {
    srv.close();
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevPort === undefined) delete process.env.PORT;
    else process.env.PORT = prevPort;
  }

  const indexHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'index.html'), 'utf8');
  for (const marker of ['dossier-tab-info', 'dossier-tab-service', 'dossier-service-panel', 'switchDossierTab', '/dossier']) {
    assert.ok(indexHtml.includes(marker), `index.html must include ${marker}`);
  }
  const paramIdx = indexHtml.indexOf("urlParams.get('edit') === 'self' || urlParams.get('memberId')");
  assert.notEqual(paramIdx, -1, 'index.html must handle ?memberId deep-link');
  const paramSlice = indexHtml.slice(paramIdx, paramIdx + 550);
  const editModeCallIdx = paramSlice.indexOf('toggleMemberEditMode(true)');
  assert.notEqual(editModeCallIdx, -1);
  assert.ok(
    paramSlice.slice(0, editModeCallIdx).includes("urlParams.get('edit') === 'self'"),
    '?memberId= must NOT unconditionally force toggleMemberEditMode(true); guard with edit === self'
  );
});

test('Police MDT Global Search: GET /api/search + native <dialog closedby="any"> mdt-search.js & header trigger', async () => {
  const express = require('express');
  const http = require('http');
  const core = require(WEB_SHARED_PATH);
  const { createAuthMiddleware } = require('../middleware/auth');
  const { registerSearchRoutes } = require('../routes/search');

  const prevNodeEnv = process.env.NODE_ENV;
  const prevPort = process.env.PORT;
  process.env.NODE_ENV = 'production';
  process.env.PORT = '10001';

  const mockSupabase = createIntelMockSupabase({
    members: [
      {
        id: 'm-1',
        first_name: 'สมชาย',
        last_name: 'สายตรวจ',
        nickname: 'เอ',
        duty_id: 'TS1',
        duty_day: 'ThS',
        grade_class: 'ม.5/1',
        role: 'MEMBER',
        status: 'ACTIVE',
        phone_number: '0812345678',
        profile_image_url: ''
      }
    ],
    cases: [
      { id: 'c1', case_id: 'CASE-TS1', title: 'เหตุหน้าเสาธง', category: 'TS1 ตรวจพบ', description: 'ตรวจตรา', location: 'โดม', status: 'PENDING', incident_date_time: '2026-12-01T08:00:00Z' }
    ],
    lost_items: [
      { id: 'l1', item_code: 'LF-TS1', title: 'กระเป๋า TS1', category: 'กระเป๋า', location_found: 'อาคาร 2', status: 'WAITING_OWNER', created_at: '2026-12-01T09:00:00Z' }
    ],
    dispatch_logs: [
      { id: 'd1', title: 'คำสั่ง TS1 ประจำจุด', final_text: 'ตรวจพื้นที่ประตู 1', target_shift: 'ThS', urgency: 'HIGH', created_at: '2026-12-01T07:00:00Z' }
    ]
  });

  const testApp = express();
  const auth = createAuthMiddleware({ supabase: mockSupabase, webRoot: WEB_ROOT });
  auth.registerAuthRoutes(testApp);
  registerSearchRoutes(testApp, {
    supabase: mockSupabase,
    auth,
    getCasesCache: () => [],
    getLostFoundData: () => ({ items: [] }),
    getDispatchLogsFromCache: () => []
  });

  const token = core.signAuthToken({
    id: 'u-member',
    username: 'MemberUser',
    role: 'MEMBER',
    exp: Math.floor(Date.now() / 1000) + 600
  });

  const srv = http.createServer(testApp);
  await new Promise((resolve) => srv.listen(0, resolve));
  const { port } = srv.address();
  try {
    const unauth = await httpJson({ port, reqPath: '/api/search?q=TS1' });
    assert.equal(unauth.status, 401, 'Unauthenticated /api/search must return 401');

    const res = await httpJson({
      port,
      reqPath: '/api/search?q=TS1',
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.results.members.length, 1);
    assert.equal(res.body.results.cases.length, 1);
    assert.equal(res.body.results.lostItems.length, 1);
    assert.equal(res.body.results.dispatches.length, 1);
    assert.equal('phone_number' in res.body.results.members[0], false, '/api/search must NEVER leak phone_number');

    const emptyRes = await httpJson({
      port,
      reqPath: '/api/search?q=',
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(emptyRes.status, 200);
    assert.equal(emptyRes.body.counts.total, 0);
  } finally {
    srv.close();
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevPort === undefined) delete process.env.PORT;
    else process.env.PORT = prevPort;
  }

  const mdtJsPath = path.join(WEB_ROOT, 'public', 'assets', 'js', 'mdt-search.js');
  assert.ok(fs.existsSync(mdtJsPath), 'web/public/assets/js/mdt-search.js must exist');
  const mdtCode = fs.readFileSync(mdtJsPath, 'utf8');
  for (const required of [
    'sarawat-mdt-search-dialog',
    'closedby="any"',
    'showModal()',
    'overscroll-behavior: contain',
    '::backdrop',
    'HTMLDialogElement.prototype'
  ]) {
    assert.ok(mdtCode.includes(required), `mdt-search.js must include ${required}`);
  }
  assert.equal(mdtCode.includes('role="dialog"'), false, 'Native <dialog> must NOT add role="dialog"');
  assert.equal(mdtCode.includes('aria-modal'), false, 'Native <dialog> must NOT add aria-modal');
  assert.equal(/key\s*===\s*['"]Escape['"][\s\S]{0,80}\.close\s*\(/.test(mdtCode), false, 'Must NOT manually handle Escape to close modal <dialog>');

  const globalLayout = fs.readFileSync(path.join(WEB_ROOT, 'public', 'assets', 'js', 'global-layout.js'), 'utf8');
  for (const snippet of ['btn-mdt-search', 'mdt-search.js', '/executive-brief']) {
    assert.ok(globalLayout.includes(snippet), `global-layout.js must include ${snippet}`);
  }
});

test('Executive Brief 1-Click Report: GET /api/analytics/executive-brief + /executive-brief A4 HTML', async () => {
  const express = require('express');
  const http = require('http');
  const core = require(WEB_SHARED_PATH);
  const { createAuthMiddleware } = require('../middleware/auth');
  const { registerAnalyticsRoutes } = require('../routes/analytics');

  const prevNodeEnv = process.env.NODE_ENV;
  const prevPort = process.env.PORT;
  process.env.NODE_ENV = 'production';
  process.env.PORT = '10001';

  const mockSupabase = createIntelMockSupabase({
    members: [
      { id: 'p1', first_name: 'ณิชกานต์', last_name: 'คำไชย', nickname: 'น้ำเหนือ', duty_id: 'TS1', duty_day: 'ThS', grade_class: 'ม.5/7', role: 'PRESIDENT', status: 'ACTIVE' },
      { id: 't1', first_name: 'อาจารย์วิชัย', last_name: 'ที่ปรึกษา', nickname: 'วิชัย', duty_id: null, duty_day: 'ALL', role: 'TEACHER', shift_role: 'TEACHER', status: 'ACTIVE' }
    ],
    attendance_records: [
      { id: 'a1', duty_id: 'TS1', shift_code: 'M', duty_date: '2026-12-01', status: 'PRESENT' }
    ],
    leave_requests: [],
    cases: [],
    lost_items: [],
    shift_leadership: []
  });

  const testApp = express();
  const auth = createAuthMiddleware({ supabase: mockSupabase, webRoot: WEB_ROOT });
  auth.registerAuthRoutes(testApp);
  registerAnalyticsRoutes(testApp, {
    supabase: mockSupabase,
    auth,
    getAttendanceData: () => ({ sessions: [], records: [] }),
    getCasesCache: () => [],
    getLostFoundData: () => ({ items: [] }),
    getAcademicPeriod: () => ({ fullLabel: 'ภาคเรียนที่ 2 / ปีการศึกษา 2569 • ประจำไตรมาสที่ 1 (12 สัปดาห์)' }),
    fallbackRosters: {}
  });

  const token = core.signAuthToken({
    id: 'u-member',
    username: 'MemberUser',
    role: 'MEMBER',
    exp: Math.floor(Date.now() / 1000) + 600
  });

  const srv = http.createServer(testApp);
  await new Promise((resolve) => srv.listen(0, resolve));
  const { port } = srv.address();
  try {
    const unauth = await httpJson({ port, reqPath: '/api/analytics/executive-brief' });
    assert.equal(unauth.status, 401, 'Unauthenticated /api/analytics/executive-brief must return 401');

    const res = await httpJson({
      port,
      reqPath: '/api/analytics/executive-brief?preset=month',
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(res.status, 200, `Expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.period.preset, 'month');
    assert.equal(res.body.data.shiftBreakdown.length, 5);
    assert.ok(Array.isArray(res.body.data.standoutOfficers));
    assert.ok(Array.isArray(res.body.data.disciplineWatch));
    assert.ok(res.body.data.signatories.president);
    assert.ok(res.body.data.signatories.advisor);
    assert.ok(res.body.data.signatories.deputyDirector);
    assert.ok(res.body.data.verification.qrSvg.includes('<svg'));
  } finally {
    srv.close();
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevPort === undefined) delete process.env.PORT;
    else process.env.PORT = prevPort;
  }

  const briefHtmlPath = path.join(WEB_ROOT, 'public', 'executive-brief.html');
  assert.ok(fs.existsSync(briefHtmlPath), 'web/public/executive-brief.html must exist');
  const briefHtml = fs.readFileSync(briefHtmlPath, 'utf8');
  for (const marker of ['@page', 'A4', 'school_emblem.png', 'window.print()', 'ประธานสารวัตร', 'ครูที่ปรึกษา', 'รองผู้อำนวยการ', '/api/analytics/executive-brief', '<header id="sarawat-global-header"></header>', 'function setText(']) {
    assert.ok(briefHtml.includes(marker), `executive-brief.html must include ${marker}`);
  }

  const layoutJs = fs.readFileSync(path.join(WEB_ROOT, 'public', 'assets', 'js', 'global-layout.js'), 'utf8');
  assert.equal(layoutJs.includes("document.querySelector('header')"), false, 'mountGlobalHeader must not clobber nested <header> tags');
  assert.ok(layoutJs.includes("document.getElementById('sarawat-global-header') || document.querySelector('body > header')"), 'mountGlobalHeader must target body > header');
  assert.equal(layoutJs.includes('toast.classList.add(borderClass)'), false, 'SarawatUI.toast must split space-separated classes');
  assert.ok(layoutJs.includes('...borderClass.split'), 'SarawatUI.toast must spread borderClass tokens');

  const serverCode = fs.readFileSync(path.join(WEB_ROOT, 'server.js'), 'utf8');
  assert.ok(serverCode.includes('registerSearchRoutes'), 'server.js must mount registerSearchRoutes');
  assert.ok(serverCode.includes('/executive-brief'), 'server.js must serve /executive-brief');

  const analyticsHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'analytics.html'), 'utf8');
  assert.ok(analyticsHtml.includes('/executive-brief'), 'analytics.html must link to /executive-brief');
});

test('Regression: modularized web routes and auth import all required shared_core & crypto symbols and handle retries', async () => {
  const express = require('express');
  const http = require('http');
  const core = require(WEB_SHARED_PATH);
  const { createAuthMiddleware } = require('../middleware/auth');
  const { registerMemberRoutes } = require('../routes/members');
  const { registerAttendanceRoutes } = require('../routes/attendance');
  const { registerLostFoundRoutes } = require('../routes/lostFound');
  const { registerDispatchRoutes } = require('../routes/dispatch');

  const prevNodeEnv = process.env.NODE_ENV;
  const prevPort = process.env.PORT;
  process.env.NODE_ENV = 'production';
  process.env.PORT = '10001';

  const mockSupabase = createIntelMockSupabase({
    members: [
      {
        id: 'm1',
        first_name: 'สมชาย',
        last_name: 'ใจดี',
        nickname: 'ชาย',
        duty_day: 'TS',
        duty_id: 'TS1',
        role: 'ADMIN',
        status: 'ACTIVE',
        discord_id: 'u-admin-1'
      }
    ],
    attendance_records: [
      { id: 'att-1', duty_id: 'TS1', shift_code: 'TS', duty_date: '2026-12-01', status: 'PRESENT' }
    ],
    shift_leadership: []
  });

  const testApp = express();
  testApp.use(express.json());
  const auth = createAuthMiddleware({ supabase: mockSupabase, webRoot: WEB_ROOT });
  auth.registerAuthRoutes(testApp);
  registerMemberRoutes(testApp, {
    supabase: mockSupabase,
    auth,
    broadcastWebEvent: () => {},
    uploadToGoogleDrive: async () => null,
    webRoot: WEB_ROOT
  });
  registerAttendanceRoutes(testApp, {
    supabase: mockSupabase,
    auth,
    broadcastWebEvent: () => {},
    uploadToGoogleDrive: async () => null,
    webRoot: WEB_ROOT
  });
  registerLostFoundRoutes(testApp, {
    supabase: mockSupabase,
    auth,
    broadcastWebEvent: () => {},
    uploadToGoogleDrive: async () => null,
    custodyOrFilter: () => '',
    isSchoolCustodyItem: () => false,
    webRoot: WEB_ROOT
  });
  registerDispatchRoutes(testApp, {
    supabase: mockSupabase,
    auth,
    broadcastWebEvent: () => {},
    webRoot: WEB_ROOT
  });

  const adminToken = core.signAuthToken({
    id: 'u-admin-1',
    username: 'admin1',
    role: 'ADMIN',
    isAdmin: true,
    isVerified: true,
    isGuildMember: true,
    roles: [],
    exp: Math.floor(Date.now() / 1000) + 600
  });
  const selfieToken = core.signAuthToken({
    id: 'm1',
    action: 'attendance_checkin',
    exp: Math.floor(Date.now() / 1000) + 600
  });

  const origWarn = console.warn;
  const warnLogs = [];
  console.warn = (...args) => {
    warnLogs.push(args.map(a => String(a && a.stack ? a.stack : a)).join(' '));
  };

  const srv = http.createServer(testApp);
  await new Promise((resolve) => srv.listen(0, resolve));
  const { port } = srv.address();
  try {
    const authCookieHeader = { Cookie: `sarawat_auth=${adminToken}` };

    const membersRes = await httpJson({ port, reqPath: '/api/members?duty_day=M', headers: authCookieHeader });
    assert.equal(membersRes.status, 200, `Expected 200 for /api/members?duty_day=M, got ${membersRes.status}: ${JSON.stringify(membersRes.body)}`);
    assert.equal(membersRes.body.success, true);

    const attRes = await httpJson({ port, reqPath: '/api/attendance/records', headers: authCookieHeader });
    assert.equal(attRes.status, 200, `Expected 200 for /api/attendance/records, got ${attRes.status}: ${JSON.stringify(attRes.body)}`);
    assert.equal(attRes.body.success, true);

    const selfieRes = await httpJson({ port, reqPath: `/api/attendance/selfie-info?token=${encodeURIComponent(selfieToken)}` });
    assert.equal(selfieRes.status, 200, `Expected 200 for /api/attendance/selfie-info, got ${selfieRes.status}: ${JSON.stringify(selfieRes.body)}`);
    assert.equal(selfieRes.body.success, true);

    const lookupRes = await httpJson({ port, reqPath: '/api/inspectors/lookup/TS1', headers: authCookieHeader });
    assert.equal(lookupRes.status, 200, `Expected 200 for /api/inspectors/lookup/TS1, got ${lookupRes.status}: ${JSON.stringify(lookupRes.body)}`);
    assert.equal(lookupRes.body.success, true);

    const meRes = await httpJson({ port, reqPath: '/api/auth/me', headers: authCookieHeader });
    assert.equal(meRes.status, 200, `Expected 200 for /api/auth/me, got ${meRes.status}`);
    assert.equal(meRes.body.loggedIn, true);
    assert.ok(String(meRes.body.user?.rank || '').includes('ผู้ดูแลระบบ'), `Expected user.rank to include ผู้ดูแลระบบ, got ${meRes.body.user?.rank}`);
    const refErrWarn = warnLogs.find(w => w.includes('ReferenceError') || w.includes('baseDutyDay is not defined'));
    assert.equal(refErrWarn, undefined, `Unexpected ReferenceError warning in /api/auth/me: ${refErrWarn}`);
  } finally {
    console.warn = origWarn;
    srv.close();
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevPort === undefined) delete process.env.PORT;
    else process.env.PORT = prevPort;
  }

  const dispatchCode = fs.readFileSync(path.join(WEB_ROOT, 'routes', 'dispatch.js'), 'utf8');
  assert.ok(dispatchCode.includes("require('crypto')"), 'web/routes/dispatch.js must import crypto');

  const indexHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('fetchJsonWithRetry'), 'web/public/index.html must define fetchJsonWithRetry');
  assert.ok(indexHtml.includes('kpi-today-shift-name'), 'web/public/index.html must update kpi-today-shift-name on failure');
  assert.ok(indexHtml.includes('โหลดไม่สำเร็จ'), 'web/public/index.html must update KPI fallback label on members load failure');
});
