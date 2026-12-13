const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');

const WEB_ROOT = path.resolve(__dirname, '..');
const BOT_ROOT = path.resolve(WEB_ROOT, '..', 'bot');

// Valid 1x1 transparent PNG fixture (magic bytes: 89 50 4E 47 0D 0A 1A 0A)
const VALID_PNG_BASE64_RAW =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_BASE64_RAW}`;
const VALID_PNG_BUFFER = Buffer.from(VALID_PNG_BASE64_RAW, 'base64');

// Valid JPEG header bytes (FF D8 FF E0 ...)
const VALID_JPEG_BUFFER = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xd9
]);
const VALID_JPEG_DATA_URL = `data:image/jpeg;base64,${VALID_JPEG_BUFFER.toString('base64')}`;

function httpJsonRequest({ port, method = 'GET', reqPath, body = null, headers = {} }) {
  return new Promise((resolve, reject) => {
    const payload = body !== null && body !== undefined
      ? (typeof body === 'string' ? body : JSON.stringify(body))
      : null;
    const reqHeaders = {
      Host: 'sarawat-promax.onrender.com',
      ...headers
    };
    if (payload !== null && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: reqPath,
      method,
      headers: reqHeaders
    }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        let parsed = {};
        try { parsed = JSON.parse(raw || '{}'); } catch (e) { parsed = { raw }; }
        resolve({ status: res.statusCode, body: parsed, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

function createPhotoMockSupabase({
  members = [],
  cropTokens = [],
  systemSettings = {},
  simulateMissingPhotoCols = false
} = {}) {
  const storageUploads = [];
  const memberUpdates = [];
  const settingsUpserts = [];
  const state = {
    members: members.map((m) => ({ ...m })),
    cropTokens: cropTokens.map((t) => ({ ...t })),
    systemSettings: { ...systemSettings }
  };

  const makeChain = (tableName) => {
    const query = {
      action: 'select',
      filters: [],
      payload: null,
      wantsReturn: false
    };

    const matchRows = (rows) => rows.filter((row) => query.filters.every(([k, op, v]) => {
      if (op === 'eq') return String(row[k] ?? '') === String(v ?? '');
      return true;
    }));

    const execute = async () => {
      if (tableName === 'system_settings') {
        if (query.action === 'upsert') {
          const row = query.payload;
          state.systemSettings[row.key] = { ...row };
          settingsUpserts.push({ ...row });
          return { data: row, error: null };
        }
        const keyFilter = query.filters.find(([k]) => k === 'key');
        const row = keyFilter ? (state.systemSettings[keyFilter[2]] || null) : null;
        return { data: row ? [row] : [], error: null };
      }

      if (tableName === 'crop_tokens') {
        if (query.action === 'update') {
          const matched = matchRows(state.cropTokens);
          for (const row of matched) Object.assign(row, query.payload);
          return { data: matched, error: null };
        }
        const matched = matchRows(state.cropTokens).map((t) => {
          const member = state.members.find((m) => m.id === t.member_id) || null;
          return { ...t, members: member ? { ...member } : null };
        });
        return { data: matched, error: null };
      }

      if (tableName === 'members') {
        if (query.action === 'update') {
          if (
            simulateMissingPhotoCols &&
            (Object.prototype.hasOwnProperty.call(query.payload, 'photo_bg_removed') ||
              Object.prototype.hasOwnProperty.call(query.payload, 'profile_original_url'))
          ) {
            return {
              data: null,
              error: { message: 'column "photo_bg_removed" of relation "members" does not exist' }
            };
          }
          const matched = matchRows(state.members);
          for (const row of matched) Object.assign(row, query.payload);
          memberUpdates.push({ filters: [...query.filters], payload: { ...query.payload } });
          return { data: matched, error: null };
        }
        return { data: matchRows(state.members), error: null };
      }

      return { data: [], error: null };
    };

    const chain = {
      select: () => {
        query.wantsReturn = true;
        return chain;
      },
      update: (payload) => {
        query.action = 'update';
        query.payload = payload;
        return chain;
      },
      upsert: (payload) => {
        query.action = 'upsert';
        query.payload = payload;
        return chain;
      },
      eq: (k, v) => {
        query.filters.push([k, 'eq', v]);
        return chain;
      },
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => {
        const res = await execute();
        if (res.error) return { data: null, error: res.error };
        const row = Array.isArray(res.data) ? (res.data[0] || null) : (res.data || null);
        return { data: row, error: null };
      },
      single: async () => {
        const res = await execute();
        if (res.error) return { data: null, error: res.error };
        const row = Array.isArray(res.data) ? (res.data[0] || null) : (res.data || null);
        return { data: row, error: row ? null : { message: 'Not found' } };
      },
      then: (resolve, reject) => execute().then(resolve, reject)
    };
    return chain;
  };

  return {
    storageUploads,
    memberUpdates,
    settingsUpserts,
    state,
    from: (tableName) => makeChain(tableName),
    storage: {
      from: (bucket) => ({
        upload: async (storagePath, buf, opts) => {
          storageUploads.push({ bucket, storagePath, size: buf.length, opts, buf: Buffer.from(buf) });
          return { data: { path: storagePath }, error: null };
        },
        getPublicUrl: (storagePath) => ({
          data: { publicUrl: `https://example.supabase.co/storage/v1/object/public/${bucket}/${storagePath}` }
        })
      })
    }
  };
}

test('SQL migration adds profile_original_url and photo_bg_removed and stays identical across web and bot', () => {
  const webSql = fs.readFileSync(path.join(WEB_ROOT, 'sql', 'supabase_unified_migration.sql'), 'utf8');
  const botSql = fs.readFileSync(path.join(BOT_ROOT, 'sql', 'supabase_unified_migration.sql'), 'utf8');

  assert.ok(webSql.includes('profile_original_url'), 'web SQL migration must add profile_original_url');
  assert.ok(webSql.includes('photo_bg_removed'), 'web SQL migration must add photo_bg_removed');
  assert.equal(
    crypto.createHash('sha256').update(webSql).digest('hex'),
    crypto.createHash('sha256').update(botSql).digest('hex'),
    'web and bot unified SQL migrations must remain byte-for-byte identical'
  );
});

test('photo_bg_utils.parsePhotoBase64 detects PNG/JPEG by magic bytes and rejects invalid payloads', () => {
  const { parsePhotoBase64 } = require('../lib/photo_bg_utils');

  const pngParsed = parsePhotoBase64(VALID_PNG_DATA_URL);
  assert.equal(pngParsed.ext, 'png');
  assert.equal(pngParsed.mimeType, 'image/png');
  assert.equal(pngParsed.isPng, true);
  assert.equal(Buffer.compare(pngParsed.buffer, VALID_PNG_BUFFER), 0);

  const jpgParsed = parsePhotoBase64(VALID_JPEG_DATA_URL);
  assert.equal(jpgParsed.ext, 'jpg');
  assert.equal(jpgParsed.mimeType, 'image/jpeg');
  assert.equal(jpgParsed.isPng, false);

  // Magic bytes must win even if caller sent mismatched data URL prefix
  const mislabeledPng = parsePhotoBase64(`data:image/jpeg;base64,${VALID_PNG_BASE64_RAW}`);
  assert.equal(mislabeledPng.ext, 'png');
  assert.equal(mislabeledPng.mimeType, 'image/png');
  assert.equal(mislabeledPng.isPng, true);

  assert.throws(
    () => parsePhotoBase64(`data:text/plain;base64,${Buffer.from('<html>not-an-image</html>').toString('base64')}`),
    /รูปภาพ|image/i
  );

  assert.throws(
    () => parsePhotoBase64(VALID_PNG_DATA_URL, { maxChars: 20 }),
    /เกินกำหนด|size/i
  );
});

test('photo_bg_utils validates Colab tunnel URLs (SSRF prevention) and heartbeat TTL', () => {
  const { isValidColabTunnelUrl, isColabHeartbeatFresh } = require('../lib/photo_bg_utils');

  assert.equal(
    isValidColabTunnelUrl('https://sarawat-gpu-42.trycloudflare.com/'),
    'https://sarawat-gpu-42.trycloudflare.com'
  );

  for (const badUrl of [
    'http://sarawat-gpu-42.trycloudflare.com',
    'https://localhost',
    'https://127.0.0.1',
    'https://169.254.169.254/latest/meta-data',
    'https://evil.com',
    'https://user:pass@sarawat.trycloudflare.com',
    'https://sarawat.trycloudflare.com:8443',
    'https://sarawat.trycloudflare.com/path?x=1'
  ]) {
    assert.equal(isValidColabTunnelUrl(badUrl), null, `Expected SSRF URL to be rejected: ${badUrl}`);
  }

  const now = Date.now();
  const fresh = isColabHeartbeatFresh({
    url: 'https://sarawat-gpu-42.trycloudflare.com',
    model: 'birefnet-portrait',
    gpu: 'Tesla T4',
    heartbeat_at: new Date(now - 30_000).toISOString(),
    enabled: true
  }, now, 120_000);
  assert.equal(fresh.online, true);
  assert.equal(fresh.model, 'birefnet-portrait');

  const stale = isColabHeartbeatFresh({
    url: 'https://sarawat-gpu-42.trycloudflare.com',
    heartbeat_at: new Date(now - 180_000).toISOString(),
    enabled: true
  }, now, 120_000);
  assert.equal(stale.online, false);

  const disabled = isColabHeartbeatFresh({
    url: 'https://sarawat-gpu-42.trycloudflare.com',
    heartbeat_at: new Date(now - 5_000).toISOString(),
    enabled: false
  }, now, 120_000);
  assert.equal(disabled.online, false);
});

test('POST /api/photo/colab-heartbeat and GET /api/photo/bg-engine-status enforce secret, SSRF guard, and never leak tunnel URL', async (t) => {
  const { createAuthMiddleware } = require('../middleware/auth');
  const { registerPhotoBgRoutes } = require('../routes/photoBg');

  const prevSecret = process.env.COLAB_REGISTER_SECRET;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevPort = process.env.PORT;
  delete process.env.COLAB_REGISTER_SECRET;
  process.env.NODE_ENV = 'production';
  process.env.PORT = '10001';

  const mockSupabase = createPhotoMockSupabase();
  const testApp = express();
  testApp.use(express.json({ limit: '20mb' }));
  const auth = createAuthMiddleware({ supabase: mockSupabase, webRoot: WEB_ROOT });
  auth.registerAuthRoutes(testApp);
  registerPhotoBgRoutes(testApp, { supabase: mockSupabase, auth });

  const srv = http.createServer(testApp);
  await new Promise((resolve) => srv.listen(0, resolve));
  const { port } = srv.address();

  t.after(async () => {
    await new Promise((resolve) => srv.close(resolve));
    if (prevSecret === undefined) delete process.env.COLAB_REGISTER_SECRET;
    else process.env.COLAB_REGISTER_SECRET = prevSecret;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevPort === undefined) delete process.env.PORT;
    else process.env.PORT = prevPort;
  });

  // 1. 503 when COLAB_REGISTER_SECRET is not configured
  const unsetRes = await httpJsonRequest({
    port,
    method: 'POST',
    reqPath: '/api/photo/colab-heartbeat',
    body: { url: 'https://sarawat-gpu.trycloudflare.com' }
  });
  assert.equal(unsetRes.status, 503);

  // 2. 401 when X-Colab-Secret is missing or invalid
  process.env.COLAB_REGISTER_SECRET = 'test-colab-secret-123456';
  const badAuthRes = await httpJsonRequest({
    port,
    method: 'POST',
    reqPath: '/api/photo/colab-heartbeat',
    headers: { 'x-colab-secret': 'wrong-secret' },
    body: { url: 'https://sarawat-gpu.trycloudflare.com' }
  });
  assert.equal(badAuthRes.status, 401);

  // 3. 400 when URL fails SSRF validation
  const ssrfRes = await httpJsonRequest({
    port,
    method: 'POST',
    reqPath: '/api/photo/colab-heartbeat',
    headers: { 'x-colab-secret': 'test-colab-secret-123456' },
    body: { url: 'http://127.0.0.1:8000' }
  });
  assert.equal(ssrfRes.status, 400);

  // 4. 200 when valid secret + valid tunnel URL
  const okRes = await httpJsonRequest({
    port,
    method: 'POST',
    reqPath: '/api/photo/colab-heartbeat',
    headers: { 'x-colab-secret': 'test-colab-secret-123456' },
    body: {
      url: 'https://sarawat-gpu.trycloudflare.com/',
      model: 'birefnet-portrait',
      gpu: 'Tesla T4'
    }
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.success, true);
  assert.equal(mockSupabase.settingsUpserts.length, 1);
  assert.equal(mockSupabase.settingsUpserts[0].key, 'bg_removal_colab');
  assert.equal(mockSupabase.settingsUpserts[0].value.url, 'https://sarawat-gpu.trycloudflare.com');

  // 5. GET /api/photo/bg-engine-status works unauthenticated and must NOT leak tunnel URL
  const statusRes = await httpJsonRequest({
    port,
    method: 'GET',
    reqPath: '/api/photo/bg-engine-status'
  });
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.body.colabOnline, true);
  assert.equal(statusRes.body.model, 'birefnet-portrait');
  assert.equal(statusRes.body.url, undefined, 'Public engine status must never expose tunnel URL');
});

test('POST /api/photo/remove-bg supports cropToken auth, Colab GPU forwarding, timeout fallback, and error fallback', async (t) => {
  const { createAuthMiddleware } = require('../middleware/auth');
  const { registerPhotoBgRoutes } = require('../routes/photoBg');

  const prevSecret = process.env.COLAB_REGISTER_SECRET;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevPort = process.env.PORT;
  process.env.COLAB_REGISTER_SECRET = 'test-colab-secret-123456';
  process.env.NODE_ENV = 'production';
  process.env.PORT = '10001';

  let mockColabMode = 'ok';
  let observedColabHeaders = null;
  const mockFetch = async (url, opts = {}) => {
    observedColabHeaders = opts.headers || {};
    if (mockColabMode === 'timeout') {
      return new Promise((_, reject) => {
        if (opts.signal) {
          opts.signal.addEventListener('abort', () => {
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }
      });
    }
    if (mockColabMode === 'server-error') {
      return {
        ok: false,
        status: 500,
        headers: { get: () => 'application/json' },
        text: async () => 'Internal GPU error'
      };
    }
    if (mockColabMode === 'bad-payload') {
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'image/png' },
        arrayBuffer: async () => Buffer.from('not-a-valid-png').buffer
      };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'image/png' },
      arrayBuffer: async () => VALID_PNG_BUFFER.buffer.slice(
        VALID_PNG_BUFFER.byteOffset,
        VALID_PNG_BUFFER.byteOffset + VALID_PNG_BUFFER.byteLength
      )
    };
  };

  const futureIso = new Date(Date.now() + 15 * 60_000).toISOString();
  const pastIso = new Date(Date.now() - 60_000).toISOString();
  const mockSupabase = createPhotoMockSupabase({
    cropTokens: [
      { token: 'valid-crop-tok', member_id: 'm-1', used_at: null, expires_at: futureIso },
      { token: 'used-crop-tok', member_id: 'm-1', used_at: new Date().toISOString(), expires_at: futureIso },
      { token: 'expired-crop-tok', member_id: 'm-1', used_at: null, expires_at: pastIso }
    ]
  });

  const testApp = express();
  testApp.use(express.json({ limit: '20mb' }));
  const auth = createAuthMiddleware({ supabase: mockSupabase, webRoot: WEB_ROOT });
  auth.registerAuthRoutes(testApp);
  registerPhotoBgRoutes(testApp, {
    supabase: mockSupabase,
    auth,
    fetchImpl: mockFetch,
    colabTimeoutMs: 50
  });

  const srv = http.createServer(testApp);
  await new Promise((resolve) => srv.listen(0, resolve));
  const { port } = srv.address();

  t.after(async () => {
    await new Promise((resolve) => srv.close(resolve));
    if (prevSecret === undefined) delete process.env.COLAB_REGISTER_SECRET;
    else process.env.COLAB_REGISTER_SECRET = prevSecret;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevPort === undefined) delete process.env.PORT;
    else process.env.PORT = prevPort;
  });

  // 1. Unauthenticated without token or apiKey -> 401
  const unauthRes = await httpJsonRequest({
    port,
    method: 'POST',
    reqPath: '/api/photo/remove-bg',
    body: { imageBase64: VALID_JPEG_DATA_URL }
  });
  assert.equal(unauthRes.status, 401);

  // 2. Used / expired cropToken -> 401
  for (const badToken of ['used-crop-tok', 'expired-crop-tok', 'unknown-tok']) {
    const res = await httpJsonRequest({
      port,
      method: 'POST',
      reqPath: '/api/photo/remove-bg',
      body: { cropToken: badToken, imageBase64: VALID_JPEG_DATA_URL }
    });
    assert.equal(res.status, 401, `Token ${badToken} should be rejected`);
  }

  // 3. Valid cropToken + Colab offline -> 200 fallback: 'client'
  const offlineRes = await httpJsonRequest({
    port,
    method: 'POST',
    reqPath: '/api/photo/remove-bg',
    body: { cropToken: 'valid-crop-tok', imageBase64: VALID_JPEG_DATA_URL }
  });
  assert.equal(offlineRes.status, 200);
  assert.equal(offlineRes.body.success, false);
  assert.equal(offlineRes.body.fallback, 'client');
  assert.equal(offlineRes.body.reason, 'colab_offline');

  // 4. Register fresh Colab heartbeat, then test OK PNG response
  await httpJsonRequest({
    port,
    method: 'POST',
    reqPath: '/api/photo/colab-heartbeat',
    headers: { 'x-colab-secret': 'test-colab-secret-123456' },
    body: { url: 'https://sarawat-gpu.trycloudflare.com', model: 'birefnet-portrait' }
  });

  mockColabMode = 'ok';
  const gpuRes = await httpJsonRequest({
    port,
    method: 'POST',
    reqPath: '/api/photo/remove-bg',
    body: { cropToken: 'valid-crop-tok', imageBase64: VALID_JPEG_DATA_URL }
  });
  assert.equal(gpuRes.status, 200);
  assert.equal(gpuRes.body.success, true);
  assert.equal(gpuRes.body.engine, 'colab-gpu');
  assert.ok(gpuRes.body.imageBase64.startsWith('data:image/png;base64,'));
  assert.equal(observedColabHeaders['X-Colab-Secret'], 'test-colab-secret-123456');

  // 5. Timeout -> graceful client fallback
  mockColabMode = 'timeout';
  const timeoutRes = await httpJsonRequest({
    port,
    method: 'POST',
    reqPath: '/api/photo/remove-bg',
    body: { cropToken: 'valid-crop-tok', imageBase64: VALID_JPEG_DATA_URL }
  });
  assert.equal(timeoutRes.status, 200);
  assert.equal(timeoutRes.body.success, false);
  assert.equal(timeoutRes.body.fallback, 'client');
  assert.equal(timeoutRes.body.reason, 'colab_timeout');

  // 6. HTTP 500 or non-PNG payload -> graceful client fallback
  mockColabMode = 'server-error';
  const errRes = await httpJsonRequest({
    port,
    method: 'POST',
    reqPath: '/api/photo/remove-bg',
    body: { cropToken: 'valid-crop-tok', imageBase64: VALID_JPEG_DATA_URL }
  });
  assert.equal(errRes.status, 200);
  assert.equal(errRes.body.success, false);
  assert.equal(errRes.body.fallback, 'client');
  assert.equal(errRes.body.reason, 'colab_error');

  mockColabMode = 'bad-payload';
  const badImgRes = await httpJsonRequest({
    port,
    method: 'POST',
    reqPath: '/api/photo/remove-bg',
    body: { cropToken: 'valid-crop-tok', imageBase64: VALID_JPEG_DATA_URL }
  });
  assert.equal(badImgRes.status, 200);
  assert.equal(badImgRes.body.success, false);
  assert.equal(badImgRes.body.fallback, 'client');
});

test('POST /api/crop/submit and POST /api/members/:id/photo store transparent PNGs with image/png mime, preserve JPEG legacy, and survive unmigrated DB columns', async (t) => {
  const core = require('../lib/shared_core');
  const { createAuthMiddleware } = require('../middleware/auth');
  const { registerMemberRoutes } = require('../routes/members');

  const tmpWebRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sarawat-photo-test-'));
  const gdriveUploads = [];
  const mockSupabase = createPhotoMockSupabase({
    members: [
      {
        id: 'm-1',
        first_name: 'สมชาย',
        last_name: 'สายตรวจ',
        nickname: 'เอ',
        duty_id: 'TS1',
        duty_day: 'T',
        status: 'ACTIVE',
        discord_id: 'disc-1'
      },
      {
        id: 'm-2',
        first_name: 'วิภา',
        last_name: 'ใจดี',
        nickname: 'บี',
        duty_id: 'MS1',
        duty_day: 'M',
        status: 'ACTIVE',
        discord_id: 'disc-2'
      }
    ],
    cropTokens: [
      {
        token: 'crop-tok-png',
        member_id: 'm-1',
        discord_id: 'disc-1',
        source_image_url: 'https://cdn.example/orig.jpg',
        used_at: null,
        expires_at: new Date(Date.now() + 15 * 60_000).toISOString()
      }
    ]
  });

  const testApp = express();
  testApp.use(express.json({ limit: '20mb' }));
  const auth = createAuthMiddleware({ supabase: mockSupabase, webRoot: tmpWebRoot });
  registerMemberRoutes(testApp, {
    supabase: mockSupabase,
    auth,
    broadcastWebEvent: () => {},
    uploadToGoogleDrive: async (buf, filename, meta) => {
      gdriveUploads.push({ filename, meta, size: buf.length });
      return { success: true, fileId: `gd-${gdriveUploads.length}`, webViewLink: `https://drive.google.com/file/d/gd-${gdriveUploads.length}/view` };
    },
    webRoot: tmpWebRoot
  });

  const srv = http.createServer(testApp);
  await new Promise((resolve) => srv.listen(0, resolve));
  const { port } = srv.address();

  t.after(async () => {
    await new Promise((resolve) => srv.close(resolve));
    fs.rmSync(tmpWebRoot, { recursive: true, force: true });
  });

  // 1. /api/crop/submit with PNG cutout + original backup
  const cropRes = await httpJsonRequest({
    port,
    method: 'POST',
    reqPath: '/api/crop/submit',
    body: {
      token: 'crop-tok-png',
      imageBase64: VALID_PNG_DATA_URL,
      bgRemoved: true,
      originalImageBase64: VALID_JPEG_DATA_URL
    }
  });
  assert.equal(cropRes.status, 200, `Expected 200 from /api/crop/submit, got ${JSON.stringify(cropRes.body)}`);
  assert.equal(cropRes.body.success, true);
  assert.equal(cropRes.body.mimeType, 'image/png');
  assert.equal(cropRes.body.bgRemoved, true);
  assert.ok(cropRes.body.imageUrl.endsWith('.png'), `Expected .png URL, got ${cropRes.body.imageUrl}`);
  assert.ok(cropRes.body.originalImageUrl && cropRes.body.originalImageUrl.endsWith('.jpg'));

  const cutoutUpload = mockSupabase.storageUploads.find((u) => u.storagePath.includes('profile_cropped_TS1'));
  assert.ok(cutoutUpload, 'Cutout PNG must upload to Supabase Storage');
  assert.ok(cutoutUpload.storagePath.endsWith('.png'));
  assert.equal(cutoutUpload.opts.contentType, 'image/png');

  const origUpload = mockSupabase.storageUploads.find((u) => u.storagePath.includes('profile_orig_TS1'));
  assert.ok(origUpload, 'Original image backup must upload to Supabase Storage');
  assert.ok(origUpload.storagePath.endsWith('.jpg'));
  assert.equal(origUpload.opts.contentType, 'image/jpeg');

  assert.equal(gdriveUploads.length, 1);
  assert.ok(gdriveUploads[0].filename.endsWith('.png'));
  assert.equal(gdriveUploads[0].meta.mimeType, 'image/png');

  assert.equal(mockSupabase.state.members[0].photo_bg_removed, true);
  assert.ok(mockSupabase.state.members[0].profile_original_url.endsWith('.jpg'));

  // 2. /api/members/:id/photo with PNG cutout vs legacy JPEG
  const selfToken = core.signAuthToken({
    id: 'disc-2',
    memberId: 'm-2',
    role: 'MEMBER',
    exp: Math.floor(Date.now() / 1000) + 600
  });

  const memberPngRes = await httpJsonRequest({
    port,
    method: 'POST',
    reqPath: '/api/members/m-2/photo',
    headers: { Authorization: `Bearer ${selfToken}` },
    body: {
      imageBase64: VALID_PNG_DATA_URL,
      bgRemoved: true
    }
  });
  assert.equal(memberPngRes.status, 200);
  assert.equal(memberPngRes.body.mimeType, 'image/png');
  assert.equal(memberPngRes.body.bgRemoved, true);
  assert.ok(memberPngRes.body.imageUrl.endsWith('.png'));
  assert.equal(mockSupabase.state.members[1].photo_bg_removed, true);

  const memberJpgRes = await httpJsonRequest({
    port,
    method: 'POST',
    reqPath: '/api/members/m-2/photo',
    headers: { Authorization: `Bearer ${selfToken}` },
    body: {
      imageBase64: VALID_JPEG_DATA_URL,
      bgRemoved: false
    }
  });
  assert.equal(memberJpgRes.status, 200);
  assert.equal(memberJpgRes.body.mimeType, 'image/jpeg');
  assert.equal(memberJpgRes.body.bgRemoved, false);
  assert.ok(memberJpgRes.body.imageUrl.endsWith('.jpg'));
  assert.equal(mockSupabase.state.members[1].photo_bg_removed, false);

  // 3. Resilient DB column fallback when new SQL migration columns do not exist yet
  const fallbackRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sarawat-photo-fallback-'));
  const unmigratedDb = createPhotoMockSupabase({
    members: [
      { id: 'm-3', first_name: 'ทดสอบ', last_name: 'สำรอง', nickname: 'ซี', duty_id: 'W1', status: 'ACTIVE', discord_id: 'disc-3' }
    ],
    simulateMissingPhotoCols: true
  });
  const fallbackApp = express();
  fallbackApp.use(express.json({ limit: '20mb' }));
  const fallbackAuth = createAuthMiddleware({ supabase: unmigratedDb, webRoot: fallbackRoot });
  registerMemberRoutes(fallbackApp, {
    supabase: unmigratedDb,
    auth: fallbackAuth,
    broadcastWebEvent: () => {},
    uploadToGoogleDrive: async () => ({ skipped: true }),
    webRoot: fallbackRoot
  });
  const fallbackSrv = http.createServer(fallbackApp);
  await new Promise((resolve) => fallbackSrv.listen(0, resolve));
  const fallbackPort = fallbackSrv.address().port;

  try {
    const tok3 = core.signAuthToken({
      id: 'disc-3',
      memberId: 'm-3',
      role: 'MEMBER',
      exp: Math.floor(Date.now() / 1000) + 600
    });
    const res3 = await httpJsonRequest({
      port: fallbackPort,
      method: 'POST',
      reqPath: '/api/members/m-3/photo',
      headers: { Authorization: `Bearer ${tok3}` },
      body: { imageBase64: VALID_PNG_DATA_URL, bgRemoved: true }
    });
    assert.equal(res3.status, 200, 'Upload must succeed gracefully even before SQL migration is applied');
    assert.ok(res3.body.imageUrl.endsWith('.png'));
  } finally {
    await new Promise((resolve) => fallbackSrv.close(resolve));
    fs.rmSync(fallbackRoot, { recursive: true, force: true });
  }
});
