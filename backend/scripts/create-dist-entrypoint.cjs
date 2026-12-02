const fs = require('node:fs');
const path = require('node:path');

const entrypoint = path.join(__dirname, '..', 'dist', 'main.js');
fs.writeFileSync(entrypoint, "require('./src/main.js');\n");
