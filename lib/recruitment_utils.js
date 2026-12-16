'use strict';

const DEFAULT_CRITERIA_PRESETS = [
  { name: 'ข้อเขียน', scoring_mode: 'SINGLE', max_score: 50 },
  { name: 'ภาคปฏิบัติ', scoring_mode: 'AVERAGE', max_score: 30 },
  { name: 'สัมภาษณ์และบุคลิกภาพ', scoring_mode: 'AVERAGE', max_score: 20 }
];

const VALID_SCORING_MODES = new Set(['SINGLE', 'AVERAGE']);
const VALID_DECISIONS = new Set(['PENDING', 'PASSED', 'FAILED', 'RESERVE']);
const VALID_EVENT_STATUSES = new Set(['OPEN', 'CLOSED', 'FINALIZED']);

function round2(num) {
  return Math.round((Number(num) || 0) * 100) / 100;
}

function createValidationError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * คำนวณเลขเจเนอเรชัน (รุ่น) ถัดไปจากรายการอีเวนต์ที่มีอยู่ในระบบ (+1 ต่อจากรุ่นล่าสุด)
 * @param {Array<{ generation_no?: number|string }>} events
 * @returns {{ latestGeneration: number|null, nextGeneration: number|null, isFirstEvent: boolean }}
 */
function computeNextGeneration(events) {
  const list = Array.isArray(events) ? events : [];
  const validNums = list
    .map((item) => Number(item?.generation_no))
    .filter((n) => Number.isInteger(n) && n > 0);

  if (validNums.length === 0) {
    return {
      latestGeneration: null,
      nextGeneration: null,
      isFirstEvent: true
    };
  }

  const latestGeneration = Math.max(...validNums);
  return {
    latestGeneration,
    nextGeneration: latestGeneration + 1,
    isFirstEvent: false
  };
}

/**
 * ตรวจสอบและจัดรูปข้อมูลผู้เข้าสอบ (บังคับ: ชื่อ, นามสกุล, ชื่อเล่น, ชั้น/ห้อง)
 * @param {object} raw
 */
function normalizeCandidateInput(raw = {}) {
  const first_name = String(raw.first_name || '').trim();
  const last_name = String(raw.last_name || '').trim();
  const nickname = String(raw.nickname || '').trim();
  const grade_class = String(raw.grade_class || '').trim();

  if (!first_name || !last_name || !nickname || !grade_class) {
    throw createValidationError('กรุณากรอกข้อมูลหลักให้ครบ: ชื่อ, นามสกุล, ชื่อเล่น และชั้น/ห้อง', 400);
  }

  let student_no = null;
  if (raw.student_no !== undefined && raw.student_no !== null && String(raw.student_no).trim() !== '') {
    const parsedNo = Number(String(raw.student_no).trim());
    if (!Number.isInteger(parsedNo) || parsedNo < 0) {
      throw createValidationError('เลขที่ต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป', 400);
    }
    student_no = parsedNo;
  }

  const phoneRaw = raw.phone_number !== undefined && raw.phone_number !== null ? String(raw.phone_number).trim() : '';
  const notesRaw = raw.notes !== undefined && raw.notes !== null ? String(raw.notes).trim() : '';
  const profileUrlRaw = raw.profile_image_url !== undefined && raw.profile_image_url !== null
    ? String(raw.profile_image_url).trim()
    : '';

  return {
    first_name,
    last_name,
    nickname,
    grade_class,
    student_no,
    phone_number: phoneRaw || null,
    notes: notesRaw || null,
    profile_image_url: profileUrlRaw || null
  };
}

/**
 * ตรวจสอบและจัดรูปหมวดหมู่การทดสอบและคะแนนเต็ม
 * @param {Array<object>} rawList
 */
function normalizeCriteriaList(rawList) {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    throw createValidationError('กรุณาเพิ่มหมวดหมู่การทดสอบอย่างน้อย 1 หมวด', 400);
  }

  return rawList.map((item, idx) => {
    const name = String(item?.name || '').trim();
    if (!name) {
      throw createValidationError(`กรุณาระบุชื่อหมวดหมู่การทดสอบรายการที่ ${idx + 1}`, 400);
    }

    const maxScoreNum = Number(item?.max_score);
    if (!Number.isFinite(maxScoreNum) || maxScoreNum <= 0) {
      throw createValidationError(`คะแนนเต็มของหมวด "${name}" ต้องมากกว่า 0`, 400);
    }

    const scoringMode = String(item?.scoring_mode || 'AVERAGE').trim().toUpperCase();
    if (!VALID_SCORING_MODES.has(scoringMode)) {
      throw createValidationError(`โหมดการให้คะแนนของหมวด "${name}" ไม่ถูกต้อง (${scoringMode})`, 400);
    }

    const sortOrder = Number.isInteger(Number(item?.sort_order)) ? Number(item.sort_order) : idx;
    const normalized = {
      name,
      scoring_mode: scoringMode,
      max_score: round2(maxScoreNum),
      sort_order: sortOrder
    };
    if (item?.id && typeof item.id === 'string' && item.id.trim()) {
      normalized.id = item.id.trim();
    }
    return normalized;
  });
}

function generateCandidateCode(generationNo, sequenceNumber) {
  const gen = Math.max(1, parseInt(generationNo, 10) || 1);
  const seq = Math.max(1, parseInt(sequenceNumber, 10) || 1);
  return `G${gen}-${String(seq).padStart(3, '0')}`;
}

function getNextCandidateSequence(existingCandidates, generationNo) {
  const list = Array.isArray(existingCandidates) ? existingCandidates : [];
  const prefix = `G${generationNo}-`;
  let maxSeq = 0;
  for (const c of list) {
    const code = String(c?.candidate_code || '');
    if (code.startsWith(prefix)) {
      const suffix = parseInt(code.slice(prefix.length), 10);
      if (Number.isInteger(suffix) && suffix > maxSeq) maxSeq = suffix;
    }
  }
  return Math.max(maxSeq, list.length) + 1;
}

function resolveEvaluatorKey(scoringMode, evaluatorId) {
  return String(scoringMode || '').toUpperCase() === 'SINGLE'
    ? 'SHARED'
    : String(evaluatorId || '');
}

function validateScoreSubmission({ score, maxScore }) {
  if (score === undefined || score === null || String(score).trim() === '') {
    throw createValidationError('กรุณากรอกคะแนน', 400);
  }
  const num = Number(score);
  const max = Number(maxScore);
  if (!Number.isFinite(num) || num < 0 || num > max) {
    throw createValidationError(`คะแนนต้องอยู่ระหว่าง 0 ถึง ${max}`, 400);
  }
  return round2(num);
}

/**
 * คำนวณตารางคะแนนแบบไฮบริด (SINGLE = คะแนนกลางช่องเดียว, AVERAGE = ค่าเฉลี่ยกรรมการทุกคน)
 */
function calculateCandidateScoreMatrix(candidates, criteria, scores, currentEvaluatorId = null) {
  const sortedCriteria = [...(Array.isArray(criteria) ? criteria : [])]
    .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));

  const scoreBuckets = new Map();
  for (const row of (Array.isArray(scores) ? scores : [])) {
    const key = `${row.candidate_id}::${row.criterion_id}`;
    if (!scoreBuckets.has(key)) scoreBuckets.set(key, []);
    scoreBuckets.get(key).push(row);
  }

  const maxTotalScore = round2(sortedCriteria.reduce((sum, c) => sum + (Number(c.max_score) || 0), 0));

  const enriched = (Array.isArray(candidates) ? candidates : []).map((candidate) => {
    const criterionScores = {};
    let totalScore = 0;
    let scoredCriteriaCount = 0;

    for (const criterion of sortedCriteria) {
      const bucketKey = `${candidate.id}::${criterion.id}`;
      const entriesRaw = scoreBuckets.get(bucketKey) || [];
      const entries = [...entriesRaw].sort((a, b) => {
        const ta = new Date(a.updated_at || a.created_at || 0).getTime();
        const tb = new Date(b.updated_at || b.created_at || 0).getTime();
        return tb - ta;
      });

      const mode = String(criterion.scoring_mode || 'AVERAGE').toUpperCase();
      let displayScore = null;
      let evaluatorCount = 0;
      let myScore = null;
      let formattedEntries = [];

      if (mode === 'SINGLE') {
        const sharedEntry = entries.find((e) => e.evaluator_key === 'SHARED') || entries[0] || null;
        if (sharedEntry) {
          displayScore = round2(Number(sharedEntry.score));
          evaluatorCount = 1;
          myScore = displayScore;
          formattedEntries = [formatScoreEntry(sharedEntry)];
        }
      } else {
        if (entries.length > 0) {
          const sum = entries.reduce((acc, e) => acc + Number(e.score || 0), 0);
          displayScore = round2(sum / entries.length);
          evaluatorCount = entries.length;
          formattedEntries = entries.map(formatScoreEntry);
        }
        if (currentEvaluatorId !== null && currentEvaluatorId !== undefined) {
          const myEntry = entries.find((e) => String(e.evaluator_id) === String(currentEvaluatorId));
          if (myEntry) myScore = round2(Number(myEntry.score));
        }
      }

      if (displayScore !== null) {
        totalScore = round2(totalScore + displayScore);
        scoredCriteriaCount += 1;
      }

      criterionScores[criterion.id] = {
        criterion_id: criterion.id,
        scoring_mode: mode,
        max_score: round2(Number(criterion.max_score)),
        displayScore,
        evaluatorCount,
        myScore,
        entries: formattedEntries
      };
    }

    const percent = maxTotalScore > 0 ? round2((totalScore / maxTotalScore) * 100) : 0;

    return {
      ...candidate,
      criterionScores,
      totalScore,
      maxTotalScore,
      scoredCriteriaCount,
      percent
    };
  });

  enriched.sort((a, b) => String(a.candidate_code || '').localeCompare(String(b.candidate_code || ''), undefined, { numeric: true }));
  return enriched;
}

function formatScoreEntry(entry) {
  return {
    id: entry.id,
    evaluator_key: entry.evaluator_key,
    evaluator_id: entry.evaluator_id,
    evaluator_name: entry.evaluator_name,
    evaluator_role: entry.evaluator_role,
    score: round2(Number(entry.score)),
    recommendation: entry.recommendation || null,
    reason: entry.reason || null,
    notes: entry.notes || null,
    updated_at: entry.updated_at || entry.created_at || null
  };
}

/**
 * สร้าง record สำหรับโอนผู้สอบผ่านเข้าตาราง members โดยคงความเข้ากันได้กับ NOT NULL constraints
 */
function buildPromotionMemberRecord({ candidate, event, dutyDay = null, dutyId = null, approvedBy = null }) {
  const nowIso = new Date().toISOString();
  const cleanFirst = String(candidate?.first_name || '').trim();
  const cleanLast = String(candidate?.last_name || '').trim();
  const cleanNick = String(candidate?.nickname || '').trim() || '-';
  const cleanClass = String(candidate?.grade_class || '').replace(/^ม\./, '').trim() || '-';
  const cleanNo = candidate?.student_no !== null && candidate?.student_no !== undefined && String(candidate.student_no).trim() !== ''
    ? (parseInt(candidate.student_no, 10) || 0)
    : 0;
  const cleanPhone = String(candidate?.phone_number || '').trim() || '-';

  return {
    first_name: cleanFirst,
    last_name: cleanLast,
    nickname: cleanNick,
    grade_class: cleanClass,
    student_no: cleanNo,
    phone_number: cleanPhone,
    profile_image_url: candidate?.profile_image_url || null,
    generation: Number(event?.generation_no),
    role: 'MEMBER',
    shift_role: 'MEMBER',
    duty_day: dutyDay || null,
    duty_id: dutyId || null,
    status: 'ACTIVE',
    discord_id: null,
    approved_by: approvedBy || null,
    approved_at: nowIso,
    created_at: nowIso,
    updated_at: nowIso
  };
}

function getEvaluatorDisplayRole(user) {
  if (!user) return 'คณะกรรมการ';
  const role = String(user.role || '').toUpperCase();
  if (user.isAdmin || role === 'ADMIN') return 'ผู้ดูแลระบบ';
  if (user.isTeacher || role === 'TEACHER') return 'ครูที่ปรึกษา';
  if (user.isPresident || role === 'PRESIDENT') return 'ประธานสารวัตร';
  if (user.isVicePresident || role === 'VICE_PRESIDENT') return 'รองประธานสารวัตร';
  const shiftRole = String(user.shiftRole || '').toUpperCase();
  if (user.isLeader || shiftRole === 'HEAD' || shiftRole === 'DEPUTY') return 'หัวหน้า/รองหัวหน้าเวร';
  return user.rank || 'คณะกรรมการ';
}

module.exports = {
  DEFAULT_CRITERIA_PRESETS,
  VALID_SCORING_MODES,
  VALID_DECISIONS,
  VALID_EVENT_STATUSES,
  round2,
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
};
