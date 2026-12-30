// says which version it is, once the file beside it changed
const fs = require('fs'); console.log('started', require('/tmp/watched/version.js'), process.env.X ?? ''); process.on('SIGTERM', () => { console.log('told to end'); process.exit(0); }); setInterval(() => {}, 1000); void fs;
