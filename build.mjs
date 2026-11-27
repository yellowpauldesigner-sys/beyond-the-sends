// Bundles src/ into a single self-contained public/index.html (three.js and GSAP load from a CDN via the import map).
import fs from 'fs';
import { createRequire } from 'module';

let esbuild;
try { esbuild = (await import('esbuild')).default; }
catch { esbuild = createRequire('/opt/npm-tools/node_modules/')('esbuild'); }

const flag = (f) => process.argv.includes(f);
const res = await esbuild.build({
  entryPoints: ['src/main.tsx'], bundle: true, format: 'esm', write: false, minify: flag('--min'),
  target: 'es2020', jsx: 'automatic', nodePaths: ['node_modules', '/opt/npm-tools/node_modules'],
  external: ['three', 'three/addons/*', 'gsap', 'gsap/ScrollTrigger'],
  define: { 'process.env.NODE_ENV': '"production"' }, legalComments: 'none',
});
const js = (flag('--capture') ? 'globalThis.__KEMET_CAPTURE__=true;' : '') + (flag('--holotest') ? 'globalThis.__KEMET_HOLO_TEST__=true;' : '')
  + res.outputFiles[0].text.replace(/<\/script/g, '<\\/script');
const css = fs.readFileSync('src/styles.css', 'utf8');
const html = fs.readFileSync('index.template.html', 'utf8').replace('/*CSS*/', () => css).replace('/*JS*/', () => js);

const out = flag('--capture') || flag('--holotest') ? 'dist-capture' : 'public';
fs.mkdirSync(`${out}/fonts`, { recursive: true });
fs.mkdirSync(`${out}/assets`, { recursive: true });
fs.writeFileSync(`${out}/index.html`, html);
for (const f of fs.readdirSync('fonts')) fs.copyFileSync(`fonts/${f}`, `${out}/fonts/${f}`);
for (const f of fs.readdirSync('assets')) fs.copyFileSync(`assets/${f}`, `${out}/assets/${f}`);
console.log(`${out}/index.html`, (html.length / 1024).toFixed(0) + ' KB');
