/**
 * 🛡️ SARAWAT PRANARAI - UNIVERSAL GLOBAL LAYOUT & COMPONENT CONTROLLER
 * ควบคุม Header, Navigation Bar, Mobile Drawer, Auth Profile และ Shared Components
 * เพื่อให้ทุก Route ในระบบดึงโครงสร้างมาจากจุดเดียว (Strict UI Sync Standard)
 */

(function () {
  'use strict';

  // Global Horizontal Overflow Guard (merged from nav-auth.js)
  if (!document.getElementById('sarawat-overflow-guard')) {
    const styleEl = document.createElement('style');
    styleEl.id = 'sarawat-overflow-guard';
    styleEl.textContent = 'html, body { overflow-x: hidden !important; max-width: 100vw !important; box-sizing: border-box !important; }';
    document.head.appendChild(styleEl);
  }

  function isPublicPortalPage() {
    const p = window.location.pathname.toLowerCase();
    return Boolean(
      document.body?.dataset?.publicHeader === 'true' ||
      p.startsWith('/verify') ||
      p.startsWith('/login') ||
      p.startsWith('/landing') ||
      p.startsWith('/attendance-checkin') ||
      p.startsWith('/crop')
    );
  }

  // Shared navigation items used in the all-screen menu drawer.
  const NAV_ITEMS = [
    { id: 'home', label: 'หน้าหลัก', icon: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>', href: '/' },
    { id: 'dispatch', label: 'ส่งแจ้งเตือน', icon: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/>', href: '/?openDispatch=1', action: 'dispatch', highlight: 'rose' },
    { id: 'roster', label: 'ทำเนียบสารวัตรทั้งหมด', icon: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>', href: '/?tab=roster' },
    { id: 'recruitment', label: '📋 สอบเข้าสารวัตร', icon: '<path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="m9 14 2 2 4-4"/>', href: '/recruitment', highlight: 'amber', leaderOnly: true },
    { id: 'attendance-scan', label: 'เช็คชื่อ', icon: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', href: '/attendance-scan', highlight: 'emerald' },
    { id: 'analytics', label: 'สถิติ & คลังข้อมูล', icon: '<path d="M4 19V5m0 14h16M8 15v-4m4 4V7m4 8V9m4 6v-6"/>', href: '/analytics', highlight: 'cyan' },
    { id: 'executive-brief', label: 'รายงานสรุปผู้บริหาร (A4)', icon: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>', href: '/executive-brief', highlight: 'amber' },
    { id: 'card-studio', label: 'ทำบัตร', icon: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8" cy="11" r="2"/><path d="M6 16c.6-1.3 1.3-2 2-2s1.4.7 2 2m3-4h5m-5 3h5"/>', href: '/card-studio' },
    { id: 'lost-found', label: 'ของหาย', icon: '<path d="m4 7 8-4 8 4v10l-8 4-8-4z"/><path d="m4 7 8 4 8-4m-8 4v10"/>', href: '/lost-found' }
  ];

  window.openDispatchModalFromNav = function (e) {
    if (e) e.preventDefault();
    const goDispatch = () => {
      if (typeof window.openDispatchModal === 'function') {
        window.openDispatchModal();
      } else {
        window.location.href = '/?openDispatch=1';
      }
    };
    const drawer = document.getElementById('mobile-nav-drawer');
    if (drawer && drawer.open) {
      drawer.addEventListener('close', goDispatch, { once: true });
      window.closeGlobalNav();
      return;
    }
    goDispatch();
  };

  // Detect Current Active Route
  function getActiveNavId() {
    const path = window.location.pathname.toLowerCase();
    if ((path === '/' || path === '/index.html') && new URLSearchParams(window.location.search).get('tab') === 'roster') {
      return 'roster';
    }
    if (path === '/' || path === '/index.html' || path === '/dashboard' || path === '/dashboard.html' || path === '/app' || path === '/console') {
      return 'home';
    }
    for (const item of NAV_ITEMS) {
      if (item.href !== '/' && path.startsWith(item.href)) {
        return item.id;
      }
    }
    return '';
  }

  // Create Header HTML
  function renderHeaderHTML() {
    if (isPublicPortalPage()) {
      return `
        <header id="sarawat-global-header" class="sarawat-global-header sticky top-0 z-50 border-b border-tactical-border px-3 sm:px-4 py-2 sm:py-2.5 w-full max-w-full">
          <div class="max-w-7xl mx-auto flex items-center justify-between gap-2 w-full flex-nowrap">
            <a href="/landing" class="flex items-center gap-2 sm:gap-2.5 min-w-0">
              <img src="/assets/logo.png" alt="ตราสารวัตรนักเรียน โรงเรียนพระนารายณ์" class="w-7 h-7 sm:w-8 sm:h-8 object-contain" onerror="this.src='/assets/school_emblem.png'">
              <div class="leading-tight min-w-0">
                <div class="flex items-center gap-1.5">
                  <span class="font-bold text-xs sm:text-sm tracking-wide text-slate-100 uppercase font-tactical truncate">SARAWAT PRANARAI</span>
                  <span class="hidden sm:inline-flex text-[9px] font-mono px-1.5 py-0.2 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/30 font-semibold">VERIFICATION</span>
                </div>
                <p class="text-[10px] sm:text-[11px] text-slate-400 hidden md:block truncate">ระบบตรวจสอบบัตรสารวัตรนักเรียน • โรงเรียนพระนารายณ์</p>
              </div>
            </a>
            <a href="/login" class="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-300 hover:text-white transition">เข้าสู่ระบบเจ้าหน้าที่</a>
          </div>
        </header>
      `;
    }

    const activeId = getActiveNavId();
    const navLinks = NAV_ITEMS.map(item => `
      <a href="${item.href}"${item.action === 'dispatch' ? ' onclick="window.openDispatchModalFromNav(event)"' : ''}${item.leaderOnly ? ' data-leader-only="true" hidden style="display:none"' : ''} class="global-nav-link${item.leaderOnly ? ' hidden' : ''}${item.id === activeId ? ' is-active' : ''}"${item.id === activeId ? ' aria-current="page"' : ''}>
        <svg class="global-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${item.icon}</svg>
        <span>${item.label}</span>
        <svg class="global-nav-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
      </a>
    `).join('');

    return `
      <header id="sarawat-global-header" class="sarawat-global-header sticky top-0 z-50 border-b border-tactical-border px-3 sm:px-4 py-2 sm:py-2.5 w-full max-w-full">
        <div class="max-w-7xl mx-auto flex items-center justify-between gap-2 sm:gap-3 w-full flex-nowrap">
          <div class="flex items-center gap-2 sm:gap-3 min-w-0">
            <button id="global-nav-toggle" type="button" onclick="window.toggleSarawatNav()" class="global-nav-toggle" aria-label="เปิดเมนูหลัก" aria-expanded="false" aria-controls="mobile-nav-drawer" title="เมนูหลัก">
              <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
            </button>
            <a href="/" class="flex items-center gap-2 sm:gap-2.5 min-w-0 group flex-shrink-0">
              <div class="relative flex-shrink-0">
                <img src="/assets/logo.png" alt="ตราสารวัตรนักเรียน โรงเรียนพระนารายณ์" class="w-7 h-7 sm:w-8 sm:h-8 md:w-9 md:h-9 object-contain" onerror="this.src='/assets/school_emblem.png'">
                <span class="absolute -bottom-0.5 -right-0.5 w-2 h-2 sm:w-2.5 sm:h-2.5 bg-emerald-500 rounded-full border-2 border-black live-dot"></span>
              </div>
              <div class="leading-tight min-w-0">
                <div class="flex items-center gap-1 sm:gap-1.5 flex-nowrap">
                  <span class="font-bold text-xs sm:text-sm tracking-wide text-slate-100 uppercase font-tactical truncate">SARAWAT PRANARAI</span>
                </div>
              </div>
            </a>
          </div>

          <!-- Page actions and account controls remain available beside the menu. -->
          <div class="flex items-center gap-1.5 sm:gap-2 flex-shrink-0 flex-nowrap" id="header-action-container">
            <button id="btn-mdt-search" type="button" onclick="window.openSarawatMdtSearch && window.openSarawatMdtSearch()" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-cyan-500/35 hover:border-cyan-400/60 text-xs font-medium text-cyan-200 transition active:scale-95" title="ค้นหาฐานข้อมูลกลาง (Ctrl+K)">
              <svg class="w-3.5 h-3.5 text-cyan-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
              <span class="hidden sm:inline">ค้นหา</span>
              <kbd class="hidden md:inline-block px-1 py-0.5 text-[10px] font-mono rounded bg-black/60 border border-slate-700 text-slate-400">Ctrl+K</kbd>
            </button>
            <!-- Optional Page-Specific Action Slot -->
            <div id="header-page-action-slot" class="flex items-center gap-1.5"></div>

          </div>
        </div>

        <dialog id="mobile-nav-drawer" class="global-nav-drawer" aria-labelledby="global-nav-heading">
          <div id="mobile-nav-drawer-content" class="global-nav-drawer-content">
            <div class="global-nav-drawer-heading">
              <div>
                <h2 id="global-nav-heading">เมนูหลัก</h2>
                <p>SARAWAT PRANARAI</p>
              </div>
              <button type="button" class="global-nav-close" onclick="closeGlobalNav()" aria-label="ปิดเมนู" autofocus>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
              </button>
            </div>
            <nav id="main-nav-bar" class="global-nav-list" aria-label="เมนูระบบ">
              ${navLinks}
            </nav>
            <div class="global-nav-secondary">
              <button type="button" onclick="window.openFeatureGuideFromNav()" class="global-nav-secondary-link">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.6 9a2.5 2.5 0 1 1 4.2 1.8c-1.1 1-1.8 1.3-1.8 2.7m0 3h.01"/></svg>
                <span>คู่มือการใช้งาน</span>
              </button>
              <a href="https://discord.com/app" target="_blank" rel="noopener noreferrer" class="global-nav-secondary-link">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 7.5a13 13 0 0 1 8 0m-9 1.2a11 11 0 0 1 10 0M6 18c3.8 2 8.2 2 12 0l1.5-8.5A14 14 0 0 0 16 7l-1 1.5a10 10 0 0 0-6 0L8 7a14 14 0 0 0-3.5 2.5L6 18Z"/><circle cx="9" cy="13" r=".8"/><circle cx="15" cy="13" r=".8"/></svg>
                <span>เปิด Discord</span>
                <span class="global-nav-external" aria-hidden="true">↗</span>
              </a>
            </div>
          </div>
        </dialog>
      </header>
    `;
  }

  function finishClosingNav(drawer) {
    if (!drawer || !drawer.open || !drawer.classList.contains('is-closing')) return;
    drawer.close();
    drawer.classList.remove('is-closing');
  }

  window.closeGlobalNav = function () {
    const drawer = document.getElementById('mobile-nav-drawer');
    if (!drawer || !drawer.open || drawer.classList.contains('is-closing')) return;
    drawer.classList.add('is-closing');
    window.setTimeout(() => finishClosingNav(drawer), 220);
  };

  window.openFeatureGuideFromNav = function () {
    const drawer = document.getElementById('mobile-nav-drawer');
    if (!drawer || !drawer.open) {
      window.SarawatUI?.openFeatureGuideModal();
      return;
    }
    drawer.addEventListener('close', () => window.SarawatUI?.openFeatureGuideModal(), { once: true });
    window.closeGlobalNav();
  };

  // Kept as a compatibility name for page scripts that already call this function.
  window.toggleSarawatNav = function () {
    const drawer = document.getElementById('mobile-nav-drawer');
    if (!drawer) return;
    if (drawer.open) {
      window.closeGlobalNav();
      return;
    }

    drawer.classList.remove('is-closing');
    drawer.showModal();
    window.requestAnimationFrame(() => {
      if (drawer.open && !drawer.classList.contains('is-closing')) {
        drawer.classList.add('is-visible');
      }
    });
    const toggle = document.getElementById('global-nav-toggle');
    if (toggle) {
      toggle.setAttribute('aria-expanded', 'true');
      toggle.setAttribute('aria-label', 'ปิดเมนูหลัก');
    }
  };

  window.toggleMobileNav = window.toggleSarawatNav;

  document.addEventListener('click', (event) => {
    const drawer = document.getElementById('mobile-nav-drawer');
    if (!drawer || !drawer.open || event.target !== drawer) return;
    const bounds = drawer.getBoundingClientRect();
    const clickedInside = event.clientX >= bounds.left && event.clientX <= bounds.right && event.clientY >= bounds.top && event.clientY <= bounds.bottom;
    if (!clickedInside) window.closeGlobalNav();
  });

  document.addEventListener('cancel', (event) => {
    if (event.target?.id === 'mobile-nav-drawer') {
      event.preventDefault();
      window.closeGlobalNav();
    }
  }, true);

  document.addEventListener('transitionend', (event) => {
    if (event.target?.id === 'mobile-nav-drawer' && event.propertyName === 'transform') {
      finishClosingNav(event.target);
    }
  });

  document.addEventListener('close', (event) => {
    if (event.target?.id !== 'mobile-nav-drawer') return;
    const toggle = document.getElementById('global-nav-toggle');
    if (toggle) {
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', 'เปิดเมนูหลัก');
    }
    event.target.classList.remove('is-visible');
  }, true);

  // Left Quick Menu Toggle (Annotation 6)
  window.toggleLeftQuickMenu = function (e) {
    if (e) e.stopPropagation();
    const popover = document.getElementById('left-quick-menu-popover');
    if (popover) {
      popover.classList.toggle('hidden');
    }
  };

  // Close Left Quick Menu when clicking outside
  document.addEventListener('click', (e) => {
    const popover = document.getElementById('left-quick-menu-popover');
    if (popover && !popover.classList.contains('hidden')) {
      if (!popover.contains(e.target)) {
        popover.classList.add('hidden');
      }
    }
  });

  // Mount Header to Document
  function mountGlobalHeader() {
    const existingHeader = document.getElementById('sarawat-global-header') || document.querySelector('body > header');
    const headerHTML = renderHeaderHTML();

    if (existingHeader) {
      existingHeader.outerHTML = headerHTML;
    } else {
      document.body.insertAdjacentHTML('afterbegin', headerHTML);
    }

    // Attach Toast Container if missing
    if (!document.getElementById('sarawat-toast-container')) {
      const toastContainer = document.createElement('div');
      toastContainer.id = 'sarawat-toast-container';
      document.body.appendChild(toastContainer);
    }

    // Inject Motion Engine if not already present
    if (!document.getElementById('sarawat-motion-script')) {
      const motionScript = document.createElement('script');
      motionScript.id = 'sarawat-motion-script';
      motionScript.src = '/assets/js/motion.js';
      motionScript.defer = true;
      document.head.appendChild(motionScript);
    }
  }

  // User Profile Loader via single /api/auth/me request (merged from nav-auth.js)
  async function loadUserProfile() {
    const isPublic = isPublicPortalPage();
    if (isPublic) return;
    try {
      const res = await fetch('/api/auth/me');
      if (!res.ok) {
        if (res.status === 401) {
          const returnUrl = encodeURIComponent(window.location.pathname + window.location.search);
          window.location.href = `/login?redirect=${returnUrl}`;
        }
        return;
      }
      const data = await res.json();
      if (!data || !data.loggedIn || !data.user) {
        const returnUrl = encodeURIComponent(window.location.pathname + window.location.search);
        window.location.href = `/login?redirect=${returnUrl}`;
        return;
      }

      const user = data.user;
      window.currentUser = user;
      document.dispatchEvent(new CustomEvent('sarawat:user_loaded', { detail: user }));

      // Do not inject badge on attendance-scan to preserve camera viewport
      if (window.location.pathname.includes('attendance-scan')) return;
      if (document.getElementById('nav-user-profile-badge')) return;

      const headerActions = document.getElementById('header-action-container');
      if (!headerActions) return;

      const avatarUrl = user.avatar || '/assets/logo.png';
      const displayName = user.displayName || user.username || 'สารวัตร';
      const isSysAdmin = Boolean(user.isAdmin || user.role === 'ADMIN' || (user.rank && user.rank.includes('ดูแล')));
      const isTeacher = Boolean(user.isTeacher || user.role === 'TEACHER' || (user.rank && user.rank.includes('ครู')));
      let rankTitle = user.rank;
      if (!rankTitle || isSysAdmin || isTeacher) {
        if (isSysAdmin) {
          rankTitle = '⚡ ผู้ดูแลระบบ';
        } else if (isTeacher) {
          rankTitle = '👨‍🏫 ครูที่ปรึกษา';
        } else if (user.isLeader) {
          rankTitle = '👑 ผู้บริหาร/หัวหน้า';
        } else {
          rankTitle = '🛡️ สารวัตรนักเรียน';
        }
      }

      let badgeRoleColor = 'text-amber-400/90';
      let badgeBorderColor = 'border-indigo-500/70';
      let dotColor = 'bg-emerald-500';

      if (isSysAdmin) {
        badgeRoleColor = 'text-rose-400 font-bold';
        badgeBorderColor = 'border-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.4)]';
        dotColor = 'bg-rose-500 shadow-[0_0_6px_#f43f5e]';
      } else if (isTeacher) {
        badgeRoleColor = 'text-amber-300 font-bold';
        badgeBorderColor = 'border-amber-400 shadow-[0_0_8px_rgba(245,158,11,0.4)]';
        dotColor = 'bg-amber-400 shadow-[0_0_6px_#f59e0b]';
      }

      // 🚨 Inject Tactical Dispatch Button in Global Header
      const canManage = Boolean(user.canManageMembers || user.isAdmin || user.isTeacher || user.isPresident || user.isVicePresident || isSysAdmin || isTeacher || ['ADMIN', 'TEACHER', 'PRESIDENT', 'VICE_PRESIDENT'].includes(user.role));
      const isLeaderOrAdmin = Boolean(canManage || user.isLeader || user.isCommander || ['HEAD', 'DEPUTY'].includes(String(user.shiftRole || '').toUpperCase()));
      document.querySelectorAll('[data-leader-only="true"]').forEach((el) => {
        if (isLeaderOrAdmin) {
          el.hidden = false;
          el.classList.remove('hidden');
          el.style.display = '';
        } else {
          el.hidden = true;
          el.classList.add('hidden');
          el.style.display = 'none';
        }
      });
      
      if (canManage && !document.getElementById('global-dispatch-header-btn')) {
        const dispatchBtn = document.createElement('button');
        dispatchBtn.id = 'global-dispatch-header-btn';
        dispatchBtn.type = 'button';
        dispatchBtn.className = 'px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-lg bg-gradient-to-r from-red-600 via-rose-600 to-amber-600 hover:from-red-500 hover:to-amber-500 text-white text-[11px] sm:text-xs font-bold font-mono flex items-center gap-1.5 transition shadow-lg shadow-red-500/25 active:scale-95 animate-pulse flex-shrink-0';
        dispatchBtn.title = 'ศูนย์สั่งการด่วน & แจ้งเตือนเสียง AI';
        dispatchBtn.innerHTML = `<span>🚨</span><span class="hidden sm:inline tracking-wider uppercase">สั่งการด่วน</span>`;
        dispatchBtn.onclick = () => {
          if (typeof window.openDispatchModal === 'function') {
            window.openDispatchModal();
          } else {
            window.location.href = '/?openDispatch=1';
          }
        };
        headerActions.insertBefore(dispatchBtn, headerActions.firstChild);
      }

      const profileBadge = document.createElement('div');
      profileBadge.id = 'nav-user-profile-badge';
      profileBadge.className = 'relative flex items-center gap-1.5 sm:gap-2 pl-1.5 sm:pl-2.5 border-l border-slate-800/80 flex-shrink-0';
      profileBadge.innerHTML = `
        <div role="button" tabindex="0" class="flex items-center gap-1.5 sm:gap-2 cursor-pointer group select-none" title="คลิกเพื่อดูโปรไฟล์และจัดการข้อมูลส่วนตัว" onclick="window.toggleUserProfileDropdown(event)" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window.toggleUserProfileDropdown(event);}">
          <div class="relative flex-shrink-0">
            <img src="${avatarUrl}" alt="${displayName}" class="w-7 h-7 sm:w-8 sm:h-8 rounded-full border ${badgeBorderColor} shadow-md object-cover flex-shrink-0 group-hover:border-amber-400 group-hover:scale-105 transition" onerror="this.src='/assets/logo.png'">
            <span class="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ${dotColor} border border-black live-dot"></span>
          </div>
          <div class="hidden md:flex flex-col text-left leading-tight">
            <div class="flex items-center gap-1">
              <span class="text-xs font-semibold text-slate-100 truncate max-w-[110px] group-hover:text-amber-300 transition">${displayName}</span>
              <span class="text-[9px] text-slate-400 group-hover:text-amber-400 transition">▾</span>
            </div>
            <span class="text-[10px] ${badgeRoleColor} font-mono truncate max-w-[110px]">${rankTitle}</span>
          </div>
        </div>

        <!-- User Profile Dropdown Popover -->
        <div id="user-profile-dropdown" class="hidden absolute right-0 top-full mt-2 w-72 sm:w-80 max-w-[calc(100vw-20px)] bg-slate-900/95 border border-tactical-border/90 rounded-2xl shadow-[0_16px_40px_rgba(0,0,0,0.85)] backdrop-blur-xl p-4 z-[100] text-slate-200 font-sans transition-all duration-200">
          
          <!-- Header Profile Info -->
          <div class="flex items-center gap-3 pb-3 border-b border-tactical-border/70">
            <div class="relative flex-shrink-0">
              <img src="${avatarUrl}" alt="${displayName}" class="w-12 h-12 rounded-full border-2 ${badgeBorderColor} object-cover shadow-lg" onerror="this.src='/assets/logo.png'">
              <span class="absolute bottom-0 right-0 w-3 h-3 rounded-full ${dotColor} border-2 border-slate-900"></span>
            </div>
            <div class="min-w-0 flex-1 text-left">
              <div class="font-bold text-sm text-slate-100 truncate">${displayName}</div>
              <div class="text-xs text-amber-300/90 font-medium truncate">${user.nickname ? `ชื่อเล่น: ${user.nickname}` : ''} ${user.dutyId ? `<span class="font-mono text-amber-400">[${user.dutyId}]</span>` : ''}</div>
              <div class="mt-1 flex items-center gap-1.5 flex-wrap">
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold ${isSysAdmin ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40' : (isTeacher ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' : 'bg-blue-500/20 text-blue-300 border border-blue-500/40')}">
                  ${rankTitle}
                </span>
              </div>
            </div>
          </div>

          <!-- Quick Info Grid -->
          <div class="grid grid-cols-2 gap-2 py-3 text-xs border-b border-tactical-border/70 text-slate-300">
            <div class="p-2 rounded-lg bg-tactical-950/70 border border-tactical-border/60">
              <div class="text-[10px] text-slate-400 font-mono">ชั้น / ห้อง</div>
              <div class="font-bold text-slate-200 truncate">${user.gradeClass ? `ม.${user.gradeClass}` : (isTeacher ? 'ครูที่ปรึกษา' : '-')} ${user.studentNo ? `(#${user.studentNo})` : ''}</div>
            </div>
            <div class="p-2 rounded-lg bg-tactical-950/70 border border-tactical-border/60">
              <div class="text-[10px] text-slate-400 font-mono">ผลัดเวร</div>
              <div class="font-bold text-slate-200 truncate">${user.dutyDay || (isTeacher ? 'ทุกวัน' : '-')}</div>
            </div>
            <div class="col-span-2 p-2 rounded-lg bg-tactical-950/70 border border-tactical-border/60 flex items-center justify-between">
              <span class="text-[10px] text-slate-400 font-mono">เบอร์โทรศัพท์:</span>
              <span class="font-mono font-bold text-slate-200">${user.phoneNumber || '-'}</span>
            </div>
          </div>

          <!-- Action Buttons -->
          <div class="pt-3 flex flex-col gap-2">
            <button onclick="window.handleOpenMyProfileEdit(event)" class="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-black font-bold text-xs flex items-center justify-center gap-1.5 shadow-md active:scale-98 transition">
              <span>✏️</span> แก้ไขข้อมูลของฉัน
            </button>

            <button onclick="window.handleOpenMyCard(event)" class="w-full py-2 px-3 rounded-xl bg-tactical-850 hover:bg-tactical-800 border border-tactical-border text-slate-200 text-xs flex items-center justify-center gap-1.5 active:scale-98 transition">
              <span>🪪</span> เปิดดูบัตรประจำตัวสารวัตร
            </button>

            <a href="/logout" class="w-full py-1.5 px-3 rounded-lg text-center text-xs text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 transition mt-1">
              🚪 ออกจากระบบ
            </a>
          </div>
        </div>
      `;

      // Insert before mobile hamburger button
      const hamburger = headerActions.querySelector('button[onclick*="toggleMobileNav"]');
      if (hamburger) {
        headerActions.insertBefore(profileBadge, hamburger);
      } else {
        headerActions.appendChild(profileBadge);
      }
    } catch (e) {
      console.warn('[GLOBAL-LAYOUT] Profile load error:', e);
    }
  }

  // Toggle User Profile Dropdown
  window.toggleUserProfileDropdown = function (e) {
    if (e) e.stopPropagation();
    const dropdown = document.getElementById('user-profile-dropdown');
    if (dropdown) {
      dropdown.classList.toggle('hidden');
    }
  };

  // Close User Profile Dropdown when clicking outside or pressing Escape
  document.addEventListener('click', (e) => {
    const dropdown = document.getElementById('user-profile-dropdown');
    const badge = document.getElementById('nav-user-profile-badge');
    if (dropdown && !dropdown.classList.contains('hidden')) {
      if (!dropdown.contains(e.target) && !badge.contains(e.target)) {
        dropdown.classList.add('hidden');
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const dropdown = document.getElementById('user-profile-dropdown');
      if (dropdown && !dropdown.classList.contains('hidden')) {
        dropdown.classList.add('hidden');
      }
    }
  });

  // Action: Open Self Edit Modal
  window.handleOpenMyProfileEdit = function (e) {
    if (e) e.stopPropagation();
    const dropdown = document.getElementById('user-profile-dropdown');
    if (dropdown) dropdown.classList.add('hidden');

    const u = window.currentUser;
    if (!u) return;

    // ถ้าอยู่ในหน้าหลักที่มี openCardModal อยู่แล้ว
    if (typeof window.openCardModal === 'function') {
      const targetId = u.memberId || (window.allMembers && window.allMembers.find(m => m.discord_id === u.id || m.duty_id === u.dutyId)?.id);
      if (targetId) {
        window.openCardModal(targetId);
        setTimeout(() => {
          if (typeof window.toggleMemberEditMode === 'function') {
            window.toggleMemberEditMode(true);
          }
        }, 150);
        return;
      }
    }

    // ถ้าอยู่หน้าอื่น ให้ย้ายไปหน้าหลักพร้อมคำสั่งเปิดโหมดแก้ไขทันที
    const memberParam = u.memberId ? `&memberId=${u.memberId}` : '';
    window.location.href = `/?edit=self${memberParam}`;
  };

  // Action: Open Official ID Card
  window.handleOpenMyCard = function (e) {
    if (e) e.stopPropagation();
    const dropdown = document.getElementById('user-profile-dropdown');
    if (dropdown) dropdown.classList.add('hidden');

    const u = window.currentUser;
    if (!u) return;

    if (typeof window.openCardModal === 'function') {
      const targetId = u.memberId || (window.allMembers && window.allMembers.find(m => m.discord_id === u.id || m.duty_id === u.dutyId)?.id);
      if (targetId) {
        window.openCardModal(targetId);
        return;
      }
    }

    const cardId = u.memberId || u.id;
    window.open(`/card?id=${cardId}`, '_blank');
  };

  // Universal UI Helpers Object
  window.SarawatUI = {
    toast: function (message, type = 'info', duration = 3500) {
      const container = document.getElementById('sarawat-toast-container');
      if (!container) return;

      const toast = document.createElement('div');
      toast.className = 'sarawat-toast-item';

      let icon = 'ℹ️';
      let borderClass = 'border-tactical-border';
      if (type === 'success') {
        icon = '✅';
        borderClass = 'border-emerald-500/50 text-emerald-300';
      } else if (type === 'error') {
        icon = '🚨';
        borderClass = 'border-rose-500/50 text-rose-300';
      } else if (type === 'warning') {
        icon = '⚠️';
        borderClass = 'border-amber-500/50 text-amber-300';
      }

      toast.classList.add(...borderClass.split(/\s+/).filter(Boolean));
      toast.innerHTML = `<span class="text-base">${icon}</span><span class="flex-1">${message}</span>`;
      container.appendChild(toast);

      setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(0.5rem) scale(0.95)';
        setTimeout(() => toast.remove(), 250);
      }, duration);
    },

    modal: function ({ title, bodyHtml, confirmText = 'ตกลง', cancelText = 'ยกเลิก', onConfirm }) {
      const existing = document.getElementById('sarawat-universal-modal');
      if (existing) existing.remove();

      const modalEl = document.createElement('div');
      modalEl.id = 'sarawat-universal-modal';
      modalEl.className = 'fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';
      modalEl.innerHTML = `
        <div class="bg-tactical-900 border border-tactical-border rounded-2xl max-w-lg w-full p-5 sm:p-6 shadow-2xl relative max-h-[90vh] overflow-y-auto">
          <div class="flex items-center justify-between border-b border-tactical-border pb-3 mb-4">
            <h3 class="font-bold text-slate-100 text-sm sm:text-base flex items-center gap-2">
              <span class="text-amber-400">🛡️</span> ${title}
            </h3>
            <button onclick="document.getElementById('sarawat-universal-modal').remove()" class="text-slate-400 hover:text-white p-1 rounded-lg">✕</button>
          </div>
          <div class="text-slate-300 text-xs sm:text-sm space-y-3 leading-relaxed mb-5">
            ${bodyHtml}
          </div>
          <div class="flex justify-end gap-2 pt-3 border-t border-tactical-border">
            ${cancelText ? `<button onclick="document.getElementById('sarawat-universal-modal').remove()" class="btn-tactical btn-tactical-subtle">${cancelText}</button>` : ''}
            <button id="sarawat-modal-confirm-btn" class="btn-tactical btn-tactical-primary">${confirmText}</button>
          </div>
        </div>
      `;

      document.body.appendChild(modalEl);
      const confirmBtn = document.getElementById('sarawat-modal-confirm-btn');
      if (confirmBtn) {
        confirmBtn.onclick = () => {
          modalEl.remove();
          if (typeof onConfirm === 'function') onConfirm();
        };
      }
    },

    confirmSensitiveAction: function ({
      title = 'ยืนยันการเข้าถึงข้อมูลส่วนบุคคล',
      description = 'การดำเนินการนี้เกี่ยวข้องกับข้อมูลส่วนบุคคล ระบบจะบันทึกชื่อผู้ใช้งาน บทบาท และเวลาที่เข้าถึงไว้ในประวัติตรวจสอบ',
      resourceType = 'pii',
      resourceId = null,
      action = 'PII_ACCESS',
      itemCount = 1,
      reason = '',
      skipAuditPost = false,
      confirmText = 'ยืนยันและบันทึกประวัติ',
      cancelText = 'ยกเลิก'
    } = {}) {
      return new Promise((resolve) => {
        let dialog = document.getElementById('sarawat-privacy-confirm-dialog');
        if (!dialog) {
          dialog = document.createElement('dialog');
          dialog.id = 'sarawat-privacy-confirm-dialog';
          dialog.setAttribute('aria-labelledby', 'sarawat-privacy-dialog-title');
          dialog.className = 'sarawat-privacy-dialog bg-slate-950 border border-amber-500/40 rounded-2xl max-w-md w-[calc(100vw-2rem)] p-5 sm:p-6 shadow-2xl text-slate-100';
          document.body.appendChild(dialog);
        }

        const esc = (val) => String(val ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');

        dialog.innerHTML = `
          <div class="space-y-4">
            <div class="flex items-start gap-3">
              <span class="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-300 shrink-0 text-base">🔒</span>
              <div class="min-w-0">
                <h1 id="sarawat-privacy-dialog-title" class="text-sm sm:text-base font-bold text-white leading-snug">${esc(title)}</h1>
                <p class="text-[11px] text-amber-300/90 mt-0.5 font-mono">ระบบคุ้มครองข้อมูลส่วนบุคคล (Audit Log)</p>
              </div>
            </div>
            <p class="text-xs sm:text-sm text-slate-300 leading-relaxed bg-slate-900/80 border border-slate-800 rounded-xl p-3">
              ${esc(description)}
            </p>
            <div class="text-[11px] text-slate-400 font-mono flex flex-wrap gap-x-3 gap-y-1">
              <span>รายการ: ${esc(resourceType)}${resourceId ? ` #${esc(resourceId)}` : ''}</span>
              <span>จำนวน: ${esc(itemCount)} รายการ</span>
            </div>
            <form method="dialog" class="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
              <button type="submit" value="cancel" autofocus class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold transition">${esc(cancelText)}</button>
              <button type="submit" value="confirm" class="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition shadow">${esc(confirmText)}</button>
            </form>
          </div>
        `;

        const handleClose = () => {
          const ok = dialog.returnValue === 'confirm';
          dialog.returnValue = '';
          dialog.removeEventListener('close', handleClose);
          if (ok && !skipAuditPost) {
            fetch('/api/audit/privacy-event', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action, resourceType, resourceId, itemCount, reason })
            }).catch(() => {});
          }
          resolve(ok);
        };

        dialog.returnValue = '';
        dialog.addEventListener('close', handleClose);
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
          const ok = window.confirm(`${title}\n\n${description}`);
          dialog.returnValue = ok ? 'confirm' : 'cancel';
          dialog.removeAttribute('open');
          handleClose();
        }
      });
    },

    showLoading: function (text = 'กำลังดำเนินการ...') {
      if (typeof window.__sarawatShowLoading === 'function') window.__sarawatShowLoading(text);
    },

    hideLoading: function () {
      if (typeof window.__sarawatHideLoading === 'function') window.__sarawatHideLoading();
    },

    setButtonLoading: function (btn, isLoading, loadingText = '') {
      if (!btn || !(btn instanceof Element)) return;
      if (isLoading) {
        if (btn.dataset.sarawatLoading === '1') return;
        btn.dataset.sarawatLoading = '1';
        btn.dataset.sarawatOrigDisabled = btn.disabled ? '1' : '0';
        btn.classList.add('is-loading');
        btn.disabled = true;
        const spinner = document.createElement('progress');
        spinner.className = 'loading-spinner loading-spinner-sm';
        spinner.setAttribute('aria-label', loadingText || 'กำลังดำเนินการ');
        spinner.dataset.sarawatSpinner = '1';
        btn.prepend(spinner);
      } else {
        if (btn.dataset.sarawatLoading !== '1') return;
        delete btn.dataset.sarawatLoading;
        btn.classList.remove('is-loading');
        btn.disabled = btn.dataset.sarawatOrigDisabled === '1';
        delete btn.dataset.sarawatOrigDisabled;
        btn.querySelector('progress[data-sarawat-spinner="1"]')?.remove();
      }
    },

    openFeatureGuideModal: function () {
      this.modal({
        title: 'แนะนำฟังก์ชันศูนย์บัญชาการสารวัตรนักเรียน',
        bodyHtml: `
          <div class="space-y-3 text-xs sm:text-sm">
            <div class="p-3 rounded-xl bg-tactical-950 border border-tactical-border">
              <span class="font-bold text-amber-300">🛡️ หน้าหลัก (Central Command):</span>
              <p class="text-slate-400 text-xs mt-1">มอนิเตอร์กำลังพลสารวัตร, คดีเหตุการณ์เร่งด่วน, ตารางเวรปฏิบัติหน้าที่ และสถานะบอท Discord 24 ชั่วโมง</p>
            </div>
            <div class="p-3 rounded-xl bg-tactical-950 border border-tactical-border">
              <span class="font-bold text-emerald-300">⚡ เช็คชื่อประจำเวร (Attendance & Check-in):</span>
              <p class="text-slate-400 text-xs mt-1">บันทึกสถานะเข้าเวรรายบุคคล เช็คชื่อ Selfie พิกัด GPS หรือสแกนใบตาราง A4 อัตโนมัติ</p>
            </div>
            <div class="p-3 rounded-xl bg-tactical-950 border border-tactical-border">
              <span class="font-bold text-cyan-300">📊 สถิติ & คลังข้อมูล (Analytics):</span>
              <p class="text-slate-400 text-xs mt-1">วิเคราะห์แนวโน้มการลาเวร สถิติการตรวจตรา รายงานสรุปผลไตรมาส</p>
            </div>
            <div class="p-3 rounded-xl bg-tactical-950 border border-tactical-border">
              <span class="font-bold text-indigo-300">🎨 ทำบัตร (Card Studio):</span>
              <p class="text-slate-400 text-xs mt-1">ออกแบบและพิมพ์บัตรประจำตัวสารวัตรนักเรียนมาตรฐานสากล CR80 Vertical</p>
            </div>
          </div>
        `,
        confirmText: 'รับทราบ',
        cancelText: null
      });
    }
  };

  function mountMdtSearchScript() {
    if (isPublicPortalPage() || document.querySelector('script[src*="/assets/js/mdt-search.js"]')) {
      return;
    }
    const s = document.createElement('script');
    s.src = '/assets/js/mdt-search.js';
    s.defer = true;
    document.body.appendChild(s);
  }

  function mountVersionBadgeScript() {
    if (document.getElementById('sarawat-os-version-dock') || document.querySelector('script[src*="/assets/js/version-badge.js"]')) {
      return;
    }
    const s = document.createElement('script');
    s.src = '/assets/js/version-badge.js';
    s.defer = true;
    document.body.appendChild(s);
  }

  function initGlobalActionLoaders() {
    if (window.__sarawatLoaderInitialized) return;
    window.__sarawatLoaderInitialized = true;

    let topBar = document.getElementById('sarawat-top-progress');
    if (!topBar) {
      topBar = document.createElement('progress');
      topBar.id = 'sarawat-top-progress';
      topBar.className = 'sarawat-global-progress';
      topBar.setAttribute('aria-label', 'กำลังโหลดข้อมูล');
      topBar.hidden = true;
      document.body.appendChild(topBar);
    }

    let pill = document.getElementById('sarawat-action-loader-pill');
    if (!pill) {
      pill = document.createElement('div');
      pill.id = 'sarawat-action-loader-pill';
      pill.hidden = true;
      const sp = document.createElement('progress');
      sp.className = 'loading-spinner';
      sp.setAttribute('aria-label', 'กำลังดำเนินการ');
      const txt = document.createElement('span');
      txt.id = 'sarawat-action-loader-text';
      txt.setAttribute('role', 'status');
      txt.setAttribute('aria-live', 'polite');
      txt.textContent = 'กำลังดำเนินการ...';
      pill.appendChild(sp);
      pill.appendChild(txt);
      document.body.appendChild(pill);
    }

    let pendingCount = 0;
    let pillTimer = null;
    let safetyTimer = null;
    let lastClickedBtn = null;
    let lastClickedAt = 0;

    function applyVisible(labelText) {
      const txtEl = document.getElementById('sarawat-action-loader-text');
      if (txtEl && labelText) txtEl.textContent = labelText;
      if (topBar) topBar.hidden = false;
      if (pill && pill.hidden && !pillTimer) {
        pillTimer = setTimeout(() => {
          pillTimer = null;
          if (pendingCount > 0 && pill) pill.hidden = false;
        }, 120);
      }
      if (safetyTimer) clearTimeout(safetyTimer);
      safetyTimer = setTimeout(() => {
        pendingCount = 0;
        clearTimersAndHide();
      }, 18000);
    }

    function clearTimersAndHide() {
      if (pillTimer) { clearTimeout(pillTimer); pillTimer = null; }
      if (safetyTimer) { clearTimeout(safetyTimer); safetyTimer = null; }
      if (topBar) topBar.hidden = true;
      if (pill) pill.hidden = true;
    }

    window.__sarawatShowLoading = function (label = 'กำลังดำเนินการ...') {
      pendingCount++;
      applyVisible(label);
    };
    window.__sarawatHideLoading = function () {
      pendingCount = Math.max(0, pendingCount - 1);
      if (pendingCount === 0) clearTimersAndHide();
    };

    document.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('button') : null;
      if (btn && !btn.disabled && btn.id !== 'global-nav-toggle' && !btn.closest('#sarawat-privacy-confirm-dialog')) {
        lastClickedBtn = btn;
        lastClickedAt = Date.now();
      }
      const link = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (link && !e.defaultPrevented && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
        const rawHref = link.getAttribute('href') || '';
        const target = (link.getAttribute('target') || '').toLowerCase();
        if (
          rawHref.startsWith('/') &&
          !rawHref.startsWith('//') &&
          !rawHref.includes('#') &&
          target !== '_blank' &&
          !link.hasAttribute('download')
        ) {
          window.__sarawatShowLoading('กำลังเปิดหน้า...');
        }
      }
    }, true);

    document.addEventListener('submit', (e) => {
      const form = e.target;
      if (!form || (form.getAttribute('method') || '').toLowerCase() === 'dialog') return;
      window.__sarawatShowLoading('กำลังบันทึกข้อมูล...');
    }, true);

    window.addEventListener('pageshow', () => {
      pendingCount = 0;
      clearTimersAndHide();
      document.querySelectorAll('button[data-sarawat-loading="1"]').forEach((b) => window.SarawatUI?.setButtonLoading(b, false));
    });

    if (typeof window.fetch === 'function' && !window.fetch.__sarawatWrapped) {
      const origFetch = window.fetch.bind(window);
      const wrappedFetch = function (input, init) {
        const urlStr = typeof input === 'string' ? input : (input && input.url ? input.url : '');
        const skip = !urlStr || urlStr.includes('/api/events') || urlStr.includes('/api/audit/privacy-event');
        if (skip) return origFetch(input, init);

        const activeBtn = (lastClickedBtn && (Date.now() - lastClickedAt) < 250 && lastClickedBtn.isConnected)
          ? lastClickedBtn
          : null;
        if (activeBtn) {
          lastClickedBtn = null;
          window.SarawatUI?.setButtonLoading(activeBtn, true);
        }
        window.__sarawatShowLoading('กำลังโหลดข้อมูล...');
        return origFetch(input, init).finally(() => {
          window.__sarawatHideLoading();
          if (activeBtn) window.SarawatUI?.setButtonLoading(activeBtn, false);
        });
      };
      wrappedFetch.__sarawatWrapped = true;
      window.fetch = wrappedFetch;
    }
  }

  // Backward compatibility aliases
  window.openFeatureGuideModal = function () {
    window.SarawatUI.openFeatureGuideModal();
  };

  // Auto initialize on DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      mountGlobalHeader();
      initGlobalActionLoaders();
      mountVersionBadgeScript();
      mountMdtSearchScript();
      loadUserProfile();
    });
  } else {
    mountGlobalHeader();
    initGlobalActionLoaders();
    mountVersionBadgeScript();
    mountMdtSearchScript();
    loadUserProfile();
  }

})();
