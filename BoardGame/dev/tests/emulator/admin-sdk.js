// BoardGame/dev/tests/emulator/admin-sdk.js
// firebase-admin bound to the LOCAL emulators. The package is not installed
// under BoardGame/, so it is loaded from the Cloud Functions install at the
// repo root (functions/node_modules). Setting the *_EMULATOR_HOST variables
// before initializeApp is what keeps the SDK off production: with them set,
// firebase-admin never contacts googleapis.com.
const path = require('path');
const { PROJECT_ID, PORTS, HOST } = require('./config');

process.env.FIRESTORE_EMULATOR_HOST = `${HOST}:${PORTS.firestore}`;
process.env.FIREBASE_AUTH_EMULATOR_HOST = `${HOST}:${PORTS.auth}`;
process.env.GCLOUD_PROJECT = PROJECT_ID;

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const admin = require(path.join(REPO_ROOT, 'functions', 'node_modules', 'firebase-admin'));

let app;
function getAdmin() {
  if (!app) app = admin.initializeApp({ projectId: PROJECT_ID }, `e2e-${Date.now()}`);
  return { admin, app, db: app.firestore(), auth: app.auth(), Timestamp: admin.firestore.Timestamp, FieldValue: admin.firestore.FieldValue };
}

module.exports = { getAdmin };
