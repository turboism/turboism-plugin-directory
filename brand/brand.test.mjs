import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { attachMenu } from './menu.mjs';
import { staticHeaderScript } from './static-header.mjs';
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
test('approved palette, shared fonts, and identical site navigation', () => {
 const css=read('brand.css'), shell=read('shell.tsx'), fonts=read('fonts.ts'), nav=JSON.parse(read('navigation.json'));
 for(const color of ['#6A5ACD','#EEE8AA','#FCFBF7','#30294B','#756D89','#E5E1EE'])assert.ok(css.includes(color));
 assert.doesNotMatch(css,/--color-(red|amber|green)-\d+\s*:/);
 assert.ok(css.includes('prefers-reduced-motion'));
 assert.deepEqual(nav.links.map(([key])=>key),['home','features','docs','sdk','plugins','learn','sponsor','thanks','download','about']);
 for(const locale of ['en','zh','ja','ko'])for(const [key] of nav.links)assert.ok(nav.labels[locale][key]);
 for(const family of ['Geist','Tinos','Noto_Serif_SC','Noto_Serif_JP'])assert.ok(fonts.includes(family));
 assert.match(shell,/data-turboism-brand/);assert.match(shell,/<details/);assert.match(shell,/aria-current/);
 assert.match(shell,/attachMenu/);
 assert.match(shell,/contact@turboism\.dev/);assert.match(shell,/mailto:/);
 assert.doesNotMatch(shell,/tb-tools|非 Live2D 官方出品|给想法一点活动空间|首页设计预览|为创作者而做/);
 assert.ok(read('../app/layout.tsx').includes('@/brand/brand.css'));
});

function createMenuFixture({ hasTools = false } = {}) {
 const emitter = () => {
  const map = new Map();
  return {
   addEventListener(type, fn) { (map.get(type) ?? map.set(type, new Set()).get(type)).add(fn); },
   removeEventListener(type, fn) { map.get(type)?.delete(fn); },
   dispatch(type, event = {}) { for (const fn of [...(map.get(type) ?? [])]) fn(event); },
  };
 };
 const media = { ...emitter(), matches: false, query: '' };
 const doc = { ...emitter(), activeElement: null, defaultView: { matchMedia(query) { media.query = query; return media; } } };
 const summary = { focused: 0, focus() { this.focused++; doc.activeElement = summary; }, closest() { return null; } };
 const link = { closest(sel) { return sel === 'a[href]' ? link : null; } };
 const button = { closest() { return null; } };
 const outside = { closest() { return null; } };
 const panel = { contains(node) { return node === panel || node === link || node === button; } };
 const row = { querySelector(sel) { return sel === ':scope > .tb-tools' && hasTools ? {} : null; } };
 const details = {
  ...emitter(),
  open: false,
  ownerDocument: doc,
  matches(sel) { return sel === 'details.tb-menu'; },
  querySelector(sel) {
   if (sel === ':scope > summary' || sel === 'summary') return summary;
   if (sel === '.tb-menu-panel') return panel;
   return null;
  },
  closest(sel) { return sel === '.tb-header-row' ? row : null; },
  contains(node) { return node === details || node === summary || panel.contains(node); },
 };
 return { doc, media, details, summary, panel, link, button, outside };
}

test('attachMenu dismisses on Escape with focus restoration, focusout, outside pointerdown, panel link click, and desktop breakpoint', () => {
 const f = createMenuFixture();
 const cleanup = attachMenu(f.details);
 assert.equal(f.media.query, '(min-width: 1200px)');

 // Escape closes and focuses <summary> when focus is inside details.tb-menu
 f.details.open = true; f.doc.activeElement = f.link;
 let prevented = false;
 f.doc.dispatch('keydown', { key: 'Escape', preventDefault() { prevented = true; } });
 assert.equal(f.details.open, false); assert.equal(prevented, true); assert.equal(f.summary.focused, 1);

 // Escape closes without moving focus when focus was outside details.tb-menu
 f.details.open = true; f.doc.activeElement = f.outside;
 f.doc.dispatch('keydown', { key: 'Escape', preventDefault() {} });
 assert.equal(f.details.open, false); assert.equal(f.summary.focused, 1);

 // focusout closes only when relatedTarget is non-null and outside details.tb-menu
 f.details.open = true;
 f.details.dispatch('focusout', { relatedTarget: null });
 assert.equal(f.details.open, true);
 f.details.dispatch('focusout', { relatedTarget: f.button });
 assert.equal(f.details.open, true);
 f.details.dispatch('focusout', { relatedTarget: f.outside });
 assert.equal(f.details.open, false);

 // pointerdown closes only when target is outside details.tb-menu
 f.details.open = true;
 f.doc.dispatch('pointerdown', { target: f.summary });
 assert.equal(f.details.open, true);
 f.doc.dispatch('pointerdown', { target: f.outside });
 assert.equal(f.details.open, false);

 // click inside panel closes on navigation link, keeps open on language button
 f.details.open = true;
 f.details.dispatch('click', { target: f.button });
 assert.equal(f.details.open, true);
 f.details.dispatch('click', { target: f.link });
 assert.equal(f.details.open, false);

 // crossing desktop breakpoint closes menu
 f.details.open = true;
 f.media.dispatch('change', { matches: false });
 assert.equal(f.details.open, true);
 f.media.dispatch('change', { matches: true });
 assert.equal(f.details.open, false);

 // cleanup removes all listeners
 cleanup();
 f.details.open = true;
 f.doc.dispatch('keydown', { key: 'Escape', preventDefault() {} });
 f.details.dispatch('focusout', { relatedTarget: f.outside });
 f.doc.dispatch('pointerdown', { target: f.outside });
 f.details.dispatch('click', { target: f.link });
 f.media.dispatch('change', { matches: true });
 assert.equal(f.details.open, true);
});

test('staticHeaderScript compiles cleanly and wires attachMenu', () => {
 assert.match(staticHeaderScript, /attachMenu/);
 new Function(staticHeaderScript);
});
