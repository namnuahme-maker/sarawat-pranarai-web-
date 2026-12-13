const path = require('path');
const {
  verifyAuthToken,
  signAuthToken,
  sanitizeRedirectPath,
  canonicalDutyDay,
  baseDutyDay,
  ROLE_IDS,
  getHeadAndDeputyRoleIds
} = require('../lib/shared_core');

function createAuthMiddleware({ supabase, webRoot }) {
const AUTH_SECRET = process.env.WEBHOOK_SECRET || 'pranarai_secret_sarawat_2026';
const DISCORD_CLIENT_ID = process.env.CLIENT_ID || '1567571996928114898';
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET || '';
const DISCORD_BOT_TOKEN = process.env.DISCORD_TOKEN;
const DISCORD_GUILD_ID = process.env.GUILD_ID || '1567547042207895664';
const LEADERSHIP_DISCORD_ROLE_IDS = new Set(getHeadAndDeputyRoleIds(ROLE_IDS));

function hasLeadershipDiscordRole(roles) {
  return Array.isArray(roles) && roles.some(r => LEADERSHIP_DISCORD_ROLE_IDS.has(String(r)));
}

// Helper: ดึงค่า Cookie จาก Header
function getCookie(req, name) {
  const header = req.headers?.cookie;
  if (!header) return null;
  const match = header.match(new RegExp('(^|;\\s*)' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[2]) : null;
}

// Helper: ตรวจหา User ที่ล็อกอินจาก Cookie หรือ Header
function getUserFromReq(req) {
  // 1. ตรวจสอบจาก Cookie
  const cookieToken = getCookie(req, 'sarawat_auth');
  if (cookieToken) {
    const user = verifyAuthToken(cookieToken);
    if (user) return user;
  }
  // 2. ตรวจสอบจาก Authorization Bearer
  const authHeader = req.headers?.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearerToken = authHeader.substring(7).trim();
    const user = verifyAuthToken(bearerToken);
    if (user) return user;
  }

  // 3. ตรวจสอบจาก query ?auth=/?token= หรือ body.auth (สำหรับลิงก์ตรงจาก Discord / Bodycam / Check-in)
  const queryToken = req.query?.auth || req.query?.token || req.body?.auth || req.body?.token;
  if (queryToken && typeof queryToken === 'string') {
    const user = verifyAuthToken(queryToken.trim());
    if (user) {
      if (user.action === 'bodycam_upload' || user.action === 'attendance_checkin') {
        user.isVerified = true;
        user.isGuildMember = true;
      }
      return user;
    }
  }

  // 4. บน Localhost ข้ามขั้นตอน Login ผ่าน Discord อัตโนมัติ (Dev Mode)
  const host = (req && req.get) ? (req.get('host') || '') : '';
  const isLocalhost = host.includes('localhost') || host.includes('127.0.0.1') || process.env.NODE_ENV === 'development' || !process.env.PORT;
  if (isLocalhost) {
    return {
      id: 'dev_local_admin',
      username: 'Local Developer',
      nickname: 'ผู้ดูแลระบบ (Local Admin)',
      discriminator: '0000',
      avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=256&q=80',
      officialPhoto: null,
      role: 'ADMIN',
      isAdmin: true,
      isTeacher: false,
      isPresident: true,
      isVicePresident: true,
      canManageMembers: true,
      isCommander: true,
      isLeader: true,
      isGuildMember: true,
      roles: ['1567547042207895664'],
      serverNick: '⚡ ผู้ดูแลระบบ (Localhost)',
      rank: 'ผู้ดูแลระบบ'
    };
  }

  return null;
}

// Middleware: บังคับ Login ผ่าน Discord สำหรับ Endpoint หรือหน้าเว็บที่กำหนด
function requireAuth(req, res, next) {
  const user = getUserFromReq(req);
  if (user) {
    // ป้องกัน Single-Purpose Tokens จากการเข้าถึงหน้าหรือ API นอกขอบเขต
    const reqTarget = req.originalUrl || req.path || '';
    if (user.action === 'attendance_checkin') {
      const isSelfieScope = reqTarget.startsWith('/attendance-checkin') ||
        reqTarget.startsWith('/api/attendance/selfie-info') ||
        reqTarget.startsWith('/api/attendance/selfie-submit');
      if (!isSelfieScope) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden: Token สำหรับเช็คชื่อไม่สามารถใช้งานส่วนอื่นได้'
        });
      }
    }
    if (user.action === 'bodycam_upload') {
      const caseMatch = !user.caseId || reqTarget.includes(encodeURIComponent(user.caseId)) || reqTarget.includes(user.caseId);
      const isBodycamScope = (reqTarget.startsWith('/bodycam-upload') || /^\/api\/cases\/[^/]+\/evidence/.test(reqTarget)) && caseMatch;
      if (!isBodycamScope) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden: Token สำหรับอัปโหลด Bodycam สามารถใช้ได้เฉพาะคดีที่กำหนดเท่านั้น'
        });
      }
    }
    req.user = user;
    // หากเข้าใช้งานด้วย ?auth=... (ที่ไม่ใช่ single-purpose token) ให้เซ็ตคุกกี้เซสชัน
    if (req.query?.auth && !getCookie(req, 'sarawat_auth') && !user.action) {
      res.cookie('sarawat_auth', req.query.auth, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 7 * 24 * 60 * 60 * 1000,
        path: '/'
      });
    }
    return next();
  }

  // กรณีเป็นคำขอแบบ API ส่ง 401 Unauthorized JSON
  const isApi = (req.originalUrl && req.originalUrl.startsWith('/api/')) || req.path.startsWith('/api/');
  if (isApi) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'กรุณาเข้าสู่ระบบด้วย Discord ก่อนใช้งาน',
      loginUrl: '/login'
    });
  }

  // กรณีเป็นหน้าเว็บปกติ Redirect ไปหน้า /login พร้อม Return URL
  const returnUrl = sanitizeRedirectPath(req.originalUrl || '/', '/');
  return res.redirect(`/login?redirect=${encodeURIComponent(returnUrl)}`);
}

function isUserAdminOrExec(user) {
  return !!(user && (
    user.isAdmin ||
    user.role === 'ADMIN' ||
    user.isCommander ||
    user.canManageMembers ||
    user.isTeacher ||
    user.role === 'TEACHER' ||
    user.isPresident ||
    user.role === 'PRESIDENT' ||
    user.isVicePresident ||
    user.role === 'VICE_PRESIDENT'
  ));
}

function isUserLeaderOrAdmin(user) {
  return !!(user && (
    isUserAdminOrExec(user) ||
    user.isLeader ||
    hasLeadershipDiscordRole(user.roles)
  ));
}

function canManageShiftLeadership(user) {
  return Boolean(user && (
    user.isAdmin || user.isTeacher || user.isPresident || user.isVicePresident ||
    ['ADMIN', 'TEACHER', 'PRESIDENT', 'VICE_PRESIDENT'].includes(user.role)
  ));
}

function requireAdmin(req, res, next) {
  return requireAuth(req, res, () => {
    if (!isUserAdminOrExec(req.user)) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: สงวนสิทธิ์เฉพาะผู้ดูแลระบบ ครู ประธาน หรือรองประธานเท่านั้น'
      });
    }
    return next();
  });
}

function requireLeaderOrAdmin(req, res, next) {
  return requireAuth(req, res, () => {
    if (!isUserLeaderOrAdmin(req.user)) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: สงวนสิทธิ์เฉพาะหัวหน้าเวร รองหัวหน้าเวร หรือผู้บังคับบัญชาเท่านั้น'
      });
    }
    return next();
  });
}

function requireVerifiedOfficer(req, res, next) {
  return requireAuth(req, res, () => {
    const u = req.user;
    if (!u || (!u.isVerified && !u.isGuildMember && !isUserLeaderOrAdmin(u))) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: สงวนสิทธิ์เฉพาะสารวัตรนักเรียนที่ยืนยันตัวตนแล้วเท่านั้น'
      });
    }
    return next();
  });
}

// Helper: ดึง Base URL ปัจจุบัน
function getBaseUrl(req) {
  const forwardedProto = req.headers['x-forwarded-proto'];
  const protocol = forwardedProto ? forwardedProto.split(',')[0].trim() : (req.secure ? 'https' : req.protocol);
  const host = req.headers['x-forwarded-host'] || req.get('host');
  return `${protocol}://${host}`;
}

// ฟังก์ชันแกนกลาง: ยืนยันตัวตน Discord และตรวจสอบสมาชิกเซิร์ฟเวอร์
async function processDiscordUserLogin(accessToken, res) {
  try {
    // 1. ดึงข้อมูล User จาก Discord API
    const userRes = await fetch('https://discord.com/api/v10/users/@me', {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!userRes.ok) {
      return { success: false, error: 'invalid_token', message: 'Token ไม่ถูกต้องหรือหมดอายุ' };
    }
    const discordUser = await userRes.json();
    const discordId = discordUser.id;

    // 2. ตรวจสอบสมาชิกและยศในเซิร์ฟเวอร์สารวัตร (Discord Guild)
    let guildMember = null;
    let roles = [];
    let isGuildMember = false;
    let serverNick = null;

    if (DISCORD_BOT_TOKEN && DISCORD_GUILD_ID) {
      try {
        const memberRes = await fetch(`https://discord.com/api/v10/guilds/${DISCORD_GUILD_ID}/members/${discordId}`, {
          headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}` }
        });
        if (memberRes.ok) {
          guildMember = await memberRes.json();
          isGuildMember = true;
          roles = guildMember.roles || [];
          serverNick = guildMember.nick;
        } else if (memberRes.status === 404) {
          return {
            success: false,
            error: 'not_in_guild',
            message: `บัญชี Discord (@${discordUser.username}) ไม่ได้อยู่ในเซิร์ฟเวอร์สารวัตรนักเรียน โรงเรียนพระนารายณ์`
          };
        }
      } catch (err) {
        console.warn('[AUTH] Guild member lookup warning:', err.message);
      }
    }

    // 3. ตรวจสอบข้อมูลในฐานข้อมูล Supabase (ตาราง members)
    let memberData = null;
    try {
      const { data } = await supabase
        .from('members')
        .select('*')
        .eq('discord_id', discordId)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (data) memberData = data;
    } catch (e) {}

    let hasShiftLeadership = false;
    if (memberData?.id) {
      try {
        const { data: leadRows } = await supabase
          .from('shift_leadership')
          .select('shift_code, position')
          .eq('member_id', memberData.id)
          .limit(1);
        hasShiftLeadership = Array.isArray(leadRows) && leadRows.length > 0;
      } catch (e) {}
    }

    const roleAdmin = process.env.ROLE_ADMIN || ROLE_IDS.ADMIN;
    const roleTeacher = process.env.ROLE_TEACHER || ROLE_IDS.TEACHER;
    const rolePresident = process.env.ROLE_PRESIDENT || ROLE_IDS.PRESIDENT;
    const roleVicePresident = process.env.ROLE_VICE_PRESIDENT || ROLE_IDS.VICE_PRESIDENT;

    // ตรวจสอบสิทธิ์ผู้ดูแลระบบ (Admin role หรือ Discord Administrator permission)
    const isAdmin = (roleAdmin && roles.includes(roleAdmin)) || 
                    memberData?.role === 'ADMIN' ||
                    (guildMember && (BigInt(guildMember.permissions || '0') & BigInt(0x8)) === BigInt(0x8));
    const isTeacher = (roleTeacher && roles.includes(roleTeacher)) || memberData?.role === 'TEACHER' || memberData?.shift_role === 'TEACHER';
    const isPresident = (rolePresident && roles.includes(rolePresident)) || memberData?.role === 'PRESIDENT';
    const isVicePresident = (roleVicePresident && roles.includes(roleVicePresident)) || memberData?.role === 'VICE_PRESIDENT';
    const isLeader = isAdmin || isTeacher || isPresident || isVicePresident || hasLeadershipDiscordRole(roles) || hasShiftLeadership;
    const isCommander = isAdmin || isPresident;
    const isVerified = roles.includes(ROLE_IDS.VERIFIED) || !!memberData;

    // 🌟 เน้นย้ำ: ดึงรูปโปรไฟล์ที่ผู้ใช้งานส่งในช่องส่งรูป (profile_image_url) มาใช้เป็นหลักอันดับ 1
    const submittedPhoto = memberData?.profile_image_url || memberData?.photo_url || memberData?.profile_photo_url;
    const avatarUrl = submittedPhoto || (discordUser.avatar
      ? `https://cdn.discordapp.com/avatars/${discordId}/${discordUser.avatar}.png?size=256`
      : `https://cdn.discordapp.com/embed/avatars/${(parseInt(discordUser.discriminator || '0') % 5)}.png`);

    const authUser = {
      id: discordId,
      username: discordUser.username,
      displayName: serverNick || (memberData ? `${memberData.first_name} ${memberData.last_name || ''} (${memberData.nickname || ''})`.trim() : (discordUser.global_name || discordUser.username)),
      nickname: memberData?.nickname || serverNick || discordUser.global_name || discordUser.username,
      avatar: avatarUrl,
      officialPhoto: submittedPhoto || null,
      roles: roles,
      isGuildMember,
      isAdmin,
      isTeacher,
      isPresident,
      isVicePresident,
      canManageMembers: isAdmin || isTeacher || isPresident || isVicePresident,
      isCommander,
      isLeader,
      isVerified,
      role: isAdmin ? 'ADMIN' : (isTeacher ? 'TEACHER' : (isPresident ? 'PRESIDENT' : (isVicePresident ? 'VICE_PRESIDENT' : (memberData?.role || 'MEMBER')))),
      dutyId: memberData?.duty_id || null,
      rank: memberData?.rank || (isAdmin ? '⚡ ผู้ดูแลระบบ' : (isTeacher ? '👨‍🏫 ครูที่ปรึกษา' : (isPresident ? 'ประธาน' : (isVicePresident ? 'รองประธาน' : (memberData?.shift_role || 'สารวัตร'))))),
      exp: Math.floor(Date.now() / 1000) + (7 * 24 * 60 * 60) // อายุเซสชัน 7 วัน
    };

    // ฝัง Cookie แบบ HttpOnly ปลอดภัยสูง
    const token = signAuthToken(authUser);
    res.cookie('sarawat_auth', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 60 * 60 * 1000
    });

    return { success: true, user: authUser, token };
  } catch (error) {
    console.error('[AUTH] Login processing error:', error);
    return { success: false, error: 'server_error', message: error.message };
  }
}

  function registerAuthRoutes(app) {
app.get(['/login', '/login.html'], (req, res) => {
  const user = getUserFromReq(req);
  if (user) {
    const safeRedirect = sanitizeRedirectPath(req.query.redirect, '/');
    return res.redirect(safeRedirect);
  }
  res.sendFile(path.join(webRoot, 'public', 'login.html'));
});

// ดึงการตั้งค่า OAuth2 สำหรับ Client-side
app.get('/api/auth/config', (req, res) => {
  const baseUrl = getBaseUrl(req);
  res.json({
    clientId: DISCORD_CLIENT_ID,
    hasClientSecret: !!DISCORD_CLIENT_SECRET,
    redirectUri: `${baseUrl}/auth/discord/callback`
  });
});

// เริ่มกระบวนการ Login (Redirect ไปยัง Discord OAuth2)
app.get('/auth/discord/login', (req, res) => {
  const baseUrl = getBaseUrl(req);
  const redirectUri = `${baseUrl}/auth/discord/callback`;
  const safeRedirect = sanitizeRedirectPath(req.query.redirect, '');
  const state = safeRedirect ? encodeURIComponent(safeRedirect) : '';

  if (DISCORD_CLIENT_SECRET) {
    const discordAuthUrl = `https://discord.com/oauth2/authorize?client_id=${DISCORD_CLIENT_ID}&response_type=code&redirect_uri=${encodeURIComponent(redirectUri)}&scope=identify&state=${state}`;
    return res.redirect(discordAuthUrl);
  } else {
    // โหมด Implicit Grant (ส่งตรงไป /login เพื่อรับ #access_token)
    const tokenRedirectUri = `${baseUrl}/login`;
    const discordAuthUrl = `https://discord.com/oauth2/authorize?client_id=${DISCORD_CLIENT_ID}&response_type=token&redirect_uri=${encodeURIComponent(tokenRedirectUri)}&scope=identify&state=${state}`;
    return res.redirect(discordAuthUrl);
  }
});

// OAuth2 Callback สำหรับ Authorization Code Flow
app.get('/auth/discord/callback', async (req, res) => {
  const { code, state, error, error_description } = req.query;
  if (error || !code) {
    return res.redirect(`/login?error=${encodeURIComponent(error || 'cancelled')}&message=${encodeURIComponent(error_description || '')}`);
  }

  const baseUrl = getBaseUrl(req);
  const redirectUri = `${baseUrl}/auth/discord/callback`;

  try {
    const tokenRes = await fetch('https://discord.com/api/v10/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: DISCORD_CLIENT_ID,
        client_secret: DISCORD_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri
      })
    });

    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      console.error('[AUTH] Token exchange failed:', tokenData);
      return res.redirect('/login?error=token_exchange_failed');
    }

    const loginResult = await processDiscordUserLogin(tokenData.access_token, res);
    if (!loginResult.success) {
      return res.redirect(`/login?error=${encodeURIComponent(loginResult.error)}&message=${encodeURIComponent(loginResult.message || '')}`);
    }

    const decodedState = state ? decodeURIComponent(state) : '/';
    const returnUrl = sanitizeRedirectPath(decodedState, '/');
    return res.redirect(returnUrl);
  } catch (err) {
    console.error('[AUTH] Callback error:', err);
    return res.redirect('/login?error=server_error');
  }
});

// ยืนยันตัวตนด้วย Access Token จาก Implicit Grant Flow
app.post('/api/auth/discord/token', async (req, res) => {
  const { access_token } = req.body;
  if (!access_token) {
    return res.status(400).json({ success: false, error: 'missing_token', message: 'กรุณาระบุ access_token' });
  }

  const loginResult = await processDiscordUserLogin(access_token, res);
  if (!loginResult.success) {
    return res.status(403).json(loginResult);
  }
  return res.json(loginResult);
});

// ตรวจสอบสถานะ User ปัจจุบัน พร้อมซิงค์รูปโปรไฟล์ที่ส่งล่าสุดจาก Supabase
app.get('/api/auth/me', async (req, res) => {
  const user = getUserFromReq(req);
  if (!user) {
    return res.json({
      loggedIn: false,
      user: null
    });
  }

  // ซิงค์รูปโปรไฟล์และสิทธิ์ตำแหน่งล่าสุดจาก Supabase เพื่อให้เป็นปัจจุบันเสมอ Real-time
  try {
    const { data: m, error: mErr } = await supabase
      .from('members')
      .select('id, profile_image_url, nickname, first_name, last_name, duty_id, shift_role, role, grade_class, student_no, phone_number, duty_day')
      .eq('discord_id', user.id)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (mErr) console.warn('Supabase member sync error:', mErr.message);

    if (m) {
      user.memberId = m.id;
      user.firstName = m.first_name;
      user.lastName = m.last_name;
      user.gradeClass = m.grade_class;
      user.studentNo = m.student_no;
      user.phoneNumber = m.phone_number;
      user.dutyDay = m.duty_day;
      user.shiftRole = m.shift_role;
      if (m.profile_image_url) {
        user.avatar = m.profile_image_url;
        user.officialPhoto = m.profile_image_url;
      }
      if (m.nickname) user.nickname = m.nickname;
      if (m.duty_id) user.dutyId = m.duty_id;

      // ⚡ ซิงค์สิทธิ์และยศล่าสุดจาก Supabase ทันที ไม่ต้องรอให้คุกกี้เดิมหมดอายุ
      if (m.role) {
        user.role = m.role;
      }
      const isSysAdmin = m.role === 'ADMIN' || user.isAdmin;
      const isTeacher = m.role === 'TEACHER' || m.shift_role === 'TEACHER' || user.isTeacher;
      const isPres = m.role === 'PRESIDENT' || user.role === 'PRESIDENT';
      const isVP = m.role === 'VICE_PRESIDENT' || user.role === 'VICE_PRESIDENT';
      const { data: leadershipAssignments = [] } = await supabase
        .from('shift_leadership').select('shift_code, position').eq('member_id', m.id);
      const memberShift = baseDutyDay(m.duty_day);
      const memberShiftLeadership = leadershipAssignments.find(a => canonicalDutyDay(a.shift_code) === memberShift);

      user.isAdmin = isSysAdmin;
      user.isTeacher = isTeacher;
      user.isPresident = isPres;
      user.isVicePresident = isVP;
      user.canManageMembers = isSysAdmin || isTeacher || isPres || isVP;
      user.isCommander = isSysAdmin || isPres;
      user.isLeader = isSysAdmin || isTeacher || isPres || isVP || leadershipAssignments.length > 0 || hasLeadershipDiscordRole(user.roles);

      if (isSysAdmin) {
        user.rank = '⚡ ผู้ดูแลระบบ';
        user.serverNick = `⚡ ผู้ดูแลระบบ (${m.nickname || user.username})`;
      } else if (isTeacher) {
        user.rank = '👨‍🏫 ครูที่ปรึกษา';
        user.serverNick = `👨‍🏫 ครูที่ปรึกษา (${m.nickname || user.username})`;
      } else if (isPres) {
        user.rank = '👑 ประธานสารวัตร';
      } else if (isVP) {
        user.rank = '⭐ รองประธานสารวัตร';
      } else if (memberShiftLeadership?.position === 'HEAD') {
        user.rank = `🛡️ หัวหน้าเวร (${memberShift})`;
      } else if (memberShiftLeadership?.position === 'DEPUTY') {
        user.rank = `🎖️ รองหัวหน้าเวร (${memberShift})`;
      } else {
        user.rank = '🛡️ สารวัตรนักเรียน';
      }

      if (m.first_name) {
        user.displayName = `${m.first_name} ${m.last_name || ''} (${m.nickname || ''})`.trim();
      }

      // รีเฟรชคุกกี้เซสชันด้วยยศและสิทธิ์ล่าสุดทันที
      const refreshedToken = signAuthToken(user);
      res.cookie('sarawat_auth', refreshedToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 7 * 24 * 60 * 60 * 1000,
        path: '/'
      });
    }
  } catch (e) {
    console.warn('Sync user data error:', e);
  }

  res.json({
    loggedIn: true,
    user
  });
});

// ออกจากระบบ (Logout)
app.get(['/logout', '/api/auth/logout'], (req, res) => {
  res.clearCookie('sarawat_auth', { path: '/' });
  if (req.path.startsWith('/api/')) {
    return res.json({ success: true, message: 'ออกจากระบบสำเร็จ' });
  }
  return res.redirect('/login');
});

// ป้องกันการเข้าถึงไฟล์ HTML ทุกไฟล์โดยตรงโดยไม่ล็อกอิน (ยกเว้น login, verify, landing)
app.use((req, res, next) => {
  if (req.path.endsWith('.html') && !req.path.includes('login') && !req.path.includes('verify') && !req.path.includes('landing')) {
    return requireAuth(req, res, next);
  }
  next();
});

// ป้องกัน API ภายในทั้งหมดด้วย Discord Auth (ยกเว้น Auth/Verify/Crop/DriveProxy/Selfie-Token/PhotoBg/SystemVersion และ GAS Lost-Found Claims Webhook)
app.use('/api', (req, res, next) => {
  if (
    req.path === '/system/version' ||
    req.path.startsWith('/system/version') ||
    req.path.startsWith('/auth') ||
    req.path.startsWith('/verify') ||
    req.path.startsWith('/crop') ||
    req.path.startsWith('/photo/colab-heartbeat') ||
    req.path.startsWith('/photo/bg-engine-status') ||
    req.path.startsWith('/photo/remove-bg') ||
    req.path.startsWith('/drive-proxy') ||
    req.path.startsWith('/attendance/selfie-info') ||
    req.path.startsWith('/attendance/selfie-submit') ||
    (req.method === 'POST' && (req.path === '/lost-found/claims' || req.path.startsWith('/lost-found/claims')))
  ) {
    return next();
  }
  return requireAuth(req, res, next);
});
  }

  return {
    DISCORD_CLIENT_ID,
    DISCORD_CLIENT_SECRET,
    DISCORD_BOT_TOKEN,
    DISCORD_GUILD_ID,
    getCookie,
    getUserFromReq,
    requireAuth,
    isUserAdminOrExec,
    isUserLeaderOrAdmin,
    canManageShiftLeadership,
    hasLeadershipDiscordRole,
    requireAdmin,
    requireLeaderOrAdmin,
    requireVerifiedOfficer,
    getBaseUrl,
    processDiscordUserLogin,
    registerAuthRoutes
  };
}

module.exports = { createAuthMiddleware };
