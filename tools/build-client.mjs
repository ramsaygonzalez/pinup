// Bundles the student wizard (Preact) into public/app/. Run by `npm run build`.
import * as esbuild from 'esbuild';
import fs from 'node:fs';

const watch = process.argv.includes('--watch');
fs.mkdirSync('public/app', { recursive: true });
fs.copyFileSync('src/client/wizard/wizard.css', 'public/app/wizard.css');

const options = {
  entryPoints: { wizard: 'src/client/wizard/main.tsx' },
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
};
if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
