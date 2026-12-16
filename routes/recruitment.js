'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  canonicalDutyDay,
  canonicalDutyId,
  getBotServiceUrl
} = require('../lib/shared_core');
const { parsePhotoBase64 } = require('../lib/photo_bg_utils');
const {
  DEFAULT_CRITERIA_PRESETS,
  VALID_DECISIONS,
  VALID_EVENT_STATUSES,
  computeNextGeneration,
  normalizeCandidateInput,
  normalizeCriteriaList,
  generateCandidateCode,
  getNextCandidateSequence,
  resolveEvaluatorKey,
  validateScoreSubmission,
  calculateCandidateScoreMatrix,
  buildPromotionMemberRecord,
  getEvaluatorDisplayRole
} = require('../lib/recruitment_utils');

function isMissingTableError(err) {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return code === '42P01' || (msg.includes('exam_') && (msg.includes('does not exist') || msg.includes('schema cache')));
}

function isMissingGenerationColumnError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('generation') && (msg.includes('does not exist') || msg.includes('schema cache'));
}

function registerRecruitmentRoutes(app, {
  supabase,
  auth,
  broadcastWebEvent = () => {},
  uploadToGoogleDrive = null,
  webRoot,
  fetchFn = globalThis.fetch
}) {
  const {
    requireAuth,
    requireAdmin,
    requireLeaderOrAdmin,
    isUserAdminOrExec,
    isUserLeaderOrAdmin
  } = auth;

  // 0. หน้าเว็บศูนย์จัดสอบเข้าสารวัตร (สงวนสิทธิ์ Leader / Admin / Teacher)
  app.get(['/recruitment', '/recruitment.html', '/exam-events'], requireAuth, (req, res) => {
    if (!isUserLeaderOrAdmin(req.user)) {
      return res.status(403).send(
        '<!DOCTYPE html><html lang="th"><head><meta charset="UTF-8"><title>ไม่มีสิทธิ์เข้าถึง</title></head>' +
        '<body style="background:#000;color:#e2e8f0;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0">' +
        '<div style="background:#0f172a;border:1px solid #334155;border-radius:16px;padding:28px;max-width:420px;text-align:center">' +
        '<h2 style="color:#f87171;margin-top:0">⛔ ไม่มีสิทธิ์เข้าถึง</h2>' +
        '<p>หน้าสอบเข้าสารวัตรสงวนสิทธิ์เฉพาะผู้ดูแลระบบ ครูที่ปรึกษา ประธาน รองประธาน และหัวหน้า/รองหัวหน้าเวรเท่านั้น</p>' +
        '<a href="/" style="display:inline-block;margin-top:12px;padding:8px 16px;border-radius:8px;background:#f59e0b;color:#000;font-weight:bold;text-decoration:none">กลับหน้าหลัก</a>' +
        '</div></body></html>'
      );
    }
    return res.sendFile(path.join(webRoot, 'public', 'recruitment.html'));
  });

  function sendDbError(res, err, fallbackMessage = 'เกิดข้อผิดพลาดในการติดต่อฐานข้อมูล') {
    if (isMissingTableError(err)) {
      return res.status(503).json({
        success: false,
        error: 'ระบบฐานข้อมูลสอบเข้าสารวัตรยังไม่ถูกติดตั้ง กรุณารันไฟล์ sql/migration_v13_recruitment_exam.sql ใน Supabase SQL Editor ก่อนใช้งาน'
      });
    }
    const status = Number(err?.statusCode) || 500;
    return res.status(status).json({
      success: false,
      error: err?.message || fallbackMessage
    });
  }

  async function saveCandidatePhotoBase64(imageBase64, candidateLabel = 'candidate') {
    const parsed = parsePhotoBase64(imageBase64);
    const rand = crypto.randomBytes(4).toString('hex');
    const filename = `recruitment_${Date.now()}_${rand}.${parsed.ext}`;

    const uploadDir = path.join(webRoot, 'public', 'uploads');
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
    fs.writeFileSync(path.join(uploadDir, filename), parsed.buffer);

    let finalUrl = `/uploads/${filename}`;
    try {
      const storagePath = `recruitment-photos/${filename}`;
      const { error: uploadErr } = await supabase.storage
        .from('sarawat-photos')
        .upload(storagePath, parsed.buffer, { contentType: parsed.mimeType, upsert: true });
      if (!uploadErr) {
        const { data: { publicUrl } } = supabase.storage.from('sarawat-photos').getPublicUrl(storagePath);
        if (publicUrl) finalUrl = publicUrl;
      }
    } catch (storageEx) {
      console.warn('[RECRUITMENT] Supabase storage upload warning:', storageEx.message);
    }

    if (typeof uploadToGoogleDrive === 'function') {
      try {
        await uploadToGoogleDrive(parsed.buffer, filename, {
          memberName: candidateLabel,
          dutyId: 'EXAM',
          mimeType: parsed.mimeType
        });
      } catch (e) {}
    }

    return finalUrl;
  }

  async function notifyBotRecruitment(payload) {
    if (typeof fetchFn !== 'function') return { skipped: true };
    const botUrl = `${getBotServiceUrl()}/api/discord/announce-recruitment`;
    const secret = process.env.WEBHOOK_SECRET || '';
    try {
      const res = await fetchFn(botUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(secret ? { 'x-api-key': secret } : {})
        },
        body: JSON.stringify(payload),
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined
      });
      return { ok: Boolean(res?.ok), status: res?.status };
    } catch (err) {
      console.warn('[RECRUITMENT] Bot announce warning:', err.message);
      return { ok: false, error: err.message };
    }
  }

  function getActorInfo(user) {
    return {
      id: String(user?.id || 'unknown'),
      name: String(user?.displayName || user?.nickname || user?.username || 'ผู้ปฏิบัติงาน'),
      role: getEvaluatorDisplayRole(user)
    };
  }

  // 1. คำนวณเลขรุ่นถัดไป + presets หมวดสอบ
  app.get('/api/recruitment/next-generation', requireLeaderOrAdmin, async (req, res) => {
    try {
      const { data, error } = await supabase
        .from('exam_events')
        .select('generation_no')
        .order('generation_no', { ascending: false });
      if (error) return sendDbError(res, error);

      return res.json({
        success: true,
        ...computeNextGeneration(data || []),
        presets: DEFAULT_CRITERIA_PRESETS
      });
    } catch (err) {
      return sendDbError(res, err);
    }
  });

  // 2. รายการอีเวนต์สอบเข้าทั้งหมด
  app.get('/api/recruitment/events', requireLeaderOrAdmin, async (req, res) => {
    try {
      const [eventsRes, candidatesRes, criteriaRes] = await Promise.all([
        supabase.from('exam_events').select('*').order('generation_no', { ascending: false }).order('created_at', { ascending: false }),
        supabase.from('exam_candidates').select('id, event_id, decision, promoted_member_id'),
        supabase.from('exam_criteria').select('id, event_id, max_score')
      ]);
      if (eventsRes.error) return sendDbError(res, eventsRes.error);
      if (candidatesRes.error) return sendDbError(res, candidatesRes.error);
      if (criteriaRes.error) return sendDbError(res, criteriaRes.error);

      const candRows = candidatesRes.data || [];
      const critRows = criteriaRes.data || [];

      const enrichedEvents = (eventsRes.data || []).map((ev) => {
        const cands = candRows.filter((c) => c.event_id === ev.id);
        const crits = critRows.filter((c) => c.event_id === ev.id);
        const passedCount = cands.filter((c) => c.decision === 'PASSED').length;
        const promotedCount = cands.filter((c) => Boolean(c.promoted_member_id)).length;
        const maxTotalScore = crits.reduce((sum, c) => sum + (Number(c.max_score) || 0), 0);
        return {
          ...ev,
          candidateCount: cands.length,
          passedCount,
          promotedCount,
          criteriaCount: crits.length,
          maxTotalScore
        };
      });

      return res.json({
        success: true,
        events: enrichedEvents,
        permissions: {
          canManageEvents: isUserAdminOrExec(req.user),
          canScore: true
        }
      });
    } catch (err) {
      return sendDbError(res, err);
    }
  });

  // 3. สร้างอีเวนต์สอบเข้าสารวัตรครั้งใหม่ (เฉพาะ Admin/ครู/ประธาน/รองประธาน)
  app.post('/api/recruitment/events', requireAdmin, async (req, res) => {
    try {
      const generationNo = parseInt(req.body?.generation_no, 10);
      if (!Number.isInteger(generationNo) || generationNo <= 0) {
        return res.status(400).json({ success: false, error: 'กรุณาระบุเลขเจเนอเรชัน (รุ่น) เป็นจำนวนเต็มบวก' });
      }

      const title = String(req.body?.title || '').trim() || `สอบเข้าสารวัตรนักเรียน รุ่นที่ ${generationNo}`;
      const description = req.body?.description ? String(req.body.description).trim() : null;
      const normalizedCriteria = normalizeCriteriaList(req.body?.criteria);
      const rawCandidates = Array.isArray(req.body?.candidates) ? req.body.candidates : [];

      const validatedCandidates = rawCandidates.map((cand) => ({
        normalized: normalizeCandidateInput(cand),
        photoBase64: cand?.photo_base64 || null
      }));

      const actor = getActorInfo(req.user);
      const nowIso = new Date().toISOString();

      const { data: createdEvent, error: eventErr } = await supabase
        .from('exam_events')
        .insert([{
          generation_no: generationNo,
          title,
          description,
          status: 'OPEN',
          created_by_id: actor.id,
          created_by_name: actor.name,
          created_by_role: actor.role,
          created_at: nowIso,
          updated_at: nowIso
        }])
        .select('*')
        .single();

      if (eventErr) return sendDbError(res, eventErr);

      const criteriaPayloads = normalizedCriteria.map((c, idx) => ({
        event_id: createdEvent.id,
        name: c.name,
        scoring_mode: c.scoring_mode,
        max_score: c.max_score,
        sort_order: Number.isInteger(c.sort_order) ? c.sort_order : idx,
        created_at: nowIso
      }));

      const { data: createdCriteria, error: critErr } = await supabase
        .from('exam_criteria')
        .insert(criteriaPayloads)
        .select('*');
      if (critErr) return sendDbError(res, critErr);

      let createdCandidates = [];
      if (validatedCandidates.length > 0) {
        const candPayloads = [];
        for (let i = 0; i < validatedCandidates.length; i++) {
          const item = validatedCandidates[i];
          let profileImageUrl = item.normalized.profile_image_url;
          if (item.photoBase64) {
            profileImageUrl = await saveCandidatePhotoBase64(
              item.photoBase64,
              `${item.normalized.first_name} ${item.normalized.last_name}`
            );
          }
          candPayloads.push({
            event_id: createdEvent.id,
            candidate_code: generateCandidateCode(generationNo, i + 1),
            first_name: item.normalized.first_name,
            last_name: item.normalized.last_name,
            nickname: item.normalized.nickname,
            grade_class: item.normalized.grade_class,
            student_no: item.normalized.student_no,
            phone_number: item.normalized.phone_number,
            notes: item.normalized.notes,
            profile_image_url: profileImageUrl,
            decision: 'PENDING',
            created_by_id: actor.id,
            created_at: nowIso,
            updated_at: nowIso
          });
        }

        const { data: insertedCands, error: candErr } = await supabase
          .from('exam_candidates')
          .insert(candPayloads)
          .select('*');
        if (candErr) return sendDbError(res, candErr);
        createdCandidates = insertedCands || [];
      }

      broadcastWebEvent('recruitment', {
        action: 'event_created',
        eventId: createdEvent.id,
        generation_no: createdEvent.generation_no
      });

      notifyBotRecruitment({
        type: 'event_created',
        event: createdEvent,
        criteria: createdCriteria || [],
        candidateCount: createdCandidates.length
      }).catch(() => {});

      return res.status(201).json({
        success: true,
        event: createdEvent,
        criteria: createdCriteria || [],
        candidates: createdCandidates
      });
    } catch (err) {
      return sendDbError(res, err);
    }
  });

  // 4. ดูรายละเอียดอีเวนต์ + ตารางคะแนนแบบไฮบริด
  app.get('/api/recruitment/events/:id', requireLeaderOrAdmin, async (req, res) => {
    try {
      const eventId = req.params.id;
      const { data: event, error: eventErr } = await supabase
        .from('exam_events')
        .select('*')
        .eq('id', eventId)
        .maybeSingle();

      if (eventErr) return sendDbError(res, eventErr);
      if (!event) {
        return res.status(404).json({ success: false, error: 'ไม่พบอีเวนต์สอบเข้าสารวัตรที่ต้องการ' });
      }

      const [critRes, candRes, scoreRes, logsRes] = await Promise.all([
        supabase.from('exam_criteria').select('*').eq('event_id', eventId).order('sort_order', { ascending: true }),
        supabase.from('exam_candidates').select('*').eq('event_id', eventId).order('candidate_code', { ascending: true }),
        supabase.from('exam_scores').select('*').eq('event_id', eventId),
        supabase.from('exam_score_logs').select('id, candidate_id').eq('event_id', eventId)
      ]);

      if (critRes.error) return sendDbError(res, critRes.error);
      if (candRes.error) return sendDbError(res, candRes.error);
      if (scoreRes.error) return sendDbError(res, scoreRes.error);
      if (logsRes.error) return sendDbError(res, logsRes.error);

      const logCounts = new Map();
      for (const l of (logsRes.data || [])) {
        logCounts.set(l.candidate_id, (logCounts.get(l.candidate_id) || 0) + 1);
      }

      const criteria = critRes.data || [];
      const matrix = calculateCandidateScoreMatrix(
        candRes.data || [],
        criteria,
        scoreRes.data || [],
        req.user?.id
      ).map((cand) => ({
        ...cand,
        historyCount: logCounts.get(cand.id) || 0
      }));

      return res.json({
        success: true,
        event,
        criteria,
        candidates: matrix,
        permissions: {
          canManageEvents: isUserAdminOrExec(req.user),
          canScore: true
        }
      });
    } catch (err) {
      return sendDbError(res, err);
    }
  });

  // 5. แก้ไขข้อมูลอีเวนต์ / สถานะ / หมวดหมู่การทดสอบ
  app.patch('/api/recruitment/events/:id', requireAdmin, async (req, res) => {
    try {
      const eventId = req.params.id;
      const { data: existingEvent, error: findErr } = await supabase
        .from('exam_events')
        .select('*')
        .eq('id', eventId)
        .maybeSingle();

      if (findErr) return sendDbError(res, findErr);
      if (!existingEvent) {
        return res.status(404).json({ success: false, error: 'ไม่พบอีเวนต์ที่ต้องการแก้ไข' });
      }

      const nowIso = new Date().toISOString();
      const updatePayload = { updated_at: nowIso };
      if (req.body?.title !== undefined) {
        const t = String(req.body.title || '').trim();
        if (!t) return res.status(400).json({ success: false, error: 'ชื่ออีเวนต์ต้องไม่ว่าง' });
        updatePayload.title = t;
      }
      if (req.body?.description !== undefined) {
        updatePayload.description = req.body.description ? String(req.body.description).trim() : null;
      }
      if (req.body?.status !== undefined) {
        const nextStatus = String(req.body.status || '').trim().toUpperCase();
        if (!VALID_EVENT_STATUSES.has(nextStatus)) {
          return res.status(400).json({ success: false, error: 'สถานะอีเวนต์ไม่ถูกต้อง' });
        }
        updatePayload.status = nextStatus;
        updatePayload.closed_at = nextStatus === 'OPEN' ? null : nowIso;
      }

      const { data: updatedEvent, error: updateErr } = await supabase
        .from('exam_events')
        .update(updatePayload)
        .eq('id', eventId)
        .select('*')
        .single();
      if (updateErr) return sendDbError(res, updateErr);

      if (Array.isArray(req.body?.criteria)) {
        const normalizedCriteria = normalizeCriteriaList(req.body.criteria);
        const { data: currentCriteria, error: currCritErr } = await supabase
          .from('exam_criteria')
          .select('*')
          .eq('event_id', eventId);
        if (currCritErr) return sendDbError(res, currCritErr);

        const existingMap = new Map((currentCriteria || []).map((c) => [c.id, c]));
        const keepIds = new Set();

        for (let idx = 0; idx < normalizedCriteria.length; idx++) {
          const item = normalizedCriteria[idx];
          if (item.id && existingMap.has(item.id)) {
            keepIds.add(item.id);
            const { error: uErr } = await supabase
              .from('exam_criteria')
              .update({
                name: item.name,
                scoring_mode: item.scoring_mode,
                max_score: item.max_score,
                sort_order: idx
              })
              .eq('id', item.id)
              .eq('event_id', eventId);
            if (uErr) return sendDbError(res, uErr);
          } else {
            const { error: iErr } = await supabase
              .from('exam_criteria')
              .insert([{
                event_id: eventId,
                name: item.name,
                scoring_mode: item.scoring_mode,
                max_score: item.max_score,
                sort_order: idx,
                created_at: nowIso
              }]);
            if (iErr) return sendDbError(res, iErr);
          }
        }

        const removedIds = (currentCriteria || []).filter((c) => !keepIds.has(c.id)).map((c) => c.id);
        for (const remId of removedIds) {
          await supabase.from('exam_criteria').delete().eq('id', remId).eq('event_id', eventId);
        }
      }

      broadcastWebEvent('recruitment', { action: 'event_updated', eventId });
      return res.json({ success: true, event: updatedEvent });
    } catch (err) {
      return sendDbError(res, err);
    }
  });

  // 6. เพิ่มสมาชิกผู้เข้าสอบภายหลัง
  app.post('/api/recruitment/events/:id/candidates', requireAdmin, async (req, res) => {
    try {
      const eventId = req.params.id;
      const { data: event, error: eventErr } = await supabase
        .from('exam_events')
        .select('*')
        .eq('id', eventId)
        .maybeSingle();
      if (eventErr) return sendDbError(res, eventErr);
      if (!event) return res.status(404).json({ success: false, error: 'ไม่พบอีเวนต์สอบเข้าสารวัตร' });

      const normalized = normalizeCandidateInput(req.body || {});
      let profileImageUrl = normalized.profile_image_url;
      if (req.body?.photo_base64) {
        profileImageUrl = await saveCandidatePhotoBase64(
          req.body.photo_base64,
          `${normalized.first_name} ${normalized.last_name}`
        );
      }

      const { data: existingCands, error: candsErr } = await supabase
        .from('exam_candidates')
        .select('id, candidate_code')
        .eq('event_id', eventId);
      if (candsErr) return sendDbError(res, candsErr);

      const nextSeq = getNextCandidateSequence(existingCands || [], event.generation_no);
      const candidateCode = generateCandidateCode(event.generation_no, nextSeq);
      const actor = getActorInfo(req.user);
      const nowIso = new Date().toISOString();

      const { data: candidate, error: insertErr } = await supabase
        .from('exam_candidates')
        .insert([{
          event_id: eventId,
          candidate_code: candidateCode,
          first_name: normalized.first_name,
          last_name: normalized.last_name,
          nickname: normalized.nickname,
          grade_class: normalized.grade_class,
          student_no: normalized.student_no,
          phone_number: normalized.phone_number,
          notes: normalized.notes,
          profile_image_url: profileImageUrl,
          decision: 'PENDING',
          created_by_id: actor.id,
          created_at: nowIso,
          updated_at: nowIso
        }])
        .select('*')
        .single();
      if (insertErr) return sendDbError(res, insertErr);

      broadcastWebEvent('recruitment', { action: 'candidate_added', eventId, candidateId: candidate.id });
      return res.status(201).json({ success: true, candidate });
    } catch (err) {
      return sendDbError(res, err);
    }
  });

  // 7. แก้ไขข้อมูลผู้เข้าสอบ
  app.patch('/api/recruitment/events/:id/candidates/:candidateId', requireAdmin, async (req, res) => {
    try {
      const { id: eventId, candidateId } = req.params;
      const { data: existing, error: findErr } = await supabase
        .from('exam_candidates')
        .select('*')
        .eq('id', candidateId)
        .eq('event_id', eventId)
        .maybeSingle();
      if (findErr) return sendDbError(res, findErr);
      if (!existing) return res.status(404).json({ success: false, error: 'ไม่พบผู้เข้าสอบรายนี้' });

      const normalized = normalizeCandidateInput({
        first_name: req.body?.first_name ?? existing.first_name,
        last_name: req.body?.last_name ?? existing.last_name,
        nickname: req.body?.nickname ?? existing.nickname,
        grade_class: req.body?.grade_class ?? existing.grade_class,
        student_no: req.body?.student_no !== undefined ? req.body.student_no : existing.student_no,
        phone_number: req.body?.phone_number !== undefined ? req.body.phone_number : existing.phone_number,
        notes: req.body?.notes !== undefined ? req.body.notes : existing.notes,
        profile_image_url: req.body?.profile_image_url !== undefined ? req.body.profile_image_url : existing.profile_image_url
      });

      let profileImageUrl = normalized.profile_image_url;
      if (req.body?.photo_base64) {
        profileImageUrl = await saveCandidatePhotoBase64(
          req.body.photo_base64,
          `${normalized.first_name} ${normalized.last_name}`
        );
      }

      const { data: updated, error: updateErr } = await supabase
        .from('exam_candidates')
        .update({
          ...normalized,
          profile_image_url: profileImageUrl,
          updated_at: new Date().toISOString()
        })
        .eq('id', candidateId)
        .eq('event_id', eventId)
        .select('*')
        .single();
      if (updateErr) return sendDbError(res, updateErr);

      broadcastWebEvent('recruitment', { action: 'candidate_updated', eventId, candidateId });
      return res.json({ success: true, candidate: updated });
    } catch (err) {
      return sendDbError(res, err);
    }
  });

  // 8. ลบผู้เข้าสอบ
  app.delete('/api/recruitment/events/:id/candidates/:candidateId', requireAdmin, async (req, res) => {
    try {
      const { id: eventId, candidateId } = req.params;
      const { error } = await supabase
        .from('exam_candidates')
        .delete()
        .eq('id', candidateId)
        .eq('event_id', eventId);
      if (error) return sendDbError(res, error);

      broadcastWebEvent('recruitment', { action: 'candidate_deleted', eventId, candidateId });
      return res.json({ success: true });
    } catch (err) {
      return sendDbError(res, err);
    }
  });

  // 9. บันทึก / แก้ไขคะแนน + คำแนะนำ + เหตุผล + หมายเหตุ พร้อม Audit Log
  app.post('/api/recruitment/events/:id/scores', requireLeaderOrAdmin, async (req, res) => {
    try {
      const eventId = req.params.id;
      const candidateId = String(req.body?.candidate_id || '').trim();
      const criterionId = String(req.body?.criterion_id || '').trim();
      if (!candidateId || !criterionId) {
        return res.status(400).json({ success: false, error: 'กรุณาระบุผู้เข้าสอบและหมวดหมู่การทดสอบ' });
      }

      const [eventRes, critRes, candRes] = await Promise.all([
        supabase.from('exam_events').select('*').eq('id', eventId).maybeSingle(),
        supabase.from('exam_criteria').select('*').eq('id', criterionId).eq('event_id', eventId).maybeSingle(),
        supabase.from('exam_candidates').select('id').eq('id', candidateId).eq('event_id', eventId).maybeSingle()
      ]);
      if (eventRes.error) return sendDbError(res, eventRes.error);
      if (critRes.error) return sendDbError(res, critRes.error);
      if (candRes.error) return sendDbError(res, candRes.error);

      const event = eventRes.data;
      const criterion = critRes.data;
      if (!event) return res.status(404).json({ success: false, error: 'ไม่พบอีเวนต์สอบเข้า' });
      if (!criterion) return res.status(404).json({ success: false, error: 'ไม่พบหมวดหมู่การทดสอบนี้ในอีเวนต์' });
      if (!candRes.data) return res.status(404).json({ success: false, error: 'ไม่พบผู้เข้าสอบรายนี้ในอีเวนต์' });

      if (event.status === 'FINALIZED') {
        return res.status(400).json({ success: false, error: 'อีเวนต์นี้สรุปผลเรียบร้อยแล้ว ไม่สามารถแก้คะแนนได้' });
      }
      if (event.status === 'CLOSED' && !isUserAdminOrExec(req.user)) {
        return res.status(400).json({ success: false, error: 'รอบสอบนี้ปิดรับคะแนนแล้ว' });
      }

      const validScore = validateScoreSubmission({
        score: req.body?.score,
        maxScore: criterion.max_score
      });

      const actor = getActorInfo(req.user);
      const evaluatorKey = resolveEvaluatorKey(criterion.scoring_mode, actor.id);
      const recommendation = req.body?.recommendation ? String(req.body.recommendation).trim() : null;
      const reason = req.body?.reason ? String(req.body.reason).trim() : null;
      const notes = req.body?.notes ? String(req.body.notes).trim() : null;
      const nowIso = new Date().toISOString();

      const { data: existingScore, error: prevErr } = await supabase
        .from('exam_scores')
        .select('*')
        .eq('candidate_id', candidateId)
        .eq('criterion_id', criterionId)
        .eq('evaluator_key', evaluatorKey)
        .maybeSingle();
      if (prevErr) return sendDbError(res, prevErr);

      const actionType = existingScore ? 'UPDATE' : 'CREATE';
      const previousScore = existingScore ? Number(existingScore.score) : null;

      const scorePayload = {
        event_id: eventId,
        candidate_id: candidateId,
        criterion_id: criterionId,
        evaluator_key: evaluatorKey,
        evaluator_id: actor.id,
        evaluator_name: actor.name,
        evaluator_role: actor.role,
        score: validScore,
        recommendation,
        reason,
        notes,
        created_at: existingScore?.created_at || nowIso,
        updated_at: nowIso
      };

      const { data: scoreRecord, error: upsertErr } = await supabase
        .from('exam_scores')
        .upsert(scorePayload, { onConflict: 'candidate_id,criterion_id,evaluator_key' })
        .select('*')
        .single();
      if (upsertErr) return sendDbError(res, upsertErr);

      const { data: logRecord, error: logErr } = await supabase
        .from('exam_score_logs')
        .insert([{
          event_id: eventId,
          candidate_id: candidateId,
          criterion_id: criterionId,
          criterion_name: criterion.name,
          scoring_mode: criterion.scoring_mode,
          evaluator_id: actor.id,
          evaluator_name: actor.name,
          evaluator_role: actor.role,
          action_type: actionType,
          previous_score: previousScore,
          new_score: validScore,
          recommendation,
          reason,
          notes,
          created_at: nowIso
        }])
        .select('*')
        .single();
      if (logErr) return sendDbError(res, logErr);

      broadcastWebEvent('recruitment', {
        action: 'score_updated',
        eventId,
        candidateId,
        criterionId
      });

      return res.json({
        success: true,
        scoreRecord,
        logRecord
      });
    } catch (err) {
      return sendDbError(res, err);
    }
  });

  // 10. ดูประวัติการให้คะแนนและคำแนะนำ/หมายเหตุทั้งหมดของผู้เข้าสอบ
  app.get('/api/recruitment/candidates/:candidateId/history', requireLeaderOrAdmin, async (req, res) => {
    try {
      const candidateId = req.params.candidateId;
      const { data: candidate, error: candErr } = await supabase
        .from('exam_candidates')
        .select('*')
        .eq('id', candidateId)
        .maybeSingle();
      if (candErr) return sendDbError(res, candErr);
      if (!candidate) return res.status(404).json({ success: false, error: 'ไม่พบผู้เข้าสอบรายนี้' });

      const [critRes, scoresRes, logsRes] = await Promise.all([
        supabase.from('exam_criteria').select('*').eq('event_id', candidate.event_id).order('sort_order', { ascending: true }),
        supabase.from('exam_scores').select('*').eq('candidate_id', candidateId).order('updated_at', { ascending: false }),
        supabase.from('exam_score_logs').select('*').eq('candidate_id', candidateId).order('created_at', { ascending: false })
      ]);

      if (critRes.error) return sendDbError(res, critRes.error);
      if (scoresRes.error) return sendDbError(res, scoresRes.error);
      if (logsRes.error) return sendDbError(res, logsRes.error);

      const criteriaMap = new Map((critRes.data || []).map((c) => [c.id, c]));
      const scores = (scoresRes.data || []).map((s) => ({
        ...s,
        criterion_name: criteriaMap.get(s.criterion_id)?.name || 'หมวดหมู่ทดสอบ',
        max_score: criteriaMap.get(s.criterion_id)?.max_score || null,
        scoring_mode: criteriaMap.get(s.criterion_id)?.scoring_mode || 'AVERAGE'
      }));

      return res.json({
        success: true,
        candidate,
        criteria: critRes.data || [],
        scores,
        logs: logsRes.data || []
      });
    } catch (err) {
      return sendDbError(res, err);
    }
  });

  // 11. ตัดสินสถานะผู้เข้าสอบ (PENDING / PASSED / FAILED / RESERVE)
  app.patch('/api/recruitment/candidates/:candidateId/decision', requireAdmin, async (req, res) => {
    try {
      const candidateId = req.params.candidateId;
      const decision = String(req.body?.decision || '').trim().toUpperCase();
      if (!VALID_DECISIONS.has(decision)) {
        return res.status(400).json({ success: false, error: 'สถานะการตัดสินผลสอบไม่ถูกต้อง' });
      }

      const { data: updated, error } = await supabase
        .from('exam_candidates')
        .update({ decision, updated_at: new Date().toISOString() })
        .eq('id', candidateId)
        .select('*')
        .maybeSingle();
      if (error) return sendDbError(res, error);
      if (!updated) return res.status(404).json({ success: false, error: 'ไม่พบผู้เข้าสอบรายนี้' });

      broadcastWebEvent('recruitment', {
        action: 'decision_updated',
        eventId: updated.event_id,
        candidateId: updated.id,
        decision
      });
      return res.json({ success: true, candidate: updated });
    } catch (err) {
      return sendDbError(res, err);
    }
  });

  // 12. โอนผู้สอบผ่านเข้าทำเนียบสารวัตร (members) พร้อมเลขรุ่น (Idempotent)
  app.post('/api/recruitment/events/:id/promote', requireAdmin, async (req, res) => {
    try {
      const eventId = req.params.id;
      const { data: event, error: eventErr } = await supabase
        .from('exam_events')
        .select('*')
        .eq('id', eventId)
        .maybeSingle();
      if (eventErr) return sendDbError(res, eventErr);
      if (!event) return res.status(404).json({ success: false, error: 'ไม่พบอีเวนต์สอบเข้าสารวัตร' });

      const { data: allCandidates, error: candErr } = await supabase
        .from('exam_candidates')
        .select('*')
        .eq('event_id', eventId)
        .order('candidate_code', { ascending: true });
      if (candErr) return sendDbError(res, candErr);

      const requestedIds = Array.isArray(req.body?.candidate_ids) && req.body.candidate_ids.length > 0
        ? new Set(req.body.candidate_ids.map(String))
        : null;

      const eligible = (allCandidates || []).filter((c) => {
        if (c.decision !== 'PASSED') return false;
        if (c.promoted_member_id) return false;
        if (requestedIds && !requestedIds.has(String(c.id))) return false;
        return true;
      });

      const rawDutyDay = req.body?.duty_day ? String(req.body.duty_day).trim() : '';
      const cleanDutyDay = rawDutyDay ? canonicalDutyDay(rawDutyDay) : null;

      const usedDutyIds = new Set();
      if (cleanDutyDay) {
        const { data: existingDutyRows } = await supabase
          .from('members')
          .select('duty_id')
          .not('duty_id', 'is', null);
        for (const r of (existingDutyRows || [])) {
          if (r.duty_id) usedDutyIds.add(canonicalDutyId(r.duty_id));
        }
      }

      const nextDutyIdFromSet = (prefix) => {
        if (!prefix) return null;
        for (let seq = 1; seq <= usedDutyIds.size + 100; seq++) {
          const code = `${prefix}${seq}`;
          if (!usedDutyIds.has(code)) {
            usedDutyIds.add(code);
            return code;
          }
        }
        return null;
      };

      const actor = getActorInfo(req.user);
      const promoted = [];
      const skippedExisting = [];
      let generationColumnMissing = false;

      for (const candidate of eligible) {
        const nowIso = new Date().toISOString();
        const { data: existingMember, error: lookupErr } = await supabase
          .from('members')
          .select('id, first_name, last_name, duty_id, generation')
          .eq('first_name', String(candidate.first_name || '').trim())
          .eq('last_name', String(candidate.last_name || '').trim())
          .maybeSingle();
        if (lookupErr) return sendDbError(res, lookupErr);

        if (existingMember) {
          if (!existingMember.generation) {
            const { error: genPatchErr } = await supabase
              .from('members')
              .update({ generation: event.generation_no, updated_at: nowIso })
              .eq('id', existingMember.id);
            if (genPatchErr && isMissingGenerationColumnError(genPatchErr)) {
              generationColumnMissing = true;
            }
          }
          await supabase
            .from('exam_candidates')
            .update({ promoted_member_id: existingMember.id, promoted_at: nowIso, updated_at: nowIso })
            .eq('id', candidate.id);
          skippedExisting.push({ candidate, member: existingMember });
          continue;
        }

        const assignedDutyId = cleanDutyDay ? nextDutyIdFromSet(cleanDutyDay) : null;
        const memberPayload = buildPromotionMemberRecord({
          candidate,
          event,
          dutyDay: cleanDutyDay,
          dutyId: assignedDutyId,
          approvedBy: actor.id
        });

        let insertRes = await supabase
          .from('members')
          .insert([memberPayload])
          .select('*')
          .single();

        if (insertRes.error && isMissingGenerationColumnError(insertRes.error)) {
          generationColumnMissing = true;
          const fallbackPayload = { ...memberPayload };
          delete fallbackPayload.generation;
          insertRes = await supabase
            .from('members')
            .insert([fallbackPayload])
            .select('*')
            .single();
        }

        if (insertRes.error) return sendDbError(res, insertRes.error);

        await supabase
          .from('exam_candidates')
          .update({ promoted_member_id: insertRes.data.id, promoted_at: nowIso, updated_at: nowIso })
          .eq('id', candidate.id);

        promoted.push({ candidate, member: insertRes.data });
      }

      const shouldFinalize = req.body?.finalize_event !== false;
      let updatedEvent = event;
      if (shouldFinalize) {
        const nowIso = new Date().toISOString();
        const { data: finEvent, error: finErr } = await supabase
          .from('exam_events')
          .update({ status: 'FINALIZED', closed_at: nowIso, updated_at: nowIso })
          .eq('id', eventId)
          .select('*')
          .single();
        if (finErr) return sendDbError(res, finErr);
        if (finEvent) updatedEvent = finEvent;
      }

      broadcastWebEvent('members', { action: 'recruitment_promoted', count: promoted.length });
      broadcastWebEvent('recruitment', { action: 'event_promoted', eventId, promotedCount: promoted.length });

      notifyBotRecruitment({
        type: 'event_finalized',
        event: updatedEvent,
        promoted: promoted.map((p) => ({
          first_name: p.member.first_name,
          last_name: p.member.last_name,
          nickname: p.member.nickname,
          grade_class: p.member.grade_class,
          duty_id: p.member.duty_id || null
        })),
        skippedExistingCount: skippedExisting.length,
        totalCandidates: (allCandidates || []).length
      }).catch(() => {});

      return res.json({
        success: true,
        event: updatedEvent,
        promoted,
        skippedExisting,
        generationColumnMissing
      });
    } catch (err) {
      return sendDbError(res, err);
    }
  });
}

module.exports = { registerRecruitmentRoutes };
