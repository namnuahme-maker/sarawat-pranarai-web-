'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WEB_ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(WEB_ROOT, rel), 'utf8');

test('Annotations #2, #3, #4 + global loading in global-layout.js and global-theme.css', () => {
  const layoutJs = read('public/assets/js/global-layout.js');
  assert.ok(!layoutJs.includes('TACTICAL-OS'), 'global-layout.js must remove TACTICAL-OS badge');
  assert.ok(!layoutJs.includes('ศูนย์บัญชาการสารวัตรนักเรียน • โรงเรียนพระนารายณ์'), 'global-layout.js must remove subtitle line');
  assert.ok(layoutJs.includes("label: 'ส่งแจ้งเตือน'"), 'dispatch nav label must be ส่งแจ้งเตือน');

  assert.ok(layoutJs.includes('sarawat-top-progress'), 'must mount top <progress> bar');
  assert.ok(layoutJs.includes('sarawat-action-loader-pill'), 'must mount floating action loader pill');
  assert.ok(layoutJs.includes('loading-spinner'), 'must use native <progress class="loading-spinner">');
  assert.ok(layoutJs.includes('setButtonLoading'), 'must expose SarawatUI.setButtonLoading');
  assert.ok(layoutJs.includes('showLoading'), 'must expose SarawatUI.showLoading');
  assert.ok(layoutJs.includes('hideLoading'), 'must expose SarawatUI.hideLoading');
  assert.ok(layoutJs.includes('window.fetch'), 'must wrap window.fetch for auto loading feedback');
  assert.ok(layoutJs.includes('pageshow'), 'must reset loading state on pageshow');

  const themeCss = read('public/assets/css/global-theme.css');
  assert.ok(themeCss.includes('progress.loading-spinner:indeterminate'), 'must style native spinner');
  assert.ok(themeCss.includes('@property --arc-start'), 'must register --arc-start');
  assert.ok(themeCss.includes('background-clip: border-area'), 'must use background-clip: border-area');
  assert.ok(themeCss.includes('@supports not (background-clip: border-area)'), 'must include mask-image fallback');
  assert.ok(themeCss.includes('forced-colors: active'), 'must support forced-colors');
  assert.ok(themeCss.includes('prefers-reduced-motion: reduce'), 'must respect prefers-reduced-motion');
  assert.ok(themeCss.includes('progress.sarawat-global-progress'), 'must style top indeterminate progress bar');
  assert.ok(themeCss.includes('container-type: inline-size'), 'must use inline-size container for cqi translate');
  assert.ok(!themeCss.includes('::-webkit-progress-value,\nprogress') && !themeCss.includes('::-webkit-progress-value, ::-moz-progress-bar'), 'must not group -webkit- and -moz- pseudo-elements');
});

test('Annotations #1, #4, #5, #6, #11, #12, #13 in index.html', () => {
  const html = read('public/index.html');
  assert.ok(html.includes('renderShiftAvatar'), 'renderShiftsGrid must render circular profile avatars');
  assert.ok(html.includes('-space-x-2'), 'renderShiftsGrid must show overlapping member avatar stack');
  assert.ok(html.includes('id="btn-bar-add-recruitment-event"'), 'must keep recruitment CTA button id');
  assert.ok(!html.includes('<span>เพิ่มอีเวนต์สอบเข้าสารวัตรใหม่</span>'), 'must remove word เพิ่ม from recruitment button');
  assert.ok(html.includes('<span>อีเวนต์สอบเข้าสารวัตรใหม่</span>'), 'must show อีเวนต์สอบเข้าสารวัตรใหม่');
  assert.ok(!html.includes('id="index-dispatch-banner"'), 'must remove #index-dispatch-banner');
  assert.ok(!html.includes('ศูนย์สั่งการยุทธวิธี & แจ้งเตือนเสียง AI'), 'dispatch heading must be renamed to ส่งแจ้งเตือน');
  assert.ok(html.includes('>ส่งแจ้งเตือน<') || html.includes('ส่งแจ้งเตือน\n') || html.includes('ส่งแจ้งเตือน'), 'must show ส่งแจ้งเตือน title');
  assert.ok(!html.includes('ระบบจะตัดคำหยาบและปรับขนาดให้พอดี Discord Embed อัตโนมัติ'), 'must remove auto-profanity helper note');
  assert.ok(html.includes('ขั้นที่ 1') && html.includes('ขั้นที่ 2'), 'dispatch modal must display clear 2-step guide');
  assert.ok(html.includes('id="card-modal"') && html.includes('id="dossier-tabs"') && html.includes('id="dossier-service-panel"'), 'card modal must preserve all existing IDs');
  assert.ok(html.includes('เปิดหน้าตรวจสอบบัตรสาธารณะ'), 'polished card modal must include public verify quick action');
});

test('Annotations #7, #8, #9 in attendance-scan.html', () => {
  const html = read('public/attendance-scan.html');
  assert.ok(html.includes('pb-24'), 'main must add pb-24 to avoid overlapping bottom-left version dock');
  assert.ok(!html.includes('[จำนวนคนในเวร:'), 'must remove raw square brackets from roster count badge');
  assert.ok(html.includes('ขั้นที่ 1') && html.includes('ขั้นที่ 2'), 'step-select-card must show clear numbered steps');
  assert.ok(html.includes('id="native-camera-input" accept="image/*" capture="environment" onchange="onPhotoSelected(event)" class="sr-only"'), 'native camera input must use sr-only instead of display:none');
  assert.ok(html.includes('id="live-camera-dialog"'), 'must include native <dialog id="live-camera-dialog">');
  assert.ok(html.includes('getUserMedia'), 'must support getUserMedia live webcam capture');
  assert.ok(html.includes("returnValue = ''"), 'live-camera-dialog must reset returnValue on close');
  assert.ok(!html.includes('id="live-camera-dialog" role="dialog"') && !html.includes('aria-modal'), 'native dialog must not add role="dialog" or aria-modal');
});

test('Annotation #10: OS version synced to v2.8.0 and 2026-12-21', () => {
  const vJson = JSON.parse(read('version.json'));
  assert.equal(vJson.version, 'v2.8.0');
  assert.equal(vJson.updateEndDate, '2026-12-21');
  assert.ok(String(vJson.updatedAt).startsWith('2026-12-21'));

  assert.ok(read('routes/analytics.js').includes("version: 'v2.8.0'"));
  assert.ok(read('routes/analytics.js').includes("updateEndDate: '2026-12-21'"));
  assert.ok(read('public/assets/js/version-badge.js').includes("version: 'v2.8.0'"));
  assert.ok(read('public/assets/js/version-badge.js').includes("updateEndDate: '2026-12-21'"));
  assert.ok(read('public/login.html').includes('v2.8.0'));
  assert.ok(read('public/landing.html').includes('v2.8.0'));
});

test('Annotations #14, #15, #16 in executive-brief.html', () => {
  const html = read('public/executive-brief.html');
  assert.ok(!html.includes('กลุ่มบริหารกิจการนักเรียน • โรงเรียนพระนารายณ์'), 'must remove subtitle from executive brief header');
  assert.ok(html.includes('grid-cols-1 sm:grid-cols-3') || html.includes('md:grid-cols-3'), 'section 4 must use tidy 3-column grid');
  assert.ok(html.includes('.a4-page'), 'must support multi-page .a4-page sheets');
  assert.ok(html.includes('break-after: page'), 'must configure print page breaks');
  assert.ok(html.includes('เอกสารหลายหน้า') && html.includes('สรุปย่อ 1 หน้า'), 'must offer multi-page and compact 1-page mode toggle');
  assert.ok(html.includes('หน้า '), 'must render page numbering footers');
  for (const marker of ['@page', 'A4', 'school_emblem.png', 'window.print()', 'ประธานสารวัตร', 'ครูที่ปรึกษา', 'รองผู้อำนวยการ', '/api/analytics/executive-brief', '<header id="sarawat-global-header"></header>', 'function setText(']) {
    assert.ok(html.includes(marker), `executive-brief.html must preserve ${marker}`);
  }
});
