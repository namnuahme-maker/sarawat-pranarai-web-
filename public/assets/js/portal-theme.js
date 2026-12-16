/**
 * SARAWAT PRANARAI // TACTICAL-OS — PORTAL CONTROLLER
 * Shared two-state OS-first color scheme toggle, cross-tab sync,
 * safe client redirect sanitizer, conditional popover polyfill,
 * and ResizeObserver single-tree responsive navbar.
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'sarawat-color-scheme';

  function sanitizeRedirectPath(raw, fallback = '/') {
    if (typeof raw !== 'string') return fallback;
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    if (!trimmed.startsWith('/')) return fallback;
    if (trimmed.startsWith('//') || trimmed.includes('\\')) return fallback;
    if (/[\u0000-\u001F\u007F]/.test(trimmed)) return fallback;
    if (/^\/login(?:\.html)?(?:[?#]|$)/i.test(trimmed)) return fallback;
    return trimmed;
  }

  function getSystemScheme() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return 'dark';
    }
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function getStoredScheme() {
    try {
      const val = window.localStorage.getItem(STORAGE_KEY);
      return val === 'light' || val === 'dark' ? val : null;
    } catch (_) {
      return null;
    }
  }

  function setStoredScheme(value) {
    try {
      if (value === 'light' || value === 'dark') {
        window.localStorage.setItem(STORAGE_KEY, value);
      } else {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch (_) {
      // Ignore storage failures in restricted browsing contexts.
    }
  }

  function applyScheme(storedValue) {
    if (typeof document === 'undefined') return;
    const resolved = storedValue === 'light' || storedValue === 'dark' ? storedValue : getSystemScheme();
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', storedValue || 'light dark');
    }
    if (storedValue === 'light' || storedValue === 'dark') {
      document.documentElement.dataset.colorScheme = storedValue;
    } else {
      delete document.documentElement.dataset.colorScheme;
    }
    document.documentElement.classList.toggle('dark', resolved === 'dark');
    document.documentElement.classList.toggle('light', resolved === 'light');
  }

  function toggleColorScheme() {
    const system = getSystemScheme();
    const current = getStoredScheme() ?? system;
    const target = current === 'dark' ? 'light' : 'dark';
    const nextStored = target === system ? null : target;
    setStoredScheme(nextStored);
    applyScheme(nextStored);
    return target;
  }

  function ensurePopoverPolyfill() {
    if (typeof HTMLElement !== 'undefined' && !Object.hasOwn(HTMLElement.prototype, 'popover')) {
      import('https://unpkg.com/@oddbird/popover-polyfill@latest/dist/popover.min.js').catch(() => {});
    }
  }

  function initPortalNavbar(headerId, navListId) {
    if (typeof document === 'undefined') return;
    const header = document.getElementById(headerId);
    const navList = document.getElementById(navListId);
    if (!header || !navList) return;

    const inner = header.querySelector('.pt-header-inner');
    const menuBtn = header.querySelector('.pt-menu-btn');
    if (!inner || !menuBtn) return;

    let lastCollapsedWidth = 0;
    let rafId = 0;

    function isPopoverOpen() {
      try {
        return navList.matches(':popover-open');
      } catch (_) {
        return navList.classList.contains(':popover-open');
      }
    }

    function measureAndSync(forceMeasure) {
      const currentWidth = header.getBoundingClientRect().width;
      const isWideNow = header.classList.contains('is-wide');
      if (!forceMeasure && !isWideNow && currentWidth <= lastCollapsedWidth) {
        return;
      }

      const wasOpen = !isWideNow && isPopoverOpen();
      if (wasOpen && typeof navList.hidePopover === 'function') {
        try { navList.hidePopover(); } catch (_) {}
      }

      header.classList.add('is-measuring', 'is-wide');
      navList.removeAttribute('popover');

      const fitsWide = inner.scrollWidth <= inner.clientWidth + 1;
      if (fitsWide) {
        menuBtn.setAttribute('aria-expanded', 'false');
        lastCollapsedWidth = 0;
      } else {
        header.classList.remove('is-wide');
        navList.setAttribute('popover', 'auto');
        lastCollapsedWidth = currentWidth;
        if (wasOpen && typeof navList.showPopover === 'function') {
          try { navList.showPopover(); } catch (_) {}
        }
        menuBtn.setAttribute('aria-expanded', String(isPopoverOpen()));
      }

      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        header.classList.remove('is-measuring');
      });
    }

    navList.addEventListener('toggle', (event) => {
      if (!header.classList.contains('is-wide')) {
        menuBtn.setAttribute('aria-expanded', String(event.newState === 'open'));
      }
    });

    navList.addEventListener('click', (event) => {
      const link = event.target.closest('a[href^="#"]');
      if (link && !header.classList.contains('is-wide') && isPopoverOpen()) {
        if (typeof navList.hidePopover === 'function') {
          try { navList.hidePopover(); } catch (_) {}
        }
      }
    });

    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(() => measureAndSync(false));
      observer.observe(header);
      observer.observe(navList);
    } else {
      window.addEventListener('resize', () => measureAndSync(true));
    }

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => measureAndSync(true)).catch(() => {});
    }
    if (document.readyState !== 'complete') {
      window.addEventListener('load', () => measureAndSync(true), { once: true });
    }
    measureAndSync(true);
  }

  function initPortalTheme() {
    applyScheme(getStoredScheme());

    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        toggleColorScheme();
      });
    });

    window.addEventListener('storage', (event) => {
      if (event.key === STORAGE_KEY) {
        applyScheme(getStoredScheme());
      }
    });

    if (typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onMediaChange = () => {
        if (!getStoredScheme()) {
          applyScheme(null);
        }
      };
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', onMediaChange);
      } else if (typeof mq.addListener === 'function') {
        mq.addListener(onMediaChange);
      }
    }
  }

  const api = {
    STORAGE_KEY,
    sanitizeRedirectPath,
    getSystemScheme,
    getStoredScheme,
    applyScheme,
    toggleColorScheme,
    ensurePopoverPolyfill,
    initPortalNavbar,
    initPortalTheme
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    root.SarawatPortal = api;
    ensurePopoverPolyfill();
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => initPortalTheme());
    } else {
      initPortalTheme();
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
