/**
 * 🛡️ SARAWAT PRANARAI OS - BOTTOM-LEFT SLIDING VERSION DOCK
 * แถบแสดงเวอร์ชัน OS วันที่-เวลาอัปเดตล่าสุด และช่วงการอัปเดต (มุมซ้ายล่าง สไลด์ขยายออกด้านขวา)
 */
(function () {
  'use strict';

  const DEFAULT_META = {
    osName: 'SARAWAT PRANARAI OS',
    version: 'v2.7.0',
    updatedAt: '2026-12-01T21:45:00+07:00',
    updateStartDate: '2026-11-06',
    updateEndDate: '2026-12-01'
  };

  function parseDateInput(value) {
    if (!value) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(value).trim())) {
      return new Date(`${String(value).trim()}T12:00:00+07:00`);
    }
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function formatThaiDate(value) {
    const d = parseDateInput(value);
    if (!d) return '-';
    try {
      return new Intl.DateTimeFormat('th-TH', {
        timeZone: 'Asia/Bangkok',
        day: 'numeric',
        month: 'short',
        year: 'numeric'
      }).format(d);
    } catch (e) {
      return String(value);
    }
  }

  function formatThaiTime(value) {
    const d = parseDateInput(value);
    if (!d) return '';
    try {
      return new Intl.DateTimeFormat('th-TH', {
        timeZone: 'Asia/Bangkok',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).format(d);
    } catch (e) {
      return '';
    }
  }

  function injectStyles() {
    if (document.getElementById('sarawat-os-version-style')) return;
    const style = document.createElement('style');
    style.id = 'sarawat-os-version-style';
    style.textContent = `
      #sarawat-os-version-dock {
        position: fixed;
        inset-block-end: max(12px, env(safe-area-inset-bottom));
        inset-inline-start: max(12px, env(safe-area-inset-left));
        z-index: 45;
        display: inline-flex;
        align-items: center;
        max-inline-size: calc(100vw - 24px);
        border-radius: 12px;
        border: 1px solid var(--color-tactical-border, rgba(30, 41, 59, 0.92));
        background: rgba(6, 11, 19, 0.92);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(16, 185, 129, 0.12);
        color: var(--color-slate-100, #f1f5f9);
        font-family: var(--font-mono, 'Chakra Petch', 'JetBrains Mono', ui-monospace, monospace);
        overflow: hidden;
      }

      #sarawat-os-version-toggle {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding-block: 7px;
        padding-inline: 11px;
        background: transparent;
        border: 0;
        color: inherit;
        font: inherit;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.02em;
        white-space: nowrap;
        cursor: pointer;
        flex-shrink: 0;
      }

      #sarawat-os-version-toggle:focus-visible {
        outline: 2px solid var(--color-accent-cyan, #06b6d4);
        outline-offset: -2px;
        border-radius: 10px;
      }

      .sarawat-os-dot {
        inline-size: 7px;
        block-size: 7px;
        border-radius: 999px;
        background: var(--color-accent-emerald, #10b981);
        box-shadow: 0 0 8px rgba(16, 185, 129, 0.75);
        flex-shrink: 0;
        animation: sarawatOsPulse 2.4s ease-in-out infinite;
      }

      .sarawat-os-chevron {
        display: inline-block;
        color: #94a3b8;
        font-size: 13px;
        line-height: 1;
        transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
      }

      #sarawat-os-version-drawer {
        max-inline-size: 0;
        opacity: 0;
        overflow: hidden;
        white-space: nowrap;
        transform: translateX(-8px);
        transition:
          max-inline-size 280ms cubic-bezier(0.22, 1, 0.36, 1),
          opacity 220ms ease,
          transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
      }

      .sarawat-os-drawer-inner {
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding-block: 6px;
        padding-inline: 11px 13px;
        border-inline-start: 1px solid rgba(51, 65, 85, 0.75);
        font-size: 10.5px;
        line-height: 1.35;
      }

      .sarawat-os-title-row {
        display: flex;
        align-items: center;
        gap: 6px;
        font-weight: 700;
        color: #f8fafc;
      }

      .sarawat-os-ver-chip {
        padding-block: 1px;
        padding-inline: 5px;
        border-radius: 5px;
        font-size: 9.5px;
        background: rgba(16, 185, 129, 0.14);
        color: #34d399;
        border: 1px solid rgba(16, 185, 129, 0.35);
      }

      .sarawat-os-meta-row {
        color: #94a3b8;
        font-size: 10px;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .sarawat-os-meta-row strong {
        color: #e2e8f0;
        font-weight: 600;
      }

      #sarawat-os-version-dock[data-open="true"] #sarawat-os-version-drawer,
      #sarawat-os-version-dock:focus-within #sarawat-os-version-drawer {
        max-inline-size: min(320px, calc(100vw - 135px));
        opacity: 1;
        transform: translateX(0);
      }

      #sarawat-os-version-dock[data-open="true"] .sarawat-os-chevron,
      #sarawat-os-version-dock:focus-within .sarawat-os-chevron {
        transform: rotate(180deg);
      }

      @media (hover: hover) {
        #sarawat-os-version-dock:hover #sarawat-os-version-drawer {
          max-inline-size: min(320px, calc(100vw - 135px));
          opacity: 1;
          transform: translateX(0);
        }
        #sarawat-os-version-dock:hover .sarawat-os-chevron {
          transform: rotate(180deg);
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .sarawat-os-dot {
          animation: none;
        }
        .sarawat-os-chevron,
        #sarawat-os-version-drawer {
          transition: none;
        }
      }

      @media print {
        #sarawat-os-version-dock {
          display: none !important;
        }
      }

      @keyframes sarawatOsPulse {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: 0.45; transform: scale(0.88); }
      }
    `;
    document.head.appendChild(style);
  }

  function applyMetadata(meta) {
    const merged = { ...DEFAULT_META, ...(meta || {}) };
    const pillLabel = document.getElementById('sarawat-os-pill-version');
    const titleEl = document.getElementById('sarawat-os-drawer-title');
    const verChip = document.getElementById('sarawat-os-drawer-chip');
    const updatedEl = document.getElementById('sarawat-os-drawer-updated');
    const rangeEl = document.getElementById('sarawat-os-drawer-range');

    const dateText = formatThaiDate(merged.updatedAt);
    const timeText = formatThaiTime(merged.updatedAt);
    const startText = formatThaiDate(merged.updateStartDate);
    const endText = formatThaiDate(merged.updateEndDate || merged.updatedAt);

    if (pillLabel) pillLabel.textContent = `OS ${merged.version}`;
    if (titleEl) titleEl.textContent = merged.osName;
    if (verChip) verChip.textContent = merged.version;
    if (updatedEl) updatedEl.textContent = timeText ? `${dateText} • ${timeText} น.` : dateText;
    if (rangeEl) rangeEl.textContent = `${startText} – ${endText}`;
  }

  function mount() {
    if (!document.body || document.getElementById('sarawat-os-version-dock')) return;
    injectStyles();

    const dock = document.createElement('aside');
    dock.id = 'sarawat-os-version-dock';
    dock.setAttribute('aria-label', 'ข้อมูลเวอร์ชันระบบ SARAWAT PRANARAI OS');
    dock.dataset.open = 'false';

    const btn = document.createElement('button');
    btn.id = 'sarawat-os-version-toggle';
    btn.type = 'button';
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', 'sarawat-os-version-drawer');
    btn.title = 'ดูข้อมูลเวอร์ชันและประวัติอัปเดต';

    const dot = document.createElement('span');
    dot.className = 'sarawat-os-dot';
    dot.setAttribute('aria-hidden', 'true');

    const pillText = document.createElement('span');
    pillText.id = 'sarawat-os-pill-version';
    pillText.textContent = `OS ${DEFAULT_META.version}`;

    const chevron = document.createElement('span');
    chevron.className = 'sarawat-os-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    chevron.textContent = '›';

    btn.appendChild(dot);
    btn.appendChild(pillText);
    btn.appendChild(chevron);

    const drawer = document.createElement('div');
    drawer.id = 'sarawat-os-version-drawer';
    drawer.setAttribute('role', 'region');
    drawer.setAttribute('aria-labelledby', 'sarawat-os-drawer-title');

    const inner = document.createElement('div');
    inner.className = 'sarawat-os-drawer-inner';

    const titleRow = document.createElement('div');
    titleRow.className = 'sarawat-os-title-row';

    const titleSpan = document.createElement('span');
    titleSpan.id = 'sarawat-os-drawer-title';
    titleSpan.textContent = DEFAULT_META.osName;

    const verChip = document.createElement('span');
    verChip.id = 'sarawat-os-drawer-chip';
    verChip.className = 'sarawat-os-ver-chip';
    verChip.textContent = DEFAULT_META.version;

    titleRow.appendChild(titleSpan);
    titleRow.appendChild(verChip);

    const updatedRow = document.createElement('div');
    updatedRow.className = 'sarawat-os-meta-row';
    updatedRow.appendChild(document.createTextNode('อัปเดตล่าสุด: '));
    const updatedStrong = document.createElement('strong');
    updatedStrong.id = 'sarawat-os-drawer-updated';
    updatedRow.appendChild(updatedStrong);

    const rangeRow = document.createElement('div');
    rangeRow.className = 'sarawat-os-meta-row';
    rangeRow.appendChild(document.createTextNode('ช่วงอัปเดต: '));
    const rangeStrong = document.createElement('strong');
    rangeStrong.id = 'sarawat-os-drawer-range';
    rangeRow.appendChild(rangeStrong);

    inner.appendChild(titleRow);
    inner.appendChild(updatedRow);
    inner.appendChild(rangeRow);
    drawer.appendChild(inner);

    dock.appendChild(btn);
    dock.appendChild(drawer);
    document.body.appendChild(dock);

    applyMetadata(DEFAULT_META);

    const setOpen = (next) => {
      const open = Boolean(next);
      dock.dataset.open = open ? 'true' : 'false';
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    };

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      setOpen(dock.dataset.open !== 'true');
    });

    document.addEventListener('click', (e) => {
      if (dock.dataset.open === 'true' && !dock.contains(e.target)) {
        setOpen(false);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && dock.dataset.open === 'true') {
        setOpen(false);
        btn.focus();
      }
    });

    fetch('/api/system/version', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && data.version) applyMetadata(data);
      })
      .catch(() => {});
  }

  window.SarawatVersionBadge = { mount };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }
})();
