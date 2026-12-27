import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const asarUrl = pathToFileURL(path.join(here, 'node_modules', '@electron', 'asar', 'lib', 'asar.js')).href;
const asar = await import(asarUrl);

const [, , cmd, a, b] = process.argv;
if (cmd === 'extract') {
  asar.extractAll(a, b);
  console.log('EXTRACT_OK ' + b);
} else if (cmd === 'pack') {
  await asar.createPackage(a, b);
  console.log('PACK_OK ' + b);
} else {
  console.error('usage: asar-tool.mjs extract|pack <src> <dst>');
  process.exit(1);
}
