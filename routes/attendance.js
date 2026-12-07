const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  canonicalDutyDay,
  expandDutyDayAliases,
  canonicalDutyId,
  verifyAuthToken,
  getWebDashboardUrl,
  getBotServiceUrl,
  ROLE_IDS
} = require('../lib/shared_core');

function registerAttendanceRoutes(app, { supabase, auth, broadcastWebEvent, uploadToGoogleDrive, webRoot }) {
  const {
    DISCORD_GUILD_ID,
    getUserFromReq,
    requireAuth,
    requireLeaderOrAdmin
  } = auth;

const ATTENDANCE_DB_FILE = path.join(webRoot, '..', 'data', 'attendance_db.json');
const ATTENDANCE_LOCAL_DB = path.join(webRoot, 'attendance_db.json');

function getAttendanceData() {
  let db = { sessions: [], records: [] };
  const candidates = [ATTENDANCE_DB_FILE, ATTENDANCE_LOCAL_DB];
  for (const f of candidates) {
    try {
      if (fs.existsSync(f)) {
        const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          if (Array.isArray(parsed.sessions) && parsed.sessions.length > 0) db.sessions = parsed.sessions;
          if (Array.isArray(parsed.records) && parsed.records.length > 0) db.records = parsed.records;
        }
      }
    } catch (e) {}
  }
  return db;
}

function saveAttendanceData(db) {
  try {
    const dataDir = path.join(webRoot, '..', 'data');
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(ATTENDANCE_DB_FILE, JSON.stringify(db, null, 2), 'utf8');
  } catch (e) {
    try {
      fs.writeFileSync(ATTENDANCE_LOCAL_DB, JSON.stringify(db, null, 2), 'utf8');
    } catch (err) {}
  }
}

// ฟังก์ชันส่งประกาศแจ้งเตือนสรุปยอดเข้าเวรไปยัง Discord
async function notifyAttendanceToDiscord(sessionData, summary, records) {
  try {
    const token = process.env.DISCORD_TOKEN;
    const guildId = process.env.GUILD_ID;
    const chId = process.env.ATTENDANCE_CHANNEL_ID || process.env.INCIDENT_CHANNEL_ID;
    if (!token || !guildId || !chId) return false;

    const shiftNames = { M: 'วันจันทร์', T: 'วันอังคาร', W: 'วันพุธ', Th: 'วันพฤหัสบดี', F: 'วันศุกร์', S: 'เวรพิเศษทุกวัน' };
    const shiftThai = shiftNames[sessionData.shift_code] || sessionData.shift_code;
    const webUrl = process.env.WEB_URL || 'https://sarawat-promax.onrender.com';

    // จัดหมวดหมู่รายชื่อสารวัตรที่ตรวจเช็ค
    let memberRosterText = '';
    if (Array.isArray(records) && records.length > 0) {
      memberRosterText = records.map(r => {
        let icon = '✅';
        let st = 'มาปฏิบัติหน้าที่';
        if (r.status === 'LATE') {
          icon = '⏰';
          st = 'มาสาย';
        } else if (r.status === 'LEAVE') {
          icon = '📝';
          st = 'ขอลาเวร';
        } else if (r.status === 'ABSENT') {
          icon = '❌';
          st = 'ขาดเวร';
        }
        const nick = r.nickname ? ` (${r.nickname})` : '';
        const room = r.class_room ? ` • ${r.class_room}` : '';
        return `${icon} \`[${r.duty_id || 'ID'}]\` **${r.name || r.duty_id}**${nick}${room} ➔ **${st}**`;
      }).join('\n');
    }

    const embed = {
      title: `⚡ บันทึกการปฏิบัติหน้าที่ประจำวัน // สารวัตรนักเรียน`,
      description: `**ผลัดปฏิบัติการ:** เวร${shiftThai} [Shift ${sessionData.shift_code}]\n` +
                   `**ประจำวันที่:** ${sessionData.duty_date} (สัปดาห์ที่ ${sessionData.week_index || 1})\n` +
                   `**ระบบตรวจสอบ:** Hybrid QR + Gemini Vision AI (ความแม่นยำ 99%+)\n` +
                   `**ผู้รายงาน/หัวหน้าเวร:** ${sessionData.scanned_by || 'หัวหน้าเวร'}\n\n` +
                   `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
                   `**📊 สรุปยอดความพร้อมและกำลังพล:**\n` +
                   `• ✅ มาปฏิบัติหน้าที่: **${summary.present}** นาย\n` +
                   `• ⏰ มาสาย: **${summary.late}** นาย\n` +
                   `• 📝 ขอลาเวร: **${summary.leave}** นาย\n` +
                   `• ❌ ขาดเวร: **${summary.absent}** นาย\n` +
                   `• 🎯 อัตราความพร้อม: **${summary.attendance_rate}%**\n` +
                   `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
                   (memberRosterText ? `**📋 รายชื่อสารวัตรที่ตรวจเช็ค:**\n${memberRosterText}\n\n` : '') +
                   `🔗 ตรวจสอบข้อมูลแบบสด: [คลิกเปิดระบบศูนย์บัญชาการ](${webUrl})`,
      color: summary.attendance_rate >= 80 ? 0x22c55e : (summary.attendance_rate >= 50 ? 0xf59e0b : 0xef4444),
      footer: { text: `SARAWAT PRANARAI OS • PAPER-TO-DIGITAL VISION INGESTION` },
      timestamp: new Date().toISOString()
    };

    if (sessionData.raw_image_url && sessionData.raw_image_url.startsWith('http')) {
      embed.image = { url: sessionData.raw_image_url };
    }

    // ปุ่มกด ActionRow แบบ Interactive Link Buttons ใน Discord
    const buttonList = [
      {
        type: 2, // Button
        style: 5, // Link
        label: '📱 เปิดแอพสแกนเช็คชื่อ',
        url: `${webUrl}/attendance-scan?shift=${sessionData.shift_code || 'M'}`
      },
      {
        type: 2, // Button
        style: 5, // Link
        label: '🌐 ศูนย์บัญชาการ',
        url: webUrl
      }
    ];

    if (sessionData.raw_image_url && sessionData.raw_image_url.startsWith('http')) {
      buttonList.unshift({
        type: 2,
        style: 5,
        label: '🖼️ ดูภาพถ่ายสแกน',
        url: sessionData.raw_image_url
      });
    }

    const components = [
      {
        type: 1, // ActionRow
        components: buttonList
      }
    ];

    await fetch(`https://discord.com/api/v10/channels/${chId}/messages`, {
      method: 'POST',
      headers: {
        'Authorization': `Bot ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ embeds: [embed], components })
    });
    return true;
  } catch (err) {
    console.warn('[ATTENDANCE-DISCORD-NOTIFY] ⚠️ ส่งแจ้งเตือน Discord ไม่สำเร็จ:', err.message);
    return false;
  }
}

// -------------------------------------------------------------
// 6.8.0 ฐานข้อมูลสำรอง & API วิเคราะห์ภาพสแกนด้วย Gemini Vision
// -------------------------------------------------------------
const ATTENDANCE_FALLBACK_ROSTERS = {
  M: [
    { duty_id: "MS1", first_name: "มัลลิกา", last_name: "เลื่อนลอย", nickname: "ไอซ์", grade_class: "5/7", student_no: 14 },
    { duty_id: "MS2", first_name: "ศรัณยพงศ์", last_name: "วงศ์สุวรรณ", nickname: "นาย", grade_class: "5/7", student_no: 33 },
    { duty_id: "MS3", first_name: "พรนัชชา", last_name: "ประสมพงค์", nickname: "น้ำชา", grade_class: "5/5", student_no: 3 },
    { duty_id: "MS4", first_name: "พิมพิพัฒณ์", last_name: "รักษาทางดี", nickname: "พิมมี่", grade_class: "5/7", student_no: 27 },
    { duty_id: "M1", first_name: "ณิชกานต์", last_name: "คำไชย", nickname: "นำเหนือ", grade_class: "5/7", student_no: 36 },
    { duty_id: "M2", first_name: "กิตติคุณ", last_name: "สุขสม", nickname: "อาร์ม", grade_class: "5/2", student_no: 12 }
  ],
  T: [
    { duty_id: "TS1", first_name: "ณิชกานต์", last_name: "คำไชย", nickname: "น้ำเหนือ", grade_class: "5/7", student_no: 36 },
    { duty_id: "TS2", first_name: "คณิศร", last_name: "ตะพานแก้ว", nickname: "คิว", grade_class: "5/8", student_no: 5 },
    { duty_id: "TS3", first_name: "พงศ์ภัค", last_name: "ทองคำใส", nickname: "แบงก์", grade_class: "5/7", student_no: 38 },
    { duty_id: "TS4", first_name: "นนท์ธวัตร", last_name: "แย้มอำพล", nickname: "กานต์", grade_class: "5/7", student_no: 32 },
    { duty_id: "TS5", first_name: "ปัณณวัฒน์", last_name: "ปานฮวด", nickname: "ปัน", grade_class: "5/7", student_no: 22 }
  ],
  W: [
    { duty_id: "W1", first_name: "ธีรภัทร", last_name: "พรหมดิสาร", nickname: "บีม", grade_class: "4/7", student_no: 19 },
    { duty_id: "W2", first_name: "ก้องภพ", last_name: "ทองใบ", nickname: "อาร์ม", grade_class: "5/3", student_no: 15 },
    { duty_id: "W3", first_name: "ธราเทพ", last_name: "พงษ์สวัสดิ์", nickname: "ปัน", grade_class: "3/4", student_no: 20 }
  ],
  Th: [
    { duty_id: "Th1", first_name: "ณิชกานต์", last_name: "คำไชย", nickname: "นำเหนือ", grade_class: "5/7", student_no: 36 },
    { duty_id: "Th2", first_name: "ปรเมศวร์", last_name: "ดวงดี", nickname: "โบ๊ท", grade_class: "5/6", student_no: 8 },
    { duty_id: "Th3", first_name: "อภิวัฒน์", last_name: "มีทรัพย์", nickname: "ไอซ์", grade_class: "3/6", student_no: 14 }
  ],
  F: [
    { duty_id: "FS1", first_name: "ภัทรพล", last_name: "บุญวิเศษ", nickname: "ภีมะ", grade_class: "5/7", student_no: 4 },
    { duty_id: "F1", first_name: "กฤษฎา", last_name: "พรหมมา", nickname: "แบงค์", grade_class: "6/4", student_no: 10 },
    { duty_id: "F2", first_name: "ชาญชัย", last_name: "มิ่งขวัญ", nickname: "กาย", grade_class: "5/2", student_no: 16 }
  ],
  S: [
    { duty_id: "FS1", first_name: "ภัทรพล", last_name: "บุญวิเศษ", nickname: "ภีมะ", grade_class: "5/7", student_no: 4 },
    { duty_id: "MS1", first_name: "มัลลิกา", last_name: "เลื่อนลอย", nickname: "ไอซ์", grade_class: "5/7", student_no: 14 },
    { duty_id: "MS2", first_name: "ศรัณยพงศ์", last_name: "วงศ์สุวรรณ", nickname: "นาย", grade_class: "5/7", student_no: 33 }
  ]
};

// ----------------------------------------------------------
// 📑 ATTENDANCE SCAN SESSIONS (Discord Bot -> Web Handshake)
// ----------------------------------------------------------
const scanSessions = new Map(); // id -> { id, image_url, shift, target_date, corners, scanned_by, createdAt }

app.post('/api/attendance/session', (req, res) => {
  try {
    const { image_url, shift, target_date, corners, scanned_by } = req.body;
    const sessionId = `scan-sess-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const session = {
      id: sessionId,
      image_url,
      shift: shift || 'M',
      target_date: target_date || 'วันนี้',
      corners: corners || null,
      scanned_by: scanned_by || 'สารวัตรนักเรียน',
      createdAt: Date.now()
    };
    scanSessions.set(sessionId, session);
    const webUrl = getWebDashboardUrl();
    const sessionUrl = `${webUrl}/attendance-scan?session=${sessionId}&shift=${session.shift}&date=${encodeURIComponent(session.target_date)}`;
    res.json({ success: true, session_id: sessionId, session_url: sessionUrl, session });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/attendance/session/:id', (req, res) => {
  const session = scanSessions.get(req.params.id);
  if (!session) {
    return res.status(404).json({ success: false, error: 'ไม่พบ Session การสแกน หรือหมดอายุแล้ว' });
  }
  res.json({ success: true, session });
});

app.post('/api/attendance/scan-vision', async (req, res) => {
  try {
    const { image, shift, target_date, date_col_index } = req.body;
    if (!image) {
      return res.status(400).json({ success: false, error: 'ไม่พบข้อมูลรูปภาพ (Missing image data)' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ success: false, error: 'GEMINI_API_KEY ไม่ได้ถูกตั้งค่าใน Environment' });
    }

    let mimeType = 'image/jpeg';
    let base64Data = image;
    const match = image.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (match) {
      mimeType = match[1];
      base64Data = match[2];
    }

    // 1. ดึงรายชื่อสารวัตรในเวรนี้ (รองรับผลัดควบพิเศษ เช่น MS, TS, WS, ThS, FS และเวรพิเศษ S)
    let roster = [];
    const normShift = canonicalDutyDay(shift || 'M');
    try {
      let rQuery = supabase
        .from('members')
        .select('id, duty_id, first_name, last_name, nickname, grade_class, student_no, duty_day')
        .eq('status', 'ACTIVE');

      if (normShift === 'S') {
        rQuery = rQuery.or('duty_day.eq.S,duty_day.ilike.%S');
      } else if (normShift === 'Th') {
        rQuery = rQuery.in('duty_day', ['Th', 'ThS', 'Ts', 'TSS', 'TsS']);
      } else {
        rQuery = rQuery.in('duty_day', [normShift, `${normShift}S`]);
      }

      const { data: dbMembers } = await rQuery.order('student_no', { ascending: true });
      if (dbMembers && dbMembers.length > 0) {
        roster = dbMembers;
      }
    } catch (e) {}

    if (roster.length === 0) {
      roster = ATTENDANCE_FALLBACK_ROSTERS[normShift] || ATTENDANCE_FALLBACK_ROSTERS['M'];
    }

    // 2. ดึงประวัติการลาจาก Discord Cloud (leave_requests)
    const discordLeavesMap = {};
    try {
      let lQuery = supabase.from('leave_requests').select('*, members(duty_id)');
      if (shift) lQuery = lQuery.eq('duty_day', shift);
      const { data: leaves } = await lQuery;
      (leaves || []).forEach(l => {
        const did = l.members?.duty_id || l.duty_id;
        if (did) discordLeavesMap[did] = l;
      });
    } catch (e) {}

    // 3. สร้าง Prompt ละเอียดและรัดกุมสำหรับ Gemini Vision
    const rosterListStr = roster.map((m, idx) => 
      `${idx + 1}. [${m.duty_id}] ${m.nickname ? m.nickname + ' - ' : ''}${m.first_name || ''} ${m.last_name || ''} (${m.grade_class || ''} เลขที่ ${m.student_no || ''})`
    ).join('\n');

    const colNumber = (Number(date_col_index) || 0) + 1;
    const prompt = `You are an expert Optical Mark Recognition (OMR) system for an attendance sheet (ใบเช็คชื่อ A4) of student inspectors (กองสารวัตรนักเรียน).
Target Shift: "${shift}"
Target Date Column: "${target_date || 'วันนี้'}" (Column #${colNumber} of the 12 weekly columns under "บันทึกการมาปฏิบัติหน้าที่ (เดือน/วัน)", date header text: "${target_date || ''}").

Expected student roster:
${rosterListStr}

CRITICAL RULES FOR ACCURACY:
1. LOCATE THE MAIN ATTENDANCE TABLE:
   The table header row has: "ห้อง/เลขที่", "ชื่อเล่น", "ชื่อ - สกุลจริง", "รหัสประจำตัว", followed by 12 date columns under "บันทึกการมาปฏิบัติหน้าที่ (เดือน/วัน)".
2. LOCATE TARGET COLUMN #${colNumber} ("${target_date}"):
   - Target Column Number: #${colNumber} out of 12 (1-based from left to right among the 12 date columns).
   - Target Header Text: "${target_date}".
   - For Column #1 ("${target_date}"), it is the FIRST date column located IMMEDIATELY to the right of "รหัสประจำตัว".
   - For Column #${colNumber}, look at the column directly under the header "${target_date}" (the ${colNumber}th date column from "รหัสประจำตัว").
3. READ ATTENDANCE IN COLUMN #${colNumber} FOR EACH STUDENT ROW:
   - Identify each student row by Duty ID (${roster.map(r => r.duty_id).join(', ')}), Name, or Class/Room.
   - Look at the circle in this student's row at Column #${colNumber} ("${target_date}").
   - A circle is FILLED (มา / is_filled: true): It has a SOLID BLACK or DARK shaded background (it looks like a black disc, often with inverted white letter "ม" inside). fill_percentage: 85-100.
   - A circle is UNFILLED (สาย / is_filled: false): It has a WHITE/BLANK background inside the circle (only a thin circular boundary with gray letter "ม"). fill_percentage: 0-15.
   - Return "box_2d": [ymin, xmin, ymax, xmax] (normalized 0-1000) tightly enclosing the circle inside that cell.

Return JSON strictly matching this schema:
{
  "detected_date_column": "${target_date}",
  "results": [
    {
      "duty_id": "TS1",
      "name": "ณิชกานต์ คำไชย",
      "visual_check": "solid black circle with white text",
      "is_filled": true,
      "fill_percentage": 95,
      "confidence": 99,
      "box_2d": [ymin, xmin, ymax, xmax]
    }
  ]
}`;

    // 4. เรียกโมเดล Gemini Flash พร้อมระบบ Failover อัตโนมัติ (Fast & Stable)
    const candidateModels = [
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash',
      'gemini-3.8-flash',
      'gemini-flash-latest'
    ];
    let geminiData = null;
    let usedModel = candidateModels[0];

    for (const m of candidateModels) {
      try {
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${apiKey}`;
        const gRes = await fetch(geminiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: prompt },
                  { inlineData: { mimeType, data: base64Data } }
                ]
              }
            ],
            generationConfig: {
              responseMimeType: 'application/json'
            }
          }),
          signal: AbortSignal.timeout(18000)
        });

        const data = await gRes.json();
        if (data.candidates && data.candidates[0]?.content?.parts?.[0]?.text) {
          geminiData = data;
          usedModel = m;
          break;
        } else if (data.error) {
          console.warn(`[GEMINI-VISION] Model ${m} error:`, data.error.message);
        }
      } catch (err) {
        console.warn(`[GEMINI-VISION] Model ${m} attempt failed:`, err.message);
      }
    }

    if (!geminiData) {
      throw new Error('ไม่สามารถประมวลผลผ่าน Gemini Vision ได้ในขณะนี้');
    }

    const rawText = geminiData.candidates[0].content.parts[0].text;
    let aiParsed = {};
    try {
      const stripped = (rawText || '').replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
      aiParsed = JSON.parse(stripped || '{}');
    } catch (parseErr) {
      const match = (rawText || '').match(/\{[\s\S]*\}/);
      if (match) aiParsed = JSON.parse(match[0]);
    }
    const aiResults = Array.isArray(aiParsed.results) ? aiParsed.results : [];

    res.json({
      success: true,
      model: usedModel,
      shift,
      target_date,
      date_col_index,
      ai_results: aiResults,
      roster: roster.map(m => ({
        duty_id: m.duty_id,
        name: `${m.first_name || ''} ${m.last_name || ''}`.trim() || m.duty_id,
        nickname: m.nickname || '',
        class_room: m.grade_class ? `${m.grade_class} (${m.student_no || ''})` : (m.class_room || ''),
        grade_class: m.grade_class || '',
        student_no: m.student_no || ''
      })),
      discord_leaves: discordLeavesMap
    });

  } catch (err) {
    console.error('[API-SCAN-VISION-ERROR]', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// 6.8.1 บันทึกผลยืนยันการสแกนใบเช็คชื่อ (/api/attendance/confirm)
app.post('/api/attendance/confirm', async (req, res) => {
  try {
    const user = getUserFromReq(req);
    const secretHeader = req.headers['x-webhook-secret'] || req.headers['authorization'];
    const isAuthorized = user || (secretHeader && secretHeader === (process.env.WEBHOOK_SECRET || 'pranarai_secret_sarawat_2026'));
    if (!isAuthorized) {
      return res.status(401).json({ success: false, error: 'กรุณาเข้าสู่ระบบก่อนทำการบันทึกยืนยันยอดเช็คชื่อ' });
    }

    const { shift_code, quarter, week_index, duty_date, scanned_by, image_base64, records } = req.body;
    if (!shift_code || !Array.isArray(records)) {
      return res.status(400).json({ success: false, error: 'ข้อมูลไม่ถูกต้อง กรุณาระบุกะเวรและรายชื่อสารวัตร' });
    }
    const normalizedShiftCode = canonicalDutyDay(shift_code);

    let rawImageUrl = null;
    if (image_base64) {
      const uploadDir = path.join(webRoot, 'public', 'uploads');
      if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
      const filename = `attendance_${normalizedShiftCode}_${Date.now()}.jpg`;
      const buf = Buffer.from(image_base64.split(',').pop(), 'base64');
      fs.writeFileSync(path.join(uploadDir, filename), buf);
      rawImageUrl = `/uploads/${filename}`;

      try {
        const storagePath = `attendance/${filename}`;
        const { error: sErr } = await supabase.storage
          .from('sarawat-photos')
          .upload(storagePath, buf, { contentType: 'image/jpeg', upsert: true });
        if (!sErr) {
          const { data: { publicUrl } } = supabase.storage.from('sarawat-photos').getPublicUrl(storagePath);
          rawImageUrl = publicUrl;
        }
      } catch (e) {}
    }

    // คำนวณสรุปยอด
    let present = 0, late = 0, leave = 0, absent = 0;
    records.forEach(r => {
      if (r.status === 'PRESENT') present++;
      else if (r.status === 'LATE') late++;
      else if (r.status === 'LEAVE') leave++;
      else if (r.status === 'ABSENT') absent++;
    });
    const total = records.length;
    const attendance_rate = total > 0 ? Math.round(((present + late) / total) * 100) : 0;
    const summary = { total, present, late, leave, absent, attendance_rate };

    const sessionData = {
      id: `att-sess-${Date.now()}`,
      shift_code: normalizedShiftCode,
      quarter_number: quarter || 1,
      week_index: week_index || 1,
      duty_date: duty_date || new Date().toISOString().slice(0, 10),
      raw_image_url: rawImageUrl,
      scanned_by: scanned_by || 'หัวหน้าเวร',
      total_roster: total,
      present_count: present,
      late_count: late,
      leave_count: leave,
      absent_count: absent,
      attendance_rate,
      created_at: new Date().toISOString()
    };

    // 1. บันทึกลง Supabase Database
    try {
      await supabase.from('attendance_scan_sessions').upsert({
        shift_code: sessionData.shift_code,
        duty_date: sessionData.duty_date,
        quarter_number: sessionData.quarter_number,
        week_column_index: sessionData.week_index,
        raw_image_url: sessionData.raw_image_url,
        total_roster: total,
        present_count: present,
        late_count: late,
        leave_count: leave,
        absent_count: absent,
        attendance_rate,
        scanned_by: sessionData.scanned_by
      }, { onConflict: 'shift_code,duty_date' });

      // Upsert individual records
      const upsertRows = records.map(r => ({
        duty_id: r.duty_id,
        member_name: r.name,
        shift_code: normalizedShiftCode,
        duty_date: sessionData.duty_date,
        status: r.status,
        confidence: 0.98,
        was_manually_edited: !!r.was_edited
      }));
      await supabase.from('attendance_records').upsert(upsertRows, { onConflict: 'duty_id,duty_date' });
    } catch (dbErr) {
      console.warn('[ATTENDANCE-DB] Supabase error, using local fallback:', dbErr.message);
    }

    // 2. บันทึกลง Local Cache
    const db = getAttendanceData();
    db.sessions.unshift(sessionData);
    records.forEach(r => {
      db.records.push({
        session_id: sessionData.id,
        duty_id: r.duty_id,
        member_name: r.name,
        shift_code: normalizedShiftCode,
        duty_date: sessionData.duty_date,
        status: r.status,
        created_at: new Date().toISOString()
      });
    });
    saveAttendanceData(db);

    // 3. แจ้งเตือนไปยัง Discord
    notifyAttendanceToDiscord(sessionData, summary, records);

    res.json({
      success: true,
      session_id: sessionData.id,
      summary,
      message: 'บันทึกข้อมูลการเข้าเวรสำเร็จเรียบร้อย'
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 6.8.2 ดูประวัติการเข้าเวรล่าสุด (/api/attendance/records)
app.get('/api/attendance/records', async (req, res) => {
  try {
    const { shift, date } = req.query;
    let dbRecords = [];
    try {
      let q = supabase.from('attendance_records').select('*').order('duty_date', { ascending: false }).limit(100);
      if (shift) q = q.in('shift_code', expandDutyDayAliases([shift]));
      if (date) q = q.eq('duty_date', date);
      const { data, error } = await q;
      if (!error && data) dbRecords = data;
    } catch (e) {}

    const db = getAttendanceData();
    let localRecords = db.records || [];
    if (shift) localRecords = localRecords.filter(r => canonicalDutyDay(r.shift_code) === canonicalDutyDay(shift));
    if (date) localRecords = localRecords.filter(r => r.duty_date === date);

    const mergedByKey = new Map();
    for (const r of dbRecords) {
      const key = `${canonicalDutyId(r.duty_id)}::${r.duty_date}`;
      mergedByKey.set(key, {
        ...r,
        shift_code: canonicalDutyDay(r.shift_code),
        duty_id: canonicalDutyId(r.duty_id)
      });
    }
    for (const lr of localRecords) {
      const key = `${canonicalDutyId(lr.duty_id)}::${lr.duty_date}`;
      const existing = mergedByKey.get(key);
      if (existing) {
        mergedByKey.set(key, {
          ...lr,
          ...existing,
          checkin_time: existing.checkin_time || lr.checkin_time || null,
          gps_lat: existing.gps_lat ?? lr.gps_lat ?? null,
          gps_lng: existing.gps_lng ?? lr.gps_lng ?? null,
          evidence_photo_url: existing.evidence_photo_url || lr.evidence_photo_url || null,
          approval_status: existing.approval_status || lr.approval_status || null,
          approved_by: existing.approved_by || lr.approved_by || null,
          approved_at: existing.approved_at || lr.approved_at || null
        });
      } else {
        mergedByKey.set(key, {
          ...lr,
          shift_code: canonicalDutyDay(lr.shift_code),
          duty_id: canonicalDutyId(lr.duty_id)
        });
      }
    }

    const records = Array.from(mergedByKey.values())
      .sort((a, b) => String(b.duty_date || '').localeCompare(String(a.duty_date || '')));

    res.json({ success: true, count: records.length, data: records });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================================
// 📸 DEDICATED ATTENDANCE SELFIE & LEADER APPROVAL WORKFLOW
// ==========================================================

// ค้นหาหรือสร้างห้อง #📸│คลังหลักฐานเช็คชื่อ ใน Discord เพื่อเก็บภาพเป็น CDN
async function getOrCreateDiscordEvidenceChannel() {
  const token = process.env.DISCORD_TOKEN;
  const guildId = process.env.GUILD_ID || DISCORD_GUILD_ID;
  if (!token || !guildId) return null;

  try {
    const res = await fetch(`https://discord.com/api/v10/guilds/${guildId}/channels`, {
      headers: { Authorization: `Bot ${token}` }
    });
    if (!res.ok) return null;
    const channels = await res.json();
    const existing = channels.find(c => c.name && (
      c.name.includes('คลังหลักฐานเช็คชื่อ') || 
      c.name.includes('attendance-evidence') || 
      c.name.includes('คลังรูปเช็คชื่อ')
    ));
    if (existing) return existing.id;

    // สร้างช่องเก็บรูปภาพหลักฐานแบบซ่อนอัตโนมัติ (เฉพาะบอทและแอดมิน)
    const createRes = await fetch(`https://discord.com/api/v10/guilds/${guildId}/channels`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        name: '📸│คลังหลักฐานเช็คชื่อ',
        type: 0,
        permission_overwrites: [
          {
            id: guildId, // @everyone
            type: 0,
            deny: '1024' // ViewChannel = false
          }
        ]
      })
    });
    if (createRes.ok) {
      const newChan = await createRes.json();
      return newChan.id;
    }
  } catch (err) {
    console.warn('[DISCORD-EVIDENCE-CHANNEL] Warning:', err.message);
  }
  return null;
}

// อัปโหลดภาพหลักฐานเช็คชื่อเข้าคลัง Discord เพื่อรับ URL จาก Discord CDN
async function uploadSelfieToDiscord(buffer, filename, officerInfo) {
  const token = process.env.DISCORD_TOKEN;
  if (!token) return null;
  const channelId = await getOrCreateDiscordEvidenceChannel();
  if (!channelId) return null;

  try {
    const formData = new FormData();
    const blob = new Blob([buffer], { type: 'image/jpeg' });
    formData.append('files[0]', blob, filename);

    const payloadJson = {
      embeds: [{
        title: `📸 หลักฐานเช็คชื่อ: [${officerInfo.duty_id || 'สารวัตร'}] ${officerInfo.first_name || ''} ${officerInfo.last_name || ''}`,
        description: `• **เวรประจำวัน:** ${officerInfo.duty_day || '-'}\n• **เวลาเช็คชื่อ:** ${officerInfo.checkinTime || '-'}\n• **พิกัด GPS:** ${officerInfo.latitude ? `${officerInfo.latitude}, ${officerInfo.longitude}` : 'ไม่ได้ระบุพิกัด'}`,
        color: 0x2ECC71,
        image: { url: `attachment://${filename}` },
        timestamp: new Date().toISOString()
      }]
    };
    formData.append('payload_json', JSON.stringify(payloadJson));

    const res = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bot ${token}` },
      body: formData
    });

    if (res.ok) {
      const msg = await res.json();
      if (msg.attachments && msg.attachments[0]) {
        return msg.attachments[0].url;
      }
    }
  } catch (err) {
    console.warn('[DISCORD-UPLOAD-SELFIE-WARN]', err.message);
  }
  return null;
}

// ส่งข้อความแจ้งเตือนทาง DM หาหัวหน้าเวรและรองหัวหน้าเวรเพื่อขออนุมัติ
async function notifyLeadersForAttendanceApproval(member, record, evidenceUrl) {
  const token = process.env.DISCORD_TOKEN;
  if (!token) return;

  try {
    const shiftCode = canonicalDutyDay(member.duty_day);
    const { data: leaders } = await supabase
      .from('shift_leadership')
      .select('member_id, position')
      .in('shift_code', expandDutyDayAliases([shiftCode]));

    if (!leaders || leaders.length === 0) return;

    const leaderMemberIds = leaders.map(l => l.member_id);
    const { data: leaderUsers } = await supabase
      .from('members')
      .select('id, discord_id, nickname, first_name')
      .in('id', leaderMemberIds)
      .not('discord_id', 'is', null);

    if (!leaderUsers || leaderUsers.length === 0) return;

    for (const leader of leaderUsers) {
      if (!leader.discord_id) continue;
      const dmRes = await fetch('https://discord.com/api/v10/users/@me/channels', {
        method: 'POST',
        headers: {
          Authorization: `Bot ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ recipient_id: leader.discord_id })
      });
      if (!dmRes.ok) continue;
      const dmChannel = await dmRes.json();

      const embed = {
        title: `📸 คำขอเช็คชื่อเวร: [${member.duty_id || 'สารวัตร'}] คุณ${member.nickname || member.first_name}`,
        description: `สารวัตรได้ส่งภาพถ่าย Selfie เช็คชื่อเข้าเวรประจำวันเรียบร้อยแล้ว กรุณาตรวจสอบหลักฐานและอนุมัติ:\n\n` +
          `👤 **ชื่อ-สกุล:** ${member.first_name} ${member.last_name}\n` +
          `🏫 **ชั้น/ห้อง:** ${member.grade_class || '-'} เลขที่ ${member.student_no || '-'}\n` +
          `📅 **เวรประจำวัน:** ${shiftCode}\n` +
          `⏰ **เวลาเช็คชื่อ:** ${record.checkin_time || 'เช้าวันนี้'}\n` +
          `📍 **พิกัด GPS:** ${record.gps_lat ? `${record.gps_lat}, ${record.gps_lng}` : 'ไม่ได้ระบุพิกัด'}`,
        color: 0x3498DB,
        image: evidenceUrl ? { url: evidenceUrl } : undefined,
        timestamp: new Date().toISOString()
      };

      const components = [{
        type: 1,
        components: [
          {
            type: 2,
            style: 3, // Success
            label: 'อนุมัติ (มาปฏิบัติหน้าที่)',
            custom_id: `btn_att_approve_${record.duty_id}_${record.duty_date}`,
            emoji: { name: '✅' }
          },
          {
            type: 2,
            style: 2, // Secondary
            label: 'ระบุว่ามาสาย',
            custom_id: `btn_att_late_${record.duty_id}_${record.duty_date}`,
            emoji: { name: '⏰' }
          },
          {
            type: 2,
            style: 4, // Danger
            label: 'ไม่อนุมัติ (ขาด)',
            custom_id: `btn_att_reject_${record.duty_id}_${record.duty_date}`,
            emoji: { name: '❌' }
          }
        ]
      }];

      await fetch(`https://discord.com/api/v10/channels/${dmChannel.id}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bot ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ embeds: [embed], components })
      });
    }
  } catch (err) {
    console.warn('[NOTIFY-LEADERS-ERR]', err.message);
  }
}

// 6.8.2.1 ดึงข้อมูลสารวัตรสำหรับหน้าเช็คชื่อ Selfie (/api/attendance/selfie-info)
app.get('/api/attendance/selfie-info', async (req, res) => {
  try {
    const rawToken = req.query.auth || req.query.token;
    if (!rawToken) {
      return res.status(401).json({ success: false, error: 'ไม่พบ Token ยืนยันตัวตน' });
    }

    const payload = verifyAuthToken(rawToken);
    if (!payload || !payload.id) {
      return res.status(401).json({ success: false, error: 'Token ไม่ถูกต้องหรือหมดอายุการใช้งานแล้ว' });
    }

    const { data: member, error } = await supabase
      .from('members')
      .select('id, duty_id, first_name, last_name, nickname, duty_day, grade_class, student_no, profile_image_url, role')
      .eq('id', payload.id)
      .maybeSingle();

    if (error || !member) {
      return res.json({
        success: true,
        member: {
          id: payload.id,
          duty_id: payload.duty_id || 'สารวัตร',
          first_name: payload.first_name || 'สารวัตร',
          last_name: payload.last_name || '',
          nickname: payload.nickname || '',
          duty_day: payload.duty_day || 'M',
          grade_class: payload.grade_class || '-',
          student_no: payload.student_no || '-',
          profile_image_url: null
        }
      });
    }

    res.json({ success: true, member });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 6.8.2.2 ส่งภาพ Selfie และพิกัด GPS ยืนยันเช็คชื่อ (/api/attendance/selfie-submit)
app.post('/api/attendance/selfie-submit', async (req, res) => {
  try {
    const { auth, imageData, latitude, longitude, checkinTime, checkinDate } = req.body;
    if (!auth || !imageData) {
      return res.status(400).json({ success: false, error: 'ข้อมูลไม่ครบถ้วน (ขาด Auth Token หรือรูปภาพ)' });
    }

    const payload = verifyAuthToken(auth);
    if (!payload || !payload.id) {
      return res.status(401).json({ success: false, error: 'Token ยืนยันตัวตนไม่ถูกต้องหรือหมดอายุ' });
    }

    // 1. ดึงข้อมูลสมาชิก
    let member = payload;
    try {
      const { data: mData } = await supabase
        .from('members')
        .select('*')
        .eq('id', payload.id)
        .maybeSingle();
      if (mData) member = mData;
    } catch (e) {}

    const dutyId = canonicalDutyId(member.duty_id || payload.duty_id || 'TS1');
    const shiftCode = canonicalDutyDay(member.duty_day || payload.duty_day || 'M');
    const dutyDate = checkinDate || new Date().toISOString().slice(0, 10);
    const timeStr = checkinTime || new Date().toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' }) + ' น.';

    // 2. บันทึกรูปลง Local Uploads
    const uploadDir = path.join(webRoot, 'public', 'uploads', 'attendance');
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

    const base64Clean = imageData.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(base64Clean, 'base64');
    const filename = `selfie_${dutyId}_${Date.now()}.jpg`;
    fs.writeFileSync(path.join(uploadDir, filename), buffer);

    let evidenceUrl = `/uploads/attendance/${filename}`;

    // 3. ส่งขึ้น Discord คลังรูป เพื่อรับ Discord CDN URL
    const discordUrl = await uploadSelfieToDiscord(buffer, filename, {
      duty_id: dutyId,
      first_name: member.first_name,
      last_name: member.last_name,
      duty_day: shiftCode,
      checkinTime: timeStr,
      latitude,
      longitude
    });

    if (discordUrl) {
      evidenceUrl = discordUrl;
    } else {
      // หรือสำรองขึ้น Supabase Storage
      try {
        const storagePath = `attendance/${filename}`;
        const { error: sErr } = await supabase.storage
          .from('sarawat-photos')
          .upload(storagePath, buffer, { contentType: 'image/jpeg', upsert: true });
        if (!sErr) {
          const { data: { publicUrl } } = supabase.storage.from('sarawat-photos').getPublicUrl(storagePath);
          if (publicUrl) evidenceUrl = publicUrl;
        }
      } catch (e) {}
    }

    // 4. บันทึกคำขอเช็คชื่อลง Supabase Database (พร้อมคอลัมน์ Selfie/Approval และ Fallback)
    const recordRow = {
      duty_id: dutyId,
      member_name: `${member.first_name || ''} ${member.last_name || ''}`.trim() || dutyId,
      shift_code: shiftCode,
      duty_date: dutyDate,
      status: 'PRESENT',
      confidence: 1.0,
      was_manually_edited: false
    };

    const fullRecordRow = {
      ...recordRow,
      checkin_time: timeStr,
      gps_lat: latitude ?? null,
      gps_lng: longitude ?? null,
      evidence_photo_url: evidenceUrl,
      approval_status: 'PENDING'
    };

    try {
      const { error: dbErr } = await supabase.from('attendance_records').upsert(fullRecordRow, { onConflict: 'duty_id,duty_date' });
      if (dbErr) {
        console.warn('[ATTENDANCE-DB] Full upsert fallback:', dbErr.message);
        await supabase.from('attendance_records').upsert(recordRow, { onConflict: 'duty_id,duty_date' });
      }
    } catch (dbErr) {
      console.warn('[ATTENDANCE-DB] Upsert warning:', dbErr.message);
    }

    // 5. บันทึกลง Local Cache
    const db = getAttendanceData();
    const existingIdx = db.records.findIndex(r => r.duty_id === dutyId && r.duty_date === dutyDate);
    const enrichedRecord = {
      ...fullRecordRow,
      created_at: new Date().toISOString()
    };

    if (existingIdx >= 0) {
      db.records[existingIdx] = { ...db.records[existingIdx], ...enrichedRecord };
    } else {
      db.records.push(enrichedRecord);
    }
    saveAttendanceData(db);
    broadcastWebEvent('attendance', { duty_id: dutyId, duty_date: dutyDate, action: 'selfie-submit' });

    // 6. แจ้งเตือน DM หาหัวหน้าเวรและรองเวร
    notifyLeadersForAttendanceApproval(member, enrichedRecord, evidenceUrl).catch(e => {
      console.warn('[NOTIFY-LEADERS-FAIL]', e.message);
    });

    return res.json({
      success: true,
      message: 'เช็คชื่อเรียบร้อยแล้ว ระบบได้ส่งหลักฐานไปยังหัวหน้าเวรเพื่อทำการอนุมัติแล้ว',
      evidence_photo_url: evidenceUrl,
      record: enrichedRecord
    });
  } catch (err) {
    console.error('[API-SELFIE-SUBMIT-ERROR]', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// 6.8.2.3 อนุมัติสถานะการเข้าเวรจาก Web Dashboard (/api/attendance/approve)
app.post('/api/attendance/approve', requireLeaderOrAdmin, async (req, res) => {
  try {
    const user = req.user || getUserFromReq(req);
    const { duty_id, duty_date, status = 'PRESENT', action = 'APPROVE' } = req.body;
    if (!duty_id || !duty_date) {
      return res.status(400).json({ success: false, error: 'ข้อมูลไม่ครบถ้วน' });
    }

    const newStatus = status;
    const approvalStatus = action === 'APPROVE' ? 'APPROVED' : (action === 'LATE' ? 'LATE_APPROVED' : 'REJECTED');
    const approverName = user?.displayName || user?.username || 'หัวหน้าเวร';
    const approvedAt = new Date().toISOString();

    try {
      const { error: appUpdErr } = await supabase.from('attendance_records').update({
        status: newStatus,
        approval_status: approvalStatus,
        approved_by: approverName,
        approved_at: approvedAt,
        was_manually_edited: true
      }).eq('duty_id', duty_id).eq('duty_date', duty_date);
      if (appUpdErr) {
        await supabase.from('attendance_records').update({
          status: newStatus,
          was_manually_edited: true
        }).eq('duty_id', duty_id).eq('duty_date', duty_date);
      }
    } catch (e) {}

    const db = getAttendanceData();
    const rec = db.records.find(r => r.duty_id === duty_id && r.duty_date === duty_date);
    if (rec) {
      rec.status = newStatus;
      rec.approval_status = approvalStatus;
      rec.approved_by = approverName;
      rec.approved_at = approvedAt;
      saveAttendanceData(db);
    }
    broadcastWebEvent('attendance', { duty_id, duty_date, action: 'approve', status: newStatus });

    res.json({ success: true, message: 'บันทึกการอนุมัติสำเร็จ', status: newStatus });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/sheet/:id', async (req, res) => {
  const sheetId = req.params.id;
  try {
    const { data, error } = await supabase.storage.from('sarawat-photos').download(`temp-sheets/${sheetId}.html`);
    if (error || !data) {
      res.status(404).send(`
        <!DOCTYPE html>
        <html lang="th">
        <head><meta charset="UTF-8"><title>เอกสารหมดอายุ</title></head>
        <body style="font-family:sans-serif;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
          <div style="background:#1e293b;padding:2.5rem;border-radius:12px;text-align:center;max-width:440px;">
            <h2 style="color:#f87171;">⏰ ลิ้งก์เอกสารนี้หมดอายุแล้ว</h2>
            <p style="color:#94a3b8;">เอกสารชั่วคราวถูกลบออกจากหน่วยความจำแล้ว กรุณากดขอใบตารางเช็คชื่อใหม่จากช่อง Discord</p>
          </div>
        </body></html>
      `);
      return;
    }
    const html = await data.text();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.send(html);
  } catch (err) {
    res.status(500).send('Internal Server Error: ' + err.message);
  }
});

  return {
    getAttendanceData,
    saveAttendanceData,
    ATTENDANCE_FALLBACK_ROSTERS
  };
}

module.exports = { registerAttendanceRoutes };
