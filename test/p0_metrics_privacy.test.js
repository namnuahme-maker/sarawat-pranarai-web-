'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');

const WEB_ROOT = path.resolve(__dirname, '..');
const P0_LIB_PATH = path.join(WEB_ROOT, 'lib', 'p0_metrics_privacy.js');
const AUDIT_LIB_PATH = path.join(WEB_ROOT, 'lib', 'audit_logger.js');
const PRIVACY_ROUTE_PATH = path.join(WEB_ROOT, 'routes', 'privacyAudit.js');
const { createAuthMiddleware } = require(path.join(WEB_ROOT, 'middleware', 'auth.js'));
const { signAuthToken } = require(path.join(WEB_ROOT, 'lib', 'shared_core.js'));
const { registerAnalyticsRoutes } = require(path.join(WEB_ROOT, 'routes', 'analytics.js'));
const { registerCaseRoutes } = require(path.join(WEB_ROOT, 'routes', 'cases.js'));
const { registerLostFoundRoutes } = require(path.join(WEB_ROOT, 'routes', 'lostFound.js'));

function createMockSupabase(initialTables = {}) {
  const tables = {};
  for (const [k, v] of Object.entries(initialTables)) {
    tables[k] = Array.isArray(v) ? v.map((row) => ({ ...row })) : [];
  }

  const makeChain = (tableName) => {
    const filters = [];
    let lim = null;
    let isHead = false;
    let wantsCount = false;
    let pendingInsert = null;
    let pendingUpdate = null;

    const matchFilters = (row) => {
      for (const [op, col, val] of filters) {
        if (op === 'eq' && String(row[col] ?? '') !== String(val ?? '')) return false;
        if (op === 'neq' && String(row[col] ?? '') === String(val ?? '')) return false;
        if (op === 'in' && (!Array.isArray(val) || !val.includes(row[col]))) return false;
        if (op === 'gte' && String(row[col] ?? '') < String(val ?? '')) return false;
        if (op === 'lte' && String(row[col] ?? '') > String(val ?? '')) return false;
        if (op === 'or') {
          const clauses = String(val).split(',').map((s) => s.trim());
          const matched = clauses.some((clause) => {
            const m = clause.match(/^([^.]+)\.eq\.(.+)$/);
            if (!m) return false;
            return String(row[m[1]] ?? '') === m[2];
          });
          if (!matched) return false;
        }
      }
      return true;
    };

    const isUuid = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ''));
    const checkUuidFilterError = () => {
      if (tableName !== 'members') return null;
      for (const [op, col, val] of filters) {
        if (op === 'eq' && col === 'id' && !isUuid(val)) {
          return { message: `invalid input syntax for type uuid: "${val}"` };
        }
        if (op === 'or') {
          const clauses = String(val).split(',').map((s) => s.trim());
          for (const clause of clauses) {
            const m = clause.match(/^id\.eq\.(.+)$/);
            if (m && !isUuid(m[1])) {
              return { message: `invalid input syntax for type uuid: "${m[1]}"` };
            }
          }
        }
      }
      return null;
    };

    const exec = () => {
      if (!tables[tableName]) tables[tableName] = [];
      const uuidErr = checkUuidFilterError();
      if (uuidErr) return { data: null, count: 0, error: uuidErr };
      if (pendingInsert) {
        const items = Array.isArray(pendingInsert) ? pendingInsert : [pendingInsert];
        const inserted = items.map((item) => {
          const row = { id: item.id || `${tableName}-${tables[tableName].length + 1}`, ...item };
          tables[tableName].push(row);
          return row;
        });
        pendingInsert = null;
        return { data: inserted, count: inserted.length, error: null };
      }
      if (pendingUpdate) {
        const rows = tables[tableName].filter(matchFilters);
        rows.forEach((r) => Object.assign(r, pendingUpdate));
        pendingUpdate = null;
        return { data: rows, count: rows.length, error: null };
      }
      let rows = tables[tableName].filter(matchFilters).map((r) => ({ ...r }));
      const totalMatched = rows.length;
      if (lim !== null) rows = rows.slice(0, lim);
      return {
        data: isHead ? null : rows,
        count: wantsCount ? totalMatched : undefined,
        error: null
      };
    };

    const chain = {
      select: (_cols, opts) => {
        if (opts && opts.count === 'exact') wantsCount = true;
        if (opts && opts.head) isHead = true;
        return chain;
      },
      insert: (payload) => { pendingInsert = payload; return chain; },
      update: (payload) => { pendingUpdate = payload; return chain; },
      eq: (col, val) => { filters.push(['eq', col, val]); return chain; },
      neq: (col, val) => { filters.push(['neq', col, val]); return chain; },
      in: (col, val) => { filters.push(['in', col, val]); return chain; },
      gte: (col, val) => { filters.push(['gte', col, val]); return chain; },
      lte: (col, val) => { filters.push(['lte', col, val]); return chain; },
      or: (expr) => { filters.push(['or', null, expr]); return chain; },
      order: () => chain,
      limit: (n) => { lim = n; return chain; },
      maybeSingle: async () => {
        const res = exec();
        return { data: (res.data && res.data[0]) || null, error: res.error };
      },
      single: async () => {
        const res = exec();
        return { data: (res.data && res.data[0]) || null, error: res.error };
      },
      then: (resolve, reject) => Promise.resolve(exec()).then(resolve, reject)
    };
    return chain;
  };

  return {
    __tables: tables,
    from: (tableName) => makeChain(tableName)
  };
}

function httpRequest({ port, reqPath, method = 'GET', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const reqHeaders = {
      Host: 'sarawat-promax.onrender.com',
      ...headers
    };
    if (payload) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: reqPath,
      method,
      headers: reqHeaders
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(data); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, body: parsed, raw: data });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function makeTestToken(role) {
  const base = {
    id: `user-${role.toLowerCase()}`,
    username: `u_${role.toLowerCase()}`,
    displayName: `ทดสอบ ${role}`,
    isGuildMember: true,
    isVerified: true,
    exp: Math.floor(Date.now() / 1000) + 3600
  };
  if (role === 'ADMIN') return signAuthToken({ ...base, role: 'ADMIN', isAdmin: true, canManageMembers: true, isLeader: true });
  if (role === 'TEACHER') return signAuthToken({ ...base, role: 'TEACHER', isTeacher: true, canManageMembers: true, isLeader: true });
  if (role === 'LEADER') return signAuthToken({ ...base, role: 'MEMBER', isLeader: true });
  return signAuthToken({ ...base, role: 'MEMBER', isLeader: false, isAdmin: false, isTeacher: false });
}

test('P0 unit: KPI formulas handle zero-data honestly and separate leave from duty attendance', () => {
  const p0 = require(P0_LIB_PATH);

  const zeroDuty = p0.computeDutyAttendanceRate({ present: 0, late: 0, leave: 0, absent: 0 });
  assert.equal(zeroDuty.rate, null);
  assert.equal(zeroDuty.hasData, false);
  assert.equal(zeroDuty.display, 'ยังไม่มีข้อมูล');
  assert.equal(zeroDuty.fractionLabel, 'ยังไม่มีข้อมูลในช่วงนี้');

  const duty = p0.computeDutyAttendanceRate({ present: 7, late: 1, leave: 1, absent: 1 });
  assert.equal(duty.rate, 80);
  assert.equal(duty.numerator, 8);
  assert.equal(duty.denominator, 10);
  assert.equal(duty.hasData, true);
  assert.equal(duty.display, '80%');
  assert.ok(duty.fractionLabel.includes('8') && duty.fractionLabel.includes('10'));

  const force = p0.computeForceReadiness({ active: 30, total: 31, todayLeaves: 2 });
  assert.equal(force.availableToday, 28);
  assert.equal(force.rate, 93);
  assert.equal(force.numerator, 28);
  assert.equal(force.denominator, 30);
  assert.equal(force.activeRate, 97);
  assert.equal(force.hasData, true);

  const zeroForce = p0.computeForceReadiness({ active: 0, total: 0, todayLeaves: 0 });
  assert.equal(zeroForce.rate, null);
  assert.equal(zeroForce.hasData, false);
  assert.equal(zeroForce.display, 'ยังไม่มีข้อมูล');
});

test('P0 unit: role resolution, masking, and public verify minimization', () => {
  const p0 = require(P0_LIB_PATH);

  assert.equal(p0.resolvePrivacyRole({ isAdmin: true }), 'ADMIN');
  assert.equal(p0.resolvePrivacyRole({ isTeacher: true }), 'TEACHER');
  assert.equal(p0.resolvePrivacyRole({ isLeader: true }), 'LEADER');
  assert.equal(p0.resolvePrivacyRole({ isVerified: true }), 'OFFICER');
  assert.equal(p0.resolvePrivacyRole(null), 'PUBLIC');

  assert.equal(p0.canRevealSensitivePii({ isAdmin: true }), true);
  assert.equal(p0.canRevealSensitivePii({ isTeacher: true }), true);
  assert.equal(p0.canRevealSensitivePii({ isLeader: true }), true);
  assert.equal(p0.canRevealSensitivePii({ isVerified: true }), false);
  assert.equal(p0.canRevealSensitivePii(null), false);

  assert.equal(p0.maskContact('089-123-4567'), '08x-xxx-4567');
  assert.equal(p0.maskContact('somchai@pranarai.ac.th'), 'so***@pranarai.ac.th');
  const maskedHandle = p0.maskContact('namnuah_01');
  assert.ok(maskedHandle.startsWith('na') && maskedHandle.endsWith('01') && maskedHandle.includes('*'));

  const maskedName = p0.maskPersonName('นายสมชาย ใจดี (ม.5/1)');
  assert.ok(!maskedName.includes('ใจดี'), `Expected surname masked, got: ${maskedName}`);
  assert.ok(maskedName.includes('ม.5/1'), `Expected class kept readable, got: ${maskedName}`);

  const maskedNick = p0.maskPersonName('[TS1] นายณิชกานต์ คำไชย (น้ำเหนือ)');
  assert.ok(!maskedNick.includes('น้ำเหนือ'), `Expected nickname in parens stripped/masked, got: ${maskedNick}`);
  assert.ok(!maskedNick.includes('คำไชย'), `Expected surname masked, got: ${maskedNick}`);

  const sanitizedCase = p0.sanitizeCaseForList({
    case_id: 'CASE-1001',
    category: 'แจ้งเหตุทะเลาะวิวาท',
    description: 'ติดต่อกลับที่ 089-123-4567 หรือ somchai@pranarai.ac.th ด่วน',
    location: 'อาคาร 2 โทร 081-222-3333',
    reporter_name: 'นายสมชาย ใจดี (ชั้น ม.5/1)',
    reporter_email: 'somchai@pranarai.ac.th',
    contact_info: '089-123-4567',
    status: 'PENDING'
  }, { isVerified: true });
  assert.equal('reporter_email' in sanitizedCase, false);
  assert.equal('contact_info' in sanitizedCase, false);
  assert.equal(sanitizedCase.pii_redacted, true);
  assert.ok(!sanitizedCase.location_summary.includes('081-222-3333'));
  assert.ok(!sanitizedCase.description_preview.includes('089-123-4567'));
  assert.ok(!sanitizedCase.description_preview.includes('somchai@pranarai.ac.th'));

  const sanitizedClaim = p0.sanitizeClaimForList({
    id: 'clm-1',
    claim_code: 'CLM-2026-001',
    item_type: 'กระเป๋าสตางค์',
    claimant_name: 'นางสาวสุดา รักเรียน',
    claimant_class: 'ม.4/2',
    claimant_contact: '089-123-4567',
    status: 'PENDING'
  }, { isVerified: true });
  assert.equal(sanitizedClaim.contact_redacted, true);
  assert.ok(!sanitizedClaim.claimant_contact.includes('123'));
  assert.ok(!sanitizedClaim.claimant_name.includes('รักเรียน'));

  const publicMember = p0.sanitizePublicVerifyMember({
    id: 'uuid-1',
    first_name: 'สมชาย',
    last_name: 'ใจดี',
    nickname: 'ชาย',
    student_no: '99887',
    phone_number: '0891234567',
    grade_class: 'ม.5/1',
    duty_day: 'M',
    duty_id: 'M1',
    role: 'MEMBER',
    shift_role: 'OFFICER',
    status: 'ACTIVE',
    profile_image_url: 'https://example.com/a.png'
  });
  assert.equal('student_no' in publicMember, false);
  assert.equal('phone_number' in publicMember, false);
  assert.equal('grade_class' in publicMember, false);
  assert.equal(p0.getRoleLabelTh('MEMBER'), 'สารวัตรนักเรียน');
  assert.equal(publicMember.role_label, 'สารวัตรนักเรียน');
  assert.equal(publicMember.duty_id, 'M1');
  assert.equal(publicMember.school, 'โรงเรียนพระนารายณ์');
});

test('P0 HTTP integration: stats, analytics, executive-brief, cases, claims, verify, and privacy audit logs', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevPort = process.env.PORT;
  process.env.NODE_ENV = 'production';
  process.env.PORT = '10001';

  const { registerPrivacyAuditRoutes } = require(PRIVACY_ROUTE_PATH);
  const p0 = require(P0_LIB_PATH);
  const todayBkk = p0.getBangkokDateStr(0);

  const mockSupabase = createMockSupabase({
    members: [
      {
        id: 'm-1',
        first_name: 'สมชาย',
        last_name: 'ใจดี',
        nickname: 'ชาย',
        duty_id: 'M1',
        duty_day: 'M',
        grade_class: 'ม.5/1',
        student_no: '69001',
        phone_number: '081-234-5678',
        role: 'MEMBER',
        shift_role: 'OFFICER',
        status: 'ACTIVE',
        profile_image_url: 'https://example.com/p1.png'
      },
      {
        id: 'm-2',
        first_name: 'กานต์',
        last_name: 'รักเรียน',
        nickname: 'กานต์',
        duty_id: 'T1',
        duty_day: 'T',
        grade_class: 'ม.6/1',
        student_no: '69002',
        phone_number: '082-345-6789',
        role: 'PRESIDENT',
        shift_role: 'HEAD',
        status: 'PENDING_APPROVAL'
      }
    ],
    attendance_records: [],
    leave_requests: [
      {
        id: 'lv-1',
        duty_id: 'M1',
        leave_type: 'ลาป่วย',
        created_at: `${todayBkk}T08:00:00+07:00`,
        status: 'PENDING'
      }
    ],
    cases: [
      {
        case_id: 'CASE-9001',
        category: 'พบของต้องสงสัย',
        location: 'อาคาร 3 โทร 089-999-8888',
        description: 'นักเรียนแจ้งเหตุติดต่อกลับ 089-999-8888 หรือ rep@pranarai.ac.th',
        reporter_name: 'นายวิชัย ตั้งใจ (ชั้น ม.4/3)',
        reporter_email: 'rep@pranarai.ac.th',
        contact_info: '089-999-8888',
        incident_date_time: `${todayBkk}T09:15:00+07:00`,
        evidence_urls: [],
        status: 'PENDING'
      }
    ],
    lost_items: [],
    lost_claims: [
      {
        id: 'clm-uuid-1',
        claim_code: 'CLM-2026-009',
        category: 'กระเป๋า',
        item_type: 'กระเป๋าสตางค์สีดำ',
        characteristics: 'มีบัตรนักเรียนภายใน',
        lost_location: 'โรงอาหาร',
        lost_date: todayBkk,
        claimant_name: 'นางสาวมาลี สุขใจ',
        claimant_class: 'ม.3/2',
        claimant_contact: '087-654-3210',
        status: 'PENDING',
        created_at: `${todayBkk}T10:00:00+07:00`
      }
    ],
    shift_leadership: [],
    system_logs: []
  });

  const testApp = express();
  testApp.use(express.json());
  const auth = createAuthMiddleware({ supabase: mockSupabase, webRoot: WEB_ROOT });
  auth.registerAuthRoutes(testApp);
  registerPrivacyAuditRoutes(testApp, { supabase: mockSupabase, auth });
  registerAnalyticsRoutes(testApp, {
    supabase: mockSupabase,
    auth,
    getAttendanceData: () => ({ sessions: [], records: [] }),
    getCasesCache: () => [],
    getLostFoundData: () => ({ items: [] })
  });
  registerCaseRoutes(testApp, {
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

  const srv = http.createServer(testApp);
  await new Promise((resolve) => srv.listen(0, resolve));
  const { port } = srv.address();

  try {
    const officerToken = makeTestToken('OFFICER');
    const leaderToken = makeTestToken('LEADER');

    // 1. /api/stats
    const statsRes = await httpRequest({
      port,
      reqPath: '/api/stats',
      headers: { Authorization: `Bearer ${officerToken}` }
    });
    assert.equal(statsRes.status, 200);
    assert.equal(statsRes.body.leaves.today, 1);
    assert.equal(statsRes.body.leaves.todayCount, 1);
    assert.equal(statsRes.body.forceReadiness.denominator, 1);
    assert.equal(statsRes.body.forceReadiness.availableToday, 0);
    assert.equal(statsRes.body.forceReadiness.rate, 0);
    assert.ok(statsRes.body.forceReadiness.definition);
    assert.ok(statsRes.body.meta.syncedAt);
    assert.ok(statsRes.body.meta.syncedAtBangkok);

    // 2. /api/analytics/overview with 0 attendance -> null readiness (NEVER 100!)
    const overviewRes = await httpRequest({
      port,
      reqPath: `/api/analytics/overview?startDate=2026-12-01&endDate=2026-12-05`,
      headers: { Authorization: `Bearer ${officerToken}` }
    });
    assert.equal(overviewRes.status, 200);
    assert.equal(overviewRes.body.data.summary.readinessRate, null);
    assert.equal(overviewRes.body.data.summary.hasAttendanceData, false);
    assert.equal(overviewRes.body.data.summary.readinessDisplay, 'ยังไม่มีข้อมูล');
    assert.ok(overviewRes.body.data.meta.period.confirmedRangeText);
    assert.ok(overviewRes.body.data.meta.definitions.dutyAttendanceRate);
    // Out-of-range case (today is 2026-12-21) must not leak into 2026-12-01..2026-12-05
    assert.equal(overviewRes.body.data.cases.total, 0);

    // Overview for today includes masked case & masked org phone for officer
    const overviewAll = await httpRequest({
      port,
      reqPath: '/api/analytics/overview?preset=30d',
      headers: { Authorization: `Bearer ${officerToken}` }
    });
    assert.equal(overviewAll.status, 200);
    assert.equal(overviewAll.body.data.cases.recent.length, 1);
    assert.equal('reporter_email' in overviewAll.body.data.cases.recent[0], false);
    assert.equal('contact_info' in overviewAll.body.data.cases.recent[0], false);
    const orgOfficer = overviewAll.body.data.organization.find((o) => o.shift_code === 'M')?.officers?.[0];
    assert.ok(orgOfficer);
    assert.ok(!orgOfficer.phone || !orgOfficer.phone.includes('234'));
    assert.ok(orgOfficer.phone_masked);

    // 3. /api/analytics/executive-brief -> shift readinessRate null when no records
    const briefRes = await httpRequest({
      port,
      reqPath: '/api/analytics/executive-brief?preset=month',
      headers: { Authorization: `Bearer ${leaderToken}` }
    });
    assert.equal(briefRes.status, 200);
    assert.equal(briefRes.body.data.shiftBreakdown[0].readinessRate, null);
    assert.equal(briefRes.body.data.shiftBreakdown[0].hasData, false);
    assert.ok(briefRes.body.data.meta.definitions);

    // 4. GET /api/cases masked for BOTH officer and leader
    for (const tok of [officerToken, leaderToken]) {
      const casesRes = await httpRequest({
        port,
        reqPath: '/api/cases',
        headers: { Authorization: `Bearer ${tok}` }
      });
      assert.equal(casesRes.status, 200);
      assert.equal(casesRes.body.meta.piiRedacted, true);
      const c = casesRes.body.data[0];
      assert.equal('reporter_email' in c, false);
      assert.equal('contact_info' in c, false);
      assert.ok(!JSON.stringify(c).includes('089-999-8888'));
      assert.ok(!JSON.stringify(c).includes('rep@pranarai.ac.th'));
    }

    // 5. GET /api/cases/:id/detail -> 403 OFFICER, 200 LEADER + scrubbed audit log
    const denyCase = await httpRequest({
      port,
      reqPath: '/api/cases/CASE-9001/detail',
      headers: { Authorization: `Bearer ${officerToken}` }
    });
    assert.equal(denyCase.status, 403);

    const allowCase = await httpRequest({
      port,
      reqPath: `/api/cases/CASE-9001/detail?reason=${encodeURIComponent('ตรวจคดี โทร 089-999-8888')}`,
      headers: { Authorization: `Bearer ${leaderToken}` }
    });
    assert.equal(allowCase.status, 200);
    assert.equal(allowCase.body.data.reporter_email, 'rep@pranarai.ac.th');
    assert.equal(allowCase.body.data.contact_info, '089-999-8888');
    const caseLog = mockSupabase.__tables.system_logs.find((l) => l.source === 'WEB_PRIVACY_AUDIT' && l.metadata?.resourceId === 'CASE-9001');
    assert.ok(caseLog, 'Expected audit log for CASE-9001 detail reveal');
    assert.ok(!JSON.stringify(caseLog).includes('089-999-8888'), 'Audit log must NOT contain raw phone number');
    assert.ok(!JSON.stringify(caseLog).includes('rep@pranarai.ac.th'), 'Audit log must NOT contain raw email');

    // 6. GET /api/lost-found/claims masked in list
    const claimsRes = await httpRequest({
      port,
      reqPath: '/api/lost-found/claims',
      headers: { Authorization: `Bearer ${leaderToken}` }
    });
    assert.equal(claimsRes.status, 200);
    assert.equal(claimsRes.body.data[0].contact_redacted, true);
    assert.ok(!claimsRes.body.data[0].claimant_contact.includes('654'));

    // 7. POST /api/lost-found/claims/:id/reveal-contact -> 403 OFFICER, 200 LEADER + scrubbed log
    const denyClaim = await httpRequest({
      port,
      reqPath: '/api/lost-found/claims/clm-uuid-1/reveal-contact',
      method: 'POST',
      headers: { Authorization: `Bearer ${officerToken}` },
      body: { reason: 'ติดต่อรับของ' }
    });
    assert.equal(denyClaim.status, 403);

    const allowClaim = await httpRequest({
      port,
      reqPath: '/api/lost-found/claims/clm-uuid-1/reveal-contact',
      method: 'POST',
      headers: { Authorization: `Bearer ${leaderToken}` },
      body: { reason: 'ติดต่อผู้แจ้งเบอร์ 087-654-3210' }
    });
    assert.equal(allowClaim.status, 200);
    assert.equal(allowClaim.body.claimant_contact, '087-654-3210');
    const claimLog = mockSupabase.__tables.system_logs.find((l) => l.source === 'WEB_PRIVACY_AUDIT' && l.metadata?.action === 'LOST_CLAIM_CONTACT_REVEAL');
    assert.ok(claimLog, 'Expected audit log for claim contact reveal');
    assert.ok(!JSON.stringify(claimLog).includes('087-654-3210'), 'Audit log must NOT contain raw claimant phone');

    // 8. GET /api/verify/:id public minimized payload + Referrer-Policy
    const verifyRes = await httpRequest({
      port,
      reqPath: '/api/verify/M1'
    });
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.body.valid, true);
    assert.equal(verifyRes.headers['referrer-policy'], 'no-referrer');
    assert.equal('student_no' in verifyRes.body.member, false);
    assert.equal('phone_number' in verifyRes.body.member, false);
    assert.equal(verifyRes.body.member.school, 'โรงเรียนพระนารายณ์');
    assert.equal(verifyRes.body.member.duty_id, 'M1');
    assert.equal(verifyRes.body.member.role_label, 'สารวัตรนักเรียน');

    // 9. POST /api/audit/privacy-event requires auth
    const unauthAudit = await httpRequest({
      port,
      reqPath: '/api/audit/privacy-event',
      method: 'POST',
      body: { action: 'CARD_EXPORT', resourceType: 'card', itemCount: 1 }
    });
    assert.equal(unauthAudit.status, 401);

    const okAudit = await httpRequest({
      port,
      reqPath: '/api/audit/privacy-event',
      method: 'POST',
      headers: { Authorization: `Bearer ${leaderToken}` },
      body: { action: 'CARD_EXPORT', resourceType: 'card', resourceId: 'M1', itemCount: 1 }
    });
    assert.equal(okAudit.status, 200);
    assert.equal(okAudit.body.success, true);
  } finally {
    srv.close();
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevPort === undefined) delete process.env.PORT;
    else process.env.PORT = prevPort;
  }
});

test('P0 static UI/UX audit: honest KPIs, sync badges, native <dialog> privacy confirms, and clean verify page', () => {
  const indexHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'index.html'), 'utf8');
  assert.ok(!indexHtml.includes('id="kpi-readiness-rate" class="counter-value text-3xl sm:text-4xl font-black font-mono tracking-tight text-emerald-400 drop-shadow-[0_0_15px_rgba(52,211,153,0.4)] tabular-nums">100%'), 'index.html must not hardcode static 100% readiness');
  assert.ok(indexHtml.includes('statsRes.forceReadiness'), 'index.html must read statsRes.forceReadiness');
  assert.ok(indexHtml.includes('dashboard-conn-status'), 'index.html must show SSE connection status');
  assert.ok(indexHtml.includes('dashboard-sync-time'), 'index.html must show last sync timestamp');
  assert.ok(indexHtml.includes('confirmSensitiveAction'), 'index.html must confirm sensitive actions');
  assert.ok(indexHtml.includes("new EventSource('/api/events')"), 'index.html must keep SSE EventSource');

  const analyticsHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'analytics.html'), 'utf8');
  assert.ok(!analyticsHtml.includes('s.readinessRate || 100'), 'analytics.html must not fallback to || 100');
  assert.ok(analyticsHtml.includes('confirmed-range-banner'), 'analytics.html must render confirmed date range banner');
  assert.ok(analyticsHtml.includes('ยังไม่มีข้อมูลในช่วงนี้'), 'analytics.html must explain empty date ranges');
  assert.ok(analyticsHtml.includes('analytics-conn-status'), 'analytics.html must show connection status');
  assert.ok(analyticsHtml.includes('phone_masked'), 'analytics.html must render masked org phone');

  const briefHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'executive-brief.html'), 'utf8');
  assert.ok(briefHtml.includes('ยังไม่มีข้อมูล'), 'executive-brief.html must handle null readinessRate');
  assert.ok(briefHtml.includes('confirmSensitiveAction'), 'executive-brief.html must confirm before printing sensitive report');

  const lostHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'lost-found.html'), 'utf8');
  assert.ok(lostHtml.includes('/reveal-contact'), 'lost-found.html must reveal contact via audited endpoint');
  assert.ok(lostHtml.includes('confirmSensitiveAction'), 'lost-found.html must confirm sensitive reveals/prints');

  const cardStudioHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'card-studio.html'), 'utf8');
  assert.ok(cardStudioHtml.includes('confirmSensitiveAction'), 'card-studio.html must confirm personal ID card exports');

  const verifyHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'verify.html'), 'utf8');
  assert.ok(verifyHtml.includes('data-public-header="true"'), 'verify.html must keep public header marker');
  assert.ok(!verifyHtml.includes('0634125121'), 'verify.html must remove hardcoded real student phone');
  assert.ok(!verifyHtml.includes('ณิชกานต์'), 'verify.html must remove hardcoded real student name');
  assert.ok(!verifyHtml.includes('downloadVerifyPNG'), 'verify.html must remove public PNG download button');
  assert.ok(!verifyHtml.includes('window.print()'), 'verify.html must remove public print button');
  assert.ok(verifyHtml.includes('verify-lookup-form'), 'verify.html must include manual card ID lookup form');

  const layoutJs = fs.readFileSync(path.join(WEB_ROOT, 'public', 'assets', 'js', 'global-layout.js'), 'utf8');
  assert.ok(layoutJs.includes('confirmSensitiveAction'), 'global-layout.js must expose SarawatUI.confirmSensitiveAction');
  assert.ok(layoutJs.includes('showModal()'), 'confirmSensitiveAction must use native dialog.showModal()');
  assert.ok(layoutJs.includes("returnValue = ''"), 'confirmSensitiveAction must reset dialog.returnValue on close');
  assert.ok(!layoutJs.includes('role="dialog"'), 'native dialog must not add role="dialog"');
  assert.ok(!layoutJs.includes('aria-modal'), 'native dialog must not add aria-modal');
  assert.ok(layoutJs.includes('href="/login"'), 'public header must link to /login instead of internal /');

  const themeCss = fs.readFileSync(path.join(WEB_ROOT, 'public', 'assets', 'css', 'global-theme.css'), 'utf8');
  assert.ok(themeCss.includes('dialog:modal') && themeCss.includes('overscroll-behavior: contain'), 'global-theme.css must contain scroll inside modal dialog');
  assert.ok(themeCss.includes('dialog::backdrop') && themeCss.includes('overflow: hidden'), 'global-theme.css must stop scroll chaining on dialog::backdrop');
});
