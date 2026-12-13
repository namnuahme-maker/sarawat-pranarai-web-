const {
  DEFAULT_HEARTBEAT_TTL_MS,
  isPngBuffer,
  parsePhotoBase64,
  safeSecretEqual,
  isValidColabTunnelUrl,
  isColabHeartbeatFresh
} = require('../lib/photo_bg_utils');

const COLAB_SETTINGS_KEY = 'bg_removal_colab';

/**
 * ลงทะเบียนเส้นทาง API สำหรับลบพื้นหลังรูปประจำตัวแบบ Hybrid (Colab GPU + Client Fallback)
 * @param {import('express').Express} app
 * @param {object} deps
 */
function registerPhotoBgRoutes(app, {
  supabase,
  auth,
  fetchImpl = globalThis.fetch,
  colabTimeoutMs = 8000,
  heartbeatTtlMs = DEFAULT_HEARTBEAT_TTL_MS
}) {
  let cachedColabSetting = null;

  async function readColabSetting() {
    try {
      const { data, error } = await supabase
        .from('system_settings')
        .select('value, updated_at')
        .eq('key', COLAB_SETTINGS_KEY)
        .maybeSingle();

      if (!error && data && data.value) {
        cachedColabSetting = data.value;
        return data.value;
      }
    } catch (err) {
      console.warn('[PHOTO-BG] Failed reading system_settings:', err.message);
    }
    return cachedColabSetting;
  }

  async function authorizeRemoveBg(req) {
    if (auth && typeof auth.getUserFromReq === 'function') {
      const user = auth.getUserFromReq(req);
      if (user) return { ok: true, mode: 'user', user };
    }

    const webhookSecret = process.env.WEBHOOK_SECRET;
    const providedApiKey = req.headers['x-api-key'];
    if (webhookSecret && safeSecretEqual(String(providedApiKey || ''), webhookSecret)) {
      return { ok: true, mode: 'bot-api-key' };
    }

    const cropToken = typeof req.body?.cropToken === 'string' ? req.body.cropToken.trim() : '';
    if (cropToken) {
      try {
        const { data: tokenRow, error } = await supabase
          .from('crop_tokens')
          .select('token, member_id, used_at, expires_at')
          .eq('token', cropToken)
          .maybeSingle();

        if (
          !error &&
          tokenRow &&
          !tokenRow.used_at &&
          tokenRow.expires_at &&
          new Date(tokenRow.expires_at).getTime() > Date.now()
        ) {
          return { ok: true, mode: 'crop-token', memberId: tokenRow.member_id };
        }
      } catch (err) {
        console.warn('[PHOTO-BG] cropToken verification error:', err.message);
      }
    }

    return { ok: false };
  }

  // 1. รับ Heartbeat จาก Google Colab Worker (ต้องยืนยันตัวตนด้วย COLAB_REGISTER_SECRET)
  app.post('/api/photo/colab-heartbeat', async (req, res) => {
    const expectedSecret = process.env.COLAB_REGISTER_SECRET;
    if (!expectedSecret) {
      return res.status(503).json({
        success: false,
        error: 'COLAB_REGISTER_SECRET is not configured on server'
      });
    }

    const providedSecret = req.headers['x-colab-secret'];
    if (!safeSecretEqual(String(providedSecret || ''), expectedSecret)) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized: Invalid X-Colab-Secret'
      });
    }

    const normalizedUrl = isValidColabTunnelUrl(req.body?.url);
    if (!normalizedUrl) {
      return res.status(400).json({
        success: false,
        error: 'Invalid or disallowed Colab tunnel URL (must be https://*.trycloudflare.com)'
      });
    }

    const nowIso = new Date().toISOString();
    const settingValue = {
      url: normalizedUrl,
      model: typeof req.body?.model === 'string' && req.body.model.trim()
        ? req.body.model.trim().slice(0, 80)
        : 'birefnet-portrait',
      gpu: typeof req.body?.gpu === 'string' && req.body.gpu.trim()
        ? req.body.gpu.trim().slice(0, 80)
        : null,
      heartbeat_at: nowIso,
      enabled: req.body?.enabled !== false
    };

    cachedColabSetting = settingValue;

    try {
      const { error } = await supabase
        .from('system_settings')
        .upsert(
          { key: COLAB_SETTINGS_KEY, value: settingValue, updated_at: nowIso },
          { onConflict: 'key' }
        );
      if (error) {
        console.warn('[PHOTO-BG] Heartbeat DB upsert warning:', error.message);
      }
    } catch (err) {
      console.warn('[PHOTO-BG] Heartbeat DB exception:', err.message);
    }

    return res.json({
      success: true,
      model: settingValue.model,
      gpu: settingValue.gpu,
      heartbeatAt: nowIso
    });
  });

  // 2. ตรวจสอบสถานะ Engine ปัจจุบัน (ห้ามเปิดเผย Tunnel URL เด็ดขาด)
  app.get('/api/photo/bg-engine-status', async (req, res) => {
    const setting = await readColabSetting();
    const status = isColabHeartbeatFresh(setting, Date.now(), heartbeatTtlMs);

    return res.json({
      success: true,
      colabOnline: status.online,
      model: status.model,
      gpu: status.gpu,
      lastHeartbeatSec: status.ageSec,
      fallbackEngine: 'modnet-browser',
      engineLabel: status.online
        ? `Colab GPU (${status.model})`
        : 'Browser AI (MODNet 24/7)'
    });
  });

  // 3. ลบพื้นหลังรูปประจำตัว (ใช้ Colab GPU ก่อน และคืน fallback: 'client' เมื่อปิด/ช้า/ผิดพลาด)
  app.post('/api/photo/remove-bg', async (req, res) => {
    const authResult = await authorizeRemoveBg(req);
    if (!authResult.ok) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized: กรุณาเข้าสู่ระบบหรือใช้ลิงก์ครอปรูปที่ยังไม่หมดอายุ'
      });
    }

    const { imageBase64, imageUrl } = req.body || {};
    let normalizedDataUrl = null;
    if (typeof imageBase64 === 'string' && imageBase64.trim()) {
      try {
        const parsed = parsePhotoBase64(imageBase64);
        normalizedDataUrl = `data:${parsed.mimeType};base64,${parsed.buffer.toString('base64')}`;
      } catch (err) {
        return res.status(err.statusCode || 400).json({
          success: false,
          error: err.message
        });
      }
    } else if (typeof imageUrl !== 'string' || !/^https:\/\//i.test(imageUrl.trim())) {
      return res.status(400).json({
        success: false,
        error: 'ต้องระบุ imageBase64 หรือ imageUrl (https) ที่ถูกต้อง'
      });
    }

    const setting = await readColabSetting();
    const status = isColabHeartbeatFresh(setting, Date.now(), heartbeatTtlMs);

    if (!status.online || !status.url) {
      return res.json({
        success: false,
        fallback: 'client',
        reason: 'colab_offline',
        engine: 'modnet-browser'
      });
    }

    if (typeof fetchImpl !== 'function') {
      return res.json({
        success: false,
        fallback: 'client',
        reason: 'fetch_unavailable',
        engine: 'modnet-browser'
      });
    }

    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), colabTimeoutMs);

    try {
      const colabRes = await fetchImpl(`${status.url}/remove-bg`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Colab-Secret': process.env.COLAB_REGISTER_SECRET || ''
        },
        body: JSON.stringify({
          imageBase64: normalizedDataUrl,
          imageUrl: imageUrl ? imageUrl.trim() : undefined
        }),
        signal: controller.signal
      });

      if (!colabRes || !colabRes.ok) {
        return res.json({
          success: false,
          fallback: 'client',
          reason: 'colab_error',
          engine: 'modnet-browser'
        });
      }

      const contentType = String(colabRes.headers?.get?.('content-type') || '').toLowerCase();
      let pngBuffer = null;

      if (contentType.includes('application/json')) {
        const json = await colabRes.json();
        if (json && typeof json.imageBase64 === 'string') {
          const parsedOut = parsePhotoBase64(json.imageBase64);
          if (parsedOut.isPng) pngBuffer = parsedOut.buffer;
        }
      } else {
        const arrBuf = await colabRes.arrayBuffer();
        const rawBuf = Buffer.from(arrBuf);
        if (isPngBuffer(rawBuf)) pngBuffer = rawBuf;
      }

      if (!pngBuffer) {
        return res.json({
          success: false,
          fallback: 'client',
          reason: 'colab_error',
          engine: 'modnet-browser'
        });
      }

      return res.json({
        success: true,
        engine: 'colab-gpu',
        model: status.model,
        mimeType: 'image/png',
        imageBase64: `data:image/png;base64,${pngBuffer.toString('base64')}`,
        ms: Date.now() - startedAt
      });
    } catch (err) {
      const reason = (err && (err.name === 'AbortError' || err.name === 'TimeoutError'))
        ? 'colab_timeout'
        : 'colab_error';
      return res.json({
        success: false,
        fallback: 'client',
        reason,
        engine: 'modnet-browser'
      });
    } finally {
      clearTimeout(timer);
    }
  });
}

module.exports = { registerPhotoBgRoutes };
