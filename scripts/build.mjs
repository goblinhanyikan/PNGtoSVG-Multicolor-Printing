import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TEMPLATE_PATH = path.join(ROOT, 'src', 'template.html');
const CSS_PATH = path.join(ROOT, 'src', 'styles', 'main.css');
const ENTRY_PATH = path.join(ROOT, 'src', 'main.js');
const WORKER_ENTRY_PATH = path.join(ROOT, 'src', 'core', 'vectorize-worker.js');
const OUT_PATH = path.join(ROOT, 'index.html');

const GENERATED_BANNER =
  '<!-- GENERATED FILE — do not edit directly. Edit files under src/ and run: npm run build -->';

export async function buildStandaloneHtml() {
  const workerResult = await esbuild.build({
    entryPoints: [WORKER_ENTRY_PATH],
    bundle: true,
    format: 'iife',
    target: ['es2020'],
    minify: true,
    write: false
  });
  const workerCode = workerResult.outputFiles[0].text.trimEnd();

  const result = await esbuild.build({
    entryPoints: [ENTRY_PATH],
    bundle: true,
    format: 'iife',
    target: ['es2020'],
    legalComments: 'inline',
    define: {
      __WORKER_SOURCE__: JSON.stringify(workerCode)
    },
    write: false
  });

  const jsBundle = result.outputFiles[0].text.trimEnd();
  const css = fs.readFileSync(CSS_PATH, 'utf8').trimEnd();
  let html = fs.readFileSync(TEMPLATE_PATH, 'utf8');

  if (!html.includes('/* INLINE_CSS */') || !html.includes('/* INLINE_APP */')) {
    throw new Error('src/template.html must contain /* INLINE_CSS */ and /* INLINE_APP */ markers.');
  }

  html = html.replace('<!DOCTYPE html>', () => `<!DOCTYPE html>\n${GENERATED_BANNER}`);
  html = html.replace('/* INLINE_CSS */', () => css);
  html = html.replace('/* INLINE_APP */', () => jsBundle);
  return html;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const checkMode = process.argv.includes('--check');
  const html = await buildStandaloneHtml();

  if (checkMode) {
    const existing = fs.existsSync(OUT_PATH) ? fs.readFileSync(OUT_PATH, 'utf8') : '';
    if (existing !== html) {
      console.error('index.html is out of date with src/. Run `npm run build` and commit the result.');
      process.exit(1);
    }
    console.log('index.html is up to date.');
  } else {
    fs.writeFileSync(OUT_PATH, html, 'utf8');
    console.log(`Built ${path.relative(ROOT, OUT_PATH)} (${Buffer.byteLength(html, 'utf8')} bytes).`);
  }
}
