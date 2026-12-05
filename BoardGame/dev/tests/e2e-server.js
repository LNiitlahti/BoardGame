const http = require('http');
const fs = require('fs');
const path = require('path');

const MIME = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.jpg': 'image/jpeg', '.webp': 'image/webp',
};

// options.overlay: { '/full/video/': 'C:/some/dir' } serves that URL prefix from
// another folder (tests that must not touch the real files under rootDir).
// options.throttle: { '/full/video/cinematic.mp4': 40960 } streams that path at
// so many bytes per second (a live object: a test may add or delete keys later).
function startServer(rootDir, port = 8080, options = {}) {
  const overlay = Object.entries(options.overlay || {}).map(([prefix, dir]) => [prefix, path.resolve(dir)]);
  const throttle = options.throttle || {};
  const server = http.createServer((req, res) => {
    const urlPath = req.url.split('?')[0];
    const decoded = decodeURIComponent(urlPath === '/' ? '/index.html' : urlPath);
    const hit = overlay.find(([prefix]) => decoded.startsWith(prefix));
    const base = hit ? hit[1] : rootDir;
    const filePath = path.join(base, hit ? decoded.slice(hit[0].length) : decoded);
    if (!filePath.startsWith(base)) { res.writeHead(403); res.end(); return; }
    fs.readFile(filePath, (err, data) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': data.length });
      const bps = throttle[decoded];
      if (!bps) { res.end(data); return; }
      const chunk = Math.max(1, Math.floor(bps / 10));
      let offset = 0;
      const tick = () => {
        if (res.destroyed) return;
        res.write(data.subarray(offset, offset + chunk));
        offset += chunk;
        if (offset >= data.length) res.end(); else setTimeout(tick, 100);
      };
      tick();
    });
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

module.exports = { startServer };
