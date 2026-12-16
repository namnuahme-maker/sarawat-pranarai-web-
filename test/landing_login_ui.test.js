'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WEB_ROOT = path.join(__dirname, '..');
const PUBLIC_ROOT = path.join(WEB_ROOT, 'public');
const PORTAL_CSS_PATH = path.join(PUBLIC_ROOT, 'assets', 'css', 'portal-theme.css');
const PORTAL_JS_PATH = path.join(PUBLIC_ROOT, 'assets', 'js', 'portal-theme.js');
const LANDING_HTML_PATH = path.join(PUBLIC_ROOT, 'landing.html');
const LOGIN_HTML_PATH = path.join(PUBLIC_ROOT, 'login.html');

function readIfExists(filePath) {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null;
}

test('Portal assets exist and portal-theme.js exports safe redirect sanitizer + popover polyfill check', () => {
  assert.ok(fs.existsSync(PORTAL_CSS_PATH), 'portal-theme.css must exist');
  assert.ok(fs.existsSync(PORTAL_JS_PATH), 'portal-theme.js must exist');

  const jsCode = fs.readFileSync(PORTAL_JS_PATH, 'utf8');
  assert.match(jsCode, /Object\.hasOwn\(HTMLElement\.prototype,\s*['"]popover['"]\)/, 'Must feature-detect popover before polyfill');
  assert.ok(jsCode.includes('setAttribute') && jsCode.includes('removeAttribute'), 'Must sync popover via setAttribute/removeAttribute');

  const portal = require(PORTAL_JS_PATH);
  assert.equal(typeof portal.sanitizeRedirectPath, 'function', 'Must export sanitizeRedirectPath');
  assert.equal(portal.sanitizeRedirectPath('/'), '/');
  assert.equal(portal.sanitizeRedirectPath('/lost-found?tab=items#top'), '/lost-found?tab=items#top');
  assert.equal(portal.sanitizeRedirectPath('https://evil.example/phish'), '/');
  assert.equal(portal.sanitizeRedirectPath('http://evil.example'), '/');
  assert.equal(portal.sanitizeRedirectPath('//evil.example/login'), '/');
  assert.equal(portal.sanitizeRedirectPath('/\\evil.example'), '/');
  assert.equal(portal.sanitizeRedirectPath('javascript:alert(1)'), '/');
  assert.equal(portal.sanitizeRedirectPath('/login?redirect=/'), '/');
  assert.equal(portal.sanitizeRedirectPath('/login.html'), '/');
});

test('portal-theme.css implements light-dark tokens, meta color-scheme cascade, sticky clip, and a11y', () => {
  const css = readIfExists(PORTAL_CSS_PATH);
  assert.ok(css, 'portal-theme.css must exist');

  const requiredTokens = [
    'color-scheme: light dark',
    '&:has(> head > meta[name="color-scheme"][content="dark"])',
    '&:has(> head > meta[name="color-scheme"][content="light"])',
    'light-dark(',
    '@media (prefers-color-scheme: dark)',
    'scroll-padding-top',
    'prefers-reduced-motion',
    ':focus-visible',
    '@supports not (scrollbar-color: auto)',
    '@supports (overflow-x: clip)',
    'overflow-x: clip'
  ];
  for (const token of requiredTokens) {
    assert.ok(css.includes(token), `portal-theme.css must contain ${token}`);
  }
});

test('landing.html and login.html share unified head metadata, landmarks, zero FOUC, and clean icons', () => {
  for (const [name, filePath] of [['landing.html', LANDING_HTML_PATH], ['login.html', LOGIN_HTML_PATH]]) {
    const html = fs.readFileSync(filePath, 'utf8');

    assert.match(html, /<meta\s+name=["']color-scheme["']\s+content=["']light dark["']/i, `${name} must declare light dark color-scheme meta`);
    assert.match(html, /localStorage\.getItem\(["']sarawat-color-scheme["']\)/, `${name} must have inline FOUC-prevention script`);
    assert.ok(html.includes('/assets/css/portal-theme.css'), `${name} must load /assets/css/portal-theme.css`);
    assert.ok(html.includes('/assets/js/portal-theme.js'), `${name} must load /assets/js/portal-theme.js`);
    assert.ok(html.includes('/assets/js/version-badge.js'), `${name} must load /assets/js/version-badge.js`);
    assert.ok(html.includes('v2.7.0'), `${name} must show v2.7.0`);
    assert.ok(html.includes('<main'), `${name} must use <main> landmark`);
    assert.ok(html.includes('<header'), `${name} must use <header> landmark`);
    assert.ok(html.includes('<footer'), `${name} must use <footer> landmark`);
    assert.ok(html.includes('#main-content'), `${name} must include skip link to #main-content`);

    assert.equal(html.includes('user-scalable=no'), false, `${name} must not block pinch zoom`);
    assert.equal(html.includes('maximum-scale=1.0'), false, `${name} must not restrict max scale to 1.0`);

    for (const forbidden of ['bg-indigo-', 'from-indigo-', 'rgba(88, 101, 242', '🛡️', '🎨', '📦', '📊', '🔒', '⛔', '⚠️', '❌']) {
      assert.equal(html.includes(forbidden), false, `${name} must not contain legacy purple glow or emoji '${forbidden}'`);
    }
  }
});

test('login.html implements Split Tactical Portal, accessible status alerts, and XSS/redirect defenses', () => {
  const loginHtml = fs.readFileSync(LOGIN_HTML_PATH, 'utf8');

  assert.match(loginHtml, /lg:grid-cols-12|lg:grid-cols-2/, 'login.html must use a desktop 2-column split layout');
  assert.match(loginHtml, /id=["']status-box["'][^>]*role=["']alert["']/, '#status-box must expose role="alert"');
  assert.match(loginHtml, /id=["']btn-login["'][^>]*type=["']button["']/, '#btn-login must have type="button"');
  assert.ok(loginHtml.includes('sanitizeRedirectPath'), 'login.html must sanitize redirect paths');
  assert.match(loginHtml, /urlParams\.get\(['"]message['"]\)/, 'login.html must read message query param safely');
  assert.equal(loginHtml.includes('box.innerHTML'), false, 'login.html must never assign box.innerHTML');
  assert.equal(/\.innerHTML\s*=/.test(loginHtml), false, 'login.html must avoid innerHTML assignments');

  for (const href of ['href="/landing"', 'href="/lost-found"', 'href="/verify"']) {
    assert.ok(loginHtml.includes(href), `login.html must include link ${href}`);
  }
});

test('landing.html uses native popover nav, ARIA tablist/3D card button, zero dev leaks, and XSS-safe CLI', () => {
  const landingHtml = fs.readFileSync(LANDING_HTML_PATH, 'utf8');

  assert.match(landingHtml, /id=["']landing-mobile-nav["'][^>]*popover=["']auto["']/, '#landing-mobile-nav must use native popover="auto"');
  assert.match(landingHtml, /popovertarget=["']landing-mobile-nav["']/, 'menu toggle must target #landing-mobile-nav');
  assert.match(landingHtml, /aria-controls=["']landing-mobile-nav["']/, 'menu toggle must expose aria-controls');

  for (const forbidden of ['tailwind.config =', 'RELEASE 2.4', 'PORT: 10001', '10001', '98.4%', '18 ms', 'line.innerHTML', 'resp.innerHTML']) {
    assert.equal(landingHtml.includes(forbidden), false, `landing.html must not contain '${forbidden}'`);
  }

  assert.equal(landingHtml.includes('<div class="perspective-1000 w-[240px] h-[360px] cursor-pointer" onclick="flipCardDemo()">'), false, '3D card flip must not be a clickable div');
  assert.match(landingHtml, /<button[^>]*id=["']btn-flip-card["'][^>]*aria-pressed=/, '3D card flip must be a semantic <button> with aria-pressed');

  assert.ok(landingHtml.includes('role="tablist"'), 'HUD demo must have role="tablist"');
  assert.ok(landingHtml.includes('role="tab"'), 'HUD demo must have role="tab"');
  assert.ok(landingHtml.includes('aria-controls="demo-panel-radar"'), 'radar tab must reference its tabpanel');
  assert.ok(landingHtml.includes('role="tabpanel"'), 'HUD demo must have role="tabpanel"');
  assert.ok(landingHtml.includes('aria-labelledby="demo-tab-radar"'), 'radar tabpanel must be labeled by its tab');
});
