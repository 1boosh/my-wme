import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const scriptsDir = path.resolve('scripts');
const isWatch = process.argv.includes('--watch');
const folders = fs.readdirSync(scriptsDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
for (const name of folders) {
  const entryPoint = path.join(scriptsDir, name, 'src', 'main.js');
  const headerPath = path.join(scriptsDir, name, 'header.txt');
  if (!fs.existsSync(entryPoint)) continue;
  const banner = fs.existsSync(headerPath) ? fs.readFileSync(headerPath, 'utf8') + '\n' : '';
  const ctx = await esbuild.context({ entryPoints: [entryPoint], bundle: true, outfile: path.join('dist', `${name}.user.js`), format: 'iife', target: ['chrome120'], banner: { js: banner } });
  if (isWatch) { await ctx.watch(); console.log(`[Watching] scripts/${name} -> dist/${name}.user.js`); }
  else { await ctx.rebuild(); await ctx.dispose(); console.log(`[Built] dist/${name}.user.js`); }
}