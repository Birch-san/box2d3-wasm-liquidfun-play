// Copies the runtime files of box2d3-wasm (the ES entry points plus the deluxe and compat
// flavours) into public/vendor/box2d3-wasm, so Vite serves and emits them verbatim.
//
// Why not let Vite bundle the package? The threaded (deluxe) build starts its pthread workers with
// `new Worker(new URL('Box2D.deluxe.mjs', import.meta.url))`, i.e. the module spawns itself. Serving
// the files untouched keeps that self-reference, the .wasm sibling and the worker URL intact, in dev
// and in the static build, at any deployment sub-path. The TypeScript types still come from the
// package itself (see src/physics/box2d.ts).
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));

let packageDir;
try {
  packageDir = dirname(require.resolve('box2d3-wasm/package.json'));
} catch {
  // the package's "exports" map does not list package.json: walk from node_modules instead
  packageDir = join(root, 'node_modules', 'box2d3-wasm');
}
const distDir = join(packageDir, 'build', 'dist', 'es');
if (!existsSync(distDir)) {
  console.error(`box2d3-wasm build output not found at ${distDir}.\n` +
    'Build box2d3-wasm (deluxe and compat flavours) first, see README.md.');
  process.exit(1);
}

const outDir = join(root, 'public', 'vendor', 'box2d3-wasm');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const wanted = (name) => (name.endsWith('.mjs') || name.endsWith('.wasm')) && !name.includes('.orig.');
let copied = 0;
for (const name of ['entry-deluxe.mjs', 'entry-compat.mjs']) {
  cpSync(join(distDir, name), join(outDir, name));
  copied++;
}
for (const flavour of ['deluxe', 'compat']) {
  mkdirSync(join(outDir, flavour), { recursive: true });
  for (const name of readdirSync(join(distDir, flavour))) {
    if (!wanted(name)) continue;
    cpSync(join(distDir, flavour, name), join(outDir, flavour, name));
    copied++;
  }
}
console.log(`copied ${copied} box2d3-wasm runtime files from ${distDir} to ${outDir}`);
