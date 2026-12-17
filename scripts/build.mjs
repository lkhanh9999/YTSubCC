import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { generateAllIcons } from './generate-icons.mjs';

const ROOT = process.cwd();
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');

function cleanDist() {
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });
}

async function bundleScripts() {
  const common = {
    bundle: true,
    minify: true,
    sourcemap: false,
    target: 'chrome114',
    format: 'iife',
    logLevel: 'info',
  };

  await Promise.all([
    esbuild.build({
      ...common,
      entryPoints: [path.join(SRC, 'background', 'background.ts')],
      outfile: path.join(DIST, 'background.js'),
    }),
    esbuild.build({
      ...common,
      entryPoints: [path.join(SRC, 'content', 'content-main.ts')],
      outfile: path.join(DIST, 'content-main.js'),
    }),
    esbuild.build({
      ...common,
      entryPoints: [path.join(SRC, 'content', 'content-isolated.ts')],
      outfile: path.join(DIST, 'content-isolated.js'),
    }),
    esbuild.build({
      ...common,
      entryPoints: [path.join(SRC, 'popup', 'popup.ts')],
      outfile: path.join(DIST, 'popup.js'),
    }),
  ]);
}

function copyStaticAssets() {
  fs.copyFileSync(path.join(SRC, 'manifest.json'), path.join(DIST, 'manifest.json'));
  fs.copyFileSync(path.join(SRC, 'content', 'overlay.css'), path.join(DIST, 'overlay.css'));
  fs.copyFileSync(path.join(SRC, 'popup', 'popup.html'), path.join(DIST, 'popup.html'));
  fs.copyFileSync(path.join(SRC, 'popup', 'popup.css'), path.join(DIST, 'popup.css'));
  generateAllIcons(path.join(DIST, 'icons'));
}

function validateBuildOutput() {
  const manifestPath = path.join(DIST, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  const requiredFiles = [
    manifest.background?.service_worker,
    manifest.action?.default_popup,
    ...Object.values(manifest.icons ?? {}),
    ...(manifest.content_scripts ?? []).flatMap((cs) => [...(cs.js ?? []), ...(cs.css ?? [])]),
  ].filter(Boolean);

  for (const relPath of requiredFiles) {
    const absPath = path.join(DIST, relPath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`Thiếu file trong dist/: ${relPath}`);
    }
  }

  console.log(`Build thành công & đã xác minh ${requiredFiles.length} file trong dist/`);
}

async function main() {
  cleanDist();
  await bundleScripts();
  copyStaticAssets();
  validateBuildOutput();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
