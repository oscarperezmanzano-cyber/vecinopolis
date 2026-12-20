// The public site: copies from web/ to site/ only what is published. Run npm run build:web first (npm run site does both).
// Publish (the Cloudflare project tqh-vecinopolis, served at tqh.es/vecinopolis/):
//   npx wrangler@4.143.0 pages deploy site --project-name tqh-vecinopolis --branch main
import { cpSync, mkdirSync, rmSync } from 'node:fs';

export const PUBLIC = ['index.html', 'backtest.html', 'ficha.html', 'style.css', 'favicon.svg', 'og.png', '_headers', 'dist/app.js', 'dist/backtest.js', 'dist/ficha.js'];

if (process.argv[1]?.endsWith('site.ts')) {
  rmSync('site', { recursive: true, force: true });
  mkdirSync('site/dist', { recursive: true });
  for (const f of PUBLIC) cpSync(`web/${f}`, `site/${f}`);
  console.log(`site/: ${PUBLIC.length} files`);
}
