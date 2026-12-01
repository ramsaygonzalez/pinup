// Bundles the browser code (Preact) into public/app/. Run by `npm run build`.
import * as esbuild from 'esbuild';
import fs from 'node:fs';

const watch = process.argv.includes('--watch');
fs.mkdirSync('public/app', { recursive: true });
fs.copyFileSync('src/client/wizard/wizard.css', 'public/app/wizard.css');
// pdf.js renders portfolio PDF pages in a web worker; the wizard points it here.
fs.copyFileSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'public/app/pdf.worker.min.mjs');

const options = {
  // wizard: the student wizard. community: the crit panel on a shared portfolio. home: the live demo on the home page.
  entryPoints: { wizard: 'src/client/wizard/main.tsx', community: 'src/client/community/main.tsx', home: 'src/client/home/main.ts' },
  outdir: 'public/app',
  bundle: true,
  format: 'esm',
  splitting: true,
  minify: !watch,
  sourcemap: true,
  target: 'es2022',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  tsconfig: 'src/client/tsconfig.json',
  logLevel: 'info',
  // Shared chunks get a content hash so a new deploy never mixes old and new code.
  chunkNames: 'chunks/[name]-[hash]',
};
if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
