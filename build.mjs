import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const instructionSource = path.resolve('AGENTS.md');
const instructionTargets = [
  path.resolve('.github/copilot-instructions.md'),
  path.resolve('GEMINI.md'),
];

// What it does: copies AGENTS.md verbatim into Copilot and Gemini instruction files.
// Why it exists: AGENTS.md is the repository's single source of truth and prevents
// conflicting generated instruction copies.
// What problem it solves: rule updates made in one place cannot drift across editor agents.
if (fs.existsSync(instructionSource)) {
  const instructions = fs.readFileSync(instructionSource, 'utf8');
  for (const target of instructionTargets) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, instructions);
  }
  console.log('[Instructions] Synced AGENTS.md');
}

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