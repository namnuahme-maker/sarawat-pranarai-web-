const crypto = require('crypto');

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const DEFAULT_MAX_BASE64_CHARS = 15 * 1024 * 1024;
const DEFAULT_HEARTBEAT_TTL_MS = 120 * 1000;
const TRYCLOUDFLARE_HOST_RE = /^[a-z0-9][a-z0-9-]*\.trycloudflare\.com$/i;
const IPV4_HOST_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * ตรวจสอบ Magic Bytes ว่าเป็นไฟล์ PNG จริงหรือไม่
 * @param {Buffer} buf
 * @returns {boolean}
 */
function isPngBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= PNG_MAGIC.length && buf.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC);
}

/**
 * ตรวจสอบชนิดรูปภาพจาก Magic Bytes (PNG / JPEG / WebP)
 * @param {Buffer} buf
 * @returns {{ ext: string, mimeType: string, isPng: boolean } | null}
 */
function detectImageFormat(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8) return null;
  if (isPngBuffer(buf)) {
    return { ext: 'png', mimeType: 'image/png', isPng: true };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mimeType: 'image/jpeg', isPng: false };
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mimeType: 'image/webp', isPng: false };
  }
  return null;
}

/**
 * แปลงและตรวจสอบ Base64/Data URL ของรูปถ่ายโดยยึด Magic Bytes เป็นหลัก
 * @param {string} input
 * @param {{ maxChars?: number }} [opts]
 * @returns {{ buffer: Buffer, ext: string, mimeType: string, isPng: boolean }}
 */
function parsePhotoBase64(input, { maxChars = DEFAULT_MAX_BASE64_CHARS } = {}) {
  if (typeof input !== 'string' || !input.trim()) {
    const err = new Error('ไม่พบข้อมูลรูปภาพ (imageBase64 missing)');
    err.statusCode = 400;
    throw err;
  }
  if (input.length > maxChars) {
    const err = new Error('ขนาดรูปภาพเกินกำหนด (ต้องไม่เกิน 10MB)');
    err.statusCode = 400;
    throw err;
  }

  const trimmed = input.trim();
  let b64Payload = trimmed;
  if (trimmed.startsWith('data:')) {
    const match = trimmed.match(/^data:[^;,]+;base64,([\s\S]+)$/i);
    if (!match) {
      const err = new Error('รูปแบบ Data URL ของรูปภาพไม่ถูกต้อง');
      err.statusCode = 400;
      throw err;
    }
    b64Payload = match[1];
  }

  const buffer = Buffer.from(b64Payload.replace(/\s+/g, ''), 'base64');
  const detected = detectImageFormat(buffer);
  if (!detected) {
    const err = new Error('ไฟล์ที่ส่งไม่ใช่รูปภาพ PNG, JPEG หรือ WebP ที่ถูกต้อง');
    err.statusCode = 400;
    throw err;
  }

  return {
    buffer,
    ext: detected.ext,
    mimeType: detected.mimeType,
    isPng: detected.isPng
  };
}

/**
 * เปรียบเทียบ Secret แบบป้องกัน Timing Attack
 * @param {string} provided
 * @param {string} expected
 * @returns {boolean}
 */
function safeSecretEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !provided || !expected) {
    return false;
  }
  const hashA = crypto.createHash('sha256').update(provided).digest();
  const hashB = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * ตรวจสอบ Tunnel URL ของ Google Colab เพื่อป้องกัน SSRF (รับเฉพาะ https://*.trycloudflare.com หรือ host ที่อนุญาต)
 * @param {string} rawUrl
 * @param {string} [allowedHostsCsv]
 * @returns {string | null}
 */
function isValidColabTunnelUrl(rawUrl, allowedHostsCsv = process.env.COLAB_ALLOWED_URL_HOSTS || '') {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (e) {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  if (parsed.search || parsed.hash) return null;
  if (parsed.pathname && parsed.pathname !== '/') return null;

  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null;
  if (IPV4_HOST_RE.test(host) || host.includes(':')) return null;

  const extraHosts = String(allowedHostsCsv || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h && !IPV4_HOST_RE.test(h) && !h.includes(':') && h !== 'localhost');

  const isAllowed = TRYCLOUDFLARE_HOST_RE.test(host) || extraHosts.includes(host);
  return isAllowed ? `https://${host}` : null;
}

/**
 * ตรวจสอบว่า Heartbeat ของ Colab GPU ยังสดใหม่และพร้อมใช้งานหรือไม่
 * @param {object} settingValue
 * @param {number} [nowMs]
 * @param {number} [maxAgeMs]
 * @param {string} [allowedHostsCsv]
 * @returns {{ online: boolean, ageSec: number | null, url: string | null, model: string, gpu: string | null }}
 */
function isColabHeartbeatFresh(
  settingValue,
  nowMs = Date.now(),
  maxAgeMs = DEFAULT_HEARTBEAT_TTL_MS,
  allowedHostsCsv = process.env.COLAB_ALLOWED_URL_HOSTS || ''
) {
  if (!settingValue || typeof settingValue !== 'object' || settingValue.enabled === false) {
    return {
      online: false,
      ageSec: null,
      url: null,
      model: (settingValue && settingValue.model) || 'birefnet-portrait',
      gpu: (settingValue && settingValue.gpu) || null
    };
  }

  const validUrl = isValidColabTunnelUrl(settingValue.url, allowedHostsCsv);
  const hbMs = Date.parse(settingValue.heartbeat_at || '');
  const ageMs = Number.isFinite(hbMs) ? (nowMs - hbMs) : Infinity;
  const ageSec = Number.isFinite(hbMs) ? Math.max(0, Math.round(ageMs / 1000)) : null;
  const online = Boolean(validUrl && Number.isFinite(hbMs) && ageMs >= -5000 && ageMs < maxAgeMs);

  return {
    online,
    ageSec,
    url: online ? validUrl : null,
    model: typeof settingValue.model === 'string' && settingValue.model.trim()
      ? settingValue.model.trim().slice(0, 80)
      : 'birefnet-portrait',
    gpu: typeof settingValue.gpu === 'string' && settingValue.gpu.trim()
      ? settingValue.gpu.trim().slice(0, 80)
      : null
  };
}

module.exports = {
  PNG_MAGIC,
  DEFAULT_HEARTBEAT_TTL_MS,
  isPngBuffer,
  detectImageFormat,
  parsePhotoBase64,
  safeSecretEqual,
  isValidColabTunnelUrl,
  isColabHeartbeatFresh
};
