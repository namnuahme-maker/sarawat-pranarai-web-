const fs = require('fs');
const path = require('path');
const {
  canonicalDutyDay,
  baseDutyDay,
  expandDutyDayAliases,
  canonicalDutyId,
  getBotServiceUrl,
  ROLE_IDS,
  getCurrentQuarterAndYear
} = require('../lib/shared_core');
const { parsePhotoBase64 } = require('../lib/photo_bg_utils');

function registerMemberRoutes(app, {
  supabase,
  auth,
  broadcastWebEvent,
  uploadToGoogleDrive,
  webRoot,
  getAttendanceData = () => ({ sessions: [], records: [] }),
  getCasesCache = () => [],
  getLostFoundData = () => ({ items: [], claims: [] }),
  getDispatchLogsFromCache = () => []
}) {
  const {
    DISCORD_BOT_TOKEN,
    DISCORD_GUILD_ID,
    getUserFromReq,
    requireAuth,
    requireAdmin,
    requireLeaderOrAdmin,
    requireVerifiedOfficer,
    canManageShiftLeadership
  } = auth;

const PERIOD_SETTINGS_PATHS = [
  path.join(webRoot, 'settings.json'),
  path.join(webRoot, '..', 'bot', 'settings.json')
];
// getCurrentQuarterAndYear imported from ./lib/shared_core

function getPeriodSettings() {
  for (const p of PERIOD_SETTINGS_PATHS) {
    if (fs.existsSync(p)) {
      try {
        return JSON.parse(fs.readFileSync(p, 'utf8'));
      } catch (e) {}
    }
  }
  const auto = getCurrentQuarterAndYear();
  return {
    mode: 'auto',
    academic_year: auto.academicYear,
    quarter: auto.quarter,
    current_semester: auto.semesterName
  };
}

function getAcademicPeriod() {
  const auto = getCurrentQuarterAndYear(new Date());
  const settings = getPeriodSettings();

  if (settings.mode === 'manual' && settings.academic_year && settings.quarter) {
    const q = parseInt(settings.quarter, 10) || auto.quarter;
    const y = parseInt(settings.academic_year, 10) || auto.academicYear;
    const sem = (q === 3 || q === 4) ? 1 : 2;
    const quarterMonths = { 1: 'พ.ย. - ม.ค.', 2: 'ก.พ. - เม.ย.', 3: 'พ.ค. - ก.ค.', 4: 'ส.ค. - ต.ค.' };
    return {
      quarter: q,
      semester: sem,
      academicYear: y,
      isAuto: false,
      quarterName: `ไตรมาสที่ ${q} (${quarterMonths[q] || ''})`,
      semesterName: settings.current_semester || `ภาคเรียนที่ ${sem} ปีการศึกษา ${y}`,
      fullLabel: `ภาคเรียนที่ ${sem} / ปีการศึกษา ${y} • ประจำไตรมาสที่ ${q} (12 สัปดาห์)`
    };
  }

  return {
    ...auto,
    isAuto: true
  };
}

function savePeriodSettings(data) {
  for (const p of PERIOD_SETTINGS_PATHS) {
    try {
      fs.writeFileSync(p, JSON.stringify(data, null, 2), 'utf8');
    } catch (e) {}
  }
}

app.get('/api/academic-period', (req, res) => {
  const auto = getCurrentQuarterAndYear(new Date());
  const period = getAcademicPeriod();
  res.json({
    success: true,
    auto_detected: auto,
    current: period,
    settings: getPeriodSettings()
  });
});

app.post('/api/academic-period', requireAdmin, (req, res) => {
  try {
    const { mode, academic_year, quarter, current_semester } = req.body;
    const settings = getPeriodSettings();
    if (mode === 'auto') {
      settings.mode = 'auto';
      delete settings.academic_year;
      delete settings.quarter;
      const auto = getCurrentQuarterAndYear(new Date());
      settings.current_semester = auto.semesterName;
    } else {
      settings.mode = 'manual';
      if (academic_year) settings.academic_year = parseInt(academic_year, 10);
      if (quarter) settings.quarter = parseInt(quarter, 10);
      if (current_semester) {
        settings.current_semester = current_semester;
      } else {
        const q = settings.quarter || 1;
        const sem = (q === 3 || q === 4) ? 1 : 2;
        settings.current_semester = `ภาคเรียนที่ ${sem} ปีการศึกษา ${settings.academic_year}`;
      }
    }
    settings.updated_at = new Date().toISOString();
    savePeriodSettings(settings);
    broadcastWebEvent('academic-period', { period: getAcademicPeriod() });
    res.json({ success: true, period: getAcademicPeriod() });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// 2.1 API: ข้อมูลการขอลาเวร (Leave Requests)
// -------------------------------------------------------------
app.get('/api/leaves', async (req, res) => {
  try {
    const { date, shift } = req.query;
    let query = supabase
      .from('leave_requests')
      .select('*, members(first_name, last_name, nickname, duty_id, profile_image_url)')
      .order('created_at', { ascending: false });

    if (date) query = query.eq('leave_date', date);
    if (shift) query = query.eq('duty_day', shift);

    const { data, error } = await query;
    if (error) throw error;
    res.json({ success: true, data: data || [] });
  } catch (err) {
    console.error('[API] GET /api/members error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// =============================================================
// 🔲 PROFILE PHOTO CROPPER & GOOGLE DRIVE INTEGRATION
// =============================================================

// ตรวจสอบ Token ชั่วคราวสำหรับการครอปรูป
app.get('/api/crop/session/:token', async (req, res) => {
  const { token } = req.params;
  if (!token) return res.status(400).json({ valid: false, error: 'Token missing' });

  try {
    const { data, error } = await supabase
      .from('crop_tokens')
      .select('token, member_id, source_image_url, expires_at, used_at, members(id, first_name, last_name, nickname, duty_id, status)')
      .eq('token', token)
      .maybeSingle();

    if (error || !data) {
      return res.status(404).json({ valid: false, error: 'ไม่พบ Token นี้ หรือหมดอายุแล้ว' });
    }

    if (data.used_at) {
      return res.status(400).json({ valid: false, error: 'ลิงก์นี้ถูกใช้งานไปแล้ว' });
    }

    if (new Date(data.expires_at) < new Date()) {
      return res.status(400).json({ valid: false, error: 'ลิงก์นี้หมดอายุแล้ว (อายุใช้งาน 15 นาที)' });
    }

    const member = data.members || {};
    const memberName = `${member.first_name || ''} ${member.last_name || ''} (${member.nickname || member.duty_id || ''})`.trim();

    return res.json({
      valid: true,
      imageUrl: (data.source_image_url || '').split('#')[0],
      memberName: memberName,
      dutyId: member.duty_id || null,
      status: member.status || null,
      isActive: member.status === 'ACTIVE'
    });
  } catch (err) {
    console.error('[CROP] Session check error:', err);
    return res.status(500).json({ valid: false, error: 'Internal server error' });
  }
});

function isMissingPhotoColumnError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return (
    (msg.includes('photo_bg_removed') || msg.includes('profile_original_url')) &&
    (msg.includes('does not exist') || msg.includes('schema cache'))
  );
}

async function persistMemberPhotoFile({
  buf,
  filename,
  mimeType,
  memberName,
  dutyId,
  uploadToDrive = true
}) {
  const uploadDir = path.join(webRoot, 'public', 'uploads');
  if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
  fs.writeFileSync(path.join(uploadDir, filename), buf);

  let finalUrl = `/uploads/${filename}`;
  try {
    const storagePath = `profile-photos/${filename}`;
    const { error: uploadErr } = await supabase.storage
      .from('sarawat-photos')
      .upload(storagePath, buf, { contentType: mimeType, upsert: true });

    if (!uploadErr) {
      const { data: { publicUrl } } = supabase.storage.from('sarawat-photos').getPublicUrl(storagePath);
      finalUrl = publicUrl;
    }
  } catch (storageEx) {
    console.warn('[PHOTO-UPLOAD] Supabase storage upload warning:', storageEx.message);
  }

  let gdriveId = null;
  let gdriveUrl = null;
  if (uploadToDrive && typeof uploadToGoogleDrive === 'function') {
    try {
      const gdriveRes = await uploadToGoogleDrive(buf, filename, {
        memberName: memberName || 'สารวัตรนักเรียน',
        dutyId: dutyId || '-',
        mimeType
      });
      if (gdriveRes && gdriveRes.success) {
        gdriveId = gdriveRes.fileId;
        gdriveUrl = gdriveRes.webViewLink;
      }
    } catch (gdriveEx) {
      console.warn('[PHOTO-UPLOAD] Google Drive backup warning:', gdriveEx.message);
    }
  }

  return { finalUrl, gdriveId, gdriveUrl };
}

async function updateMemberPhotoWithFallback({ memberId, updatePayload, selectAfter = false }) {
  const runUpdate = async (payload) => {
    const base = supabase.from('members').update(payload).eq('id', memberId);
    return selectAfter ? base.select().maybeSingle() : base;
  };

  let res = await runUpdate(updatePayload);
  if (res?.error && isMissingPhotoColumnError(res.error)) {
    console.warn('[PHOTO-UPLOAD] Falling back without photo_bg_removed/profile_original_url:', res.error.message);
    const { photo_bg_removed, profile_original_url, ...legacyPayload } = updatePayload;
    res = await runUpdate(legacyPayload);
  }
  return res;
}

// บันทึกรูปที่ครอปแล้ว (3:4 / PNG Cutout), อัปโหลด Supabase Storage + Google Drive
app.post('/api/crop/submit', async (req, res) => {
  const { token, imageBase64, bgRemoved, originalImageBase64 } = req.body;
  if (!token || !imageBase64) {
    return res.status(400).json({ success: false, error: 'Missing token or image data' });
  }

  let parsedImage;
  let parsedOriginal = null;
  try {
    parsedImage = parsePhotoBase64(imageBase64);
    if (typeof originalImageBase64 === 'string' && originalImageBase64.trim()) {
      parsedOriginal = parsePhotoBase64(originalImageBase64);
    }
  } catch (parseErr) {
    return res.status(parseErr.statusCode || 400).json({ success: false, error: parseErr.message });
  }

  try {
    // 1. ดึงข้อมูล Token
    const { data: cropSession, error: sErr } = await supabase
      .from('crop_tokens')
      .select('*, members(id, first_name, last_name, nickname, duty_id, duty_day, grade_class, student_no, phone_number, status)')
      .eq('token', token)
      .maybeSingle();

    if (sErr || !cropSession) {
      return res.status(404).json({ success: false, error: 'Invalid token' });
    }

    if (cropSession.used_at) {
      return res.status(400).json({ success: false, error: 'Token already used' });
    }

    if (new Date(cropSession.expires_at) < new Date()) {
      return res.status(400).json({ success: false, error: 'Token expired' });
    }

    // 2. แปลง Base64 เป็น Buffer และอัปโหลด (Local + Supabase Storage + Google Drive)
    const member = cropSession.members || {};
    const safeDutyId = (member.duty_id || member.id || 'SW').replace(/[^a-zA-Z0-9_-]/g, '_');
    const timestamp = Date.now();
    const memberName = `${member.first_name || ''} ${member.last_name || ''}`.trim() || 'สารวัตรนักเรียน';
    const filename = `profile_cropped_${safeDutyId}_${timestamp}.${parsedImage.ext}`;

    const { finalUrl: finalImageUrl, gdriveId, gdriveUrl } = await persistMemberPhotoFile({
      buf: parsedImage.buffer,
      filename,
      mimeType: parsedImage.mimeType,
      memberName,
      dutyId: member.duty_id || '-'
    });

    let originalImageUrl = null;
    if (parsedOriginal) {
      const origFilename = `profile_orig_${safeDutyId}_${timestamp}.${parsedOriginal.ext}`;
      const origRes = await persistMemberPhotoFile({
        buf: parsedOriginal.buffer,
        filename: origFilename,
        mimeType: parsedOriginal.mimeType,
        memberName,
        dutyId: member.duty_id || '-',
        uploadToDrive: false
      });
      originalImageUrl = origRes.finalUrl;
    }

    // 5. อัปเดตข้อมูลตาราง members
    const isBgRemoved = typeof bgRemoved === 'boolean' ? bgRemoved : parsedImage.isPng;
    const updatePayload = {
      profile_image_url: finalImageUrl,
      photo_cropped_at: new Date().toISOString(),
      photo_bg_removed: isBgRemoved
    };
    if (member.status !== 'ACTIVE') {
      updatePayload.status = 'PENDING_APPROVAL';
    }
    if (gdriveId) updatePayload.gdrive_file_id = gdriveId;
    if (gdriveUrl) updatePayload.gdrive_file_url = gdriveUrl;
    if (originalImageUrl) updatePayload.profile_original_url = originalImageUrl;

    await updateMemberPhotoWithFallback({
      memberId: cropSession.member_id,
      updatePayload
    });

    // 6. ทำเครื่องหมาย Token ว่าถูกใช้งานแล้ว
    await supabase
      .from('crop_tokens')
      .update({ used_at: new Date().toISOString() })
      .eq('token', token);

    // 7. แจ้งเตือนไปยัง Discord และส่งขออนุมัติเข้าห้องประชุมหัวหน้า
    let targetChannelId = null;
    let targetMessageId = null;
    if (cropSession.source_image_url) {
      const metaMatch = cropSession.source_image_url.match(/#discord_meta:(\d+):(\d+)/);
      if (metaMatch) {
        targetChannelId = metaMatch[1];
        targetMessageId = metaMatch[2];
      }
    }

    try {
      const discordToken = process.env.DISCORD_TOKEN;
      const approvalChanId = process.env.APPROVAL_CHANNEL_ID || '1567570916932722778';

      const isActive = (member.status === 'ACTIVE');
      const isSpecial = member.duty_day && member.duty_day.endsWith('S');
      const weekday = member.duty_day ? baseDutyDay(member.duty_day) : 'M';
      const DAY_NAMES = { M: 'จันทร์', T: 'อังคาร', W: 'พุธ', Th: 'พฤหัสบดี', F: 'ศุกร์', S: 'พิเศษ (ทุกวัน)' };
      const weekdayName = DAY_NAMES[weekday] || weekday;

      if (discordToken && targetChannelId && targetMessageId) {
        if (isActive) {
          // สมาชิกเดิมในห้องบริการสารวัตร: ลบข้อความเพื่อให้ห้องบริการสะอาดและรักษาความเป็นส่วนตัว
          await fetch(`https://discord.com/api/v10/channels/${targetChannelId}/messages/${targetMessageId}`, {
            method: 'DELETE',
            headers: {
              'Authorization': `Bot ${discordToken}`
            }
          }).catch(err => console.warn('[DELETE PUBLIC PROMPT MSG NOTICE]:', err.message));
        } else {
          // ผู้สมัครลงทะเบียนใหม่: อัปเดตการ์ดยืนยันข้อมูลในห้องลงทะเบียนสารวัตรใหม่ทันที (Real-time)
          const confirmPayload = {
            content: `🔒 <@${cropSession.discord_id}> ตัดแต่งรูปถ่ายขนาด 1 นิ้วเรียบร้อยแล้ว! โปรดตรวจสอบข้อมูลและกดยืนยันในช่องนี้ได้เลยครับ:`,
            embeds: [{
              title: '🛡️ ยืนยันข้อมูลการลงทะเบียนสารวัตร [ขั้นตอนสุดท้าย]',
              description:
                `สวัสดีครับคุณ **${member.first_name} ${member.last_name} (${member.nickname || '-'})**\n` +
                `ระบบได้รับการตัดแต่งและสำรองรูปถ่ายขนาด 1 นิ้ว (3:4) ของคุณเรียบร้อยแล้ว!\n\n` +
                `👉 **ต้องการยืนยันข้อมูลหรือไม่?**\n` +
                `• **หากข้อมูลและรูปถ่ายถูกต้องแล้ว:** กด **"✅ ยืนยันข้อมูล & ส่งขออนุมัติ"** เพื่อส่งให้ผู้บริหารพิจารณาอนุมัติ\n` +
                `• **หากต้องการแก้ไขข้อมูลหรือเปลี่ยนรูปใหม่:** กด **"✏️ แก้ไขข้อมูล"**`,
              fields: [
                {
                  name: '👤 ข้อมูลสารวัตร',
                  value: `• ชื่อ-สกุล: **${member.first_name} ${member.last_name}**\n• ชื่อเล่น: **${member.nickname || '-'}**\n• ชั้น/ห้อง: **ม.${member.grade_class || '-'}** เลขที่ **#${member.student_no || '-'}**`,
                  inline: true
                },
                {
                  name: '🛡️ ข้อมูลการปฏิบัติหน้าที่',
                  value: `• วันประจำการ: **วัน${weekdayName} (${weekday})**\n• ผลัดเวร: \`${member.duty_day || '-'}\` ${isSpecial ? '⭐' : ''}\n• เบอร์โทรศัพท์: \`${member.phone_number || '-'}\``,
                  inline: true
                },
                {
                  name: '⏳ สถานะปัจจุบัน',
                  value: '📋 **พร้อมส่งขออนุมัติ (รอการกดยืนยันจากคุณ)**',
                  inline: false
                }
              ],
              image: { url: finalImageUrl },
              color: 0x3498DB,
              footer: { text: 'ระบบลงทะเบียนสารวัตร • โรงเรียนพระนารายณ์ (เฉพาะเจ้าของที่กดยืนยันได้)' },
              timestamp: new Date().toISOString()
            }],
            components: [{
              type: 1,
              components: [
                {
                  type: 2,
                  style: 3, // Success (Green)
                  label: '✅ ยืนยันข้อมูล & ส่งขออนุมัติ',
                  custom_id: `btn_confirm_send_approval_${member.id}`
                },
                {
                  type: 2,
                  style: 2, // Secondary (Grey)
                  label: '✏️ แก้ไขข้อมูล',
                  custom_id: `btn_edit_registration_info_${member.id}`
                }
              ]
            }]
          };

          const patchRes = await fetch(`https://discord.com/api/v10/channels/${targetChannelId}/messages/${targetMessageId}`, {
            method: 'PATCH',
            headers: {
              'Authorization': `Bot ${discordToken}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify(confirmPayload)
          });

          if (!patchRes.ok) {
            // หากแก้ไขข้อความเดิมไม่สำเร็จ ให้สร้างโพสต์ใหม่ในห้องเดิมทันที
            await fetch(`https://discord.com/api/v10/channels/${targetChannelId}/messages`, {
              method: 'POST',
              headers: {
                'Authorization': `Bot ${discordToken}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify(confirmPayload)
            }).catch(e => console.warn('[POST FALLBACK CONFIRM NOTICE]:', e.message));
          }
        }
      }

      // 7.2 ส่งแจ้งเตือนเข้าแชทส่วนตัว (DM) ของผู้สมัคร เพื่อเตือนให้กลับมากดยืนยันในช่อง Discord
      if (discordToken && cropSession.discord_id) {
        const dmRes = await fetch('https://discord.com/api/v10/users/@me/channels', {
          method: 'POST',
          headers: {
            'Authorization': `Bot ${discordToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ recipient_id: cropSession.discord_id })
        });
        if (dmRes.ok) {
          const dmChan = await dmRes.json();
          if (isActive) {
            await fetch(`https://discord.com/api/v10/channels/${dmChan.id}/messages`, {
              method: 'POST',
              headers: {
                'Authorization': `Bot ${discordToken}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({
                embeds: [{
                  title: '✨ อัปเดตรูปถ่ายทำบัตรประจำตัว 3D สำเร็จเรียบร้อยแล้ว!',
                  description:
                    `สวัสดีครับคุณ **${member.first_name} ${member.last_name} (${member.nickname || '-'})**\n` +
                    `รูปถ่ายขนาด 1 นิ้ว (3:4) ของคุณได้รับการอัปเดตลงบนบัตรประจำตัว 3D และสำรองเข้า Google Drive เรียบร้อยแล้ว`,
                  image: { url: finalImageUrl },
                  color: 0x2ECC71,
                  footer: { text: 'ระบบบริการสารวัตร • โรงเรียนพระนารายณ์ (ข้อความส่วนตัว)' },
                  timestamp: new Date().toISOString()
                }],
                components: [{
                  type: 1,
                  components: [{
                    type: 2,
                    style: 5,
                    label: '🪪 เปิดดูบัตรประจำตัว 3D',
                    url: `https://sarawat-promax.onrender.com/card?id=${member.id}`
                  }]
                }]
              })
            }).catch(() => {});
          } else {
            // ผู้สมัครลงทะเบียนใหม่: ส่งข้อความแจ้งเตือนสั้นๆ เข้า DM ให้กลับมากดยืนยันในช่อง Discord
            await fetch(`https://discord.com/api/v10/channels/${dmChan.id}/messages`, {
              method: 'POST',
              headers: {
                'Authorization': `Bot ${discordToken}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({
                content: `✨ <@${cropSession.discord_id}> คุณได้ตัดแต่งรูปถ่ายขนาด 1 นิ้วเรียบร้อยแล้ว!\n👉 **กรุณากลับไปกดยืนยันข้อมูลในช่อง <#${targetChannelId}>** เพื่อส่งคำขออนุมัติไปยังคณะผู้บริหารครับ`
              })
            }).catch(e => console.warn('[DM REVIEW SEND NOTICE]:', e.message));
          }
        }
      }
    } catch (dmErr) {
      console.warn('[CROP NOTIFICATION NOTICE]:', dmErr.message);
    }

    // 7.3 แจ้ง Bot Server แบบ Webhook เพื่อล้างสถานะ pending โดยไม่ต้องใช้ polling
    fetch(`${getBotServiceUrl()}/api/discord/crop-completed`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.WEBHOOK_SECRET || ''
      },
      body: JSON.stringify({ memberId: member.id, discordId: cropSession.discord_id }),
      signal: AbortSignal.timeout(2500)
    }).catch(() => {});

    return res.json({
      success: true,
      imageUrl: finalImageUrl,
      gdriveUrl: gdriveUrl,
      mimeType: parsedImage.mimeType,
      bgRemoved: isBgRemoved,
      originalImageUrl: originalImageUrl,
      isActive: (member.status === 'ACTIVE'),
      channelId: targetChannelId || '1567570864835264542'
    });
  } catch (err) {
    console.error('[CROP] Submit error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// 3. API: รายชื่อสารวัตรทั้งหมด (Members Roster)
// -------------------------------------------------------------
app.get('/api/members', async (req, res) => {
  try {
    const { duty_day, search, status } = req.query;
    let query = supabase
      .from('members')
      .select('id, first_name, last_name, nickname, grade_class, student_no, phone_number, profile_image_url, role, shift_role, duty_day, duty_id, status, discord_id')
      .order('duty_day', { ascending: true })
      .order('duty_id', { ascending: true });

    if (status) {
      query = query.eq('status', status);
    } else {
      // ดึงทั้ง ACTIVE และ PENDING_APPROVAL (เช่น สมาชิกพรีโหลดที่รอผูก Discord)
      query = query.in('status', ['ACTIVE', 'PENDING_APPROVAL']);
    }

    if (duty_day && duty_day !== 'ALL') {
      // ดึงทั้งเวรปกติ และเวรพิเศษที่สังกัดวันนี้
      const canonicalDay = canonicalDutyDay(duty_day);
      const targetDays = expandDutyDayAliases(canonicalDay === 'S'
        ? ['S', 'MS', 'TS', 'WS', 'ThS', 'FS']
        : [canonicalDay, canonicalDay === 'Th' ? 'ThS' : `${canonicalDay}S`]);
      query = query.in('duty_day', targetDays);
    }

    const { data: members, error } = await query;
    if (error) throw error;

    const memberIds = (members || []).map(m => m.id).filter(Boolean);
    let leadershipByMember = {};
    if (memberIds.length) {
      try {
        const { data: assignments, error: leadershipError } = await supabase
          .from('shift_leadership')
          .select('member_id, shift_code, position')
          .in('member_id', memberIds);
        if (!leadershipError && assignments) {
          for (const assignment of assignments) {
            leadershipByMember[assignment.member_id] ||= {};
            const shiftCode = canonicalDutyDay(assignment.shift_code);
            leadershipByMember[assignment.member_id][shiftCode] ||= {};
            leadershipByMember[assignment.member_id][shiftCode][assignment.position] = true;
          }
        }
      } catch (leadershipErr) {
        // Table might not exist yet; gracefully fallback
        console.warn('[MEMBERS] shift_leadership fetch skipped:', leadershipErr.message);
      }
    }

    let filtered = members || [];
    if (search) {
      const s = search.toLowerCase();
      filtered = filtered.filter(m =>
        (m.first_name && m.first_name.toLowerCase().includes(s)) ||
        (m.last_name && m.last_name.toLowerCase().includes(s)) ||
        (m.nickname && m.nickname.toLowerCase().includes(s)) ||
        (m.duty_id && m.duty_id.toLowerCase().includes(s))
      );
    }

    res.json({
      success: true,
      count: filtered.length,
      data: filtered.map(m => ({
        ...m,
        duty_day: canonicalDutyDay(m.duty_day),
        duty_id: canonicalDutyId(m.duty_id),
        leadership_by_shift: leadershipByMember[m.id] || {}
      }))
    });
  } catch (err) {
    console.error('[API] GET /api/members error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// ตำแหน่งหัวหน้า/รองหัวหน้าเวรที่ผูกกับผลัดโดยตรง
// -------------------------------------------------------------
const LEADERSHIP_SHIFT_CODES = ['M', 'T', 'W', 'Th', 'F', 'S'];
const LEADERSHIP_POSITIONS = ['HEAD', 'DEPUTY'];
const WEB_LEADERSHIP_ROLE_IDS = {
  M: { HEAD: process.env.ROLE_HEAD_M || '1567570806412804126', DEPUTY: process.env.ROLE_DEPUTY_M || '1567570808270758020' },
  T: { HEAD: process.env.ROLE_HEAD_T || '1567570810439335946', DEPUTY: process.env.ROLE_DEPUTY_T || '1567570812024786996' },
  W: { HEAD: process.env.ROLE_HEAD_W || '1567570813878804511', DEPUTY: process.env.ROLE_DEPUTY_W || '1567570815728353490' },
  Th: { HEAD: process.env.ROLE_HEAD_THU || '1567570829288542218', DEPUTY: process.env.ROLE_DEPUTY_THU || '1567570831851126804' },
  F: { HEAD: process.env.ROLE_HEAD_F || '1567570837215649962', DEPUTY: process.env.ROLE_DEPUTY_F || '1567570839925293178' },
  S: { HEAD: process.env.ROLE_HEAD_S || '1567570801866047589', DEPUTY: process.env.ROLE_DEPUTY_S || '1567570803703423006' }
};

const WEB_DAY_ROLE_IDS = {
  M: process.env.ROLE_MON || '1567570846388854804',
  T: process.env.ROLE_TUE || '1567570847726567526',
  W: process.env.ROLE_WED || '1567570849953743049',
  Th: process.env.ROLE_THU || '1567570850935218449',
  F: process.env.ROLE_FRI || '1567570856966758431',
  S: process.env.ROLE_SPECIAL || '1567570841548627971'
};

async function revokeAllDiscordRolesForMember(discordId) {
  if (!discordId || !DISCORD_BOT_TOKEN || !DISCORD_GUILD_ID) return;
  const roleVerified = ROLE_IDS.VERIFIED;
  const roleSpecial = ROLE_IDS.DAYS.S;
  const allRoles = new Set([
    roleVerified,
    roleSpecial,
    ...Object.values(WEB_DAY_ROLE_IDS),
    ...Object.values(WEB_LEADERSHIP_ROLE_IDS).flatMap(p => [p.HEAD, p.DEPUTY])
  ]);

  const promises = [];
  for (const rId of allRoles) {
    if (!rId) continue;
    promises.push(
      fetch(`https://discord.com/api/v10/guilds/${DISCORD_GUILD_ID}/members/${discordId}/roles/${rId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}` },
        signal: AbortSignal.timeout(3000)
      }).catch(() => {})
    );
  }
  // Reset nickname
  promises.push(
    fetch(`https://discord.com/api/v10/guilds/${DISCORD_GUILD_ID}/members/${discordId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ nick: null }),
      signal: AbortSignal.timeout(3000)
    }).catch(() => {})
  );
  await Promise.allSettled(promises);
}

/**
 * 📣 ส่งข้อความบันทึกการกระทำ (Action Log) เข้าห้อง Log ของ Discord
 */
async function sendDiscordActionLog({ title, description, fields = [], color = 0xE74C3C, actor = '🌐 ผู้ดูแลระบบบนเว็บ' }) {
  if (!DISCORD_BOT_TOKEN || !DISCORD_GUILD_ID) return;
  try {
    const chRes = await fetch(`https://discord.com/api/v10/guilds/${DISCORD_GUILD_ID}/channels`, {
      headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}` },
      signal: AbortSignal.timeout(3500)
    });
    const channels = await chRes.json();
    if (!Array.isArray(channels)) return;
    const logChan = channels.find(c => c.type === 0 && (c.name.toLowerCase() === 'log' || c.name.includes('บันทึก') || c.name.includes('action-log')));
    if (!logChan) return;

    await fetch(`https://discord.com/api/v10/channels/${logChan.id}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        embeds: [{
          title,
          description,
          fields: [
            { name: '👤 ผู้ดำเนินการ', value: actor, inline: true },
            ...fields
          ],
          color,
          footer: { text: `SARAWAT Audit Logger • เวลาไทย: ${new Date().toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok' })}` },
          timestamp: new Date().toISOString()
        }]
      }),
      signal: AbortSignal.timeout(4000)
    });
  } catch (err) {
    console.warn('[LOG] Error sending Discord action log:', err.message);
  }
}

async function syncLeadershipDiscordRole(memberId, shiftCode, position, method) {
  if (!DISCORD_BOT_TOKEN || !DISCORD_GUILD_ID) return;
  const { data: member } = await supabase.from('members').select('discord_id').eq('id', memberId).maybeSingle();
  const roleId = WEB_LEADERSHIP_ROLE_IDS[shiftCode]?.[position];
  if (!member?.discord_id || !roleId) return;
  const response = await fetch(`https://discord.com/api/v10/guilds/${DISCORD_GUILD_ID}/members/${member.discord_id}/roles/${roleId}`, {
    method,
    headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}` }
  });
  if (!response.ok && response.status !== 404) {
    throw new Error(`Discord role sync failed (${response.status})`);
  }
}

function memberBelongsToShift(dutyDay, shiftCode) {
  const code = canonicalDutyDay(dutyDay);
  if (shiftCode === 'S') return code === 'S' || /S$/.test(code);
  if (shiftCode === 'Th') return ['Th', 'ThS'].includes(code);
  const specialVariants = { M: 'MS', T: 'TS', W: 'WS', F: 'FS' };
  return code === shiftCode || code === specialVariants[shiftCode];
}

app.get('/api/shift-leadership', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('shift_leadership')
      .select('shift_code, position, member_id, members(id, duty_id, first_name, last_name, nickname, grade_class, duty_day, phone_number, profile_image_url)');
    if (error) {
      return res.json({ success: true, data: [], canManage: canManageShiftLeadership(req.user) });
    }
    res.json({ success: true, data: (data || []).map(row => ({
      ...row,
      shift_code: canonicalDutyDay(row.shift_code),
      members: row.members ? {
        ...row.members,
        duty_day: canonicalDutyDay(row.members.duty_day),
        duty_id: canonicalDutyId(row.members.duty_id)
      } : row.members
    })), canManage: canManageShiftLeadership(req.user) });
  } catch (err) {
    res.json({ success: true, data: [], canManage: canManageShiftLeadership(req.user) });
  }
});

app.post('/api/shift-leadership', async (req, res) => {
  try {
    if (!canManageShiftLeadership(req.user)) {
      return res.status(403).json({ success: false, message: 'สงวนสิทธิ์สำหรับผู้ดูแลระบบ ครู ประธาน และรองประธาน' });
    }
    const { shift_code: rawShiftCode, position, member_id: memberId } = req.body || {};
    const shiftCode = canonicalDutyDay(rawShiftCode);
    if (!LEADERSHIP_SHIFT_CODES.includes(shiftCode) || !LEADERSHIP_POSITIONS.includes(position) || !memberId) {
      return res.status(400).json({ success: false, message: 'กรุณาเลือกผลัด ตำแหน่ง และสารวัตรให้ครบ' });
    }

    const { data: member, error: memberError } = await supabase
      .from('members').select('id, duty_day, status').eq('id', memberId).maybeSingle();
    if (memberError) throw memberError;
    if (!member || member.status !== 'ACTIVE') {
      return res.status(404).json({ success: false, message: 'ไม่พบสารวัตรที่ได้รับการอนุมัติแล้ว' });
    }
    if (!memberBelongsToShift(member.duty_day, shiftCode)) {
      return res.status(400).json({ success: false, message: 'เลือกได้เฉพาะสารวัตรที่อยู่ในผลัดนี้' });
    }

    const { data: otherAssignment, error: duplicateError } = await supabase
      .from('shift_leadership').select('position').eq('member_id', memberId).in('shift_code', expandDutyDayAliases([shiftCode])).maybeSingle();
    if (duplicateError) throw duplicateError;
    if (otherAssignment && otherAssignment.position !== position) {
      return res.status(409).json({ success: false, message: 'สารวัตรคนเดียวกันเป็นทั้งหัวหน้าและรองในผลัดเดียวกันไม่ได้' });
    }

    const { data: previousAssignment, error: previousError } = await supabase
      .from('shift_leadership').select('member_id').in('shift_code', expandDutyDayAliases([shiftCode])).eq('position', position).maybeSingle();
    if (previousError) throw previousError;

    const { data, error } = await supabase.from('shift_leadership').upsert({
      shift_code: shiftCode,
      position,
      member_id: memberId,
      assigned_by: req.user?.id || null,
      updated_at: new Date().toISOString()
    }, { onConflict: 'shift_code,position' }).select('shift_code, position, member_id').single();
    if (error) throw error;
    try {
      if (previousAssignment?.member_id && previousAssignment.member_id !== memberId) {
        await syncLeadershipDiscordRole(previousAssignment.member_id, shiftCode, position, 'DELETE');
      }
      await syncLeadershipDiscordRole(memberId, shiftCode, position, 'PUT');
    } catch (roleError) {
      console.error('[LEADERSHIP] Discord role sync failed:', roleError.message);
    }
    res.json({ success: true, message: 'บันทึกตำแหน่งประจำผลัดแล้ว', data });
  } catch (err) {
    res.status(500).json({ success: false, message: 'บันทึกตำแหน่งไม่สำเร็จ กรุณาตรวจว่าติดตั้ง migration_v10 แล้ว', error: err.message });
  }
});

app.delete('/api/shift-leadership/:shiftCode/:position', async (req, res) => {
  try {
    if (!canManageShiftLeadership(req.user)) {
      return res.status(403).json({ success: false, message: 'สงวนสิทธิ์สำหรับผู้ดูแลระบบ ครู ประธาน และรองประธาน' });
    }
    const { position } = req.params;
    const shiftCode = canonicalDutyDay(req.params.shiftCode);
    if (!LEADERSHIP_SHIFT_CODES.includes(shiftCode) || !LEADERSHIP_POSITIONS.includes(position)) {
      return res.status(400).json({ success: false, message: 'ผลัดหรือตำแหน่งไม่ถูกต้อง' });
    }
    const { data: previousAssignment } = await supabase
      .from('shift_leadership').select('member_id').in('shift_code', expandDutyDayAliases([shiftCode])).eq('position', position).maybeSingle();
    const { error } = await supabase.from('shift_leadership').delete().in('shift_code', expandDutyDayAliases([shiftCode])).eq('position', position);
    if (error) throw error;
    if (previousAssignment?.member_id) {
      try { await syncLeadershipDiscordRole(previousAssignment.member_id, shiftCode, position, 'DELETE'); }
      catch (roleError) { console.error('[LEADERSHIP] Discord role removal failed:', roleError.message); }
    }
    res.json({ success: true, message: 'ถอดตำแหน่งประจำผลัดแล้ว' });
  } catch (err) {
    res.status(500).json({ success: false, message: 'ถอดตำแหน่งไม่สำเร็จ', error: err.message });
  }
});

// -------------------------------------------------------------
// 3.1 API: เพิ่มสารวัตรใหม่เข้าระบบ (สิทธิ์: ผู้ดูแลระบบ, ครูที่ปรึกษา, ประธาน, รองประธาน)
// -------------------------------------------------------------
app.post('/api/members', async (req, res) => {
  try {
    let user = getUserFromReq(req);
    let isAllowed = user && (
      user.isAdmin || user.isTeacher || user.isPresident || user.isVicePresident ||
      user.role === 'ADMIN' || user.role === 'TEACHER' || user.role === 'PRESIDENT' || user.role === 'VICE_PRESIDENT'
    );

    // หากคุกกี้ยังไม่สะท้อนสิทธิ์ล่าสุด ให้ซิงค์ตรงจาก Supabase
    if (!isAllowed && user && user.id) {
      try {
        const { data: dbUser } = await supabase.from('members').select('role').eq('discord_id', user.id).maybeSingle();
        if (dbUser && ['ADMIN', 'TEACHER', 'PRESIDENT', 'VICE_PRESIDENT'].includes(dbUser.role)) {
          user.role = dbUser.role;
          if (dbUser.role === 'ADMIN') user.isAdmin = true;
          if (dbUser.role === 'TEACHER') user.isTeacher = true;
          if (dbUser.role === 'PRESIDENT') user.isPresident = true;
          if (dbUser.role === 'VICE_PRESIDENT') user.isVicePresident = true;
          isAllowed = true;
        }
      } catch (err) {}
    }

    if (!isAllowed) {
      return res.status(403).json({ error: 'ปฏิเสธการเข้าถึง: สิทธิ์การเพิ่มสมาชิกสงวนเฉพาะผู้ดูแลระบบ ครูที่ปรึกษา ประธาน หรือรองประธานเท่านั้น' });
    }

    const {
      first_name,
      last_name,
      nickname,
      grade_class,
      student_no,
      phone_number,
      duty_day,
      duty_id,
      role,
      shift_role
    } = req.body;

    if (!first_name || !last_name) {
      return res.status(400).json({ error: 'กรุณากรอกชื่อจริง และนามสกุลให้ครบถ้วน' });
    }

    const cleanFirstName = String(first_name).trim();
    const cleanLastName = String(last_name).trim();
    const cleanNickname = (nickname && String(nickname).trim() && String(nickname).trim() !== '-') 
      ? String(nickname).trim() 
      : '-';
    const cleanClass = (grade_class && String(grade_class).trim()) 
      ? String(grade_class).replace(/^ม\./, '').trim() 
      : '-';
    const cleanNo = (student_no !== undefined && student_no !== null && String(student_no).trim() !== '') 
      ? (parseInt(student_no, 10) || 0) 
      : 0;
    const cleanPhone = (phone_number && String(phone_number).trim() !== '') 
      ? String(phone_number).trim() 
      : '-';

    // ตรวจสอบชื่อ-นามสกุลซ้ำ
    const { data: existing } = await supabase
      .from('members')
      .select('id, first_name, last_name')
      .eq('first_name', cleanFirstName)
      .eq('last_name', cleanLastName)
      .maybeSingle();

    if (existing) {
      return res.status(409).json({ error: `มีรายชื่อ ${cleanFirstName} ${cleanLastName} อยู่ในระบบแล้ว` });
    }

    const cleanRole = String(role || 'MEMBER').trim() || 'MEMBER';
    const isTeacher = cleanRole === 'TEACHER';
    const cleanDutyDay = isTeacher ? 'ALL' : (duty_day ? canonicalDutyDay(duty_day) : null);
    let cleanDutyId = (!isTeacher && duty_id && String(duty_id).trim())
      ? canonicalDutyId(duty_id)
      : null;

    if (!isTeacher && !cleanDutyId && cleanDutyDay) {
      cleanDutyId = await getNextAvailableDutyId(cleanDutyDay);
    }

    const nowTs = new Date();
    const newMemberPayload = {
      first_name: cleanFirstName,
      last_name: cleanLastName,
      nickname: cleanNickname,
      grade_class: cleanClass,
      student_no: cleanNo,
      phone_number: cleanPhone,
      duty_day: cleanDutyDay,
      duty_id: cleanDutyId,
      role: cleanRole,
      shift_role: shift_role || (isTeacher ? 'TEACHER' : 'MEMBER'),
      status: 'ACTIVE',
      discord_id: null,
      approved_by: user?.id || null,
      approved_at: nowTs,
      created_at: nowTs,
      updated_at: nowTs
    };

    const { data: inserted, error: insertErr } = await supabase
      .from('members')
      .insert([newMemberPayload])
      .select('*')
      .single();

    if (insertErr) {
      console.error('[API] Error inserting new member:', insertErr);
      return res.status(500).json({ error: 'ไม่สามารถบันทึกข้อมูลสมาชิกใหม่ได้: ' + insertErr.message });
    }

    broadcastWebEvent('members', { action: 'create', member: inserted });
    console.log(`[API] ✅ เพิ่มสมาชิกใหม่ (ACTIVE ทันที): ${inserted.first_name} ${inserted.last_name} (${inserted.nickname}) [${inserted.duty_id || '-'}]`);
    return res.status(201).json({ success: true, member: inserted });
  } catch (err) {
    console.error('[API] /api/members POST crash:', err);
    return res.status(500).json({ error: err.message });
  }
});

// -------------------------------------------------------------
// 3.2 API: อัปเดตข้อมูลสารวัตร (สิทธิ์เฉพาะประธาน/ผู้บริหาร/Commander)
// -------------------------------------------------------------
function getDutyIdPrefixForDay(dutyDay) {
  const code = canonicalDutyDay(dutyDay);
  if (code === 'S') return 'S';
  if (code === 'ThS') return 'ThS';
  if (code === 'Th') return 'Th';
  if (['MS', 'TS', 'WS', 'FS'].includes(code)) return code;
  return code;
}

async function getNextAvailableDutyId(dutyDay, excludedMemberId) {
  const prefix = getDutyIdPrefixForDay(dutyDay);
  if (!prefix) throw new Error('กรุณาเลือกผลัดเวรก่อนกำหนดรหัสเวร');

  let query = supabase.from('members').select('duty_id').not('duty_id', 'is', null);
  if (excludedMemberId) query = query.neq('id', excludedMemberId);
  const { data: rows, error } = await query;
  if (error) throw error;

  const usedIds = new Set((rows || []).map(row => canonicalDutyId(row.duty_id)));
  for (let sequence = 1; sequence <= usedIds.size + 1; sequence++) {
    const candidate = `${prefix}${sequence}`;
    if (!usedIds.has(candidate)) return candidate;
  }
  throw new Error(`ไม่พบรหัสเวรว่างสำหรับผลัด ${dutyDay}`);
}

app.patch('/api/members/:id', async (req, res) => {
  const requestedDutyId = req.body?.duty_id === undefined
    ? undefined
    : String(req.body.duty_id || '').trim();
  try {
    let user = getUserFromReq(req);
    // ตรวจสอบสิทธิ์ว่าเป็นผู้ดูแลระบบ (Admin) หรือครูที่ปรึกษาหรือประธาน/รองประธาน/ผู้บริหาร
    let isAllowed = user && (
      user.isAdmin || user.isCommander || user.isLeader || user.isTeacher || user.isPresident || user.isVicePresident || user.canManageMembers ||
      user.role === 'ADMIN' || user.role === 'COMMANDER' || user.role === 'PRESIDENT' || user.role === 'VICE_PRESIDENT' || user.role === 'TEACHER'
    );

    // หากคุกกี้ยังเป็นค่าเดิม ให้ซิงค์สิทธิ์สดตรงจาก Supabase ทันที
    if (!isAllowed && user && user.id) {
      try {
        const { data: dbUser } = await supabase.from('members').select('role').eq('discord_id', user.id).maybeSingle();
        if (dbUser && (dbUser.role === 'ADMIN' || dbUser.role === 'PRESIDENT' || dbUser.role === 'VICE_PRESIDENT' || dbUser.role === 'TEACHER')) {
          user.role = dbUser.role;
          user.isAdmin = dbUser.role === 'ADMIN';
          user.isTeacher = dbUser.role === 'TEACHER';
          user.isPresident = dbUser.role === 'PRESIDENT';
          user.isVicePresident = dbUser.role === 'VICE_PRESIDENT';
          user.isCommander = dbUser.role === 'ADMIN' || dbUser.role === 'PRESIDENT';
          user.isLeader = true;
          isAllowed = true;
        } else {
          // สารวัตรทั่วไปสามารถแก้ไขข้อมูลส่วนตัวของตนเองได้
          const { data: targetMember } = await supabase.from('members').select('id, discord_id').eq('id', req.params.id).maybeSingle();
          if (targetMember && targetMember.discord_id === user.id) {
            isAllowed = true;
          }
        }
      } catch (err) {}
    }

    if (!isAllowed) {
      return res.status(403).json({ error: 'ปฏิเสธการเข้าถึง: สิทธิ์แก้ไขข้อมูลสงวนเฉพาะผู้ดูแลระบบหรือประธานสารวัตรเท่านั้น' });
    }

    const { id } = req.params;
    const { first_name, last_name, nickname, english_nickname, grade_class, student_no, phone_number, duty_day, duty_id, role, shift_role, rank, profile_image_url, status, discord_id } = req.body;

    const updateData = {};
    let dutyIdChanged = false;
    let originalDutyId = requestedDutyId;
    if (first_name !== undefined) updateData.first_name = first_name;
    if (last_name !== undefined) updateData.last_name = last_name;
    if (nickname !== undefined) updateData.nickname = nickname;
    if (english_nickname !== undefined) {
      const cleanEn = String(english_nickname || '').trim().replace(/[^A-Za-z0-9 ._-]/g, '').slice(0, 50);
      updateData.english_nickname = cleanEn || null;
    }
    if (grade_class !== undefined) updateData.grade_class = grade_class;
    if (student_no !== undefined) updateData.student_no = student_no;
    if (phone_number !== undefined) updateData.phone_number = phone_number;
    if (duty_day !== undefined) updateData.duty_day = duty_day ? canonicalDutyDay(duty_day) : null;
    if (duty_id !== undefined) {
      const cleanDutyId = canonicalDutyId(duty_id);
      updateData.duty_id = cleanDutyId || null;
      if (cleanDutyId) {
        const { data: duplicateDutyId, error: duplicateLookupError } = await supabase
          .from('members')
          .select('id, duty_id, nickname, first_name, last_name')
          .eq('duty_id', cleanDutyId)
          .neq('id', id)
          .maybeSingle();
        if (duplicateLookupError) throw duplicateLookupError;
        if (duplicateDutyId) {
          const targetDutyDay = duty_day !== undefined
            ? duty_day
            : (await supabase.from('members').select('duty_day').eq('id', id).maybeSingle()).data?.duty_day;
          updateData.duty_id = await getNextAvailableDutyId(targetDutyDay, id);
          dutyIdChanged = true;
        }
      }
    }
    if (role !== undefined) updateData.role = role;
    if (shift_role !== undefined) updateData.shift_role = shift_role;
    if (rank !== undefined) updateData.rank = rank;
    if (status !== undefined) updateData.status = status;
    if (discord_id !== undefined) updateData.discord_id = discord_id ? String(discord_id).trim() : null;
    if (profile_image_url !== undefined) updateData.profile_image_url = profile_image_url;
    updateData.updated_at = new Date().toISOString();

    let { data, error } = await supabase
      .from('members').update(updateData).eq('id', id).select().maybeSingle();
    for (let retry = 0; error?.code === '23505' && String(error.message || '').includes('members_duty_id_key') && retry < 3; retry++) {
      if (duty_day === undefined && !updateData.duty_day) {
        const { data: currentMember, error: currentMemberError } = await supabase
          .from('members').select('duty_day').eq('id', id).maybeSingle();
        if (currentMemberError) throw currentMemberError;
        updateData.duty_day = currentMember?.duty_day;
      }
      if (!originalDutyId) originalDutyId = updateData.duty_id;
      updateData.duty_id = await getNextAvailableDutyId(updateData.duty_day, id);
      dutyIdChanged = true;
      ({ data, error } = await supabase
        .from('members').update(updateData).eq('id', id).select().maybeSingle());
    }

    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'ไม่พบข้อมูลสารวัตรท่านนี้' });

    // 🤖 ซิงค์การเปลี่ยนรหัสเวรและบทบาทเวรพิเศษเข้าสู่ Discord ทันที
    if (data && data.discord_id && DISCORD_BOT_TOKEN && DISCORD_GUILD_ID) {
      try {
        // The persisted shift day is authoritative: TS1 can be a stale ID on
        // a regular Thursday (Th), so duty_id must not keep the special role.
        const dutyDay = String(data.duty_day || '').trim();
        const isSpecialDuty = dutyDay === 'S' || /S$/.test(dutyDay);
        const roleSpecial = process.env.ROLE_SPECIAL || '1567570841548627971';

        // 1. อัปเดต Discord Nickname ตามรหัสเวรใหม่
        const newNick = data.role === 'TEACHER'
          ? `[ครูที่ปรึกษา] ${data.nickname || ''} (${data.first_name || ''})`.substring(0, 32)
          : `[${data.duty_id || 'สารวัตร'}] ${data.nickname || ''} (${data.first_name || ''})`.substring(0, 32);

        await fetch(`https://discord.com/api/v10/guilds/${DISCORD_GUILD_ID}/members/${data.discord_id}`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ nick: newNick })
        }).catch(() => {});

        // 2. ซิงค์ยศเวรพิเศษ (ROLE_SPECIAL)
        if (roleSpecial) {
          if (isSpecialDuty) {
            await fetch(`https://discord.com/api/v10/guilds/${DISCORD_GUILD_ID}/members/${data.discord_id}/roles/${roleSpecial}`, {
              method: 'PUT',
              headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}` },
              signal: AbortSignal.timeout(3000)
            }).catch(() => {});
          } else {
            await fetch(`https://discord.com/api/v10/guilds/${DISCORD_GUILD_ID}/members/${data.discord_id}/roles/${roleSpecial}`, {
              method: 'DELETE',
              headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}` },
              signal: AbortSignal.timeout(3000)
            }).catch(() => {});
          }
        }

        // 3. ซิงค์ยศวันประจำผลัดเวร (ROLE_MON..FRI)
        const baseDay = canonicalDutyDay(dutyDay);
        const targetDayRole = WEB_DAY_ROLE_IDS[baseDay];
        if (targetDayRole) {
          await fetch(`https://discord.com/api/v10/guilds/${DISCORD_GUILD_ID}/members/${data.discord_id}/roles/${targetDayRole}`, {
            method: 'PUT',
            headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}` },
            signal: AbortSignal.timeout(3000)
          }).catch(() => {});

          for (const [dCode, rId] of Object.entries(WEB_DAY_ROLE_IDS)) {
            if (dCode !== baseDay && dCode !== 'S' && rId) {
              await fetch(`https://discord.com/api/v10/guilds/${DISCORD_GUILD_ID}/members/${data.discord_id}/roles/${rId}`, {
                method: 'DELETE',
                headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}` },
                signal: AbortSignal.timeout(3000)
              }).catch(() => {});
            }
          }
        }
      } catch (dErr) {
        console.warn('[SARAWAT-WEB] Discord sync warning:', dErr.message);
      }
    }

    console.log(`[SARAWAT-WEB] ✏️ ข้อมูลสารวัตร ${data.nickname || data.duty_id} ถูกอัปเดตโดย ${user.username || user.nickname}`);
    res.json({
      success: true,
      message: dutyIdChanged
        ? `รหัสเวรซ้ำ ระบบเปลี่ยนเป็น ${data.duty_id} ให้แล้ว`
        : 'อัปเดตข้อมูลสารวัตรสำเร็จ',
      data,
      duty_id_changed: dutyIdChanged,
      previous_duty_id: dutyIdChanged ? originalDutyId : undefined
    });
  } catch (err) {
    if (err.code === '23505' && String(err.message || '').includes('members_duty_id_key')) {
      return res.status(409).json({
        success: false,
        code: 'DUTY_ID_TAKEN',
        error: `รหัสเวร ${requestedDutyId || ''} ถูกใช้แล้ว กรุณาเลือกรหัสที่ยังว่างแล้วบันทึกอีกครั้ง`
      });
    }
    res.status(500).json({ error: err.message });
  }
});

// -------------------------------------------------------------
// 3.3 API: ลบสารวัตรออกจากระบบ (สิทธิ์: ผู้ดูแลระบบ, ครูที่ปรึกษา, ประธาน, รองประธาน)
// -------------------------------------------------------------
app.delete('/api/members/:id', async (req, res) => {
  try {
    let user = getUserFromReq(req);
    let isAllowed = user && (
      user.isAdmin || user.isTeacher || user.isPresident || user.isVicePresident || user.canManageMembers ||
      user.role === 'ADMIN' || user.role === 'TEACHER' || user.role === 'PRESIDENT' || user.role === 'VICE_PRESIDENT'
    );

    if (!isAllowed && user && user.id) {
      try {
        const { data: dbUser } = await supabase.from('members').select('role').eq('discord_id', user.id).maybeSingle();
        if (dbUser && ['ADMIN', 'TEACHER', 'PRESIDENT', 'VICE_PRESIDENT'].includes(dbUser.role)) {
          isAllowed = true;
        }
      } catch (err) {}
    }

    if (!isAllowed && user && user.id) {
      try {
        const { data: dbUser } = await supabase.from('members').select('role').eq('discord_id', user.id).maybeSingle();
        if (dbUser && ['ADMIN', 'TEACHER', 'PRESIDENT', 'VICE_PRESIDENT'].includes(dbUser.role)) {
          isAllowed = true;
        }
      } catch (err) {}
    }

    if (!isAllowed) {
      return res.status(403).json({ error: 'ปฏิเสธการเข้าถึง: สิทธิ์การลบสมาชิกสงวนเฉพาะผู้ดูแลระบบ ครูที่ปรึกษา ประธาน หรือรองประธานเท่านั้น' });
    }

    const { id } = req.params;
    if (!id) return res.status(400).json({ error: 'ไม่ระบุรหัสสมาชิก' });

    const { data: targetMember, error: findErr } = await supabase
      .from('members')
      .select('id, first_name, last_name, nickname, discord_id, duty_id')
      .eq('id', id)
      .maybeSingle();

    if (findErr || !targetMember) {
      return res.status(404).json({ error: 'ไม่พบข้อมูลสมาชิกที่ต้องการลบ' });
    }

    // ลบข้อมูลที่เกี่ยวข้องใน shift_leadership, leave_requests, crop_tokens และปลด FK ใน cases, duty_logs หากมี
    try {
      await supabase.from('shift_leadership').delete().eq('member_id', id);
      await supabase.from('leave_requests').delete().eq('member_id', id);
      await supabase.from('crop_tokens').delete().eq('member_id', id);
      
      const { error: caseNullErr } = await supabase.from('cases').update({ assigned_officer_id: null }).eq('assigned_officer_id', id);
      if (caseNullErr) {
        console.warn('[API] Warning unlinking cases by setting null:', caseNullErr.message);
        const { data: fallbackOfficer } = await supabase.from('members').select('id').neq('id', id).eq('status', 'ACTIVE').limit(1).maybeSingle();
        if (fallbackOfficer?.id) {
          await supabase.from('cases').update({ assigned_officer_id: fallbackOfficer.id }).eq('assigned_officer_id', id);
        } else {
          await supabase.from('cases').delete().eq('assigned_officer_id', id);
        }
      }
      await supabase.from('duty_logs').update({ reported_by_id: null }).eq('reported_by_id', id);
      if (targetMember.duty_id) {
        await supabase.from('attendance_records').delete().eq('duty_id', targetMember.duty_id);
      }
    } catch (e) {
      console.warn('[API] Warning deleting member relations:', e.message);
    }

    // ลบเรคคอร์ดจาก members
    const { error: delErr } = await supabase
      .from('members')
      .delete()
      .eq('id', id);

    if (delErr) {
      console.error('[API] Error deleting member:', delErr);
      return res.status(500).json({ error: 'ไม่สามารถลบข้อมูลสมาชิกได้: ' + delErr.message });
    }

    // 🤖 เพิกถอนสิทธิ์สารวัตรและรีเซ็ตชื่อใน Discord ทันทีแบบ Non-blocking
    if (targetMember.discord_id) {
      revokeAllDiscordRolesForMember(targetMember.discord_id).catch(err => {
        console.warn('[API] Warning revoking member Discord roles:', err.message);
      });
    }

    sendDiscordActionLog({
      title: '🗑️ [ลบข้อมูลสารวัตรผ่านระบบเว็บ]',
      description: `มีการสั่งลบข้อมูลสารวัตร **[${targetMember.duty_id || 'ไม่มีรหัส'}] ${targetMember.first_name} ${targetMember.last_name} (${targetMember.nickname || '-'})** ออกจากระบบ และเพิกถอนสิทธิ์ Discord เรียบร้อยแล้ว`,
      color: 0xE74C3C,
      actor: user?.username ? `${user.username} (${user.role || 'Admin'})` : '🌐 ผู้ดูแลระบบผ่าน Dashboard'
    }).catch(() => {});

    console.log(`[API] 🗑️ ลบข้อมูลสมาชิกสำเร็จ: ${targetMember.first_name} ${targetMember.last_name} (${targetMember.nickname}) [ID: ${id}]`);
    return res.json({ success: true, message: `ลบข้อมูล ${targetMember.first_name} ${targetMember.last_name} (${targetMember.nickname || '-'}) เรียบร้อยแล้ว` });
  } catch (err) {
    console.error('[API] /api/members/:id DELETE crash:', err);
    return res.status(500).json({ error: err.message });
  }
});

// 🧹 ล้างข้อมูลทดสอบทั้งหมดที่ยังไม่ได้ผูก Discord (Unlinked Pre-registered Records)
app.post('/api/members/cleanup-unlinked', async (req, res) => {
  try {
    let user = getUserFromReq(req);
    let isAllowed = user && (
      user.isAdmin || user.isTeacher || user.isPresident || user.isVicePresident || user.canManageMembers ||
      user.role === 'ADMIN' || user.role === 'TEACHER' || user.role === 'PRESIDENT' || user.role === 'VICE_PRESIDENT'
    );

    if (!isAllowed && user && user.id) {
      try {
        const { data: dbUser } = await supabase.from('members').select('role').eq('discord_id', user.id).maybeSingle();
        if (dbUser && ['ADMIN', 'TEACHER', 'PRESIDENT', 'VICE_PRESIDENT'].includes(dbUser.role)) {
          isAllowed = true;
        }
      } catch (err) {}
    }

    if (!isAllowed) {
      return res.status(403).json({ error: 'ปฏิเสธการเข้าถึง: สิทธิ์การล้างข้อมูลสงวนเฉพาะผู้ดูแลระบบหรือประธานสารวัตรเท่านั้น' });
    }

    // ค้นหาเฉพาะรายชื่อค้างอนุมัติที่ยังไม่ได้ผูก Discord (ไม่ลบสมาชิก ACTIVE ที่ใช้งานแบบไม่ใช้ Discord)
    const { data: unlinked, error: findErr } = await supabase
      .from('members')
      .select('id, first_name, last_name, nickname')
      .is('discord_id', null)
      .neq('status', 'ACTIVE');

    if (findErr) throw findErr;
    if (!unlinked || unlinked.length === 0) {
      return res.json({ success: true, count: 0, message: 'ไม่พบรายชื่อที่ยังไม่ผูก Discord ในระบบ' });
    }

    const ids = unlinked.map(m => m.id);

    // ล้างข้อมูลอ้างอิงที่เกี่ยวข้อง
    try {
      await supabase.from('shift_leadership').delete().in('member_id', ids);
      await supabase.from('leave_requests').delete().in('member_id', ids);
      await supabase.from('crop_tokens').delete().in('member_id', ids);
      const { error: caseNullErr } = await supabase.from('cases').update({ assigned_officer_id: null }).in('assigned_officer_id', ids);
      if (caseNullErr) {
        const { data: fallbackOfficer } = await supabase.from('members').select('id').not('id', 'in', `(${ids.join(',')})`).eq('status', 'ACTIVE').limit(1).maybeSingle();
        if (fallbackOfficer?.id) {
          await supabase.from('cases').update({ assigned_officer_id: fallbackOfficer.id }).in('assigned_officer_id', ids);
        } else {
          await supabase.from('cases').delete().in('assigned_officer_id', ids);
        }
      }
      await supabase.from('duty_logs').update({ reported_by_id: null }).in('reported_by_id', ids);
    } catch (e) {
      console.warn('[API] Warning cleaning unlinked relations:', e.message);
    }

    // ลบสมาชิก
    const { error: delErr } = await supabase
      .from('members')
      .delete()
      .in('id', ids);

    if (delErr) throw delErr;

    console.log(`[API] 🧹 ล้างรายชื่อที่ยังไม่ผูก Discord สำเร็จ: ${ids.length} รายการ`);
    return res.json({ 
      success: true, 
      count: ids.length, 
      message: `ล้างรายชื่อทดสอบที่ยังไม่ผูก Discord เรียบร้อยแล้วจำนวน ${ids.length} รายการ` 
    });
  } catch (err) {
    console.error('[API] /api/members/cleanup-unlinked crash:', err);
    return res.status(500).json({ error: err.message });
  }
});

// 🗑️ ลบข้อมูลสมาชิกที่เลือกแบบหลายรายการ (Batch Delete Members with Discord Sync)
app.post('/api/members/batch-delete', async (req, res) => {
  try {
    let user = getUserFromReq(req);
    let isAllowed = user && (
      user.isAdmin || user.isTeacher || user.isPresident || user.isVicePresident || user.canManageMembers ||
      user.role === 'ADMIN' || user.role === 'TEACHER' || user.role === 'PRESIDENT' || user.role === 'VICE_PRESIDENT'
    );

    if (!isAllowed && user && user.id) {
      try {
        const { data: dbUser } = await supabase.from('members').select('role').eq('discord_id', user.id).maybeSingle();
        if (dbUser && ['ADMIN', 'TEACHER', 'PRESIDENT', 'VICE_PRESIDENT'].includes(dbUser.role)) {
          isAllowed = true;
        }
      } catch (err) {}
    }

    if (!isAllowed) {
      return res.status(403).json({ error: 'ปฏิเสธการเข้าถึง: สิทธิ์การลบข้อมูลสงวนเฉพาะผู้ดูแลระบบหรือประธานสารวัตรเท่านั้น' });
    }

    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ error: 'กรุณาระบุรายการสมาชิกที่ต้องการลบ' });
    }

    // 1. ดึงข้อมูลสมาชิกทั้งหมดที่กำลังจะลบ เพื่อใช้เพิกถอนสิทธิ์ Discord และส่ง Log
    const { data: targetMembers, error: fetchErr } = await supabase
      .from('members')
      .select('id, discord_id, first_name, last_name, nickname, duty_id, duty_day, status')
      .in('id', ids);

    if (fetchErr) throw fetchErr;
    if (!targetMembers || targetMembers.length === 0) {
      return res.json({ success: true, count: 0, message: 'ไม่พบรายการสมาชิกที่ระบุในระบบ' });
    }

    // 2. เพิกถอนสิทธิ์ใน Discord สำหรับสมาชิกที่มี discord_id
    const revokePromises = [];
    for (const m of targetMembers) {
      if (m.discord_id) {
        revokePromises.push(revokeAllDiscordRolesForMember(m.discord_id));
      }
    }
    if (revokePromises.length > 0) {
      Promise.allSettled(revokePromises).catch(err => {
        console.warn('[API] Warning batch-revoking Discord roles:', err);
      });
    }

    // 3. ล้างข้อมูลอ้างอิง Foreign Key
    try {
      await supabase.from('shift_leadership').delete().in('member_id', ids);
      await supabase.from('leave_requests').delete().in('member_id', ids);
      await supabase.from('crop_tokens').delete().in('member_id', ids);
      const { error: caseNullErr } = await supabase.from('cases').update({ assigned_officer_id: null }).in('assigned_officer_id', ids);
      if (caseNullErr) {
        const { data: fallbackOfficer } = await supabase.from('members').select('id').not('id', 'in', `(${ids.join(',')})`).eq('status', 'ACTIVE').limit(1).maybeSingle();
        if (fallbackOfficer?.id) {
          await supabase.from('cases').update({ assigned_officer_id: fallbackOfficer.id }).in('assigned_officer_id', ids);
        } else {
          await supabase.from('cases').delete().in('assigned_officer_id', ids);
        }
      }
      await supabase.from('duty_logs').update({ reported_by_id: null }).in('reported_by_id', ids);
    } catch (e) {
      console.warn('[API] Warning batch-cleaning member relations:', e.message);
    }

    // 4. ลบข้อมูลออกจากตาราง members
    const { error: delErr } = await supabase
      .from('members')
      .delete()
      .in('id', ids);

    if (delErr) throw delErr;

    // 5. ส่งบันทึกการทำงานเข้าห้อง Log ใน Discord
    const memberSummary = targetMembers.slice(0, 15).map(m => `• [${m.duty_id || 'ไม่มีรหัส'}] ${m.first_name} ${m.last_name} (${m.nickname || '-'})${m.discord_id ? ' 🔗<@' + m.discord_id + '>' : ''}`).join('\n');
    const extraText = targetMembers.length > 15 ? `\n...และอีก ${targetMembers.length - 15} รายการ` : '';

    sendDiscordActionLog({
      title: '🗑️ [ลบข้อมูลสารวัตรผ่านระบบเว็บ]',
      description: `มีการสั่งลบข้อมูลสารวัตรนักเรียนออกจากระบบจำนวน **${targetMembers.length} นาย** พร้อมทั้งเพิกถอนสิทธิ์ Discord ที่ผูกไว้เรียบร้อยแล้ว`,
      fields: [
        { name: '📋 รายชื่อที่ถูกลบ', value: `${memberSummary}${extraText}` }
      ],
      color: 0xE74C3C,
      actor: user?.username ? `${user.username} (${user.role || 'Admin'})` : '🌐 ผู้ดูแลระบบผ่าน Dashboard'
    }).catch(err => console.warn('[API] Error logging batch delete to Discord:', err));

    console.log(`[API] 🗑️ ลบข้อมูลสารวัตรแบบเลือกหลายรายการสำเร็จ: ${targetMembers.length} นาย`);
    return res.json({
      success: true,
      count: targetMembers.length,
      message: `ลบข้อมูลสารวัตรนักเรียนสำเร็จจำนวน ${targetMembers.length} รายการ และเพิกถอนสิทธิ์ Discord เรียบร้อยแล้ว`
    });
  } catch (err) {
    console.error('[API] /api/members/batch-delete crash:', err);
    return res.status(500).json({ error: err.message });
  }
});

// อัปโหลดและบันทึกรูปโปรไฟล์ 1 นิ้ว (3:4 / PNG Cutout) เข้า Supabase Storage และสำรอง Google Drive
app.post('/api/members/:id/photo', async (req, res) => {
  try {
    const user = getUserFromReq(req);
    if (!user) return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' });

    const { id } = req.params;
    const { imageBase64, bgRemoved, originalImageBase64 } = req.body;

    let parsedImage;
    let parsedOriginal = null;
    try {
      parsedImage = parsePhotoBase64(imageBase64);
      if (typeof originalImageBase64 === 'string' && originalImageBase64.trim()) {
        parsedOriginal = parsePhotoBase64(originalImageBase64);
      }
    } catch (parseErr) {
      return res.status(parseErr.statusCode || 400).json({ error: parseErr.message });
    }

    // ดึงข้อมูลสมาชิกเป้าหมาย
    const { data: targetMember, error: fetchErr } = await supabase
      .from('members')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !targetMember) {
      return res.status(404).json({ error: 'ไม่พบข้อมูลสารวัตรท่านนี้' });
    }

    // ตรวจสอบสิทธิ์ (แอดมิน/ครู/ประธาน หรือเจ้าของข้อมูลตัวเอง)
    const isSelf = Boolean(
      (user.memberId && user.memberId === targetMember.id) ||
      (user.id && targetMember.discord_id && user.id === targetMember.discord_id)
    );
    const isPrivileged = Boolean(
      user.isAdmin || user.role === 'ADMIN' ||
      user.isTeacher || user.role === 'TEACHER' ||
      user.isCommander || user.isLeader ||
      user.role === 'COMMANDER' || user.role === 'PRESIDENT'
    );

    if (!isSelf && !isPrivileged) {
      return res.status(403).json({ error: 'ปฏิเสธการเข้าถึง: คุณสามารถอัปโหลดได้เฉพาะรูปโปรไฟล์ของตนเองเท่านั้น' });
    }

    const safeDutyId = (targetMember.duty_id || targetMember.nickname || 'SW').replace(/[^a-zA-Z0-9_-]/g, '_');
    const timestamp = Date.now();
    const memberName = `${targetMember.first_name || ''} ${targetMember.last_name || ''}`.trim() || targetMember.nickname || 'สารวัตรนักเรียน';
    const filename = `profile_cropped_${safeDutyId}_${timestamp}.${parsedImage.ext}`;

    const { finalUrl: finalImageUrl, gdriveId, gdriveUrl } = await persistMemberPhotoFile({
      buf: parsedImage.buffer,
      filename,
      mimeType: parsedImage.mimeType,
      memberName,
      dutyId: targetMember.duty_id || '-'
    });

    let originalImageUrl = null;
    if (parsedOriginal) {
      const origFilename = `profile_orig_${safeDutyId}_${timestamp}.${parsedOriginal.ext}`;
      const origRes = await persistMemberPhotoFile({
        buf: parsedOriginal.buffer,
        filename: origFilename,
        mimeType: parsedOriginal.mimeType,
        memberName,
        dutyId: targetMember.duty_id || '-',
        uploadToDrive: false
      });
      originalImageUrl = origRes.finalUrl;
    }

    // 4. บันทึก URL รูปลงตาราง members
    const isBgRemoved = typeof bgRemoved === 'boolean' ? bgRemoved : parsedImage.isPng;
    const updatePayload = {
      profile_image_url: finalImageUrl,
      photo_cropped_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      photo_bg_removed: isBgRemoved
    };
    if (gdriveId) updatePayload.gdrive_file_id = gdriveId;
    if (gdriveUrl) updatePayload.gdrive_file_url = gdriveUrl;
    if (originalImageUrl) updatePayload.profile_original_url = originalImageUrl;

    const { data: updatedMember, error: updateErr } = await updateMemberPhotoWithFallback({
      memberId: targetMember.id,
      updatePayload,
      selectAfter: true
    });

    if (updateErr) throw updateErr;

    console.log(`[SARAWAT-WEB] 📸 อัปโหลดและครอปรูปโปรไฟล์ของ ${targetMember.nickname || targetMember.duty_id} สำเร็จ (${parsedImage.mimeType})`);
    res.json({
      success: true,
      message: 'อัปโหลดและตัดรูปโปรไฟล์สำเร็จ',
      imageUrl: finalImageUrl,
      gdriveUrl,
      mimeType: parsedImage.mimeType,
      bgRemoved: isBgRemoved,
      originalImageUrl,
      member: updatedMember
    });
  } catch (err) {
    console.error('[SARAWAT-WEB] Photo upload error:', err);
    res.status(500).json({ error: err.message });
  }
});

// -------------------------------------------------------------
// 📂 แฟ้มประวัติปฏิบัติหน้าที่รายบุคคล (Officer Service Dossier)
// -------------------------------------------------------------
app.get('/api/members/:id/dossier', requireAuth, async (req, res) => {
  try {
    const rawParam = String(req.params.id || '').trim();
    if (!rawParam) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุรหัสสมาชิก' });
    }

    let member = null;
    try {
      const { data: byId } = await supabase
        .from('members')
        .select('*')
        .eq('id', rawParam)
        .maybeSingle();
      if (byId) member = byId;
    } catch (e) {}

    if (!member) {
      try {
        const dutyLookup = canonicalDutyId(rawParam);
        const { data: byDuty } = await supabase
          .from('members')
          .select('*')
          .eq('duty_id', dutyLookup)
          .maybeSingle();
        if (byDuty) member = byDuty;
      } catch (e) {}
    }

    if (!member) {
      return res.status(404).json({ success: false, error: 'ไม่พบข้อมูลกำลังพล' });
    }

    const u = getUserFromReq(req);
    const isSelf = Boolean(u && (
      (u.memberId && String(u.memberId) === String(member.id)) ||
      (u.id && member.discord_id && String(u.id) === String(member.discord_id)) ||
      (u.dutyId && member.duty_id && String(u.dutyId) === String(member.duty_id))
    ));
    const canSeePrivate = isSelf || Boolean(u && (
      u.isAdmin || u.role === 'ADMIN' ||
      u.isTeacher || u.role === 'TEACHER' ||
      u.isCommander || u.isLeader || u.isPresident || u.isVicePresident
    ));

    const rawPhone = String(member.phone_number || '').trim();
    const maskedPhone = (!canSeePrivate && rawPhone)
      ? `${rawPhone.slice(0, 3)}-xxx-xxxx`
      : rawPhone;

    const normDutyId = member.duty_id ? canonicalDutyId(member.duty_id) : '';
    const normDutyDay = canonicalDutyDay(member.duty_day);
    const safeMember = {
      ...member,
      phone_number: maskedPhone,
      duty_day: normDutyDay,
      duty_id: normDutyId
    };

    const firstName = String(member.first_name || '').trim();
    const lastName = String(member.last_name || '').trim();
    const fullName = `${firstName} ${lastName}`.trim();
    const matchesOfficerText = (val) => {
      const s = String(val || '').toLowerCase();
      if (!s) return false;
      if (normDutyId && s.includes(normDutyId.toLowerCase())) return true;
      if (fullName && s.includes(fullName.toLowerCase())) return true;
      if (firstName.length >= 2 && s.includes(firstName.toLowerCase())) return true;
      return false;
    };

    const matchesAttendance = (r) =>
      String(r.member_id || '') === String(member.id) ||
      Boolean(normDutyId && r.duty_id && canonicalDutyId(r.duty_id) === normDutyId);

    const [attRows, leaveRows, caseRows, lostRows, dispatchRows] = await Promise.all([
      (async () => {
        let rows = [];
        try {
          const { data, error } = await supabase
            .from('attendance_records')
            .select('*')
            .order('duty_date', { ascending: false });
          if (!error && Array.isArray(data)) {
            rows = data.filter(matchesAttendance);
          }
        } catch (e) {}
        if (rows.length === 0) {
          try {
            const localDb = getAttendanceData();
            rows = (localDb?.records || []).filter(matchesAttendance);
          } catch (e) {}
        }
        return rows.sort((a, b) =>
          new Date(b.duty_date || b.created_at || 0).getTime() -
          new Date(a.duty_date || a.created_at || 0).getTime()
        );
      })(),
      (async () => {
        try {
          const { data, error } = await supabase
            .from('leave_requests')
            .select('*')
            .eq('member_id', member.id)
            .order('created_at', { ascending: false });
          if (!error && Array.isArray(data)) return data;
        } catch (e) {}
        return [];
      })(),
      (async () => {
        let all = [];
        try {
          const { data, error } = await supabase
            .from('cases')
            .select('*')
            .order('incident_date_time', { ascending: false });
          if (!error && Array.isArray(data) && data.length > 0) all = data;
        } catch (e) {}
        if (all.length === 0) {
          try { all = getCasesCache() || []; } catch (e) {}
        }
        return all.filter((c) =>
          String(c.assigned_officer_id || '') === String(member.id) ||
          matchesOfficerText(c.officer_name) ||
          matchesOfficerText(c.assigned_officer_name)
        );
      })(),
      (async () => {
        let all = [];
        try {
          const { data, error } = await supabase
            .from('lost_items')
            .select('*')
            .order('created_at', { ascending: false });
          if (!error && Array.isArray(data) && data.length > 0) all = data;
        } catch (e) {}
        if (all.length === 0) {
          try {
            const lf = getLostFoundData();
            all = Array.isArray(lf?.items) ? lf.items : [];
          } catch (e) {}
        }
        return all.filter((it) =>
          (normDutyId && (canonicalDutyId(it.finder_duty_id) === normDutyId || canonicalDutyId(it.officer_duty_id) === normDutyId)) ||
          matchesOfficerText(it.recorded_by) ||
          matchesOfficerText(it.handed_over_by) ||
          matchesOfficerText(it.officer_name) ||
          matchesOfficerText(it.finder_name)
        );
      })(),
      (async () => {
        let all = [];
        try {
          const { data, error } = await supabase
            .from('dispatch_logs')
            .select('*')
            .order('created_at', { ascending: false });
          if (!error && Array.isArray(data) && data.length > 0) all = data;
        } catch (e) {}
        if (all.length === 0) {
          try { all = getDispatchLogsFromCache() || []; } catch (e) {}
        }
        return all.filter((d) =>
          (member.discord_id && String(d.sender_id || '') === String(member.discord_id)) ||
          matchesOfficerText(d.sender_name) ||
          (Array.isArray(d.acknowledged_by) && d.acknowledged_by.some((ack) =>
            String(ack) === String(member.id) ||
            (member.discord_id && String(ack) === String(member.discord_id)) ||
            (normDutyId && canonicalDutyId(ack) === normDutyId)
          ))
        );
      })()
    ]);

    const present = attRows.filter((r) => r.status === 'PRESENT').length;
    const late = attRows.filter((r) => r.status === 'LATE').length;
    const attLeave = attRows.filter((r) => r.status === 'LEAVE').length;
    const absent = attRows.filter((r) => r.status === 'ABSENT').length;
    const leave = attLeave || leaveRows.length;
    const totalAttendance = present + late + leave + absent;

    let onTimeRate = 100;
    if (present + late > 0) {
      onTimeRate = Math.round((present / (present + late)) * 100);
    } else if (totalAttendance > 0) {
      onTimeRate = Math.round((present / totalAttendance) * 100);
    }

    let streak = 0;
    for (const r of attRows) {
      if (r.status === 'PRESENT') streak++;
      else break;
    }

    const casesTotal = caseRows.length;
    const casesResolved = caseRows.filter((c) => c.status === 'RESOLVED').length;
    const lostHandled = lostRows.length;
    const dispatchCount = dispatchRows.length;

    const stats = {
      present,
      late,
      leave,
      absent,
      totalAttendance,
      onTimeRate,
      streak,
      casesTotal,
      casesResolved,
      lostHandled,
      dispatchCount
    };

    const medals = [];
    if (streak >= 5 || (present >= 5 && late === 0 && absent === 0)) {
      medals.push({
        id: 'iron-guard',
        icon: '🛡️',
        title: 'Iron Guard',
        subtitle: `เข้าเวรตรงเวลาต่อเนื่อง ${Math.max(streak, present)} ครั้ง`,
        tier: 'gold'
      });
    }
    if (casesResolved >= 3) {
      medals.push({
        id: 'case-closer',
        icon: '⚖️',
        title: 'Case Closer',
        subtitle: `ปิดคดีเหตุการณ์สำเร็จ ${casesResolved} คดี`,
        tier: 'emerald'
      });
    }
    if (lostHandled >= 3) {
      medals.push({
        id: 'eagle-eye',
        icon: '🦅',
        title: 'Eagle Eye',
        subtitle: `รับแจ้งและดูแลทรัพย์สิน ${lostHandled} รายการ`,
        tier: 'cyan'
      });
    }
    if (['PRESIDENT', 'VICE_PRESIDENT', 'ADMIN'].includes(member.role)) {
      medals.push({
        id: 'command-star',
        icon: '👑',
        title: 'Command Star',
        subtitle: 'คณะผู้บังคับบัญชาสารวัตรนักเรียน',
        tier: 'violet'
      });
    }
    if (member.role === 'TEACHER' || member.shift_role === 'TEACHER') {
      medals.push({
        id: 'advisor',
        icon: '🎓',
        title: 'Advisor',
        subtitle: 'ครูที่ปรึกษาฝ่ายสารวัตรนักเรียน',
        tier: 'indigo'
      });
    }
    if (present >= 1 || casesTotal >= 1 || lostHandled >= 1) {
      medals.push({
        id: 'active-duty',
        icon: '⭐',
        title: 'Active Duty',
        subtitle: 'กำลังพลปฏิบัติหน้าที่จริงในระบบ',
        tier: 'amber'
      });
    }

    const timeline = [];
    const attStatusMeta = {
      PRESENT: { icon: '✅', label: 'เข้าเวรตรงเวลา' },
      LATE: { icon: '⏰', label: 'เข้าเวรสาย' },
      LEAVE: { icon: '📝', label: 'ลากิจ / ลาป่วย' },
      ABSENT: { icon: '❌', label: 'ขาดเวรปฏิบัติหน้าที่' }
    };

    for (const r of attRows) {
      const meta = attStatusMeta[r.status] || { icon: '🛡️', label: r.status || 'บันทึกเวร' };
      timeline.push({
        type: 'attendance',
        icon: meta.icon,
        title: `${meta.label}${r.shift_code ? ` (เวร ${canonicalDutyDay(r.shift_code)})` : ''}`,
        subtitle: r.duty_date ? `วันที่ ${r.duty_date}` : (r.notes || 'บันทึกการเช็คชื่อ'),
        status: r.status || 'PRESENT',
        date: r.created_at || (r.duty_date ? `${r.duty_date}T07:30:00+07:00` : '')
      });
    }
    for (const l of leaveRows) {
      timeline.push({
        type: 'leave',
        icon: '📄',
        title: l.leave_type ? `คำร้องขอ${l.leave_type}` : 'คำร้องขอลาเวร',
        subtitle: l.reason || 'บันทึกใบลาในระบบ',
        status: l.status || 'PENDING',
        date: l.created_at || l.leave_date || ''
      });
    }
    for (const c of caseRows) {
      timeline.push({
        type: 'case',
        icon: '🚨',
        title: `${c.case_id || 'CASE'} • ${c.category || c.title || 'เหตุการณ์ทั่วไป'}`,
        subtitle: c.location || c.description || 'ภายในโรงเรียน',
        status: c.status || 'PENDING',
        date: c.incident_date_time || c.created_at || ''
      });
    }
    for (const it of lostRows) {
      timeline.push({
        type: 'lost',
        icon: '📦',
        title: `${it.item_code || 'LF'} • ${it.title || 'ทรัพย์สินสูญหาย'}`,
        subtitle: it.location_found ? `พบที่ ${it.location_found}` : (it.category || 'คลังของหาย'),
        status: it.status || 'WAITING_OWNER',
        date: it.created_at || it.found_date || ''
      });
    }
    for (const d of dispatchRows) {
      timeline.push({
        type: 'dispatch',
        icon: '📣',
        title: d.title || 'คำสั่งปฏิบัติการศูนย์บัญชาการ',
        subtitle: String(d.final_text || d.message || '').replace(/\s+/g, ' ').slice(0, 90),
        status: d.urgency || 'NORMAL',
        date: d.created_at || ''
      });
    }

    timeline.sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());

    return res.json({
      success: true,
      data: {
        member: safeMember,
        stats,
        medals,
        timeline: timeline.slice(0, 15)
      }
    });
  } catch (err) {
    console.error('[MEMBER-DOSSIER] Error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

  return {
    getPeriodSettings,
    getAcademicPeriod,
    savePeriodSettings
  };
}

module.exports = { registerMemberRoutes };
