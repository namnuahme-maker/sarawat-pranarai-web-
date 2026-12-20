'use strict';

const KPI_DEFINITIONS = {
  dutyAttendanceRate: {
    label: 'อัตราการปฏิบัติหน้าที่ตามช่วงเวลา',
    formula: '(มา + สาย) ÷ บันทึกเข้าเวรทั้งหมดในช่วงที่เลือก',
    note: 'ไม่นับการลาเวรเป็นกำลังพลที่มาปฏิบัติหน้าที่ • หากยังไม่มีบันทึกจะแสดง "ยังไม่มีข้อมูล"'
  },
  onTimeRate: {
    label: 'อัตราการเข้าเวรตรงเวลา',
    formula: 'มา ÷ บันทึกเข้าเวรทั้งหมดในช่วงที่เลือก',
    note: 'นับเฉพาะสถานะมาตรงเวลาเทียบกับจำนวนบันทึกเข้าเวรทั้งหมดในช่วงเวลาที่เลือก'
  },
  forceReadiness: {
    label: 'ความพร้อมกำลังพลวันนี้',
    formula: '(กำลังพลที่อนุมัติแล้ว − ผู้ลาวันนี้) ÷ กำลังพลที่อนุมัติแล้ว',
    note: 'คำนวณตามวันที่ปัจจุบัน (เวลาไทย UTC+7) แยกจากสถิติเข้าเวรย้อนหลัง'
  }
};

const THAI_MONTHS_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
];

const SHIFT_LABELS_TH = {
  M: 'เวรวันจันทร์',
  MS: 'เวรวันจันทร์ (พิเศษ)',
  T: 'เวรวันอังคาร',
  TS: 'เวรวันอังคาร (พิเศษ)',
  W: 'เวรวันพุธ',
  WS: 'เวรวันพุธ (พิเศษ)',
  Th: 'เวรวันพฤหัสบดี',
  ThS: 'เวรวันพฤหัสบดี (พิเศษ)',
  Ts: 'เวรวันพฤหัสบดี',
  TSS: 'เวรวันพฤหัสบดี (พิเศษ)',
  F: 'เวรวันศุกร์',
  FS: 'เวรวันศุกร์ (พิเศษ)',
  S: 'เวรพิเศษทุกวัน'
};

function getBangkokDateStr(offsetDays = 0) {
  const bkkMs = Date.now() + 7 * 3600 * 1000 + offsetDays * 86400 * 1000;
  return new Date(bkkMs).toISOString().slice(0, 10);
}

function formatBangkokTime(isoDate = new Date().toISOString()) {
  try {
    return new Date(isoDate).toLocaleTimeString('th-TH', {
      timeZone: 'Asia/Bangkok',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
  } catch (_) {
    return '-';
  }
}

function formatThaiDateShort(isoDateStr) {
  const clean = String(isoDateStr || '').slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return clean || '-';
  const yearBe = Number(m[1]) + 543;
  const monthIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
  const day = Number(m[3]);
  return `${day} ${THAI_MONTHS_SHORT[monthIdx]} ${yearBe}`;
}

function buildPeriodMeta({ preset = 'all', startDate = null, endDate = null } = {}) {
  const rawPreset = String(preset || 'all').trim().toLowerCase();
  const cleanStart = startDate ? String(startDate).trim().slice(0, 10) : null;
  const cleanEnd = endDate ? String(endDate).trim().slice(0, 10) : null;
  const todayBkk = getBangkokDateStr(0);

  if (cleanStart || cleanEnd) {
    const effectiveStart = cleanStart || null;
    const effectiveEnd = cleanEnd || todayBkk;
    const rangeText = effectiveStart
      ? `${formatThaiDateShort(effectiveStart)} – ${formatThaiDateShort(effectiveEnd)}`
      : `ถึง ${formatThaiDateShort(effectiveEnd)}`;
    return {
      preset: rawPreset === 'all' ? 'custom' : rawPreset,
      startDate: effectiveStart,
      endDate: effectiveEnd,
      label: `กำหนดเอง (${rangeText})`,
      confirmedRangeText: rangeText,
      timeZone: 'Asia/Bangkok (+07:00)'
    };
  }

  if (rawPreset === 'today') {
    const rangeText = `${formatThaiDateShort(todayBkk)} (วันนี้)`;
    return {
      preset: 'today',
      startDate: todayBkk,
      endDate: todayBkk,
      label: 'วันนี้',
      confirmedRangeText: rangeText,
      timeZone: 'Asia/Bangkok (+07:00)'
    };
  }

  if (rawPreset === 'week' || rawPreset === '7d') {
    const start = getBangkokDateStr(-6);
    const rangeText = `${formatThaiDateShort(start)} – ${formatThaiDateShort(todayBkk)}`;
    return {
      preset: 'week',
      startDate: start,
      endDate: todayBkk,
      label: 'รอบ 7 วันล่าสุด (สัปดาห์นี้)',
      confirmedRangeText: rangeText,
      timeZone: 'Asia/Bangkok (+07:00)'
    };
  }

  if (rawPreset === '30d' || rawPreset === 'month' || rawPreset === '1m') {
    const start = getBangkokDateStr(-29);
    const rangeText = `${formatThaiDateShort(start)} – ${formatThaiDateShort(todayBkk)}`;
    return {
      preset: rawPreset === '1m' ? '1m' : (rawPreset === '30d' ? '30d' : 'month'),
      startDate: start,
      endDate: todayBkk,
      label: 'รอบ 30 วันล่าสุด',
      confirmedRangeText: rangeText,
      timeZone: 'Asia/Bangkok (+07:00)'
    };
  }

  if (rawPreset === '3m' || rawPreset === 'quarter' || rawPreset === '90d') {
    const start = getBangkokDateStr(-89);
    const rangeText = `${formatThaiDateShort(start)} – ${formatThaiDateShort(todayBkk)}`;
    return {
      preset: rawPreset === '3m' ? '3m' : 'quarter',
      startDate: start,
      endDate: todayBkk,
      label: 'รอบ 90 วันล่าสุด (ไตรมาสนี้)',
      confirmedRangeText: rangeText,
      timeZone: 'Asia/Bangkok (+07:00)'
    };
  }

  return {
    preset: 'all',
    startDate: null,
    endDate: null,
    label: 'ข้อมูลสะสมทั้งหมด',
    confirmedRangeText: 'ข้อมูลสะสมทั้งหมด (ไม่จำกัดช่วงวัน)',
    timeZone: 'Asia/Bangkok (+07:00)'
  };
}

function toBangkokDateKey(value) {
  if (!value) return '';
  const str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return str.slice(0, 10);
  const bkkMs = parsed.getTime() + 7 * 3600 * 1000;
  return new Date(bkkMs).toISOString().slice(0, 10);
}

function isDateWithinRange(value, startDate, endDate) {
  if (!startDate && !endDate) return true;
  const key = toBangkokDateKey(value);
  if (!key) return false;
  if (startDate && key < startDate) return false;
  if (endDate && key > endDate) return false;
  return true;
}

function computeDutyAttendanceRate({ present = 0, late = 0, leave = 0, absent = 0 } = {}) {
  const p = Math.max(0, Number(present) || 0);
  const l = Math.max(0, Number(late) || 0);
  const lv = Math.max(0, Number(leave) || 0);
  const a = Math.max(0, Number(absent) || 0);
  const numerator = p + l;
  const denominator = p + l + lv + a;

  if (denominator === 0) {
    return {
      rate: null,
      numerator: 0,
      denominator: 0,
      hasData: false,
      display: 'ยังไม่มีข้อมูล',
      fractionLabel: 'ยังไม่มีข้อมูลในช่วงนี้',
      definition: KPI_DEFINITIONS.dutyAttendanceRate.formula
    };
  }

  const rate = Math.round((numerator / denominator) * 100);
  return {
    rate,
    numerator,
    denominator,
    hasData: true,
    display: `${rate}%`,
    fractionLabel: `มา+สาย ${numerator} จาก ${denominator} บันทึก`,
    definition: KPI_DEFINITIONS.dutyAttendanceRate.formula
  };
}

function computeOnTimeRate({ present = 0, late = 0, leave = 0, absent = 0 } = {}) {
  const p = Math.max(0, Number(present) || 0);
  const l = Math.max(0, Number(late) || 0);
  const lv = Math.max(0, Number(leave) || 0);
  const a = Math.max(0, Number(absent) || 0);
  const denominator = p + l + lv + a;

  if (denominator === 0) {
    return {
      rate: null,
      numerator: 0,
      denominator: 0,
      hasData: false,
      display: 'ยังไม่มีข้อมูล',
      fractionLabel: 'ยังไม่มีข้อมูลในช่วงนี้',
      definition: KPI_DEFINITIONS.onTimeRate.formula
    };
  }

  const rate = Math.round((p / denominator) * 100);
  return {
    rate,
    numerator: p,
    denominator,
    hasData: true,
    display: `${rate}%`,
    fractionLabel: `ตรงเวลา ${p} จาก ${denominator} บันทึก`,
    definition: KPI_DEFINITIONS.onTimeRate.formula
  };
}

function computeForceReadiness({ active = 0, total = 0, todayLeaves = 0 } = {}) {
  const activeNum = Math.max(0, Number(active) || 0);
  const totalNum = Math.max(0, Number(total) || 0);
  const leavesNum = Math.max(0, Number(todayLeaves) || 0);

  if (activeNum === 0) {
    return {
      rate: null,
      activeRate: totalNum > 0 ? 0 : null,
      availableToday: 0,
      numerator: 0,
      denominator: 0,
      active: 0,
      total: totalNum,
      todayLeaves: leavesNum,
      hasData: false,
      display: 'ยังไม่มีข้อมูล',
      fractionLabel: totalNum > 0 ? `อนุมัติแล้ว 0 จาก ${totalNum} นาย` : 'ยังไม่มีกำลังพลที่อนุมัติในระบบ',
      definition: KPI_DEFINITIONS.forceReadiness.formula
    };
  }

  const availableToday = Math.max(0, activeNum - leavesNum);
  const rate = Math.round((availableToday / activeNum) * 100);
  const activeRate = totalNum > 0 ? Math.round((activeNum / totalNum) * 100) : 100;

  return {
    rate,
    activeRate,
    availableToday,
    numerator: availableToday,
    denominator: activeNum,
    active: activeNum,
    total: totalNum,
    todayLeaves: leavesNum,
    hasData: true,
    display: `${rate}%`,
    fractionLabel: `พร้อม ${availableToday} จาก ${activeNum} นาย (ลาวันนี้ ${leavesNum})`,
    definition: KPI_DEFINITIONS.forceReadiness.formula
  };
}

function resolvePrivacyRole(user) {
  if (!user) return 'PUBLIC';
  if (user.isAdmin || user.role === 'ADMIN') return 'ADMIN';
  if (user.isTeacher || user.role === 'TEACHER') return 'TEACHER';
  if (
    user.isLeader ||
    user.isPresident ||
    user.isVicePresident ||
    user.isCommander ||
    user.canManageMembers ||
    ['PRESIDENT', 'VICE_PRESIDENT', 'HEAD', 'DEPUTY'].includes(user.role)
  ) {
    return 'LEADER';
  }
  if (user.isVerified || user.isGuildMember || user.id) return 'OFFICER';
  return 'PUBLIC';
}

function getRoleLabelTh(role) {
  switch (String(role || '').toUpperCase()) {
    case 'ADMIN': return 'ผู้ดูแลระบบ';
    case 'TEACHER': return 'ครูที่ปรึกษา';
    case 'PRESIDENT': return 'ประธานสารวัตร';
    case 'VICE_PRESIDENT': return 'รองประธานสารวัตร';
    case 'HEAD': return 'หัวหน้าผลัดเวร';
    case 'DEPUTY': return 'รองหัวหน้าผลัดเวร';
    case 'LEADER': return 'หัวหน้า/รองหัวหน้าเวร';
    case 'MEMBER':
    case 'OFFICER':
    case 'INSPECTOR':
    case 'USER': return 'สารวัตรนักเรียน';
    default: return 'ผู้ใช้สาธารณะ';
  }
}

function canRevealSensitivePii(user) {
  const role = resolvePrivacyRole(user);
  return role === 'ADMIN' || role === 'TEACHER' || role === 'LEADER';
}

function maskContact(rawValue) {
  const val = String(rawValue || '').trim();
  if (!val || val === '-') return '-';

  // Email
  if (val.includes('@')) {
    const [local, domain] = val.split('@');
    if (!domain) return '***';
    const prefix = local.slice(0, Math.min(2, local.length));
    return `${prefix}***@${domain}`;
  }

  // Phone-like (9-10 digits)
  const digits = val.replace(/\D/g, '');
  if (digits.length >= 9 && digits.length <= 12) {
    const tail = digits.slice(-4);
    const head = digits.slice(0, 2);
    if (val.includes('-')) {
      return `${head}x-xxx-${tail}`;
    }
    return `${head}${'x'.repeat(Math.max(3, digits.length - 6))}${tail}`;
  }

  // Generic handle (Line / IG / text contact)
  if (val.length <= 4) {
    return `${val[0]}***`;
  }
  const head = val.slice(0, 2);
  const tail = val.slice(-2);
  const stars = '*'.repeat(Math.max(3, Math.min(6, val.length - 4)));
  return `${head}${stars}${tail}`;
}

function scrubInlineContacts(text) {
  const str = String(text || '');
  if (!str) return '';
  return str
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (match) => maskContact(match))
    .replace(/(?:\+?66|0)\d[\d\s-]{7,11}\d/g, (match) => maskContact(match));
}

function maskPersonName(rawName) {
  const str = String(rawName || '').trim();
  if (!str) return 'ไม่ระบุชื่อ';
  if (/ไม่ประสงค์ออกนาม|anonymous|สารวัตรเวร/i.test(str)) return str;

  // Preserve trailing parenthesized suffix ONLY if it represents a class/grade (e.g., "(ม.5/1)", "(ชั้น ม.5/1)", "(M5/1)")
  let suffix = '';
  let core = str;
  const parenMatch = str.match(/\s*(\([^)]*\))\s*$/);
  if (parenMatch) {
    const candidateParen = parenMatch[1];
    if (/^\(\s*(?:ชั้น\s*)?ม\.\s*\d+\/\d+\s*\)$/.test(candidateParen) || /^\(\s*M\d+[/-]\d+\s*\)$/i.test(candidateParen)) {
      suffix = ` ${candidateParen}`;
    }
    core = str.slice(0, parenMatch.index).trim();
  }

  // Separate Thai title prefix
  let prefix = '';
  const prefixMatch = core.match(/^(นางสาว|ด\.ช\.|ด\.ญ\.|นาย|นาง|น\.ส\.|ครู|อ\.)\s*/);
  if (prefixMatch) {
    prefix = prefixMatch[1];
    core = core.slice(prefixMatch[0].length).trim();
  }

  const parts = core.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return `${prefix}***${suffix}`.trim();

  const first = parts[0];
  const maskedFirst = first.length <= 2 ? `${first[0]}*` : `${first.slice(0, 2)}${'*'.repeat(Math.min(4, first.length - 2))}`;
  const maskedRest = parts.length > 1 ? ` ${parts.slice(1).map((p) => `${p.slice(0, 1)}***`).join(' ')}` : '';

  return `${prefix}${maskedFirst}${maskedRest}${suffix}`.trim();
}

function sanitizeCaseForList(caseRow, user) {
  if (!caseRow || typeof caseRow !== 'object') return caseRow;
  const {
    reporter_email,
    contact_info,
    resolution_notes: _rawNotes,
    ...rest
  } = caseRow;

  const rawContact = contact_info || reporter_email || '';
  const cleanedLocation = scrubInlineContacts(rest.location || 'ไม่ระบุสถานที่');
  const cleanedDesc = scrubInlineContacts(rest.description || '');
  const descPreview = cleanedDesc.length > 140 ? `${cleanedDesc.slice(0, 140)}…` : (cleanedDesc || 'ไม่มีรายละเอียด');
  const evidenceUrls = Array.isArray(rest.evidence_urls)
    ? rest.evidence_urls
    : (rest.evidence_url ? [rest.evidence_url] : []);

  return {
    id: rest.case_id || rest.id,
    case_id: rest.case_id || rest.id,
    title: rest.category || rest.title || (descPreview.split('\n')[0]) || rest.case_id || 'เหตุการณ์ทั่วไป',
    category: rest.category || 'รับเรื่องร้องเรียน',
    status: rest.status || 'PENDING',
    incident_date: rest.incident_date || (rest.incident_date_time ? String(rest.incident_date_time).split('T')[0] : ''),
    incident_date_time: rest.incident_date_time || rest.created_at || null,
    created_at: rest.created_at || null,
    location: cleanedLocation,
    location_summary: cleanedLocation,
    description_preview: descPreview,
    reporter_name: maskPersonName(rest.reporter_name || 'ไม่ประสงค์ออกนาม'),
    reporter_name_masked: maskPersonName(rest.reporter_name || 'ไม่ประสงค์ออกนาม'),
    reporter_grade: rest.reporter_grade || '',
    contact_masked: maskContact(rawContact),
    officer_name: rest.officer_name || '',
    evidence_urls: evidenceUrls,
    evidence_count: evidenceUrls.length,
    pii_redacted: true,
    can_reveal_detail: canRevealSensitivePii(user)
  };
}

function sanitizeClaimForList(claimRow, user) {
  if (!claimRow || typeof claimRow !== 'object') return claimRow;
  const maskedContact = maskContact(claimRow.claimant_contact);
  const maskedName = maskPersonName(claimRow.claimant_name || 'ไม่ประสงค์ออกนาม');
  return {
    ...claimRow,
    claimant_name: maskedName,
    claimant_name_masked: maskedName,
    claimant_contact: maskedContact,
    claimant_contact_masked: maskedContact,
    contact_redacted: true,
    can_reveal_contact: canRevealSensitivePii(user)
  };
}

function sanitizeOrgMemberForOverview(memberObj, user) {
  if (!memberObj || typeof memberObj !== 'object') return memberObj;
  const { phone, phone_number, ...rest } = memberObj;
  const rawPhone = phone || phone_number || '';
  const masked = rawPhone ? maskContact(rawPhone) : '';
  return {
    ...rest,
    phone_masked: masked,
    phone_redacted: Boolean(rawPhone),
    can_reveal_phone: canRevealSensitivePii(user)
  };
}

function sanitizePublicVerifyMember(member) {
  if (!member || typeof member !== 'object') return null;
  const fullName = `${member.first_name || ''} ${member.last_name || ''}`.trim() || 'สารวัตรนักเรียน';
  const dutyDay = String(member.duty_day || '').trim();
  const shiftLabel = SHIFT_LABELS_TH[dutyDay] || (dutyDay ? `ผลัด ${dutyDay}` : 'สารวัตรนักเรียน');
  const statusLabel = member.status === 'ACTIVE' ? 'ปฏิบัติหน้าที่ปกติ' : 'ไม่พร้อมใช้งาน / หมดอายุ';
  const rawRole = String(member.role || '').toUpperCase();
  const rawShiftRole = String(member.shift_role || '').toUpperCase();
  const effectiveRole = (!rawRole || rawRole === 'MEMBER') && ['HEAD', 'DEPUTY', 'TEACHER'].includes(rawShiftRole)
    ? rawShiftRole
    : member.role;
  return {
    name: fullName,
    nickname: member.nickname || '',
    duty_id: member.duty_id || '-',
    role_label: getRoleLabelTh(effectiveRole),
    shift_label: shiftLabel,
    status_label: statusLabel,
    profile_image_url: member.profile_image_url || '',
    school: 'โรงเรียนพระนารายณ์'
  };
}

module.exports = {
  KPI_DEFINITIONS,
  getBangkokDateStr,
  formatBangkokTime,
  formatThaiDateShort,
  buildPeriodMeta,
  toBangkokDateKey,
  isDateWithinRange,
  computeDutyAttendanceRate,
  computeOnTimeRate,
  computeForceReadiness,
  resolvePrivacyRole,
  getRoleLabelTh,
  canRevealSensitivePii,
  maskContact,
  scrubInlineContacts,
  maskPersonName,
  sanitizeCaseForList,
  sanitizeClaimForList,
  sanitizeOrgMemberForOverview,
  sanitizePublicVerifyMember
};
