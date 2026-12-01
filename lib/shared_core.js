'use strict';

const crypto = require('crypto');

const DEFAULT_WEB_URL = 'https://sarawat-promax.onrender.com';
const DEFAULT_BOT_URL = 'https://sarawat-pranarai-bot.onrender.com';
const DEFAULT_DEV_WEB_URL = 'http://localhost:10001';
const DEFAULT_DEV_BOT_URL = 'http://localhost:10000';

/**
 * Keep old Thursday values readable while the web and Discord bot roll out
 * independently; all new writes and user-facing values use Th / ThS.
 */
function canonicalDutyDay(value) {
  const code = String(value || '').trim();
  if (code === 'Ts') return 'Th';
  if (code === 'TSS' || code === 'TsS') return 'ThS';
  return code;
}

function baseDutyDay(value) {
  const code = canonicalDutyDay(value);
  if (code === 'S') return 'S';
  return code.endsWith('S') ? code.replace(/S+$/, '') : code;
}

function expandDutyDayAliases(values) {
  return [...new Set((values || []).flatMap(value => {
    const code = canonicalDutyDay(value);
    if (code === 'Th') return ['Th', 'Ts'];
    if (code === 'ThS') return ['ThS', 'TSS', 'TsS'];
    return [code];
  }))];
}

function canonicalShiftCode(value) {
  return canonicalDutyDay(value);
}

function canonicalDutyId(value) {
  const id = String(value || '').trim();
  let match = id.match(/^TSS(\d*)$/i) || id.match(/^TsS(\d*)$/);
  if (match) return `ThS${match[1]}`;
  match = id.match(/^Ts(\d*)$/);
  if (match) return `Th${match[1]}`;
  match = id.match(/^THS(\d*)$/i);
  if (match) return `ThS${match[1]}`;
  match = id.match(/^TH(\d*)$/i);
  if (match) return `Th${match[1]}`;
  return id.toUpperCase();
}

function expandShiftCodeAliases(values) {
  return [...new Set((values || []).flatMap(value => {
    const code = canonicalShiftCode(value);
    return code === 'Th' ? ['Th', 'Ts'] : [code];
  }))];
}

function getAuthSecret(secretOverride) {
  return secretOverride || process.env.WEBHOOK_SECRET || 'pranarai_secret_sarawat_2026';
}

/**
 * Normalize epoch timestamps to seconds (handles legacy ms values > 1e12).
 */
function normalizeExpSeconds(exp) {
  if (typeof exp !== 'number' || !Number.isFinite(exp)) return null;
  return exp > 1e12 ? exp / 1000 : exp;
}

function signAuthToken(payload, secretOverride) {
  const secret = getAuthSecret(secretOverride);
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyAuthToken(token, secretOverride) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const secret = getAuthSecret(secretOverride);
  const expectedSig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  try {
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp !== undefined && payload.exp !== null) {
      const expSeconds = normalizeExpSeconds(Number(payload.exp));
      if (expSeconds === null || Date.now() / 1000 > expSeconds) return null;
    }
    return payload;
  } catch (err) {
    return null;
  }
}

function isSafeRedirectPath(target) {
  if (typeof target !== 'string') return false;
  const trimmed = target.trim();
  if (!trimmed || !trimmed.startsWith('/')) return false;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return false;
  if (/[\r\n\0]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed, 'https://sarawat.local');
    return parsed.origin === 'https://sarawat.local';
  } catch (_) {
    return false;
  }
}

function sanitizeRedirectPath(target, fallback = '/') {
  if (!isSafeRedirectPath(target)) return fallback;
  const trimmed = target.trim();
  if (trimmed.startsWith('/login')) return fallback;
  return trimmed;
}

function getWebDashboardUrl(env = process.env) {
  if (env.WEB_URL) return String(env.WEB_URL).trim().replace(/\/$/, '');
  if (env.RENDER_WEB_URL) return String(env.RENDER_WEB_URL).trim().replace(/\/$/, '');
  if (env.NODE_ENV === 'production') return DEFAULT_WEB_URL;
  return DEFAULT_DEV_WEB_URL;
}

function getBotServiceUrl(env = process.env) {
  if (env.BOT_URL) return String(env.BOT_URL).trim().replace(/\/$/, '');
  if (env.RENDER_BOT_URL) return String(env.RENDER_BOT_URL).trim().replace(/\/$/, '');
  if (env.NODE_ENV === 'production') return DEFAULT_BOT_URL;
  return `http://localhost:${env.BOT_PORT || 10000}`;
}

function buildRoleIds(env = process.env) {
  return {
    ADMIN: env.ROLE_ADMIN || '1567570796000000000',
    TEACHER: env.ROLE_TEACHER || '1567570795000000000',
    VERIFIED: env.ROLE_VERIFIED || '1567570844472053943',
    UNVERIFIED: env.ROLE_UNVERIFIED || '1567570858937946152',
    PRESIDENT: env.ROLE_PRESIDENT || '1567570798242439320',
    VICE_PRESIDENT: env.ROLE_VICE_PRESIDENT || '1567570800045727978',
    HEAD_S: env.ROLE_HEAD_S || '1567570801866047589',
    DEPUTY_S: env.ROLE_DEPUTY_S || '1567570803703423006',
    DAYS: {
      M: env.ROLE_MON || '1567570846388854804',
      T: env.ROLE_TUE || '1567570847726567526',
      W: env.ROLE_WED || '1567570849953743049',
      Th: env.ROLE_THU || '1567570850935218449',
      F: env.ROLE_FRI || '1567570856966758431',
      S: env.ROLE_SPECIAL || '1567570841548627971'
    },
    HEADS: {
      M: env.ROLE_HEAD_M || '1567570806412804126',
      T: env.ROLE_HEAD_T || '1567570810439335946',
      W: env.ROLE_HEAD_W || '1567570813878804511',
      Th: env.ROLE_HEAD_THU || '1567570829288542218',
      F: env.ROLE_HEAD_F || '1567570837215649962',
      S: env.ROLE_HEAD_S || '1567570801866047589'
    },
    DEPUTIES: {
      M: env.ROLE_DEPUTY_M || '1567570808270758020',
      T: env.ROLE_DEPUTY_T || '1567570812024786996',
      W: env.ROLE_DEPUTY_W || '1567570815728353490',
      Th: env.ROLE_DEPUTY_THU || '1567570831851126804',
      F: env.ROLE_DEPUTY_F || '1567570839925293178',
      S: env.ROLE_DEPUTY_S || '1567570803703423006'
    }
  };
}

const ROLE_IDS = buildRoleIds(process.env);

function getHeadAndDeputyRoleIds(roleIds = ROLE_IDS) {
  return [
    ...Object.values(roleIds.HEADS || {}),
    ...Object.values(roleIds.DEPUTIES || {}),
    roleIds.HEAD_S,
    roleIds.DEPUTY_S
  ].filter(Boolean);
}

/**
 * Thai academic calendar helper (UTC+7).
 * - Q1 (Nov-Jan): Semester 2 part 1
 * - Q2 (Feb-Apr): Semester 2 part 2
 * - Q3 (May-Jul): Semester 1 part 1
 * - Q4 (Aug-Oct): Semester 1 part 2
 */
function getCurrentQuarterAndYear(d = new Date()) {
  const thaiDate = new Date(d.toLocaleString('en-US', { timeZone: 'Asia/Bangkok' }));
  const month = thaiDate.getMonth() + 1;
  const ceYear = thaiDate.getFullYear();

  let quarter = 1;
  let semester = 2;
  let academicYear = ceYear + 543;

  if (month >= 11 || month === 1) {
    quarter = 1;
    semester = 2;
    academicYear = month === 1 ? (ceYear - 1) + 543 : ceYear + 543;
  } else if (month >= 2 && month <= 4) {
    quarter = 2;
    semester = 2;
    academicYear = (ceYear - 1) + 543;
  } else if (month >= 5 && month <= 7) {
    quarter = 3;
    semester = 1;
    academicYear = ceYear + 543;
  } else {
    quarter = 4;
    semester = 1;
    academicYear = ceYear + 543;
  }

  const quarterMonths = {
    1: 'พ.ย. - ม.ค.',
    2: 'ก.พ. - เม.ย.',
    3: 'พ.ค. - ก.ค.',
    4: 'ส.ค. - ต.ค.'
  };

  return {
    quarter,
    semester,
    academicYear,
    buddhistYear: ceYear + 543,
    ceYear,
    quarterName: `ไตรมาสที่ ${quarter} (${quarterMonths[quarter]})`,
    semesterName: `ภาคเรียนที่ ${semester} ปีการศึกษา ${academicYear}`,
    fullLabel: `ภาคเรียนที่ ${semester} / ปีการศึกษา ${academicYear} • ประจำไตรมาสที่ ${quarter} (12 สัปดาห์)`
  };
}

module.exports = {
  DEFAULT_WEB_URL,
  DEFAULT_BOT_URL,
  DEFAULT_DEV_WEB_URL,
  DEFAULT_DEV_BOT_URL,
  canonicalDutyDay,
  baseDutyDay,
  expandDutyDayAliases,
  canonicalShiftCode,
  canonicalDutyId,
  expandShiftCodeAliases,
  getAuthSecret,
  normalizeExpSeconds,
  signAuthToken,
  verifyAuthToken,
  isSafeRedirectPath,
  sanitizeRedirectPath,
  getWebDashboardUrl,
  getBotServiceUrl,
  buildRoleIds,
  ROLE_IDS,
  getHeadAndDeputyRoleIds,
  getCurrentQuarterAndYear
};
