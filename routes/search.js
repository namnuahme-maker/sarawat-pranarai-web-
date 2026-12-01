const { canonicalDutyDay, canonicalDutyId } = require('../lib/shared_core');

function registerSearchRoutes(app, {
  supabase,
  auth,
  getCasesCache = () => [],
  getLostFoundData = () => ({ items: [] }),
  getDispatchLogsFromCache = () => []
}) {
  const { requireAuth } = auth;

  app.get('/api/search', requireAuth, async (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 6, 1), 15);

      if (!q) {
        return res.json({
          success: true,
          query: '',
          counts: { members: 0, cases: 0, lostItems: 0, dispatches: 0, total: 0 },
          results: { members: [], cases: [], lostItems: [], dispatches: [] }
        });
      }

      const needle = q.toLowerCase();
      const contains = (val) => String(val || '').toLowerCase().includes(needle);

      const [membersRes, casesRes, lostRes, dispatchRes] = await Promise.all([
        (async () => {
          try {
            const { data, error } = await supabase
              .from('members')
              .select('id, first_name, last_name, nickname, grade_class, role, shift_role, duty_day, duty_id, status, profile_image_url');
            if (!error && Array.isArray(data)) return data;
          } catch (e) {}
          return [];
        })(),
        (async () => {
          try {
            const { data, error } = await supabase
              .from('cases')
              .select('*')
              .order('incident_date_time', { ascending: false });
            if (!error && Array.isArray(data) && data.length > 0) return data;
          } catch (e) {}
          try {
            return getCasesCache() || [];
          } catch (e) {
            return [];
          }
        })(),
        (async () => {
          try {
            const { data, error } = await supabase
              .from('lost_items')
              .select('*')
              .order('created_at', { ascending: false });
            if (!error && Array.isArray(data) && data.length > 0) return data;
          } catch (e) {}
          try {
            const local = getLostFoundData();
            return Array.isArray(local?.items) ? local.items : [];
          } catch (e) {
            return [];
          }
        })(),
        (async () => {
          try {
            const { data, error } = await supabase
              .from('dispatch_logs')
              .select('*')
              .order('created_at', { ascending: false });
            if (!error && Array.isArray(data) && data.length > 0) return data;
          } catch (e) {}
          try {
            return getDispatchLogsFromCache() || [];
          } catch (e) {
            return [];
          }
        })()
      ]);

      const members = membersRes
        .filter((m) =>
          contains(m.first_name) ||
          contains(m.last_name) ||
          contains(`${m.first_name || ''} ${m.last_name || ''}`) ||
          contains(m.nickname) ||
          contains(m.duty_id) ||
          contains(canonicalDutyId(m.duty_id)) ||
          contains(m.grade_class)
        )
        .slice(0, limit)
        .map((m) => ({
          id: m.id,
          duty_id: canonicalDutyId(m.duty_id) || '-',
          duty_day: canonicalDutyDay(m.duty_day) || '-',
          name: `${m.first_name || ''} ${m.last_name || ''}`.trim() || m.nickname || '-',
          nickname: m.nickname || '',
          grade_class: m.grade_class || '',
          role: m.role || 'MEMBER',
          status: m.status || 'ACTIVE',
          photo_url: m.profile_image_url || '',
          href: `/?memberId=${encodeURIComponent(m.id)}&dossier=1`
        }));

      const cases = casesRes
        .filter((c) =>
          contains(c.case_id) ||
          contains(c.title) ||
          contains(c.category) ||
          contains(c.location) ||
          contains(c.description) ||
          contains(c.officer_name)
        )
        .slice(0, limit)
        .map((c) => {
          const caseCode = c.case_id || c.id || '';
          return {
            id: c.id || caseCode,
            case_id: caseCode,
            title: c.title || c.category || 'เหตุการณ์ทั่วไป',
            description: String(c.description || '').slice(0, 120),
            location: c.location || 'ภายในโรงเรียน',
            status: c.status || 'PENDING',
            date: c.incident_date_time || c.created_at || '',
            href: `/?caseId=${encodeURIComponent(caseCode)}`
          };
        });

      const lostItems = lostRes
        .filter((it) =>
          contains(it.item_code) ||
          contains(it.title) ||
          contains(it.category) ||
          contains(it.location_found) ||
          contains(it.characteristics)
        )
        .slice(0, limit)
        .map((it) => ({
          id: it.id || it.item_code || '',
          item_code: it.item_code || '',
          title: it.title || 'ทรัพย์สินสูญหาย',
          category: it.category || 'อื่นๆ',
          location: it.location_found || 'ภายในโรงเรียน',
          status: it.status || 'WAITING_OWNER',
          date: it.created_at || it.found_date || '',
          href: `/lost-found?itemId=${encodeURIComponent(it.id || it.item_code || '')}`
        }));

      const dispatches = dispatchRes
        .filter((d) =>
          contains(d.title) ||
          contains(d.final_text) ||
          contains(d.message) ||
          contains(d.target_shift) ||
          contains(d.sender_name)
        )
        .slice(0, limit)
        .map((d) => {
          const rawBody = String(d.final_text || d.message || '').replace(/\s+/g, ' ').trim();
          return {
            id: d.id || '',
            title: d.title || 'คำสั่งปฏิบัติการ',
            snippet: rawBody.slice(0, 120),
            target_shift: d.target_shift || 'ALL',
            urgency: d.urgency || 'NORMAL',
            date: d.created_at || '',
            href: '/?openDispatch=1'
          };
        });

      const counts = {
        members: members.length,
        cases: cases.length,
        lostItems: lostItems.length,
        dispatches: dispatches.length,
        total: members.length + cases.length + lostItems.length + dispatches.length
      };

      return res.json({
        success: true,
        query: q,
        counts,
        results: { members, cases, lostItems, dispatches }
      });
    } catch (err) {
      console.error('[SEARCH] Error:', err);
      return res.status(500).json({ success: false, error: err.message });
    }
  });
}

module.exports = { registerSearchRoutes };
