'use strict';

const { resolvePrivacyRole, scrubInlineContacts } = require('./p0_metrics_privacy');

async function logPrivacyAuditEvent({
  supabase,
  user,
  action = 'PII_ACCESS',
  resourceType = 'unknown',
  resourceId = null,
  reason = '',
  itemCount = 1,
  extra = {}
} = {}) {
  const loggedAt = new Date().toISOString();
  const actorRole = resolvePrivacyRole(user);
  const actorId = String(user?.id || user?.memberId || 'unknown');
  const actorName = scrubInlineContacts(user?.displayName || user?.nickname || user?.username || 'ไม่ระบุผู้ใช้');
  const cleanAction = String(action || 'PII_ACCESS').slice(0, 64);
  const cleanResourceType = String(resourceType || 'unknown').slice(0, 48);
  const cleanResourceId = resourceId ? String(resourceId).slice(0, 80) : null;
  const cleanReason = scrubInlineContacts(String(reason || '')).slice(0, 200);
  const safeCount = Math.max(0, Number(itemCount) || 1);

  const safeExtra = {};
  if (extra && typeof extra === 'object') {
    for (const [k, v] of Object.entries(extra)) {
      if (typeof v === 'string') {
        safeExtra[k] = scrubInlineContacts(v).slice(0, 120);
      } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
        safeExtra[k] = v;
      }
    }
  }

  const record = {
    level: 'INFO',
    source: 'WEB_PRIVACY_AUDIT',
    title: `[PRIVACY AUDIT] ${cleanAction}`,
    message: `${actorName} (${actorRole}) ดำเนินการ ${cleanAction} บน ${cleanResourceType}${cleanResourceId ? ` #${cleanResourceId}` : ''} (${safeCount} รายการ)${cleanReason ? ` • เหตุผล: ${cleanReason}` : ''}`,
    metadata: {
      action: cleanAction,
      resourceType: cleanResourceType,
      resourceId: cleanResourceId,
      itemCount: safeCount,
      actorId,
      actorName,
      actorRole,
      reason: cleanReason || null,
      loggedAt,
      ...safeExtra
    },
    created_at: loggedAt
  };

  try {
    if (supabase && typeof supabase.from === 'function') {
      await supabase.from('system_logs').insert(record);
    }
  } catch (err) {
    console.warn('[PRIVACY AUDIT] Failed to persist audit log:', err?.message || err);
  }

  return { loggedAt, record };
}

module.exports = { logPrivacyAuditEvent };
