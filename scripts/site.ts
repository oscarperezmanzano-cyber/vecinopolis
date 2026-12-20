// The public site: copies from web/ to site/ only what is published. npm run site builds it first. Before copying, it checks
// that the challenges are neutral in the 52 provinces, as the technical sheet says (a few minutes).
// Publish (the Cloudflare project tqh-vecinopolis, served at tqh.es/vecinopolis/):
//   npx wrangler@4.143.0 pages deploy site --project-name tqh-vecinopolis --branch main
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

export const PUBLIC = ['index.html', '404.html', 'backtest.html', 'ficha.html', 'style.css', 'favicon.svg', 'og.png', '_headers', 'dist/app.js', 'dist/backtest.js', 'dist/ficha.js'];

if (process.argv[1]?.endsWith('site.ts')) {
  execSync('npx vitest run test/challenge-es.test.ts', { stdio: 'inherit', env: { ...process.env, VECINOPOLIS_SLOW: '1' } });
  rmSync('site', { recursive: true, force: true });
  mkdirSync('site/dist', { recursive: true });
  for (const f of PUBLIC) cpSync(`web/${f}`, `site/${f}`);
  console.log(`site/: ${PUBLIC.length} files`);
}
