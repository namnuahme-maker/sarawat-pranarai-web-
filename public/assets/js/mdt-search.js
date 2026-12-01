/**
 * 🔍 SARAWAT PRANARAI - POLICE MDT GLOBAL SEARCH PALETTE (Ctrl+K)
 * Native <dialog closedby="any"> following modern web standards.
 */
(function () {
  'use strict';

  const QUICK_JUMPS = [
    { id: 'home', icon: '🛡️', title: 'หน้าหลักศูนย์บัญชาการ', subtitle: 'ภาพรวมเวรปฏิบัติหน้าที่และเหตุการณ์', href: '/' },
    { id: 'roster', icon: '👥', title: 'ทำเนียบสารวัตรทั้งหมด', subtitle: 'รายชื่อกำลังพล แยกตามผลัดเวรและบัตรประจำตัว', href: '/?tab=roster' },
    { id: 'dispatch', icon: '🚨', title: 'ศูนย์สั่งการด่วน & AI', subtitle: 'ออกคำสั่งปฏิบัติการไปยัง Discord และระบบติดตาม', href: '/?openDispatch=1', action: 'dispatch' },
    { id: 'attendance', icon: '⚡', title: 'เช็คชื่อปฏิบัติหน้าที่', subtitle: 'บันทึกสถานะเข้าเวร / สแกนใบตาราง A4', href: '/attendance-scan' },
    { id: 'analytics', icon: '📊', title: 'สถิติ & คลังข้อมูล', subtitle: 'แดชบอร์ดวิเคราะห์แนวโน้มและสถิติรายเวร', href: '/analytics' },
    { id: 'executive-brief', icon: '📑', title: 'รายงานสรุปผู้บริหาร (A4/PDF)', subtitle: 'ออกเอกสารสรุปผลปฏิบัติงาน 1 คลิกพร้อมพิมพ์', href: '/executive-brief' },
    { id: 'card-studio', icon: '🪪', title: 'ออกแบบบัตรสารวัตร (Card Studio)', subtitle: 'จัดการและสั่งพิมพ์บัตรประจำตัว CR80', href: '/card-studio' },
    { id: 'lost-found', icon: '📦', title: 'คลังของหายได้คืน', subtitle: 'สืบค้นทรัพย์สินสูญหายและบันทึกการส่งมอบ', href: '/lost-found' }
  ];

  const DIALOG_ID = 'sarawat-mdt-search-dialog';
  const INPUT_ID = 'mdt-search-input';
  const RESULTS_ID = 'mdt-search-results';

  let activeController = null;
  let debounceTimer = null;
  let selectableItems = [];
  let activeIndex = -1;

  function escapeHtml(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function injectStyles() {
    if (document.getElementById('sarawat-mdt-search-style')) return;
    const style = document.createElement('style');
    style.id = 'sarawat-mdt-search-style';
    style.textContent = `
      dialog#${DIALOG_ID} {
        border: 1px solid rgba(56, 189, 248, 0.35);
        border-radius: 16px;
        background: #070d19;
        color: #e2e8f0;
        width: min(720px, calc(100vw - 24px));
        max-height: min(640px, 84dvh);
        margin: min(9vh, 72px) auto auto;
        padding: 0;
        box-shadow: 0 25px 60px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(15, 23, 42, 0.9);
        overflow: hidden;
        font-family: 'Prompt', system-ui, sans-serif;
      }
      dialog#${DIALOG_ID}[open] {
        display: flex;
        flex-direction: column;
        animation: sarawat-mdt-in 140ms ease-out;
      }
      dialog#${DIALOG_ID}:modal {
        overscroll-behavior: contain;
      }
      dialog#${DIALOG_ID}::backdrop {
        background: rgba(2, 6, 16, 0.72);
        backdrop-filter: blur(6px);
        overflow: hidden;
        overscroll-behavior: contain;
      }
      @keyframes sarawat-mdt-in {
        from { opacity: 0; transform: translateY(-8px) scale(0.985); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .mdt-header {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 12px 16px;
        border-bottom: 1px solid rgba(30, 41, 59, 0.95);
        background: linear-gradient(180deg, rgba(15, 23, 42, 0.92), rgba(7, 13, 25, 0.95));
      }
      .mdt-search-icon {
        width: 18px;
        height: 18px;
        color: #38bdf8;
        flex-shrink: 0;
      }
      #${INPUT_ID} {
        flex: 1;
        min-width: 0;
        background: transparent;
        border: 0;
        outline: none;
        color: #f8fafc;
        font-size: 14px;
        font-family: inherit;
      }
      #${INPUT_ID}::placeholder {
        color: #64748b;
      }
      #${INPUT_ID}::-webkit-search-cancel-button {
        cursor: pointer;
      }
      .mdt-kbd {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 11px;
        color: #94a3b8;
        background: rgba(15, 23, 42, 0.95);
        border: 1px solid #334155;
        border-radius: 6px;
        padding: 2px 6px;
      }
      .mdt-close-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 4px 10px;
        border-radius: 8px;
        border: 1px solid #334155;
        background: rgba(15, 23, 42, 0.9);
        color: #cbd5e1;
        font-size: 12px;
        cursor: pointer;
      }
      .mdt-close-btn:hover {
        border-color: #38bdf8;
        color: #fff;
      }
      #${RESULTS_ID} {
        overflow-y: auto;
        padding: 10px 12px 14px;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .mdt-group-title {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.04em;
        color: #94a3b8;
        padding: 0 6px 4px;
        text-transform: uppercase;
      }
      .mdt-group-count {
        font-family: ui-monospace, monospace;
        color: #38bdf8;
      }
      .mdt-item {
        width: 100%;
        text-align: left;
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 9px 10px;
        border-radius: 10px;
        border: 1px solid transparent;
        background: rgba(15, 23, 42, 0.45);
        color: #e2e8f0;
        cursor: pointer;
        transition: background 120ms ease, border-color 120ms ease;
      }
      .mdt-item + .mdt-item {
        margin-top: 4px;
      }
      .mdt-item:hover,
      .mdt-item.is-active {
        background: rgba(14, 116, 144, 0.22);
        border-color: rgba(56, 189, 248, 0.5);
        outline: none;
      }
      .mdt-item-badge {
        font-family: ui-monospace, monospace;
        font-size: 11px;
        font-weight: 700;
        padding: 3px 7px;
        border-radius: 7px;
        border: 1px solid #334155;
        background: #020617;
        color: #fbbf24;
        flex-shrink: 0;
      }
      .mdt-item-main {
        flex: 1;
        min-width: 0;
      }
      .mdt-item-title {
        font-size: 13px;
        font-weight: 600;
        color: #f8fafc;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .mdt-item-sub {
        font-size: 11px;
        color: #94a3b8;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .mdt-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 14px;
        border-top: 1px solid rgba(30, 41, 59, 0.95);
        background: rgba(2, 6, 16, 0.92);
        font-size: 11px;
        color: #64748b;
      }
      @media (prefers-reduced-motion: reduce) {
        dialog#${DIALOG_ID}[open] {
          animation: none;
        }
        .mdt-item {
          transition: none;
        }
      }
      @media print {
        dialog#${DIALOG_ID} {
          display: none !important;
        }
      }
    `;
    document.head.appendChild(style);
  }

  function ensureDialog() {
    let dialog = document.getElementById(DIALOG_ID);
    if (dialog) return dialog;

    injectStyles();
    dialog = document.createElement('dialog');
    dialog.id = DIALOG_ID;
    dialog.setAttribute('closedby', 'any');
    dialog.setAttribute('aria-labelledby', 'mdt-search-title');
    dialog.innerHTML = `
      <div class="mdt-header">
        <svg class="mdt-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>
        </svg>
        <h2 id="mdt-search-title" class="sr-only">ค้นหาฐานข้อมูลกลางตำรวจนักเรียน (Police MDT)</h2>
        <input id="${INPUT_ID}" type="search" autocomplete="off" spellcheck="false" autofocus placeholder="ค้นหากำลังพล (ชื่อ / รหัสเวร), เลขคดี, ของหาย, คำสั่งปฏิบัติการ หรือหน้า...">
        <span class="mdt-kbd hidden sm:inline">↑↓</span>
        <button id="mdt-search-close" type="button" class="mdt-close-btn" aria-label="ปิดหน้าต่างค้นหา">ปิด</button>
      </div>
      <div id="${RESULTS_ID}"></div>
      <div class="mdt-footer">
        <span>🚨 Police MDT • ค้นหา 4 ฐานข้อมูลพร้อมกัน</span>
        <span>กด <strong>Enter</strong> เปิดรายการ • คลิกพื้นหลังหรือ Esc เพื่อปิด</span>
      </div>
    `;
    document.body.appendChild(dialog);

    const closeBtn = dialog.querySelector('#mdt-search-close');
    closeBtn?.addEventListener('click', () => {
      dialog.close();
    });

    // Fallback for browsers without closedby="any" support (e.g. older Safari).
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let backdropDown = false;
      const isOutsideRect = (e) => {
        const rect = dialog.getBoundingClientRect();
        return e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
      };
      dialog.addEventListener('pointerdown', (e) => {
        backdropDown = e.target === dialog && isOutsideRect(e);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (backdropDown && e.target === dialog && isOutsideRect(e)) {
          dialog.close();
        }
        backdropDown = false;
      });
    }

    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
      if (activeController) {
        activeController.abort();
        activeController = null;
      }
    });

    const input = dialog.querySelector(`#${INPUT_ID}`);
    input?.addEventListener('input', () => {
      scheduleSearch(input.value);
    });

    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (selectableItems.length > 0) {
          setActiveIndex((activeIndex + 1) % selectableItems.length);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (selectableItems.length > 0) {
          setActiveIndex((activeIndex - 1 + selectableItems.length) % selectableItems.length);
        }
      } else if (e.key === 'Enter' && activeIndex >= 0 && selectableItems[activeIndex]) {
        e.preventDefault();
        activateItem(selectableItems[activeIndex]);
      }
    });

    renderInitialResults('');
    return dialog;
  }

  function setActiveIndex(idx) {
    activeIndex = idx;
    const container = document.getElementById(RESULTS_ID);
    if (!container) return;
    const nodes = container.querySelectorAll('.mdt-item');
    nodes.forEach((node, i) => {
      if (i === idx) {
        node.classList.add('is-active');
        node.scrollIntoView({ block: 'nearest' });
      } else {
        node.classList.remove('is-active');
      }
    });
  }

  function activateItem(item) {
    if (!item) return;
    const dialog = document.getElementById(DIALOG_ID);
    if (dialog && dialog.open) {
      dialog.close();
    }

    if (item.action === 'dispatch' && typeof window.openDispatchModal === 'function') {
      window.openDispatchModal();
      return;
    }

    const path = window.location.pathname;
    if (item.domain === 'member' && (path === '/' || path === '/index.html') && typeof window.openCardModal === 'function') {
      window.openCardModal(item.id, { tab: 'service' });
      return;
    }

    if (item.href) {
      window.location.href = item.href;
    }
  }

  function filterQuickJumps(query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return QUICK_JUMPS;
    return QUICK_JUMPS.filter((j) =>
      j.title.toLowerCase().includes(q) ||
      j.subtitle.toLowerCase().includes(q) ||
      j.href.toLowerCase().includes(q)
    );
  }

  function renderInitialResults(query) {
    const jumps = filterQuickJumps(query);
    renderGroups([
      {
        title: '⚡ ทางลัดไปยังหน้าต่างๆ (Quick Jump)',
        items: jumps.map((j) => ({
          domain: 'jump',
          badge: j.icon,
          title: j.title,
          subtitle: j.subtitle,
          href: j.href,
          action: j.action
        }))
      }
    ], query ? 'กำลังค้นหาจาก 4 ฐานข้อมูล...' : '');
  }

  function renderGroups(groups, hintText = '') {
    const container = document.getElementById(RESULTS_ID);
    if (!container) return;

    selectableItems = [];
    const htmlParts = [];

    for (const grp of groups) {
      if (!grp.items || grp.items.length === 0) continue;
      htmlParts.push(`
        <div>
          <div class="mdt-group-title">
            <span>${escapeHtml(grp.title)}</span>
            <span class="mdt-group-count">${grp.items.length} รายการ</span>
          </div>
          <div>
      `);
      for (const it of grp.items) {
        const idx = selectableItems.length;
        selectableItems.push(it);
        htmlParts.push(`
          <button type="button" class="mdt-item" data-mdt-idx="${idx}">
            <span class="mdt-item-badge">${escapeHtml(it.badge || '•')}</span>
            <div class="mdt-item-main">
              <div class="mdt-item-title">${escapeHtml(it.title)}</div>
              <div class="mdt-item-sub">${escapeHtml(it.subtitle || '')}</div>
            </div>
            <span class="text-[11px] text-slate-500">↵</span>
          </button>
        `);
      }
      htmlParts.push('</div></div>');
    }

    if (htmlParts.length === 0) {
      htmlParts.push(`
        <div class="py-8 text-center text-xs text-slate-400">
          ${hintText ? escapeHtml(hintText) : 'ไม่พบข้อมูลที่ตรงกับคำค้นหา'}
        </div>
      `);
    } else if (hintText) {
      htmlParts.push(`<div class="text-center text-[11px] text-cyan-300 py-1">${escapeHtml(hintText)}</div>`);
    }

    container.innerHTML = htmlParts.join('');
    activeIndex = selectableItems.length > 0 ? 0 : -1;
    if (activeIndex >= 0) setActiveIndex(0);

    container.querySelectorAll('.mdt-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-mdt-idx'), 10);
        activateItem(selectableItems[idx]);
      });
    });
  }

  function scheduleSearch(rawQuery) {
    const q = String(rawQuery || '').trim();
    if (debounceTimer) clearTimeout(debounceTimer);

    if (!q) {
      if (activeController) activeController.abort();
      renderInitialResults('');
      return;
    }

    renderInitialResults(q);
    debounceTimer = setTimeout(() => {
      runSearch(q);
    }, 180);
  }

  async function runSearch(q) {
    if (activeController) activeController.abort();
    activeController = new AbortController();

    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(q)}&limit=6`, {
        signal: activeController.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      if (!payload?.success || !payload.results) throw new Error('Invalid search response');

      const { members = [], cases = [], lostItems = [], dispatches = [] } = payload.results;
      const jumps = filterQuickJumps(q).map((j) => ({
        domain: 'jump',
        badge: j.icon,
        title: j.title,
        subtitle: j.subtitle,
        href: j.href,
        action: j.action
      }));

      const groups = [
        {
          title: '👮 กำลังพลสารวัตร (Members)',
          items: members.map((m) => ({
            domain: 'member',
            id: m.id,
            badge: m.duty_id || m.duty_day || 'พล',
            title: `${m.name}${m.nickname ? ` (${m.nickname})` : ''}`,
            subtitle: `เวร ${m.duty_day || '-'} • ${m.grade_class || 'สารวัตร'} • เปิดแฟ้มปฏิบัติหน้าที่`,
            href: m.href
          }))
        },
        {
          title: '🚨 คดี / เหตุการณ์ (Cases)',
          items: cases.map((c) => ({
            domain: 'case',
            id: c.case_id || c.id,
            badge: c.case_id || 'CASE',
            title: c.title,
            subtitle: `${c.location || '-'} • ${c.status || 'PENDING'}${c.description ? ` — ${c.description}` : ''}`,
            href: c.href
          }))
        },
        {
          title: '📦 ของหายได้คืน (Lost & Found)',
          items: lostItems.map((it) => ({
            domain: 'lost',
            id: it.id,
            badge: it.item_code || 'LF',
            title: it.title,
            subtitle: `${it.category || '-'} • พบที่ ${it.location || '-'} • ${it.status === 'CLAIMED' ? 'ส่งมอบแล้ว' : 'รอเจ้าของ'}`,
            href: it.href
          }))
        },
        {
          title: '📣 คำสั่งปฏิบัติการ (Dispatches)',
          items: dispatches.map((d) => ({
            domain: 'dispatch',
            id: d.id,
            badge: d.target_shift || 'ALL',
            title: d.title,
            subtitle: d.snippet || 'คำสั่งศูนย์บัญชาการ',
            href: d.href
          }))
        },
        {
          title: '⚡ ทางลัดไปยังหน้าต่างๆ (Quick Jump)',
          items: jumps
        }
      ];

      renderGroups(groups);
    } catch (err) {
      if (err?.name === 'AbortError') return;
      renderGroups([
        {
          title: '⚡ ทางลัดไปยังหน้าต่างๆ (Quick Jump)',
          items: filterQuickJumps(q).map((j) => ({
            domain: 'jump',
            badge: j.icon,
            title: j.title,
            subtitle: j.subtitle,
            href: j.href,
            action: j.action
          }))
        }
      ], 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ค้นหาได้ชั่วคราว');
    }
  }

  window.openSarawatMdtSearch = function () {
    const dialog = ensureDialog();
    if (!dialog.open) {
      dialog.showModal();
    }
    const input = document.getElementById(INPUT_ID);
    if (input) {
      input.focus();
      input.select();
    }
  };

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      const dialog = ensureDialog();
      if (dialog.open) {
        dialog.close();
      } else {
        window.openSarawatMdtSearch();
      }
    }
  });
})();
