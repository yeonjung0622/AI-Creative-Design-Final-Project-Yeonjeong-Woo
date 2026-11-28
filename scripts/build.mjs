import {mkdir, readFile, readdir, writeFile, copyFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {gzipSync} from 'node:zlib';

const types = {
  '.html':'text/html; charset=utf-8', '.mjs':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.svg':'image/svg+xml', '.pdf':'application/pdf', '.wasm':'application/wasm', '.ttf':'font/ttf'
};
const assets = Object.create(null);
for (const path of (await readdir('public', {recursive:true,withFileTypes:true}))
  .filter(item => item.isFile()).map(item => item.parentPath.slice('public'.length) + '/' + item.name).sort()) {
  const bytes = await readFile('public' + path);
  assets[path] = [types[extname(path)] ?? 'application/octet-stream', gzipSync(bytes).toString('base64')];
}
await mkdir('dist/server', {recursive:true});
await mkdir('dist/.openai', {recursive:true});
const [model, worker] = await Promise.all([readFile('model.mjs','utf8'), readFile('worker/index.js','utf8')]);
await writeFile('dist/server/index.js', model + '\nconst assets = ' + JSON.stringify(assets) + ';\n' + worker);
await copyFile('.openai/hosting.json','dist/.openai/hosting.json');
