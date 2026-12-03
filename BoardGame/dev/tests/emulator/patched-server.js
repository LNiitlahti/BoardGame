// BoardGame/dev/tests/emulator/patched-server.js
// Serves BoardGame/ like e2e-server.js but rewrites two files in flight so
// the unmodified app talks to the local emulators:
//   /shared/scripts/firebase-loader.js  -> real file + useEmulator() calls
//   /shared/scripts/firebase.js         -> synthetic demo-project config
// Application code is never edited on disk.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { PROJECT_ID, PORTS, HOST } = require('./config');

const MIME = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon'
};

const SYNTHETIC_FIREBASE_JS = `// EMULATOR-ONLY synthetic config served by dev/tests/emulator/patched-server.js
const firebaseConfig = {
  apiKey: "demo-api-key",
  authDomain: "${PROJECT_ID}.firebaseapp.com",
  projectId: "${PROJECT_ID}",
  storageBucket: "${PROJECT_ID}.appspot.com",
  messagingSenderId: "000000000000",
  appId: "1:000000000000:web:0000000000000000",
  measurementId: ""
};
`;

const PATCH = `
            // E2E-EMULATOR PATCH (injected by dev/tests/emulator/patched-server.js, never on disk)
            firebase.auth().useEmulator('http://${HOST}:${PORTS.auth}', { disableWarnings: true });
            firebase.firestore().useEmulator('${HOST}', ${PORTS.firestore});
            firebase.app().functions('europe-north1').useEmulator('${HOST}', ${PORTS.functions});
            window.__E2E_EMULATOR__ = true;
`;

function patchLoader(source) {
  const anchor = 'firebase.initializeApp(firebaseConfig);';
  const idx = source.indexOf(anchor);
  if (idx < 0) throw new Error('patched-server: initializeApp anchor not found in firebase-loader.js');
  const cut = idx + anchor.length;
  return source.slice(0, cut) + '\n' + PATCH + source.slice(cut);
}

function startPatchedServer(rootDir, port = PORTS.web) {
  const loaderPath = path.join(rootDir, 'shared', 'scripts', 'firebase-loader.js');
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent(req.url.split('?')[0]);
    const normalized = path.posix.normalize(urlPath);
    if (normalized.endsWith('/shared/scripts/firebase.js')) {
      res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' });
      res.end(SYNTHETIC_FIREBASE_JS);
      return;
    }
    if (normalized.endsWith('/shared/scripts/firebase-loader.js')) {
      fs.readFile(loaderPath, 'utf8', (err, src) => {
        if (err) { res.writeHead(500); res.end(String(err)); return; }
        res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' });
        res.end(patchLoader(src));
      });
      return;
    }
    const filePath = path.join(rootDir, normalized === '/' ? '/index.html' : normalized);
    if (!filePath.startsWith(rootDir)) { res.writeHead(403); res.end(); return; }
    fs.readFile(filePath, (err, data) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, () => resolve(server));
  });
}

module.exports = { startPatchedServer, patchLoader, SYNTHETIC_FIREBASE_JS };
