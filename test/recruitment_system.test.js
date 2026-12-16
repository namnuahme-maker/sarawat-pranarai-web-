'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const express = require('express');

const WEB_ROOT = path.resolve(__dirname, '..');
const { signAuthToken } = require('../lib/shared_core');
const { createAuthMiddleware } = require('../middleware/auth');
const { registerRecruitmentRoutes } = require('../routes/recruitment');
const {
  computeNextGeneration,
  normalizeCandidateInput,
  normalizeCriteriaList,
  validateScoreSubmission,
  calculateCandidateScoreMatrix,
  buildPromotionMemberRecord
} = require('../lib/recruitment_utils');

const VALID_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function httpRequest({ port, method = 'GET', reqPath, body = null, headers = {} }) {
  return new Promise((resolve, reject) => {
    const payload = body !== null && body !== undefined
      ? (typeof body === 'string' ? body : JSON.stringify(body))
      : null;
    const reqHeaders = {
      Host: 'sarawat-promax.onrender.com',
      ...headers
    };
    if (payload !== null && !reqHeaders['Content-Type']) {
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
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(raw); } catch (e) {}
        resolve({ status: res.statusCode, body: parsed, raw, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

function createRecruitmentMockSupabase() {
  const state = {
    exam_events: [],
    exam_criteria: [],
    exam_candidates: [],
    exam_scores: [],
    exam_score_logs: [],
    members: [],
    shift_leadership: [],
    storageUploads: []
  };

  const makeChain = (tableName) => {
    const query = {
      action: 'select',
      filters: [],
      notFilters: [],
      payload: null,
      onConflict: null,
      orderSpecs: []
    };

    const matches = (row) => {
      for (const [k, v] of query.filters) {
        if (String(row[k] ?? '') !== String(v ?? '')) return false;
      }
      for (const [k, op, v] of query.notFilters) {
        if (op === 'is' && v === null && (row[k] === null || row[k] === undefined)) return false;
      }
      return true;
    };

    const sortRows = (rows) => {
      if (query.orderSpecs.length === 0) return rows;
      return [...rows].sort((a, b) => {
        for (const { col, ascending } of query.orderSpecs) {
          const av = a[col] ?? '';
          const bv = b[col] ?? '';
          if (av < bv) return ascending ? -1 : 1;
          if (av > bv) return ascending ? 1 : -1;
        }
        return 0;
      });
    };

    const execute = async () => {
      if (!state[tableName]) state[tableName] = [];
      const table = state[tableName];

      if (query.action === 'insert') {
        const items = (Array.isArray(query.payload) ? query.payload : [query.payload]).map((r) => ({
          id: r.id || crypto.randomUUID(),
          ...r
        }));
        table.push(...items);
        return { data: items, error: null };
      }

      if (query.action === 'upsert') {
        const items = Array.isArray(query.payload) ? query.payload : [query.payload];
        const saved = [];
        for (const item of items) {
          let existing = null;
          if (query.onConflict === 'candidate_id,criterion_id,evaluator_key') {
            existing = table.find((r) =>
              r.candidate_id === item.candidate_id &&
              r.criterion_id === item.criterion_id &&
              r.evaluator_key === item.evaluator_key
            );
          }
          if (existing) {
            Object.assign(existing, item);
            saved.push({ ...existing });
          } else {
            const created = { id: item.id || crypto.randomUUID(), ...item };
            table.push(created);
            saved.push({ ...created });
          }
        }
        return { data: saved, error: null };
      }

      if (query.action === 'update') {
        const matched = table.filter(matches);
        for (const row of matched) Object.assign(row, query.payload);
        return { data: matched.map((r) => ({ ...r })), error: null };
      }

      if (query.action === 'delete') {
        const kept = [];
        const deleted = [];
        for (const row of table) {
          if (matches(row)) deleted.push(row);
          else kept.push(row);
        }
        state[tableName] = kept;
        if (tableName === 'exam_candidates') {
          const delIds = new Set(deleted.map((d) => d.id));
          state.exam_scores = state.exam_scores.filter((s) => !delIds.has(s.candidate_id));
          state.exam_score_logs = state.exam_score_logs.filter((l) => !delIds.has(l.candidate_id));
        }
        return { data: deleted, error: null };
      }

      const filtered = sortRows(table.filter(matches)).map((r) => ({ ...r }));
      return { data: filtered, error: null };
    };

    const chain = {
      select: () => chain,
      insert: (payload) => { query.action = 'insert'; query.payload = payload; return chain; },
      update: (payload) => { query.action = 'update'; query.payload = payload; return chain; },
      upsert: (payload, opts = {}) => {
        query.action = 'upsert';
        query.payload = payload;
        query.onConflict = opts.onConflict || null;
        return chain;
      },
      delete: () => { query.action = 'delete'; return chain; },
      eq: (k, v) => { query.filters.push([k, v]); return chain; },
      not: (k, op, v) => { query.notFilters.push([k, op, v]); return chain; },
      order: (col, opts = {}) => {
        query.orderSpecs.push({ col, ascending: opts.ascending !== false });
        return chain;
      },
      maybeSingle: async () => {
        const res = await execute();
        if (res.error) return { data: null, error: res.error };
        const row = Array.isArray(res.data) ? (res.data[0] || null) : res.data;
        return { data: row, error: null };
      },
      single: async () => {
        const res = await execute();
        if (res.error) return { data: null, error: res.error };
        const row = Array.isArray(res.data) ? (res.data[0] || null) : res.data;
        return { data: row, error: row ? null : { message: 'Row not found' } };
      },
      then: (resolve, reject) => execute().then(resolve, reject)
    };
    return chain;
  };

  return {
    state,
    from: (tableName) => makeChain(tableName),
    storage: {
      from: (bucket) => ({
        upload: async (storagePath, buf, opts) => {
          state.storageUploads.push({ bucket, storagePath, size: buf.length, opts });
          return { data: { path: storagePath }, error: null };
        },
        getPublicUrl: (storagePath) => ({
          data: { publicUrl: `https://example.supabase.co/storage/v1/object/public/${bucket}/${storagePath}` }
        })
      })
    }
  };
}

test('V13 SQL migrations define all recruitment tables and members.generation', () => {
  const standalone = fs.readFileSync(path.join(WEB_ROOT, 'sql', 'migration_v13_recruitment_exam.sql'), 'utf8');
  const unified = fs.readFileSync(path.join(WEB_ROOT, 'sql', 'supabase_unified_migration.sql'), 'utf8');

  for (const sql of [standalone, unified]) {
    assert.match(sql, /ADD COLUMN IF NOT EXISTS generation INT/i);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.exam_events/i);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.exam_criteria/i);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.exam_candidates/i);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.exam_scores/i);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.exam_score_logs/i);
  }
});

test('recruitment_utils: generation calculation, validation, hybrid matrix, and member promotion mapping', () => {
  assert.deepEqual(computeNextGeneration([]), {
    latestGeneration: null,
    nextGeneration: null,
    isFirstEvent: true
  });
  assert.deepEqual(computeNextGeneration([{ generation_no: 1 }, { generation_no: 3 }, { generation_no: 2 }]), {
    latestGeneration: 3,
    nextGeneration: 4,
    isFirstEvent: false
  });

  assert.throws(() => normalizeCandidateInput({ first_name: 'ก', last_name: 'ข', nickname: 'ค' }), /ชั้น\/ห้อง/);
  const candOk = normalizeCandidateInput({
    first_name: ' สมชาย ',
    last_name: ' ใจดี ',
    nickname: ' ชาย ',
    grade_class: '4/1'
  });
  assert.equal(candOk.first_name, 'สมชาย');
  assert.equal(candOk.student_no, null);
  assert.equal(candOk.phone_number, null);

  assert.throws(() => normalizeCriteriaList([]), /อย่างน้อย 1 หมวด/);
  assert.throws(() => normalizeCriteriaList([{ name: 'ข้อเขียน', max_score: 0, scoring_mode: 'SINGLE' }]), /มากกว่า 0/);
  assert.throws(() => validateScoreSubmission({ score: 55, maxScore: 50 }), /0 ถึง 50/);

  const criteria = [
    { id: 'c1', name: 'ข้อเขียน', scoring_mode: 'SINGLE', max_score: 50, sort_order: 0 },
    { id: 'c2', name: 'ภาคปฏิบัติ', scoring_mode: 'AVERAGE', max_score: 30, sort_order: 1 }
  ];
  const candidates = [{ id: 'cand1', candidate_code: 'G5-001', first_name: 'A', last_name: 'B' }];
  const scores = [
    { id: 's1', candidate_id: 'cand1', criterion_id: 'c1', evaluator_key: 'SHARED', evaluator_id: 'admin', evaluator_name: 'แอดมิน', evaluator_role: 'ผู้ดูแลระบบ', score: 42 },
    { id: 's2', candidate_id: 'cand1', criterion_id: 'c2', evaluator_key: 'u1', evaluator_id: 'u1', evaluator_name: 'ครู 1', evaluator_role: 'ครูที่ปรึกษา', score: 20 },
    { id: 's3', candidate_id: 'cand1', criterion_id: 'c2', evaluator_key: 'u2', evaluator_id: 'u2', evaluator_name: 'หัวหน้า 1', evaluator_role: 'หัวหน้า/รองหัวหน้าเวร', score: 25 },
    { id: 's4', candidate_id: 'cand1', criterion_id: 'c2', evaluator_key: 'u3', evaluator_id: 'u3', evaluator_name: 'หัวหน้า 2', evaluator_role: 'หัวหน้า/รองหัวหน้าเวร', score: 30 }
  ];

  const matrix = calculateCandidateScoreMatrix(candidates, criteria, scores, 'u2');
  assert.equal(matrix[0].criterionScores.c1.displayScore, 42);
  assert.equal(matrix[0].criterionScores.c1.evaluatorCount, 1);
  assert.equal(matrix[0].criterionScores.c2.displayScore, 25);
  assert.equal(matrix[0].criterionScores.c2.evaluatorCount, 3);
  assert.equal(matrix[0].criterionScores.c2.myScore, 25);
  assert.equal(matrix[0].totalScore, 67);
  assert.equal(matrix[0].maxTotalScore, 80);

  const memberPayload = buildPromotionMemberRecord({
    candidate: { first_name: 'สมชาย', last_name: 'ใจดี', nickname: 'ชาย', grade_class: 'ม.4/2', student_no: null, phone_number: null },
    event: { generation_no: 5 },
    dutyDay: 'M',
    dutyId: 'M1',
    approvedBy: 'admin1'
  });
  assert.equal(memberPayload.grade_class, '4/2');
  assert.equal(memberPayload.student_no, 0);
  assert.equal(memberPayload.phone_number, '-');
  assert.equal(memberPayload.generation, 5);
  assert.equal(memberPayload.status, 'ACTIVE');
});

test('Recruitment API & UI permissions, 4-step payload creation, hybrid scoring audit log, and idempotent promotion', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sarawat-recruit-'));
  fs.mkdirSync(path.join(tempRoot, 'public', 'uploads'), { recursive: true });
  fs.copyFileSync(
    path.join(WEB_ROOT, 'public', 'recruitment.html'),
    path.join(tempRoot, 'public', 'recruitment.html')
  );

  const mockSupabase = createRecruitmentMockSupabase();
  const botNotifications = [];
  const sseEvents = [];

  const auth = createAuthMiddleware({ supabase: mockSupabase, webRoot: tempRoot });
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  auth.registerAuthRoutes(app);
  registerRecruitmentRoutes(app, {
    supabase: mockSupabase,
    auth,
    broadcastWebEvent: (ch, payload) => sseEvents.push({ ch, payload }),
    webRoot: tempRoot,
    fetchFn: async (_url, opts) => {
      botNotifications.push(JSON.parse(opts.body));
      return { ok: true, status: 200 };
    }
  });

  const server = app.listen(0);
  const { port } = server.address();

  try {
    const memberCookie = `sarawat_auth=${encodeURIComponent(signAuthToken({
      id: 'u_mem', username: 'mem', role: 'MEMBER', isVerified: true, isGuildMember: true
    }))}`;
    const headCookie = `sarawat_auth=${encodeURIComponent(signAuthToken({
      id: 'u_head', username: 'head1', displayName: 'กิตติ หัวหน้าเวร', role: 'MEMBER', shiftRole: 'HEAD', isLeader: true, isGuildMember: true
    }))}`;
    const adminCookie = `sarawat_auth=${encodeURIComponent(signAuthToken({
      id: 'u_admin', username: 'admin', displayName: 'แอดมินระบบ', role: 'ADMIN', isAdmin: true, canManageMembers: true, isLeader: true, isGuildMember: true
    }))}`;
    const teacherCookie = `sarawat_auth=${encodeURIComponent(signAuthToken({
      id: 'u_teacher', username: 'kru', displayName: 'ครูสมศรี', role: 'TEACHER', isTeacher: true, canManageMembers: true, isLeader: true, isGuildMember: true
    }))}`;

    // 1. Role guards on HTML & API
    assert.equal((await httpRequest({ port, reqPath: '/recruitment', headers: { Cookie: memberCookie } })).status, 403);
    assert.equal((await httpRequest({ port, reqPath: '/api/recruitment/events', headers: { Cookie: memberCookie } })).status, 403);
    assert.equal((await httpRequest({ port, reqPath: '/recruitment', headers: { Cookie: headCookie } })).status, 200);
    assert.equal((await httpRequest({ port, reqPath: '/api/recruitment/events', headers: { Cookie: headCookie } })).status, 200);
    assert.equal((await httpRequest({
      port,
      method: 'POST',
      reqPath: '/api/recruitment/events',
      headers: { Cookie: headCookie },
      body: { generation_no: 1, criteria: [{ name: 'ข้อเขียน', max_score: 50, scoring_mode: 'SINGLE' }] }
    })).status, 403);

    // 2. First generation check
    const gen1Res = await httpRequest({ port, reqPath: '/api/recruitment/next-generation', headers: { Cookie: adminCookie } });
    assert.equal(gen1Res.status, 200);
    assert.equal(gen1Res.body.isFirstEvent, true);
    assert.equal(gen1Res.body.nextGeneration, null);

    // 3. Admin creates Event Gen 10 with candidates + photo + hybrid criteria
    const createRes = await httpRequest({
      port,
      method: 'POST',
      reqPath: '/api/recruitment/events',
      headers: { Cookie: adminCookie },
      body: {
        generation_no: 10,
        title: 'สอบเข้าสารวัตรนักเรียน รุ่นที่ 10',
        criteria: [
          { name: 'ข้อเขียน', scoring_mode: 'SINGLE', max_score: 50 },
          { name: 'ภาคปฏิบัติ', scoring_mode: 'AVERAGE', max_score: 30 }
        ],
        candidates: [
          {
            first_name: 'สมชาย',
            last_name: 'รักชาติ',
            nickname: 'ชาย',
            grade_class: 'ม.4/1',
            photo_base64: VALID_PNG_DATA_URL
          }
        ]
      }
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.body.event.generation_no, 10);
    assert.equal(createRes.body.candidates[0].candidate_code, 'G10-001');
    assert.ok(createRes.body.candidates[0].profile_image_url.includes('recruitment_'));
    assert.equal(botNotifications[0].type, 'event_created');

    // 4. Next generation auto-computes +1 -> 11
    const gen2Res = await httpRequest({ port, reqPath: '/api/recruitment/next-generation', headers: { Cookie: adminCookie } });
    assert.equal(gen2Res.body.isFirstEvent, false);
    assert.equal(gen2Res.body.latestGeneration, 10);
    assert.equal(gen2Res.body.nextGeneration, 11);

    const eventId = createRes.body.event.id;
    const candId = createRes.body.candidates[0].id;
    const critSingle = createRes.body.criteria.find((c) => c.scoring_mode === 'SINGLE');
    const critAvg = createRes.body.criteria.find((c) => c.scoring_mode === 'AVERAGE');

    // 5. Hybrid scoring + audit trail across Admin + Head
    await httpRequest({
      port,
      method: 'POST',
      reqPath: `/api/recruitment/events/${eventId}/scores`,
      headers: { Cookie: adminCookie },
      body: {
        candidate_id: candId,
        criterion_id: critSingle.id,
        score: 40,
        recommendation: 'ตรวจข้อสอบรอบแรก',
        reason: 'ทำข้อสอบส่วนระเบียบได้ดี',
        notes: 'ชุด A'
      }
    });
    await httpRequest({
      port,
      method: 'POST',
      reqPath: `/api/recruitment/events/${eventId}/scores`,
      headers: { Cookie: headCookie },
      body: {
        candidate_id: candId,
        criterion_id: critSingle.id,
        score: 46,
        recommendation: 'แก้คะแนนหลังตรวจทวน',
        reason: 'บวกคะแนนอัตนัยเพิ่ม 6 คะแนน',
        notes: 'ตรวจซ้ำแล้ว'
      }
    });
    await httpRequest({
      port,
      method: 'POST',
      reqPath: `/api/recruitment/events/${eventId}/scores`,
      headers: { Cookie: adminCookie },
      body: { candidate_id: candId, criterion_id: critAvg.id, score: 24, recommendation: 'ท่าทางเข้มแข็ง', reason: 'สั่งแถวชัด', notes: '' }
    });
    await httpRequest({
      port,
      method: 'POST',
      reqPath: `/api/recruitment/events/${eventId}/scores`,
      headers: { Cookie: headCookie },
      body: { candidate_id: candId, criterion_id: critAvg.id, score: 30, recommendation: 'คล่องแคล่วมาก', reason: 'ปฏิบัติตามคำสั่งแม่นยำ', notes: 'แนะนำเวรหน้าประตู' }
    });

    const detailRes = await httpRequest({ port, reqPath: `/api/recruitment/events/${eventId}`, headers: { Cookie: headCookie } });
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.permissions.canManageEvents, false);
    const matrixCand = detailRes.body.candidates[0];
    assert.equal(matrixCand.criterionScores[critSingle.id].displayScore, 46);
    assert.equal(matrixCand.criterionScores[critAvg.id].displayScore, 27);
    assert.equal(matrixCand.totalScore, 73);

    const histRes = await httpRequest({ port, reqPath: `/api/recruitment/candidates/${candId}/history`, headers: { Cookie: headCookie } });
    assert.equal(histRes.status, 200);
    assert.equal(histRes.body.logs.length, 4);
    const updateLog = histRes.body.logs.find((l) => l.action_type === 'UPDATE');
    assert.ok(updateLog);
    assert.equal(updateLog.previous_score, 40);
    assert.equal(updateLog.new_score, 46);
    assert.equal(updateLog.evaluator_name, 'กิตติ หัวหน้าเวร');
    assert.equal(updateLog.recommendation, 'แก้คะแนนหลังตรวจทวน');
    assert.equal(updateLog.reason, 'บวกคะแนนอัตนัยเพิ่ม 6 คะแนน');
    assert.equal(updateLog.notes, 'ตรวจซ้ำแล้ว');

    // 6. Teacher marks PASSED; Head cannot promote; Admin promotes idempotently
    const decRes = await httpRequest({
      port,
      method: 'PATCH',
      reqPath: `/api/recruitment/candidates/${candId}/decision`,
      headers: { Cookie: teacherCookie },
      body: { decision: 'PASSED' }
    });
    assert.equal(decRes.status, 200);

    assert.equal((await httpRequest({
      port,
      method: 'POST',
      reqPath: `/api/recruitment/events/${eventId}/promote`,
      headers: { Cookie: headCookie },
      body: { duty_day: 'M' }
    })).status, 403);

    const promRes = await httpRequest({
      port,
      method: 'POST',
      reqPath: `/api/recruitment/events/${eventId}/promote`,
      headers: { Cookie: adminCookie },
      body: { duty_day: 'M', finalize_event: true }
    });
    assert.equal(promRes.status, 200);
    assert.equal(promRes.body.promoted.length, 1);
    assert.equal(promRes.body.promoted[0].member.generation, 10);
    assert.equal(promRes.body.promoted[0].member.duty_id, 'M1');
    assert.equal(promRes.body.promoted[0].member.grade_class, '4/1');
    assert.equal(promRes.body.event.status, 'FINALIZED');
    assert.equal(mockSupabase.state.members.length, 1);
    assert.equal(botNotifications[1].type, 'event_finalized');

    // Second promote call is idempotent
    const promAgainRes = await httpRequest({
      port,
      method: 'POST',
      reqPath: `/api/recruitment/events/${eventId}/promote`,
      headers: { Cookie: adminCookie },
      body: { duty_day: 'M' }
    });
    assert.equal(promAgainRes.status, 200);
    assert.equal(promAgainRes.body.promoted.length, 0);
    assert.equal(mockSupabase.state.members.length, 1);
  } finally {
    server.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('recruitment.html includes 4-step wizard, live camera capture, scoring modal, history drawer, and ?create=1 hook', () => {
  const html = fs.readFileSync(path.join(WEB_ROOT, 'public', 'recruitment.html'), 'utf8');
  for (const marker of [
    'wizard-step-1',
    'wizard-step-2',
    'wizard-step-3',
    'wizard-step-4',
    'btn-wiz-add-candidate',
    'btn-wiz-add-criterion',
    'btn-cand-open-camera',
    'cand-camera-video',
    'score-modal',
    'history-drawer',
    'global-layout.js',
    'escapeHtml',
    '/?tab=recruitment',
    "params.get('create') === '1'",
    'openWizard()'
  ]) {
    assert.ok(html.includes(marker), `recruitment.html must contain ${marker}`);
  }
});

test('index.html exposes recruitment exam tab and create-event CTA on home navigation bar', () => {
  const indexHtml = fs.readFileSync(path.join(WEB_ROOT, 'public', 'index.html'), 'utf8');
  for (const marker of [
    'tab-btn-recruitment',
    'btn-bar-add-recruitment-event',
    'tab-recruitment',
    'btn-tab-add-recruitment-event',
    'loadHomeRecruitmentEvents',
    'applyRecruitmentHomePermissions',
    '/recruitment?create=1'
  ]) {
    assert.ok(indexHtml.includes(marker), `index.html must contain ${marker}`);
  }
});
