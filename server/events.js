'use strict';
// Server-Sent Events hub for live catalogue updates (/api/events).
const clients = new Set();
let seq = 0;

function attach(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`retry: 4000\n\n`);
  const client = { res };
  clients.add(client);
  const ping = setInterval(() => res.write(`: ping ${Date.now()}\n\n`), 25000);
  req.on('close', () => { clearInterval(ping); clients.delete(client); });
  return client;
}

function broadcast(type, data) {
  const msg = `id: ${++seq}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) { try { c.res.write(msg); } catch { clients.delete(c); } }
}

module.exports = { attach, broadcast, count: () => clients.size };
