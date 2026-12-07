const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  polishDispatchMessage,
  resolveMentionRoleIds,
  buildDiscordDispatchPayload
} = require('../lib/dispatch_service');

function registerDispatchRoutes(app, { supabase, auth, broadcastWebEvent, webRoot }) {
  const { requireAuth } = auth;

const DISPATCH_CACHE_PATHS = [
  path.join(webRoot, '..', 'data', 'dispatch_logs_cache.json'),
  path.join(webRoot, 'data', 'dispatch_logs_cache.json'),
  path.join(process.cwd(), 'data', 'dispatch_logs_cache.json')
];

function getDispatchLogsFromCache() {
  for (const f of DISPATCH_CACHE_PATHS) {
    try {
      if (fs.existsSync(f)) {
        return JSON.parse(fs.readFileSync(f, 'utf8') || '[]');
      }
    } catch (e) {}
  }
  return [];
}

function saveDispatchLogToCache(record) {
  if (!record || !record.id) return;
  const target = DISPATCH_CACHE_PATHS[0];
  try {
    const dir = path.dirname(target);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    let list = getDispatchLogsFromCache();
    const idx = list.findIndex(item => item && item.id === record.id);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...record };
    } else {
      list.unshift(record);
      if (list.length > 100) list = list.slice(0, 100);
    }
    fs.writeFileSync(target, JSON.stringify(list, null, 2), 'utf8');
  } catch (e) {}
}

app.post('/api/dispatch/ai-polish', requireAuth, async (req, res) => {
  const user = req.user;
  if (!user?.canManageMembers && !user?.isAdmin && !user?.isPresident && !user?.isTeacher) {
    return res.status(403).json({ success: false, error: 'เฉพาะผู้ดูแลระบบ, ประธาน, และครูที่ปรึกษาเท่านั้นที่สามารถใช้ระบบสั่งการได้' });
  }
  try {
    const { category, rawText } = req.body;
    const result = await polishDispatchMessage({
      category,
      rawText,
      apiKey: process.env.GEMINI_API_KEY
    });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message || 'ไม่สามารถประมวลผลข้อความได้' });
  }
});

app.post('/api/dispatch/send', requireAuth, async (req, res) => {
  const user = req.user;
  if (!user?.canManageMembers && !user?.isAdmin && !user?.isPresident && !user?.isTeacher) {
    return res.status(403).json({ success: false, error: 'เฉพาะผู้ดูแลระบบ, ประธาน, และครูที่ปรึกษาเท่านั้นที่สามารถใช้ระบบสั่งการได้' });
  }
  try {
    const {
      category = 'PATROL',
      mentionTarget = 'none',
      originalText = '',
      aiText = '',
      selectedVersion = 'ai',
      finalText = ''
    } = req.body;

    if (!finalText && !originalText) {
      return res.status(400).json({ success: false, error: 'กรุณาระบุข้อความคำสั่งการ' });
    }

    const chosenFinalText = (finalText || (selectedVersion === 'ai' ? aiText : originalText) || '').trim();
    const mentionRoleIds = resolveMentionRoleIds({ mentionTarget, env: process.env });
    const channelId = process.env.INCIDENT_CHANNEL_ID || '1567570890084843530';
    const botToken = process.env.DISCORD_TOKEN;

    // 1. สร้าง Record เริ่มต้นใน Supabase
    let logId = crypto.randomUUID();
    let senderRole = 'COMMANDER';
    if (user.isAdmin) senderRole = 'ADMIN';
    else if (user.isTeacher) senderRole = 'TEACHER';
    else if (user.isPresident) senderRole = 'PRESIDENT';
    else if (user.isVicePresident) senderRole = 'VICE_PRESIDENT';

    const logPayload = {
      id: logId,
      sender_discord_id: user.id || 'system',
      sender_name: user.displayName || user.nickname || user.username || 'ผู้ดูแลระบบ',
      sender_role: senderRole,
      category,
      mention_target: mentionTarget,
      original_text: originalText,
      ai_text: aiText,
      selected_version: selectedVersion,
      final_text: chosenFinalText,
      discord_channel_id: channelId,
      acknowledged_officers: []
    };

    try {
      const { data: dbData } = await supabase.from('dispatch_logs').insert(logPayload).select().single();
      if (dbData?.id) logId = dbData.id;
    } catch (dbErr) {
      console.warn('[DISPATCH_DB_WARN] Failed to insert dispatch log into Supabase:', dbErr.message);
    }

    // Always cache locally as resilient fail-safe
    saveDispatchLogToCache({ ...logPayload, id: logId, created_at: new Date().toISOString() });

    // 2. สร้าง Discord REST API payload พร้อมปุ่ม
    const discordPayload = buildDiscordDispatchPayload({
      logId,
      category,
      mentionRoleIds,
      finalText: chosenFinalText,
      senderName: logPayload.sender_name,
      senderRole: logPayload.sender_role,
      selectedVersion,
      acknowledgedCount: 0,
      acknowledgedOfficers: []
    });

    let discordMessageId = null;
    if (botToken && channelId) {
      try {
        const dRes = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
          method: 'POST',
          headers: {
            Authorization: `Bot ${botToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(discordPayload)
        });
        const msgData = await dRes.json();
        if (msgData?.id) {
          discordMessageId = msgData.id;
          saveDispatchLogToCache({ id: logId, discord_message_id: discordMessageId });
          try {
            await supabase.from('dispatch_logs').update({ discord_message_id: discordMessageId }).eq('id', logId);
          } catch (e) {}
        }
      } catch (dErr) {
        console.warn('[DISPATCH_DISCORD_WARN] Failed to send message to Discord:', dErr.message);
      }
    }

    return res.json({
      success: true,
      logId,
      discordMessageId,
      discordDelivered: Boolean(discordMessageId),
      channelId,
      message: discordMessageId
        ? 'ส่งคำสั่งการแจ้งเตือนเข้า Discord เรียบร้อยแล้ว'
        : 'บันทึกคำสั่งการลงระบบสำเร็จ (แต่ยังไม่สามารถส่งเข้า Discord ได้ ตรวจสอบ Channel ID/Bot Token)'
    });
  } catch (err) {
    console.error('[DISPATCH_SEND_ERR]', err);
    return res.status(500).json({ success: false, error: err.message || 'เกิดข้อผิดพลาดในการส่งคำสั่งการ' });
  }
});

app.get('/api/dispatch/history', requireAuth, async (req, res) => {
  try {
    let history = [];
    try {
      const { data, error } = await supabase
        .from('dispatch_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(15);
      if (!error && data && data.length > 0) history = data;
    } catch (e) {}

    // Fallback to local cache if database returned no records or table missing
    if (!history || history.length === 0) {
      history = getDispatchLogsFromCache().slice(0, 15);
    }

    return res.json({ success: true, history });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

  return {
    getDispatchLogsFromCache,
    saveDispatchLogToCache
  };
}

module.exports = { registerDispatchRoutes };
