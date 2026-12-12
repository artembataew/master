// Сборка: esbuild (TypeScript/React) + компилятор Tailwind CSS. Результат — статические файлы в dist/.
import * as esbuild from 'esbuild';
import { compile } from 'tailwindcss';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize } from 'node:path';

const require = createRequire(import.meta.url);

async function sources(dir) {
  const list = await readdir(dir, { withFileTypes: true });
  return (await Promise.all(list.map((e) => (e.isDirectory() ? sources(join(dir, e.name)) : [join(dir, e.name)])))).flat();
}

async function build() {
  await rm('dist', { recursive: true, force: true });
  await mkdir('dist', { recursive: true });
  await cp('public', 'dist', { recursive: true });

  await esbuild.build({
    entryPoints: ['src/main.tsx'], outfile: 'dist/app.js', bundle: true, minify: true, format: 'esm', target: 'es2020',
    jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, legalComments: 'none',
    nodePaths: (process.env.NODE_PATH ?? '').split(':').filter(Boolean),
  });

  const candidates = new Set();
  for (const f of (await sources('src')).filter((f) => /\.tsx?$/.test(f)))
    for (const token of (await readFile(f, 'utf8')).split(/[\s"'`<>{};]+/)) if (token) candidates.add(token);
  const compiler = await compile(await readFile('src/styles.css', 'utf8'), {
    base: process.cwd(),
    async loadStylesheet(id, base) {
      const path = id === 'tailwindcss' ? require.resolve('tailwindcss/index.css') : join(base, id);
      return { path, base: dirname(path), content: await readFile(path, 'utf8') };
    },
  });
  const css = await esbuild.transform(compiler.build([...candidates]), { loader: 'css', minify: true });
  await writeFile('dist/app.css', css.code);

  // Офлайн-кэш: версия меняется вместе с содержимым файлов.
  const files = (await sources('dist')).map((f) => f.slice(5)).filter((f) => f !== 'sw.js' && f !== '.nojekyll').sort();
  const hash = createHash('sha256');
  for (const f of files) hash.update(await readFile(join('dist', f)));
  const sw = (await readFile('public/sw.js', 'utf8'))
    .replace('__VERSION__', hash.digest('hex').slice(0, 12))
    .replace('__FILES__', JSON.stringify(['./', ...files.map((f) => './' + f)]));
  await writeFile('dist/sw.js', sw);
  await writeFile('dist/.nojekyll', '');
  if (process.argv.includes('--app')) {
    // Сборка для Android-приложения (Capacitor): без service worker, CSP разрешает мост к нативным плагинам.
    await rm('dist/sw.js', { force: true });
    const html = (await readFile('dist/index.html', 'utf8')).replace("script-src 'self';", "script-src 'self' 'unsafe-inline';");
    await writeFile('dist/index.html', html);
  }
  console.log('Готово: dist/');
}

await build();

if (process.argv.includes('--serve')) {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
  createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^(\.\.[/\\])+/, '');
    try {
      const file = join('dist', path.endsWith('/') ? path + 'index.html' : path);
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end('404'); }
  }).listen(5173, () => console.log('http://localhost:5173 (после правок перезапустите)'));
}
