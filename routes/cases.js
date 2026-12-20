const fs = require('fs');
const path = require('path');
const {
  sanitizeCaseForList,
  sanitizePublicVerifyMember,
  canRevealSensitivePii,
  resolvePrivacyRole
} = require('../lib/p0_metrics_privacy');
const { logPrivacyAuditEvent } = require('../lib/audit_logger');

function registerCaseRoutes(app, { supabase, auth, broadcastWebEvent, uploadToGoogleDrive, webRoot }) {
  const {
    DISCORD_BOT_TOKEN,
    requireLeaderOrAdmin,
    requireVerifiedOfficer
  } = auth;

const CASES_CACHE_FILE = path.join(webRoot, 'cases_cache.json');

function getCasesCache() {
  if (fs.existsSync(CASES_CACHE_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(CASES_CACHE_FILE, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    } catch (e) {}
  }
  return [];
}

function saveCasesCache(list) {
  try {
    fs.writeFileSync(CASES_CACHE_FILE, JSON.stringify(list || [], null, 2), 'utf8');
  } catch (e) {}
}

app.get('/api/cases', async (req, res) => {
  try {
    const { status } = req.query;
    let query = supabase
      .from('cases')
      .select('*')
      .order('incident_date_time', { ascending: false });

    if (status && status !== 'ALL') {
      query = query.eq('status', status);
    }

    const { data: cases, error } = await query;
    if (error) throw error;

    if (Array.isArray(cases) && cases.length > 0) {
      saveCasesCache(cases);
      const maskedCases = cases.map((c) => sanitizeCaseForList(c, req.user));
      return res.json({
        success: true,
        count: maskedCases.length,
        data: maskedCases,
        meta: {
          syncedAt: new Date().toISOString(),
          viewerRole: resolvePrivacyRole(req.user),
          piiRedacted: true,
          canRevealDetail: canRevealSensitivePii(req.user)
        }
      });
    }

    const cached = getCasesCache();
    const result = (status && status !== 'ALL') ? cached.filter(c => c.status === status) : cached;
    const maskedCached = result.map((c) => sanitizeCaseForList(c, req.user));
    res.json({
      success: true,
      count: maskedCached.length,
      data: maskedCached,
      meta: {
        syncedAt: new Date().toISOString(),
        viewerRole: resolvePrivacyRole(req.user),
        piiRedacted: true,
        canRevealDetail: canRevealSensitivePii(req.user)
      }
    });
  } catch (err) {
    const cached = getCasesCache();
    const result = (req.query.status && req.query.status !== 'ALL') ? cached.filter(c => c.status === req.query.status) : cached;
    const maskedCached = result.map((c) => sanitizeCaseForList(c, req.user));
    res.json({
      success: true,
      count: maskedCached.length,
      data: maskedCached,
      meta: {
        syncedAt: new Date().toISOString(),
        viewerRole: resolvePrivacyRole(req.user),
        piiRedacted: true,
        canRevealDetail: canRevealSensitivePii(req.user)
      }
    });
  }
});

// -------------------------------------------------------------
// 4.0.1 API: เปิดดูรายละเอียดคดีฉบับเต็ม (เฉพาะหัวหน้า/ครู/ผู้ดูแล + บันทึก Audit Log)
// -------------------------------------------------------------
app.get('/api/cases/:id/detail', requireLeaderOrAdmin, async (req, res) => {
  try {
    const caseId = String(req.params.id || '').trim();
    if (!caseId) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุรหัสคดี' });
    }

    let fullCase = null;
    try {
      const { data, error } = await supabase
        .from('cases')
        .select('*')
        .eq('case_id', caseId)
        .maybeSingle();
      if (!error && data) fullCase = data;
    } catch (_) {}

    if (!fullCase) {
      const cached = getCasesCache();
      fullCase = cached.find((c) => String(c.case_id) === caseId || String(c.id) === caseId) || null;
    }

    if (!fullCase) {
      return res.status(404).json({ success: false, error: 'ไม่พบข้อมูลคดีที่ระบุ' });
    }

    const { loggedAt } = await logPrivacyAuditEvent({
      supabase,
      user: req.user,
      action: 'CASE_DETAIL_REVEAL',
      resourceType: 'case',
      resourceId: fullCase.case_id || caseId,
      reason: req.query.reason || 'ตรวจรายละเอียดคดีตามหน้าที่',
      itemCount: 1
    });

    return res.json({
      success: true,
      data: fullCase,
      auditedAt: loggedAt
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// 4.1 API: รับแจ้งเหตุใหม่ (Create Case)
// -------------------------------------------------------------
app.post('/api/cases', async (req, res) => {
  try {
    const payload = req.body || {};
    const caseId = payload.case_id || ('CASE-' + Math.floor(1000 + Math.random() * 9000));
    const reporterNameWithGrade = `${payload.reporter_name || 'ไม่ประสงค์ออกนาม'}${payload.reporter_grade && payload.reporter_grade !== '-' ? ` (ชั้น ${payload.reporter_grade})` : ''}`;

    const newCase = {
      case_id: caseId,
      reporter_email: payload.reporter_email || 'anonymous@pranarai.ac.th',
      reporter_name: reporterNameWithGrade,
      incident_date_time: payload.incident_date_time || new Date().toISOString(),
      location: (payload.contact_info && payload.contact_info !== '-' && String(payload.contact_info).trim() !== '') ? String(payload.contact_info).trim() : ((payload.location && payload.location !== 'โรงเรียนพระนารายณ์') ? String(payload.location).trim() : 'ไม่ระบุ'),
      category: payload.category || 'รับเรื่องร้องเรียน',
      description: payload.description || 'ไม่มีรายละเอียด',
      evidence_urls: Array.isArray(payload.evidence_urls) ? payload.evidence_urls : (payload.evidence_url ? [payload.evidence_url] : []),
      status: payload.status || 'PENDING'
    };

    try {
      await supabase.from('cases').insert(newCase);
    } catch (dbErr) {
      console.warn('[CASES INSERT SUPABASE WARN]:', dbErr.message);
    }

    // อัปเดตสำรองข้อมูล Local Cache ทันที
    const currentCached = getCasesCache();
    const updated = [newCase, ...currentCached.filter(c => c.case_id !== newCase.case_id)];
    saveCasesCache(updated);

    // 📢 ส่งสัญญาณแจ้งเตือนเข้าห้อง #รับแจ้งเหตุ ใน Discord ทันทีแบบ Non-blocking
    const incidentChanId = process.env.INCIDENT_CHANNEL_ID || '1567570890084843530';
    if (incidentChanId && DISCORD_BOT_TOKEN) {
      fetch(`https://discord.com/api/v10/channels/${incidentChanId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          embeds: [{
            title: `🚨 [รับแจ้งเหตุใหม่จากเว็บไซต์] รหัส: ${caseId}`,
            description:
              `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
              `📂 **หมวดหมู่:** ${newCase.category}\n` +
              `📍 **สถานที่เกิดเหตุ:** ${newCase.location}\n` +
              `📝 **รายละเอียด:** ${newCase.description}\n` +
              `👤 **ผู้แจ้ง:** ${newCase.reporter_name}\n` +
              `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
              `🌐 *สามารถตรวจสอบและบันทึกคลิป Bodycam ได้ที่ Web Dashboard*`,
            color: 0xE74C3C,
            footer: { text: 'SARAWAT INCIDENT DESK • โรงเรียนพระนารายณ์' },
            timestamp: new Date().toISOString()
          }]
        }),
        signal: AbortSignal.timeout(4000)
      }).catch(e => console.warn('[DISCORD CASE ALERT WARN]:', e.message));
    }

    broadcastWebEvent('cases', { case_id: caseId, action: 'create' });
    res.status(201).json({ success: true, case_id: caseId, data: newCase });
  } catch (err) {
    console.error('Case insert error:', err);
    res.status(500).json({ error: err.message });
  }
});

// -------------------------------------------------------------
// 5. API: อัปเดตสถานะคดี
// -------------------------------------------------------------
app.patch('/api/cases/:id', requireLeaderOrAdmin, async (req, res) => {
  try {
    const caseId = req.params.id;
    const { status, resolution_notes } = req.body;

    const updates = { updated_at: new Date().toISOString() };
    if (status) updates.status = status;
    if (resolution_notes !== undefined) updates.resolution_notes = resolution_notes;

    let { error } = await supabase
      .from('cases')
      .update(updates)
      .eq('case_id', caseId);

    if (error && String(error.message || '').includes('updated_at')) {
      const { updated_at: _omit, ...fallbackUpdates } = updates;
      ({ error } = await supabase.from('cases').update(fallbackUpdates).eq('case_id', caseId));
    }

    if (error) throw error;
    const cached = getCasesCache();
    const cIdx = cached.findIndex(c => c.case_id === caseId || String(c.id) === String(caseId));
    if (cIdx >= 0) {
      cached[cIdx] = { ...cached[cIdx], ...updates };
      saveCasesCache(cached);
    }
    broadcastWebEvent('cases', { case_id: caseId, action: 'update' });
    res.json({ success: true, message: 'Updated case successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// -------------------------------------------------------------
// 5.1 API: อัปโหลดคลิป Bodycam หรือแนบหลักฐานเข้าคดี
// -------------------------------------------------------------
app.post('/api/cases/:id/evidence', requireVerifiedOfficer, async (req, res) => {
  try {
    const caseId = req.params.id;
    const { url, filename, base64Data, notes } = req.body || {};
    let fileUrl = url;

    if (base64Data && (typeof base64Data !== 'string' || base64Data.length > 50 * 1024 * 1024)) {
      return res.status(400).json({ success: false, error: 'ขนาดไฟล์เกินกำหนด (ต้องไม่เกิน 35MB)' });
    }

    if (base64Data && filename) {
      // 1. ตรวจสอบการส่งไฟล์ขึ้น Google Drive อัตโนมัติผ่าน Google Apps Script Web App
      const gasDriveUrl = process.env.GOOGLE_DRIVE_WEBAPP_URL || process.env.GAS_DRIVE_URL;
      if (gasDriveUrl) {
        try {
          const gasRes = await fetch(gasDriveUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'upload_bodycam',
              caseId,
              filename,
              base64Data: base64Data.split(',').pop(),
              mimeType: filename.endsWith('.mp4') ? 'video/mp4' : (filename.endsWith('.mov') ? 'video/quicktime' : 'application/octet-stream')
            })
          });
          const gasJson = await gasRes.json().catch(() => null);
          if (gasJson && gasJson.fileUrl) {
            fileUrl = gasJson.fileUrl;
            console.log(`[GOOGLE DRIVE AUTO-UPLOAD] Successfully saved ${filename} to Google Drive: ${fileUrl}`);
          }
        } catch (gasErr) {
          console.warn('[GOOGLE DRIVE UPLOAD WARNING, FALLBACK TO LOCAL]:', gasErr.message);
        }
      }

      // 2. ถ้าไม่มี GAS URL ให้ลองใช้ uploadToGoogleDrive (Service Account / Webhook)
      if (!fileUrl) {
        try {
          const buffer = Buffer.from(base64Data.split(',').pop(), 'base64');
          const mime = filename.endsWith('.mp4') ? 'video/mp4' : (filename.endsWith('.mov') ? 'video/quicktime' : (filename.endsWith('.webm') ? 'video/webm' : (filename.endsWith('.png') ? 'image/png' : 'image/jpeg')));
          const gRes = await uploadToGoogleDrive(buffer, filename, { caseId, category: 'evidence', mimeType: mime });
          if (gRes && gRes.success && gRes.webViewLink) {
            fileUrl = gRes.webViewLink;
            console.log(`[GOOGLE DRIVE SERVICE ACCOUNT] Uploaded evidence to Drive: ${fileUrl}`);
          }
        } catch (gErr) {
          console.warn('[GOOGLE DRIVE SERVICE ACCOUNT WARN]:', gErr.message);
        }
      }

      // 3. Failsafe: ถ้าไม่มี Google Drive URL หรือเชื่อมต่อไม่ได้ ให้บันทึกลงเครื่อง/เซิร์ฟเวอร์เสมอป้องกันข้อมูลสูญหาย
      if (!fileUrl) {
        const uploadDir = path.join(webRoot, 'public', 'uploads');
        if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
        const safeName = `${caseId}_${Date.now()}_${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
        const filePath = path.join(uploadDir, safeName);
        const buffer = Buffer.from(base64Data.split(',').pop(), 'base64');
        fs.writeFileSync(filePath, buffer);
        fileUrl = `/uploads/${safeName}`;
      }
    }

    if (!fileUrl) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุ URL หรือแนบไฟล์คลิป/ภาพถ่าย' });
    }

    const { data: currentCase } = await supabase
      .from('cases')
      .select('evidence_urls, resolution_notes')
      .eq('case_id', caseId)
      .maybeSingle();

    const existingUrls = currentCase?.evidence_urls || [];
    const updatedUrls = [...existingUrls, fileUrl];

    const timeStr = new Date().toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });
    const timelineEntry = `• ${timeStr} น. - 📸 แนบไฟล์หลักฐาน (${filename || 'ไฟล์'}): ${fileUrl}${notes ? ` - ${notes}` : ''}`;

    const updates = {
      evidence_urls: updatedUrls,
      resolution_notes: (currentCase?.resolution_notes ? currentCase.resolution_notes + '\n' : '') + timelineEntry
    };

    const { error } = await supabase.from('cases').update(updates).eq('case_id', caseId);
    if (error) throw error;

    res.json({
      success: true,
      fileUrl,
      evidence_urls: updatedUrls,
      message: 'บันทึกไฟล์หลักฐานเข้าคดีสำเร็จ'
    });
  } catch (err) {
    console.error('Evidence upload error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// 6. API: ยืนยันบัตรประจำตัวสาธารณะผ่าน QR Code (/verify?id=UUID)
// -------------------------------------------------------------
app.get('/api/verify/:id', async (req, res) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  try {
    const memberId = req.params.id;
    let query = supabase
      .from('members')
      .select('id, first_name, last_name, nickname, duty_day, duty_id, role, shift_role, status, profile_image_url, approved_at');

    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(memberId)) {
      query = query.eq('id', memberId);
    } else {
      const raw = String(memberId || '').trim();
      const upper = raw.toUpperCase();
      const candidates = new Set([raw, upper]);
      if (/^ThS(\d*)$/i.test(raw)) {
        const n = raw.replace(/^ThS/i, '');
        candidates.add(`ThS${n}`);
        candidates.add(`TSS${n}`);
        candidates.add(`TsS${n}`);
      } else if (/^TSS(\d*)$/.test(upper) || /^TsS(\d*)$/.test(raw)) {
        const n = upper.replace(/^TSS/, '');
        candidates.add(`ThS${n}`);
        candidates.add(`TsS${n}`);
      } else if (/^Th(\d*)$/i.test(raw)) {
        const n = raw.replace(/^Th/i, '');
        candidates.add(`Th${n}`);
        candidates.add(`Ts${n}`);
      } else if (/^Ts(\d*)$/.test(raw)) {
        const n = raw.replace(/^Ts/, '');
        candidates.add(`Th${n}`);
      }
      const list = [...candidates].filter(Boolean);
      query = list.length > 1 ? query.in('duty_id', list) : query.eq('duty_id', list[0]);
    }

    const { data: member, error } = await query.maybeSingle();

    if (error || !member) {
      return res.status(404).json({ valid: false, message: 'ไม่พบบัตรหรือรหัสสมาชิกนี้ในระบบสารวัตรนักเรียน' });
    }

    const isValid = member.status === 'ACTIVE';
    res.json({
      valid: isValid,
      status: member.status,
      verifiedAt: new Date().toISOString(),
      member: sanitizePublicVerifyMember(member)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

  return {
    getCasesCache,
    saveCasesCache
  };
}

module.exports = { registerCaseRoutes };
