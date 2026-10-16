// Bundles the app into dist/Code.js (one file, so a copied Sheet carries everything) plus the manifest.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const ENTRY_POINTS = ['poll', 'onOpen', 'showSetup', 'showAbout', 'getSetupState', 'runSetup'];

const result = await build({
  entryPoints: ['src/gas/main.ts'],
  bundle: true,
  format: 'iife',
  globalName: '__fh',
  target: 'es2019',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  write: false,
  legalComments: 'inline',
  define: { __VERSION__: JSON.stringify(pkg.version) },
});

// Apps Script only sees top-level function declarations as menu/trigger targets.
const footer = ENTRY_POINTS.map((n) => `function ${n}(a) { return __fh.${n}(a); }`).join('\n');
const code = `${result.outputFiles[0].text}\n${footer}\n`;

mkdirSync('dist', { recursive: true });
writeFileSync('dist/Code.js', code);
copyFileSync('src/appsscript.json', 'dist/appsscript.json');
// Release notes list this hash so anyone can compare it with a copy of Code.js they paste out of Apps Script.
const sha256 = createHash('sha256').update(code).digest('hex');
console.log(`dist/Code.js ${(code.length / 1024).toFixed(0)} KB  v${pkg.version}  sha256 ${sha256}`);
