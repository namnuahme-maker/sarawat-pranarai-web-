'use strict';

const { logPrivacyAuditEvent } = require('../lib/audit_logger');

const ALLOWED_ACTIONS = new Set([
  'CASE_DETAIL_REVEAL',
  'LOST_CLAIM_CONTACT_REVEAL',
  'CARD_EXPORT',
  'CARD_BATCH_EXPORT',
  'CARD_PRINT',
  'REPORT_PRINT',
  'RECEIPT_PRINT',
  'PII_ACCESS'
]);

function registerPrivacyAuditRoutes(app, { supabase, auth }) {
  const { requireAuth } = auth;

  app.post('/api/audit/privacy-event', requireAuth, async (req, res) => {
    try {
      const {
        action = 'PII_ACCESS',
        resourceType = 'unknown',
        resourceId = null,
        reason = '',
        itemCount = 1
      } = req.body || {};

      const normalizedAction = String(action || 'PII_ACCESS').trim().toUpperCase();
      const safeAction = ALLOWED_ACTIONS.has(normalizedAction) ? normalizedAction : 'PII_ACCESS';

      if (!resourceType || typeof resourceType !== 'string') {
        return res.status(400).json({ success: false, error: 'กรุณาระบุ resourceType' });
      }

      const { loggedAt } = await logPrivacyAuditEvent({
        supabase,
        user: req.user,
        action: safeAction,
        resourceType,
        resourceId,
        reason,
        itemCount
      });

      return res.json({ success: true, loggedAt });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });
}

module.exports = { registerPrivacyAuditRoutes };
