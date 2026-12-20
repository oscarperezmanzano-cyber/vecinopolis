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
    for (const [, u] of read('404.html').matchAll(/(?:href|src)="([^"]+)"/g)) expect(u).toMatch(/^\/vecinopolis\//);
  });
  it('runs under its own security policy: no inline scripts, nothing from other sites', () => {
    expect(read('_headers')).toContain("connect-src 'none'");
    for (const p of pages) {
      expect(read(p), p).not.toMatch(/<script(?![^>]*\ssrc=)|\son[a-z]+="|javascript:/i);
      expect(read(p), p).not.toMatch(/<(?:script|link|img|iframe)[^>]*(?:src|href)="https?:/i);
    }
  });
});
