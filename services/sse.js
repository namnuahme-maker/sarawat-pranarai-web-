function createSseService({ requireAuth, hasSupabaseConfig }) {
const sseClients = new Set();
function broadcastWebEvent(topic, data = {}) {
  const payload = `event: ${topic}\ndata: ${JSON.stringify({ topic, ...data, ts: Date.now() })}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch (_) {
      sseClients.delete(client);
    }
  }
}

  function registerSseRoutes(app) {
app.get('/api/config/supabase-env', (req, res) => {
  res.json({
    success: true,
    configured: false,
    realtimeTransport: 'sse',
    eventsUrl: '/api/events'
  });
});

app.get('/api/events', requireAuth, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
  sseClients.add(res);
  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n'); } catch (_) {}
  }, 25000);
  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});

  }

  return {
    sseClients,
    broadcastWebEvent,
    registerSseRoutes
  };
}

module.exports = { createSseService };
