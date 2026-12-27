const path = require('path');
const asar = require(path.join(__dirname, 'node_modules', '@electron', 'asar'));
const src = process.argv[2];
const dst = process.argv[3];
asar.extractAll(src, dst);
console.log('EXTRACT_OK ' + dst);
