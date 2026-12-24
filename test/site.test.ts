import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PUBLIC } from '../scripts/site';

const read = (f: string) => readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8');
const pages = PUBLIC.filter((f) => f.endsWith('.html') && f !== '404.html');

describe('the public site', () => {
  it('publishes every local file its pages ask for', () => {
    for (const p of pages) {
      const local = [...read(p).matchAll(/(?:href|src)="([^"#]+)"/g)].map((m) => m[1]!).filter((u) => !/^(https?:|\/)/.test(u));
      expect(local.length, p).toBeGreaterThan(1);
      for (const u of local) expect(PUBLIC, `${p} asks for ${u}`).toContain(u);
    }
  });
  it('has a page for addresses that do not exist, which works at any depth', () => {
    expect(PUBLIC).toContain('404.html'); // without it Cloudflare Pages answers 200 with the front page
    for (const [, u] of read('404.html').matchAll(/(?:href|src)="([^"]+)"/g)) expect(u).toMatch(/^(\/|https:|mailto:|#)/);
  });
  it('wears the header, the menus and the footer of tqh.es on every page', () => {
    for (const p of [...pages, '404.html']) {
      const html = read(p);
      const bar = /<nav class="tqh-bar" aria-label="TQH">([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? '';
      expect(html.indexOf('class="tqh-bar"'), p).toBeLessThan(html.indexOf('<h1'));
      expect([...bar.matchAll(/<details class="tqh-(nav|menu)"/g)].map((m) => m[1]), p).toEqual(['nav', 'menu', 'menu', 'menu', 'menu']);
      expect(bar, p).toMatch(/<a class="tqh-brand" href="\/">/);
      expect(bar, p).toContain('>Entrar</a>');
      expect(bar, p).toContain('href="/vecinopolis/"');
      const foot = /<nav class="tqh-foot"[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? '';
      for (const to of ['/datos/fuentes/', '/legal/privacidad', '/legal/aviso-legal']) expect(foot, p).toContain(`href="${to}"`);
      expect(html, p).toContain('<script src="/tqh-bar.js" defer></script>'); // Esc and a click outside close the menus
      expect(html, p).toMatch(/<body[^>]*>\s*<a class="tqh-skip" href="#contenido">/);
      expect(html, p).toMatch(/<main id="contenido"/);
    }
    const css = read('style.css');
    for (const rule of ['.tqh-bar {', '.tqh-menu ul {', '.tqh-foot {', '.tqh-skip:focus {']) expect(css).toContain(rule);
  });
  it('reaches the simulator from the skip link without touching the address, where the game is kept', () => {
    expect(readFileSync(new URL('../web/app.ts', import.meta.url), 'utf8')).toMatch(/'\.tqh-skip'[^\n]*preventDefault\(\)/);
  });
  it('runs under its own security policy: no inline scripts, nothing from other sites', () => {
    expect(read('_headers')).toContain("connect-src 'none'");
    for (const p of pages) {
      expect(read(p), p).not.toMatch(/<script(?![^>]*\ssrc=)|\son[a-z]+="|javascript:/i);
      expect(read(p), p).not.toMatch(/<(?:script|link|img|iframe)[^>]*(?:src|href)="https?:/i);
    }
  });
});
