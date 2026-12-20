const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const {
  canonicalDutyDay,
  baseDutyDay,
  canonicalDutyId,
  getWebDashboardUrl,
  getCurrentQuarterAndYear
} = require('../lib/shared_core');
const {
  KPI_DEFINITIONS,
  getBangkokDateStr,
  formatBangkokTime,
  formatThaiDateShort,
  buildPeriodMeta,
  isDateWithinRange,
  computeDutyAttendanceRate,
  computeOnTimeRate,
  computeForceReadiness,
  resolvePrivacyRole,
  canRevealSensitivePii,
  sanitizeCaseForList,
  sanitizeOrgMemberForOverview
} = require('../lib/p0_metrics_privacy');

const VERSION_FILE = path.join(path.resolve(__dirname, '..'), 'version.json');
const DEFAULT_VERSION_META = {
  osName: 'SARAWAT PRANARAI OS',
  version: 'v2.8.0',
  updatedAt: '2026-12-21T00:55:00+07:00',
  updateStartDate: '2026-11-06',
  updateEndDate: '2026-12-21',
  releaseNotes: 'P0 KPI & Privacy Audit, Multi-Page A4 Brief, Global Action Loader & Camera Capture UX'
};

function readVersionMeta() {
  try {
    if (fs.existsSync(VERSION_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return { ...DEFAULT_VERSION_META, ...parsed };
      }
    }
  } catch (e) {}
  return { ...DEFAULT_VERSION_META };
}

function resolveDateRange(preset = 'month', startDate = null, endDate = null) {
  return buildPeriodMeta({ preset, startDate, endDate });
}

function registerAnalyticsRoutes(app, {
  supabase,
  auth,
  getAttendanceData,
  getCasesCache,
  getLostFoundData = () => ({ items: [] }),
  getAcademicPeriod = () => null,
  fallbackRosters = {}
}) {
  const { canManageShiftLeadership, requireAuth } = auth;

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'sarawat-pranarai-web',
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  });
});

app.get('/api/system/version', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  return res.json({
    success: true,
    ...readVersionMeta()
  });
});

// -------------------------------------------------------------
// 2. API: สรุปสถิติภาพรวม (KPI Metrics)
// -------------------------------------------------------------
app.get('/api/stats', async (req, res) => {
  try {
    const { count: totalMembers } = await supabase.from('members').select('*', { count: 'exact', head: true });
    const { count: activeMembers } = await supabase.from('members').select('*', { count: 'exact', head: true }).eq('status', 'ACTIVE');
    const { count: pendingMembers } = await supabase.from('members').select('*', { count: 'exact', head: true }).eq('status', 'PENDING_APPROVAL');

    const { count: totalCases } = await supabase.from('cases').select('*', { count: 'exact', head: true });
    const { count: pendingCases } = await supabase.from('cases').select('*', { count: 'exact', head: true }).eq('status', 'PENDING');
    const { count: resolvedCases } = await supabase.from('cases').select('*', { count: 'exact', head: true }).eq('status', 'RESOLVED');

    // สถิติกำลังพลแยกตามผลัดเวร
    const { data: shiftData } = await supabase.from('members').select('duty_day').eq('status', 'ACTIVE');
    const shiftCounts = {
      M: 0, MS: 0,
      T: 0, TS: 0,
      W: 0, WS: 0,
      Th: 0, ThS: 0,
      F: 0, FS: 0,
      S: 0
    };

    (shiftData || []).forEach(row => {
      const code = canonicalDutyDay(row.duty_day);
      if (shiftCounts[code] !== undefined) {
        shiftCounts[code]++;
      } else {
        shiftCounts[code] = (shiftCounts[code] || 0) + 1;
      }
    });

    // สถิติการขอลาเวร (Leave Requests) จากฐานข้อมูล Supabase
    let totalLeaves = 0;
    let pendingLeaves = 0;
    let todayLeavesCount = 0;
    const leaveTypes = {
      sick: 0,        // ลาป่วย
      personal: 0,    // ลากิจ
      activity: 0,    // กิจกรรมโรงเรียน/แข่งขัน
      other: 0        // อื่นๆ
    };

    // สถิติแนวโน้มย้อนหลัง 7 วัน
    const weeklyTrend = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const iso = d.toISOString().slice(0, 10);
      const dayNames = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
      weeklyTrend.push({
        date: iso,
        dayLabel: dayNames[d.getDay()],
        count: 0
      });
    }

    try {
      const { count: cLeaves } = await supabase.from('leave_requests').select('*', { count: 'exact', head: true });
      totalLeaves = cLeaves || 0;

      const { count: pLeaves } = await supabase.from('leave_requests').select('*', { count: 'exact', head: true }).eq('status', 'PENDING');
      pendingLeaves = pLeaves || 0;

      const { data: allLeaves } = await supabase.from('leave_requests')
        .select('leave_date, leave_type, created_at')
        .order('created_at', { ascending: false })
        .limit(100);

      const todayBkk = getBangkokDateStr(0);
      const todayParts = todayBkk.split('-');
      const thaiMonths = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
      const todayThaiPattern = `${Number(todayParts[2])} ${thaiMonths[Math.max(0, Number(todayParts[1]) - 1)]}`;

      (allLeaves || []).forEach(l => {
        // นับยอดลาวันนี้ตามเวลาไทย (UTC+7)
        if ((l.leave_date && l.leave_date.includes(todayThaiPattern)) ||
            (l.created_at && isDateWithinRange(l.created_at, todayBkk, todayBkk))) {
          todayLeavesCount++;
        }

        // จัดหมวดหมู่ประเภทการลา
        const t = (l.leave_type || '').toLowerCase();
        if (t.includes('ป่วย') || t.includes('sick')) {
          leaveTypes.sick++;
        } else if (t.includes('กิจ') || t.includes('personal')) {
          leaveTypes.personal++;
        } else if (t.includes('กิจกรรม') || t.includes('แข่ง') || t.includes('activity')) {
          leaveTypes.activity++;
        } else {
          leaveTypes.other++;
        }

        // จับคู่ลงในแนวโน้ม 7 วัน
        if (l.created_at) {
          const itemDate = l.created_at.slice(0, 10);
          const trendItem = weeklyTrend.find(w => w.date === itemDate);
          if (trendItem) trendItem.count++;
        }
      });
    } catch (e) {
      console.warn('[WEB] Cannot query leave_requests:', e.message);
    }

    const syncedAt = new Date().toISOString();
    const todayDate = getBangkokDateStr(0);
    const forceReadiness = computeForceReadiness({
      active: activeMembers || 0,
      total: totalMembers || 0,
      todayLeaves: todayLeavesCount
    });

    res.json({
      success: true,
      members: {
        total: totalMembers || 0,
        active: activeMembers || 0,
        pending: pendingMembers || 0
      },
      cases: {
        total: totalCases || 0,
        pending: pendingCases || 0,
        investigating: Math.max(0, (totalCases || 0) - (pendingCases || 0) - (resolvedCases || 0)),
        resolved: resolvedCases || 0
      },
      leaves: {
        total: totalLeaves,
        today: todayLeavesCount,
        todayCount: todayLeavesCount,
        pending: pendingLeaves,
        types: leaveTypes,
        trend: weeklyTrend
      },
      forceReadiness,
      shifts: shiftCounts,
      meta: {
        syncedAt,
        syncedAtBangkok: formatBangkokTime(syncedAt),
        todayDate,
        todayDateTh: formatThaiDateShort(todayDate),
        period: 'snapshot_today_bkk',
        definitions: KPI_DEFINITIONS
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function collectAnalyticsOverview({ startDate = null, endDate = null, preset = 'all', reqUser = null } = {}) {
    const period = buildPeriodMeta({ preset, startDate, endDate });
    const effStart = period.startDate;
    const effEnd = period.endDate;
    // 1. Fetch Members (เฉพาะสมาชิกสถานะ ACTIVE ที่ได้รับการอนุมัติแล้วเท่านั้น)
    let members = [];
    try {
      const { data: mData, error: mErr } = await supabase
        .from('members')
        .select('*')
        .eq('status', 'ACTIVE')
        .order('duty_id', { ascending: true });
      if (!mErr && Array.isArray(mData) && mData.length > 0) {
        // กรองตัดชื่อ-นามสกุลซ้ำซ้อน (Deduplication)
        const seenNames = new Set();
        members = mData.filter(m => {
          const key = `${(m.first_name || '').trim()} ${(m.last_name || '').trim()}`;
          if (seenNames.has(key)) return false;
          seenNames.add(key);
          return true;
        });
      }
    } catch (e) {}

    if (members.length === 0) {
      members = Object.entries(fallbackRosters || {}).flatMap(([shift, list]) => 
        list.map((m, idx) => ({
          ...m,
          duty_day: shift,
          is_head: idx === 0,
          is_deputy: idx === 1
        }))
      );
    }

    // 2. Fetch Attendance Records
    let attendance = [];
    try {
      let q = supabase.from('attendance_records').select('*');
      if (effStart) q = q.gte('duty_date', effStart);
      if (effEnd) q = q.lte('duty_date', effEnd);
      const { data: aData, error: aErr } = await q;
      if (!aErr && Array.isArray(aData)) {
        attendance = aData.filter(r => isDateWithinRange(r.duty_date, effStart, effEnd));
      }
    } catch (e) {}

    const localDb = getAttendanceData();
    if (attendance.length === 0 && localDb.records && localDb.records.length > 0) {
      attendance = localDb.records.filter(r => isDateWithinRange(r.duty_date, effStart, effEnd));
    }

    // 3. Fetch Leave Requests
    let leaves = [];
    try {
      const { data: allLeaves, error: lErr } = await supabase
        .from('leave_requests')
        .select('*, members(duty_id, first_name, last_name, nickname, duty_day, grade_class)')
        .order('created_at', { ascending: false });

      if (!lErr && Array.isArray(allLeaves)) {
        leaves = allLeaves.filter(l => isDateWithinRange(l.created_at, effStart, effEnd));
      }
    } catch (e) {
      console.warn('[ANALYTICS] Leave requests query warning:', e.message);
    }

    // 4. Fetch Cases (Bangkok +07:00 boundaries)
    let cases = [];
    try {
      let cq = supabase.from('cases').select('*').order('incident_date_time', { ascending: false });
      if (effStart) cq = cq.gte('incident_date_time', `${effStart}T00:00:00+07:00`);
      if (effEnd) cq = cq.lte('incident_date_time', `${effEnd}T23:59:59+07:00`);
      const { data: cData, error: cErr } = await cq;
      if (cErr) {
        console.warn('[ANALYTICS] Cases query warning:', cErr.message);
        const { data: fbData } = await supabase.from('cases').select('*').order('created_at', { ascending: false });
        if (Array.isArray(fbData)) {
          cases = fbData.filter(c => isDateWithinRange(c.incident_date_time || c.created_at, effStart, effEnd));
        }
      } else if (Array.isArray(cData)) {
        cases = cData.filter(c => isDateWithinRange(c.incident_date_time || c.created_at, effStart, effEnd));
      }
    } catch (e) {
      console.warn('[ANALYTICS] Cases error:', e.message);
    }

    // Fallback: ดึงจาก Cases Cache หากยังไม่มีข้อมูลจาก Supabase (กรองตามช่วงวันเดียวกันเสมอ)
    if (cases.length === 0) {
      const cachedCases = getCasesCache();
      cases = cachedCases.filter(c => isDateWithinRange(c.incident_date_time || c.created_at, effStart, effEnd));
    }

    // 5. Fetch Lost & Found Items (Bangkok +07:00 boundaries)
    let lostItems = [];
    try {
      let iq = supabase.from('lost_items').select('*').order('created_at', { ascending: false });
      if (effStart) iq = iq.gte('created_at', `${effStart}T00:00:00+07:00`);
      if (effEnd) iq = iq.lte('created_at', `${effEnd}T23:59:59+07:00`);
      const { data: iData, error: iErr } = await iq;
      if (!iErr && Array.isArray(iData)) {
        lostItems = iData.filter(it => isDateWithinRange(it.created_at || it.found_date, effStart, effEnd));
      }
    } catch (e) {}

    if (lostItems.length === 0) {
      try {
        const localLf = getLostFoundData();
        lostItems = (localLf?.items || []).filter(it => isDateWithinRange(it.created_at || it.found_date, effStart, effEnd));
      } catch (e) {}
    }

    // 6. Aggregate Member Metrics
    const memberMap = {};
    members.forEach(m => {
      if (!m.duty_id) return;
      const normId = canonicalDutyId(m.duty_id);
      memberMap[normId] = {
        id: m.id || normId,
        duty_id: normId,
        name: `${m.first_name || ''} ${m.last_name || ''}`.trim() || normId,
        nickname: m.nickname || '',
        class_room: m.grade_class || m.room || '',
        duty_day: canonicalDutyDay(m.duty_day) || 'M',
        role: m.role || 'MEMBER',
        shift_role: m.shift_role || 'OFFICER',
        is_head: !!m.is_head,
        is_deputy: !!m.is_deputy,
        photo_url: m.profile_image_url || m.photo_url || '',
        present_count: 0,
        late_count: 0,
        leave_count: 0,
        absent_count: 0,
        total_attendance: 0,
        leave_types: {}
      };
    });

    attendance.forEach(rec => {
      // 🛡️ บันทึกเฉพาะสารวัตรที่มีตัวตนจริงในฐานข้อมูล members เท่านั้น ป้องกัน duty_id ผีแปลกปลอมโผล่บน Leaderboard
      const normRecId = canonicalDutyId(rec.duty_id);
      if (!normRecId || !memberMap[normRecId]) {
        return;
      }
      const st = rec.status;
      memberMap[normRecId].total_attendance++;
      if (st === 'PRESENT') memberMap[normRecId].present_count++;
      else if (st === 'LATE') memberMap[normRecId].late_count++;
      else if (st === 'LEAVE') memberMap[normRecId].leave_count++;
      else if (st === 'ABSENT') memberMap[normRecId].absent_count++;
    });

    leaves.forEach(l => {
      const dutyId = canonicalDutyId((l.members && l.members.duty_id) ? l.members.duty_id : l.duty_id);
      if (dutyId && memberMap[dutyId]) {
        const lType = l.leave_type || 'ขอลา';
        memberMap[dutyId].leave_types[lType] = (memberMap[dutyId].leave_types[lType] || 0) + 1;
        if (attendance.length === 0) {
          memberMap[dutyId].leave_count++;
          memberMap[dutyId].total_attendance++;
        }
      }
    });

    const attendanceLeaveCount = attendance.filter(r => r.status === 'LEAVE').length;
    const leaveRequestsCount = leaves.length;
    let totalAttendance = attendance.length;
    let totalPresent = attendance.filter(r => r.status === 'PRESENT').length;
    let totalLate = attendance.filter(r => r.status === 'LATE').length;
    let totalLeave = attendanceLeaveCount;
    let totalAbsent = attendance.filter(r => r.status === 'ABSENT').length;

    const dutyRate = computeDutyAttendanceRate({
      present: totalPresent,
      late: totalLate,
      leave: totalLeave,
      absent: totalAbsent
    });
    const onTimeRate = computeOnTimeRate({
      present: totalPresent,
      late: totalLate,
      leave: totalLeave,
      absent: totalAbsent
    });

    const leaveReconciliationNote = (attendanceLeaveCount !== leaveRequestsCount && (attendanceLeaveCount > 0 || leaveRequestsCount > 0))
      ? `หมายเหตุ: บันทึกเวรสถานะลา ${attendanceLeaveCount} ครั้ง • คำร้องลาในระบบ ${leaveRequestsCount} ใบ`
      : null;

    const readinessRate = dutyRate.rate;

    const shiftStats = {
      M: { present: 0, late: 0, leave: 0, absent: 0 },
      T: { present: 0, late: 0, leave: 0, absent: 0 },
      W: { present: 0, late: 0, leave: 0, absent: 0 },
      Th: { present: 0, late: 0, leave: 0, absent: 0 },
      F: { present: 0, late: 0, leave: 0, absent: 0 }
    };
    attendance.forEach(r => {
      const normRecId = canonicalDutyId(r.duty_id);
      const sh = baseDutyDay(canonicalDutyDay(r.shift_code || (memberMap[normRecId] ? memberMap[normRecId].duty_day : 'M')));
      if (shiftStats[sh]) {
        if (r.status === 'PRESENT') shiftStats[sh].present++;
        else if (r.status === 'LATE') shiftStats[sh].late++;
        else if (r.status === 'LEAVE') shiftStats[sh].leave++;
        else if (r.status === 'ABSENT') shiftStats[sh].absent++;
      }
    });

    const leaveTypes = { 'ลาป่วย': 0, 'ลากิจ': 0, 'ลากิจกรรม': 0, 'อื่นๆ': 0 };
    leaves.forEach(l => {
      const t = l.leave_type || '';
      if (t.includes('ป่วย')) leaveTypes['ลาป่วย']++;
      else if (t.includes('กิจ') && !t.includes('กรรม')) leaveTypes['ลากิจ']++;
      else if (t.includes('กรรม') || t.includes('แข่ง')) leaveTypes['ลากิจกรรม']++;
      else leaveTypes['อื่นๆ']++;
    });

    // 🛡️ ตรวจสอบความสอดคล้องกับสถิติ attendance:
    // หากมียอดรวมการลาในรอบเวรมากกว่าจำนวนใบลาในระบบ ให้กระจายส่วนต่างเข้า 'อื่นๆ'
    const totalCountedLeaves = Object.values(leaveTypes).reduce((a, b) => a + b, 0);
    const attLeaveCount = attendance.filter(r => r.status === 'LEAVE').length;
    if (attLeaveCount > totalCountedLeaves) {
      leaveTypes['อื่นๆ'] += (attLeaveCount - totalCountedLeaves);
    }

    const leaderboard = Object.values(memberMap)
      .map(m => {
        const topType = Object.entries(m.leave_types).sort((a,b) => b[1]-a[1])[0];
        return {
          ...m,
          total_penalties: m.leave_count + m.late_count + m.absent_count,
          frequent_leave_type: topType ? topType[0] : (m.leave_count > 0 ? 'ลากิจ/ป่วย' : '-')
        };
      })
      .sort((a, b) => {
        if (b.leave_count !== a.leave_count) return b.leave_count - a.leave_count;
        if (b.absent_count !== a.absent_count) return b.absent_count - a.absent_count;
        return b.late_count - a.late_count;
      });

    let leadershipAssignments = [];
    try {
      const { data: leadership } = await supabase
        .from('shift_leadership')
        .select('shift_code, position, member_id');
      if (Array.isArray(leadership)) leadershipAssignments = leadership;
    } catch (e) {}

    const SHIFT_TITLES = {
      M: { name: 'เวรวันจันทร์', color: 'amber', dutyDesc: 'ควบคุมแถวเข้าแถวเคารพธงชาติ & จุดประตู 1' },
      T: { name: 'เวรวันอังคาร', color: 'pink', dutyDesc: 'ตรวจเครื่องแต่งกายและทรงผม & โรงอาหาร' },
      W: { name: 'เวรวันพุธ', color: 'emerald', dutyDesc: 'ตรวจบัตรนักเรียน & ดูแลความเรียบร้อยรอบอาคาร' },
      Th: { name: 'เวรวันพฤหัสบดี', color: 'orange', dutyDesc: 'สายตรวจอาคารเรียน & เฝ้าระวังจุดอับ' },
      F: { name: 'เวรวันศุกร์', color: 'cyan', dutyDesc: 'ตรวจสัมภาระ & ดูแลความเรียบร้อยช่วงเลิกเรียน' },
      S: { name: 'เวรพิเศษ', color: 'violet', dutyDesc: 'กำลังพลเวรพิเศษที่ปฏิบัติงานร่วมกับผลัดประจำวัน' }
    };

    const getBaseWeekday = (dutyDay) => {
      if (!dutyDay) return '';
      if (['ThS', 'Th'].includes(canonicalDutyDay(dutyDay))) return 'Th';
      return dutyDay.replace(/S+$/, '');
    };

    const organization = ['M', 'T', 'W', 'Th', 'F', 'S'].map(shiftKey => {
      const shiftMembers = members.filter(m => shiftKey === 'S'
        ? m.duty_day === 'S' || /S$/.test(m.duty_day || '')
        : getBaseWeekday(m.duty_day) === shiftKey);
      const headId = leadershipAssignments.find(a => canonicalDutyDay(a.shift_code) === shiftKey && a.position === 'HEAD')?.member_id;
      const deputyId = leadershipAssignments.find(a => canonicalDutyDay(a.shift_code) === shiftKey && a.position === 'DEPUTY')?.member_id;
      const head = headId ? shiftMembers.find(m => m.id === headId) || null : null;
      const deputy = deputyId ? shiftMembers.find(m => m.id === deputyId && m.id !== head?.id) || null : null;
      const officers = shiftMembers.filter(m => 
        (!head || m.id !== head.id) && (!deputy || m.id !== deputy.id)
      );

      return {
        shift_code: shiftKey,
        shift_name: SHIFT_TITLES[shiftKey]?.name || `เวรผลัด ${shiftKey}`,
        duty_desc: SHIFT_TITLES[shiftKey]?.dutyDesc || 'ปฏิบัติหน้าที่สารวัตรนักเรียน',
        color: SHIFT_TITLES[shiftKey]?.color || 'amber',
        total_members: shiftMembers.length,
        eligible_members: shiftMembers.map(m => ({
          id: m.id,
          duty_id: m.duty_id || '-',
          nickname: m.nickname || '',
          name: `${m.first_name || ''} ${m.last_name || ''}`.trim(),
          class_room: m.grade_class || m.room || ''
        })),
        head: head ? sanitizeOrgMemberForOverview({
          id: head.id,
          duty_id: head.duty_id || '-',
          name: `${head.first_name || ''} ${head.last_name || ''}`.trim(),
          nickname: head.nickname || '',
          class_room: head.grade_class || head.room || '',
          phone: head.phone_number || head.phone || '',
          role: 'หัวหน้าผลัดเวร 👑',
          photo_url: head.profile_image_url || head.photo_url || ''
        }, reqUser) : null,
        deputy: deputy ? sanitizeOrgMemberForOverview({
          id: deputy.id,
          duty_id: deputy.duty_id || '-',
          name: `${deputy.first_name || ''} ${deputy.last_name || ''}`.trim(),
          nickname: deputy.nickname || '',
          class_room: deputy.grade_class || deputy.room || '',
          phone: deputy.phone_number || deputy.phone || '',
          role: 'รองหัวหน้าผลัดเวร 🥈',
          photo_url: deputy.profile_image_url || deputy.photo_url || ''
        }, reqUser) : null,
        officers: officers.map(o => sanitizeOrgMemberForOverview({
          duty_id: o.duty_id || '-',
          name: `${o.first_name || ''} ${o.last_name || ''}`.trim(),
          nickname: o.nickname || '',
          class_room: o.grade_class || o.room || '',
          phone: o.phone_number || o.phone || '',
          role: 'สารวัตรประจำจุด',
          photo_url: o.profile_image_url || o.photo_url || ''
        }, reqUser))
      };
    });

    const syncedAt = new Date().toISOString();
    const overviewData = {
      summary: {
        totalAttendance,
        totalPresent,
        totalLate,
        totalLeave,
        totalAbsent,
        leaveRequestsCount,
        attendanceLeaveCount,
        leaveReconciliationNote,
        readinessRate,
        hasAttendanceData: dutyRate.hasData,
        readinessDisplay: dutyRate.display,
        readinessFraction: dutyRate.fractionLabel,
        readinessNumerator: dutyRate.numerator,
        readinessDenominator: dutyRate.denominator,
        presentRate: onTimeRate.rate,
        presentDisplay: onTimeRate.display,
        presentFraction: onTimeRate.fractionLabel,
        totalMembers: members.length
      },
      shiftStats,
      leaveTypes,
      leaderboard,
      cases: {
        total: cases.length,
        pending: cases.filter(c => c.status !== 'RESOLVED').length,
        investigating: cases.filter(c => c.status === 'INVESTIGATING' || c.status === 'IN_PROGRESS').length,
        resolved: cases.filter(c => c.status === 'RESOLVED').length,
        recent: cases.slice(0, 10).map(c => sanitizeCaseForList(c, reqUser))
      },
      lostFound: {
        total: lostItems.length,
        waiting: lostItems.filter(i => i.status === 'WAITING_OWNER').length,
        claimed: lostItems.filter(i => i.status === 'CLAIMED').length,
        recent: lostItems.slice(0, 10)
      },
      organization,
      canManageLeadership: canManageShiftLeadership(reqUser),
      meta: {
        period,
        syncedAt,
        syncedAtBangkok: formatBangkokTime(syncedAt),
        definitions: KPI_DEFINITIONS,
        viewerRole: resolvePrivacyRole(reqUser),
        canRevealPii: canRevealSensitivePii(reqUser)
      }
    };

    return { members, overviewData, period };
}

app.get('/api/analytics/overview', async (req, res) => {
  try {
    const { startDate, endDate, preset = 'all' } = req.query;
    const { overviewData, period } = await collectAnalyticsOverview({
      startDate,
      endDate,
      preset,
      reqUser: req.user
    });

    res.json({
      success: true,
      query: { startDate: period.startDate, endDate: period.endDate, preset: period.preset },
      data: overviewData
    });
  } catch (err) {
    console.error('Analytics API error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/analytics/executive-brief', requireAuth, async (req, res) => {
  try {
    const resolved = resolveDateRange(req.query.preset || 'month', req.query.startDate, req.query.endDate);
    const { members, overviewData } = await collectAnalyticsOverview({
      startDate: resolved.startDate,
      endDate: resolved.endDate,
      preset: resolved.preset,
      reqUser: req.user
    });

    const periodMeta = (typeof getAcademicPeriod === 'function' ? getAcademicPeriod() : null) || getCurrentQuarterAndYear();
    const academicLabel = periodMeta.fullLabel || periodMeta.semesterName || `ปีการศึกษา ${periodMeta.academicYear || ''}`.trim();

    const shiftBreakdown = ['M', 'T', 'W', 'Th', 'F'].map((shiftCode) => {
      const org = overviewData.organization.find((o) => o.shift_code === shiftCode) || {};
      const st = overviewData.shiftStats[shiftCode] || { present: 0, late: 0, leave: 0, absent: 0 };
      const total = st.present + st.late + st.leave + st.absent;
      const shiftDutyRate = computeDutyAttendanceRate(st);
      return {
        shiftCode,
        shiftName: org.shift_name || `เวร ${shiftCode}`,
        dutyDesc: org.duty_desc || 'ปฏิบัติหน้าที่สารวัตรนักเรียน',
        headName: org.head ? `${org.head.name}${org.head.nickname ? ` (${org.head.nickname})` : ''}` : '-',
        memberCount: org.total_members || 0,
        present: st.present,
        late: st.late,
        leave: st.leave,
        absent: st.absent,
        total,
        readinessRate: shiftDutyRate.rate,
        hasData: shiftDutyRate.hasData,
        readinessDisplay: shiftDutyRate.display,
        readinessFraction: shiftDutyRate.fractionLabel
      };
    });

    const standoutOfficers = overviewData.leaderboard
      .filter((m) => m.role !== 'TEACHER' && m.shift_role !== 'TEACHER')
      .map((m) => {
        const att = m.present_count + m.late_count;
        const onTimeRate = att > 0 ? Math.round((m.present_count / att) * 100) : 100;
        return {
          id: m.id,
          duty_id: m.duty_id,
          name: m.name,
          nickname: m.nickname,
          class_room: m.class_room,
          duty_day: m.duty_day,
          present_count: m.present_count,
          late_count: m.late_count,
          leave_count: m.leave_count,
          absent_count: m.absent_count,
          onTimeRate
        };
      })
      .sort((a, b) => {
        if (b.present_count !== a.present_count) return b.present_count - a.present_count;
        const penA = a.late_count + a.absent_count;
        const penB = b.late_count + b.absent_count;
        if (penA !== penB) return penA - penB;
        return String(a.duty_id || '').localeCompare(String(b.duty_id || ''));
      })
      .slice(0, 5);

    const disciplineWatch = overviewData.leaderboard
      .filter((m) => m.role !== 'TEACHER' && m.shift_role !== 'TEACHER' && m.total_penalties > 0)
      .sort((a, b) => {
        if (b.absent_count !== a.absent_count) return b.absent_count - a.absent_count;
        if (b.late_count !== a.late_count) return b.late_count - a.late_count;
        return b.leave_count - a.leave_count;
      })
      .slice(0, 5);

    const presidentRow = members.find((m) => m.role === 'PRESIDENT') || null;
    const advisorRow = members.find((m) => m.role === 'TEACHER' || m.shift_role === 'TEACHER') || null;
    const formatMemberName = (m) => m ? `${m.first_name || ''} ${m.last_name || ''}`.trim() : '';

    const signatories = {
      president: {
        name: formatMemberName(presidentRow) || '................................................',
        title: 'ประธานสารวัตรนักเรียน',
        detail: presidentRow?.grade_class || 'คณะกรรมการสภานักเรียนฝ่ายสารวัตร'
      },
      advisor: {
        name: formatMemberName(advisorRow) || '................................................',
        title: 'ครูที่ปรึกษาฝ่ายสารวัตรนักเรียน',
        detail: 'งานส่งเสริมความประพฤติและวินัยนักเรียน'
      },
      deputyDirector: {
        name: '................................................',
        title: 'รองผู้อำนวยการกลุ่มบริหารกิจการนักเรียน',
        detail: 'โรงเรียนพระนารายณ์'
      }
    };

    const todayCode = getBangkokDateStr(0).replace(/-/g, '');
    const docId = `BRIEF-${todayCode}-${resolved.preset.toUpperCase()}`;
    const verifyUrl = `${getWebDashboardUrl()}/executive-brief?preset=${encodeURIComponent(resolved.preset)}`;
    const qrSvg = await QRCode.toString(verifyUrl, {
      type: 'svg',
      margin: 1,
      width: 96,
      color: { dark: '#0f172a', light: '#ffffff' }
    });

    return res.json({
      success: true,
      data: {
        period: {
          preset: resolved.preset,
          label: resolved.label,
          startDate: resolved.startDate,
          endDate: resolved.endDate,
          academicLabel,
          generatedAt: new Date().toISOString()
        },
        summary: overviewData.summary,
        shiftBreakdown,
        leaveTypes: overviewData.leaveTypes,
        standoutOfficers,
        disciplineWatch,
        cases: overviewData.cases,
        lostFound: overviewData.lostFound,
        signatories,
        verification: {
          docId,
          verifyUrl,
          qrSvg
        },
        meta: overviewData.meta
      }
    });
  } catch (err) {
    console.error('[EXECUTIVE-BRIEF] Error:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});
}

module.exports = { registerAnalyticsRoutes };
