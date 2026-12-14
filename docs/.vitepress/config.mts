import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type DefaultTheme } from 'vitepress';

const docs = resolve(import.meta.dirname, '..');
const pages = globSync('domains/**/*.md', { cwd: docs }).sort();
const item = (file: string): DefaultTheme.SidebarItem => {
  const text = readFileSync(resolve(docs, file), 'utf8').match(/^# (.+)$/m)?.[1];
  if (!text) {
    throw new Error(`Missing title: ${file}`);
  }
  return { text, link: `/${file.slice(0, -3)}` };
};
const section = (marker: string): DefaultTheme.SidebarItem => {
  const root = marker.slice(0, -'DOMAIN.md'.length);
  const children = pages.filter((page) => page.startsWith(root) && page !== marker);
  const terms = children.filter((page) => page.endsWith('/TERM.md'));
  const items = children.filter((page) => !terms.includes(page)).map(item);
  if (terms.length) {
    items.push({ text: 'Terms', items: terms.map(item), collapsed: false });
  }
  return { ...item(marker), items, collapsed: false };
};
const order = readFileSync(resolve(docs, 'index.md'), 'utf8');
const domains = pages.filter((page) => page.endsWith('/DOMAIN.md'))
  .sort((a, b) => order.indexOf(a) - order.indexOf(b));

export default defineConfig({
  title: 'Zedflow',
  head: [
    ['link', { rel: 'stylesheet', href: '/brand.css' }],
    ['link', { rel: 'icon', href: '/zedflow.svg', type: 'image/svg+xml' }],
  ],
  description: 'Build agent harnesses as TypeScript state machines. Run and inspect them on your own host.',
  outDir: '../.artifacts/docs/site',
  cacheDir: '../.artifacts/docs/cache',
  themeConfig: {
    nav: [{ text: 'Domains', link: '/' }, { text: 'Repository', link: 'https://github.com/ZEDIUM-Off/zedflow' }],
    sidebar: domains.map(section),
    search: { provider: 'local' },
    outline: { level: [2, 3], label: 'On this page' },
  },
  vite: {
    plugins: [{
      name: 'zedflow-term-description',
      enforce: 'pre',
      transform: (source, id) => {
        if (!id.endsWith('/TERM.md')) {
          return;
        }
        const definition = source.match(/^description: (.+)$/m)?.[1];
        if (definition) {
          return source.replace(/^# .+$/m, (title) => `${title}\n\n${definition}`);
        }
      },
    }],
  },
});
