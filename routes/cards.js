const fs = require('fs');
const path = require('path');

function registerCardRoutes(app, { supabase, auth, uploadToGoogleDrive, downloadFromGoogleDrive, webRoot }) {
  const { requireLeaderOrAdmin } = auth;

const CONFIG_PATHS = [
  path.join(webRoot, 'card_layout_config.json'),
  path.join(webRoot, '..', 'card_layout_config.json'),
  path.join(webRoot, '..', 'bot', 'card_layout_config.json')
];

let cachedLayoutConfig = null;

async function syncLayoutConfigFromSupabase() {
  try {
    const { data, error } = await supabase.storage
      .from('sarawat-photos')
      .download('card-templates/card_layout_config.json');
    if (data && !error) {
      const text = await data.text();
      const parsed = JSON.parse(text);
      if (parsed && parsed.elements) {
        cachedLayoutConfig = parsed;
        for (const p of CONFIG_PATHS) {
          try {
            const dir = path.dirname(p);
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(p, JSON.stringify(parsed, null, 2), 'utf8');
          } catch (e) {}
        }
        console.log('[CARD TEMPLATE] Synced template config from Supabase Storage.');
        return parsed;
      }
    }
  } catch (err) {
    console.warn('[CARD TEMPLATE] Supabase download notice:', err.message);
  }
  return null;
}

function getLayoutConfig() {
  if (cachedLayoutConfig && cachedLayoutConfig.elements) {
    return cachedLayoutConfig;
  }
  let config = null;
  for (const p of CONFIG_PATHS) {
    if (fs.existsSync(p)) {
      try {
        config = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (config && config.elements) break;
      } catch (e) {}
    }
  }

  // หากไม่มีคอนฟิก ให้สร้างค่าเริ่มต้นพร้อมรูปพื้นหลังถาวร
  if (!config) {
    config = {
      canvas: {
        width: 430,
        height: 680,
        backgroundColor: "#ffffff",
        backgroundImage: "/assets/card-templates/default_card_bg.png"
      },
      elements: {}
    };
  }

  // ป้องกันรูปพื้นหลังหาย: หากมี gdrive_file_id ให้อ่านผ่าน Google Drive Proxy เสมอ
  if (config.canvas) {
    if (config.canvas.gdrive_file_id) {
      config.canvas.backgroundImage = `/api/drive-proxy/${config.canvas.gdrive_file_id}`;
    } else if (config.canvas.supabase_url) {
      config.canvas.backgroundImage = config.canvas.supabase_url;
    } else if (!config.canvas.backgroundImage || config.canvas.backgroundImage === '') {
      config.canvas.backgroundImage = "/assets/card-templates/default_card_bg.png";
    }
  }

  // ป้องกันตราโรงเรียนตกหล่น
  if (config.elements && !config.elements.schoolEmblem) {
    config.elements.schoolEmblem = {
      id: "schoolEmblem",
      name: "ตราโรงเรียนพระนารายณ์",
      type: "image",
      src: "/assets/school_emblem.png",
      left: 315,
      top: 568,
      width: 78,
      height: 98,
      opacity: 1,
      angle: 0
    };
  }

  cachedLayoutConfig = config;
  return config;
}

// Helper: บันทึกคอนฟิกลงทุกไฟล์เป้าหมาย + Supabase Storage
async function saveLayoutConfig(payload) {
  payload.updated_at = new Date().toISOString();
  cachedLayoutConfig = payload;

  for (const p of CONFIG_PATHS) {
    try {
      const dir = path.dirname(p);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(p, JSON.stringify(payload, null, 2), 'utf8');
    } catch (e) {}
  }

  // ซิงค์ไปยัง Supabase Storage แบบถาวร
  try {
    const jsonBuf = Buffer.from(JSON.stringify(payload, null, 2), 'utf8');
    await supabase.storage
      .from('sarawat-photos')
      .upload('card-templates/card_layout_config.json', jsonBuf, {
        contentType: 'application/json',
        upsert: true
      });
  } catch (sbEx) {
    console.warn('[CARD TEMPLATE] Supabase storage upload warning:', sbEx.message);
  }
}

app.get('/api/card-template', async (req, res) => {
  if (!cachedLayoutConfig) {
    await syncLayoutConfigFromSupabase();
  }
  const config = getLayoutConfig();
  if (config) {
    return res.json({ success: true, config });
  }
  res.status(404).json({ success: false, message: 'Template configuration not found' });
});

app.post('/api/card-template', requireLeaderOrAdmin, async (req, res) => {
  try {
    const payload = req.body;
    if (!payload || !payload.canvas) {
      return res.status(400).json({ success: false, message: 'Invalid config payload' });
    }

    // จัดการรูปภาพพื้นหลัง: หากส่งมาเป็น base64 ให้แตกไฟล์และสำรองเข้า Google Drive + พื้นที่ถาวร
    if (payload.canvas.backgroundImage && typeof payload.canvas.backgroundImage === 'string' && payload.canvas.backgroundImage.startsWith('data:image')) {
      try {
        const base64Data = payload.canvas.backgroundImage.replace(/^data:image\/\w+;base64,/, '');
        const buffer = Buffer.from(base64Data, 'base64');
        const templateDir = path.join(webRoot, 'public', 'assets', 'card-templates');
        if (!fs.existsSync(templateDir)) fs.mkdirSync(templateDir, { recursive: true });

        // 1. บันทึกลง Disk ในเครื่อง
        const customPath = path.join(templateDir, 'custom_card_bg.png');
        fs.writeFileSync(customPath, buffer);

        // 2. ซิงค์ไปยัง bot/assets ด้วย
        try {
          const botTemplateDir = path.join(webRoot, '..', 'bot', 'assets', 'card-templates');
          if (!fs.existsSync(botTemplateDir)) fs.mkdirSync(botTemplateDir, { recursive: true });
          fs.writeFileSync(path.join(botTemplateDir, 'custom_card_bg.png'), buffer);
        } catch (botErr) {}

        // 3. สำรองเข้า Google Drive อัตโนมัติ (ป้องกัน Render รีสตาร์ทแล้วหาย)
        try {
          const gdriveRes = await uploadToGoogleDrive(buffer, `sarawat_card_bg_${Date.now()}.png`, {
            category: 'card-template',
            mimeType: 'image/png',
            description: 'Sarawat ID Card Background Template'
          });
          if (gdriveRes && gdriveRes.success) {
            payload.canvas.gdrive_file_id = gdriveRes.fileId;
            payload.canvas.gdrive_url = gdriveRes.webViewLink;
          }
        } catch (gdErr) {
          console.warn('[CARD TEMPLATE] Google Drive backup notice:', gdErr.message);
        }

        // 4. สำรองเข้า Supabase Storage ถ้ามี
        try {
          const { error: sbErr } = await supabase.storage
            .from('sarawat-photos')
            .upload('card-templates/custom_card_bg.png', buffer, {
              contentType: 'image/png',
              upsert: true
            });
          if (!sbErr) {
            const { data: { publicUrl } } = supabase.storage.from('sarawat-photos').getPublicUrl('card-templates/custom_card_bg.png');
            payload.canvas.supabase_url = publicUrl;
          }
        } catch (sbEx) {}

        if (payload.canvas.gdrive_file_id) {
          payload.canvas.backgroundImage = `/api/drive-proxy/${payload.canvas.gdrive_file_id}`;
        } else if (payload.canvas.supabase_url) {
          payload.canvas.backgroundImage = payload.canvas.supabase_url;
        } else {
          payload.canvas.backgroundImage = '/assets/card-templates/custom_card_bg.png';
        }
      } catch (saveErr) {
        console.warn('[CARD TEMPLATE] Image parse error:', saveErr.message);
      }
    }

    await saveLayoutConfig(payload);
    res.json({ success: true, message: 'Layout template saved successfully', config: payload });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// API: อัปโหลดรูปพื้นหลังโดยตรง พร้อมสำรองขึ้น Google Drive และเก็บเป็นเทมเพลตถาวร
app.post('/api/card-template/upload-background', requireLeaderOrAdmin, async (req, res) => {
  try {
    const { imageBase64 } = req.body;
    if (!imageBase64 || typeof imageBase64 !== 'string') {
      return res.status(400).json({ success: false, message: 'Image base64 data required' });
    }

    const base64Data = imageBase64.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(base64Data, 'base64');

    const templateDir = path.join(webRoot, 'public', 'assets', 'card-templates');
    if (!fs.existsSync(templateDir)) fs.mkdirSync(templateDir, { recursive: true });
    fs.writeFileSync(path.join(templateDir, 'custom_card_bg.png'), buffer);

    // ซิงค์ไปยัง bot ด้วย
    try {
      const botTemplateDir = path.join(webRoot, '..', 'bot', 'assets', 'card-templates');
      if (!fs.existsSync(botTemplateDir)) fs.mkdirSync(botTemplateDir, { recursive: true });
      fs.writeFileSync(path.join(botTemplateDir, 'custom_card_bg.png'), buffer);
    } catch (e) {}

    let gdriveId = null;
    let gdriveUrl = null;
    try {
      const gRes = await uploadToGoogleDrive(buffer, `sarawat_card_bg_${Date.now()}.png`, {
        category: 'card-template',
        mimeType: 'image/png',
        description: 'Uploaded Card Background Template'
      });
      if (gRes && gRes.success) {
        gdriveId = gRes.fileId;
        gdriveUrl = gRes.webViewLink;
      }
    } catch (gdEx) {
      console.warn('[CARD-BG-UPLOAD] Google Drive warning:', gdEx.message);
    }

    // 2. สำรองขึ้น Supabase Storage sarawat-photos ถาวร
    let supabaseUrl = null;
    try {
      const { error: sErr } = await supabase.storage
        .from('sarawat-photos')
        .upload('card-templates/custom_card_bg.png', buffer, {
          contentType: 'image/png',
          upsert: true
        });
      if (!sErr) {
        const { data: { publicUrl } } = supabase.storage.from('sarawat-photos').getPublicUrl('card-templates/custom_card_bg.png');
        supabaseUrl = publicUrl;
      }
    } catch (sErr) {}

    // อัปเดตคอนฟิก
    const currentConfig = getLayoutConfig();
    if (!currentConfig.canvas) currentConfig.canvas = { width: 430, height: 680, backgroundColor: "#ffffff" };
    if (gdriveId) {
      currentConfig.canvas.backgroundImage = `/api/drive-proxy/${gdriveId}`;
      currentConfig.canvas.gdrive_file_id = gdriveId;
      currentConfig.canvas.gdrive_url = gdriveUrl;
    } else if (supabaseUrl) {
      currentConfig.canvas.backgroundImage = supabaseUrl;
      currentConfig.canvas.supabase_url = supabaseUrl;
    } else {
      currentConfig.canvas.backgroundImage = '/assets/card-templates/custom_card_bg.png';
    }
    if (supabaseUrl) currentConfig.canvas.supabase_url = supabaseUrl;
    saveLayoutConfig(currentConfig);

    res.json({
      success: true,
      message: 'Card background uploaded and saved to Google Drive successfully',
      url: currentConfig.canvas.backgroundImage,
      gdriveFileId: gdriveId,
      gdriveUrl: gdriveUrl,
      supabaseUrl: supabaseUrl
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// API: ดึงรายการเทมเพลตและรูปพื้นหลังที่มีให้เลือก (Default, Custom, Google Drive)
app.get('/api/card-template/templates', (req, res) => {
  const config = getLayoutConfig();
  const templates = [
    {
      id: 'default',
      name: 'เทมเพลตมาตรฐานทางการ (ถาวร)',
      url: '/assets/card-templates/default_card_bg.png',
      isDefault: true
    }
  ];

  const customPath = path.join(webRoot, 'public', 'assets', 'card-templates', 'custom_card_bg.png');
  if (fs.existsSync(customPath)) {
    templates.push({
      id: 'custom',
      name: 'เทมเพลตกำหนดเองล่าสุด (Local/Server)',
      url: '/assets/card-templates/custom_card_bg.png',
      isCurrent: config.canvas && config.canvas.backgroundImage === '/assets/card-templates/custom_card_bg.png'
    });
  }

  if (config.canvas && config.canvas.gdrive_file_id) {
    templates.push({
      id: 'gdrive',
      name: 'เทมเพลตสำรองบน Google Drive',
      url: `/api/drive-proxy/${config.canvas.gdrive_file_id}`,
      fileId: config.canvas.gdrive_file_id,
      webViewLink: config.canvas.gdrive_url
    });
  }

  res.json({ success: true, templates, activeBackground: (config.canvas && config.canvas.backgroundImage) || '/assets/card-templates/default_card_bg.png' });
});

// API: โหลดรูปพื้นหลังเทมเพลตจาก Google Drive
app.post('/api/card-template/load-from-drive', requireLeaderOrAdmin, async (req, res) => {
  try {
    const { fileId, driveUrl } = req.body;
    const targetId = fileId || driveUrl;
    if (!targetId) {
      return res.status(400).json({ success: false, message: 'Google Drive file ID or URL required' });
    }

    const dl = await downloadFromGoogleDrive(targetId);
    if (!dl.success || !dl.buffer) {
      return res.status(404).json({ success: false, message: dl.error || 'Failed to download from Google Drive' });
    }

    const templateDir = path.join(webRoot, 'public', 'assets', 'card-templates');
    if (!fs.existsSync(templateDir)) fs.mkdirSync(templateDir, { recursive: true });
    fs.writeFileSync(path.join(templateDir, 'custom_card_bg.png'), dl.buffer);

    // อัปเดตคอนฟิก
    const currentConfig = getLayoutConfig();
    if (!currentConfig.canvas) currentConfig.canvas = { width: 430, height: 680, backgroundColor: "#ffffff" };
    currentConfig.canvas.backgroundImage = `/api/drive-proxy/${dl.fileId || targetId}`;
    currentConfig.canvas.gdrive_file_id = dl.fileId || targetId;
    currentConfig.canvas.gdrive_url = `https://drive.google.com/file/d/${dl.fileId || targetId}/view`;
    saveLayoutConfig(currentConfig);

    res.json({
      success: true,
      message: 'Template loaded from Google Drive successfully',
      url: `/api/drive-proxy/${dl.fileId || targetId}`,
      fileId: dl.fileId || targetId,
      gdriveUrl: currentConfig.canvas.gdrive_url
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// API: ตัวกลางดึงรูปจาก Google Drive (Proxy เพื่อหลบปัญหา CORS ในบราวเซอร์)
app.get('/api/drive-proxy/:fileId', async (req, res) => {
  try {
    const { fileId } = req.params;
    const dl = await downloadFromGoogleDrive(fileId);
    if (dl.success && dl.buffer) {
      res.setHeader('Content-Type', dl.mimeType || 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('Access-Control-Allow-Origin', '*');
      return res.send(dl.buffer);
    }
    res.status(404).json({ success: false, message: 'File not found on Google Drive' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

  return {
    syncLayoutConfigFromSupabase,
    getLayoutConfig,
    saveLayoutConfig
  };
}

module.exports = { registerCardRoutes };
