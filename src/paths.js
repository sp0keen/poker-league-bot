const path = require('node:path');

// Keep persisted data at the application root, independent of source layout.
const PROJECT_ROOT = path.resolve(__dirname, '..');
const WEB_ROOT = path.join(PROJECT_ROOT, 'web');

module.exports = { PROJECT_ROOT, WEB_ROOT };
