import { expect, type Page } from '@playwright/test';

/** What sticks out of the page at the right. What is in a box that scrolls may, and a drawing cuts off its own shapes. */
const tooWide = `(() => {
  const w = document.documentElement.clientWidth;
  const out = [...document.querySelectorAll('main *')].filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width && r.right > w + 1 && !e.closest('.scroll, .vh') && !e.ownerSVGElement;
  }).map((e) => e.tagName + '.' + (e.getAttribute('class') ?? ''));
  return document.documentElement.scrollWidth > w ? ['the page itself', ...out] : out;
})()`;

/** Text with less contrast than WCAG AA asks for: 4.5, or 3 when it is large. */
const tooFaint = `(() => {
  const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const over = (colors) => { g.clearRect(0, 0, 1, 1); for (const c of colors) { g.fillStyle = c; g.fillRect(0, 0, 1, 1); } return [...g.getImageData(0, 0, 1, 1).data]; };
  const light = (c) => { const [r, gr, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * gr + 0.0722 * b; };
  const out = new Set();
  for (const e of document.querySelectorAll('main *')) {
    const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data.trim()).join('');
    const css = getComputedStyle(e);
    if (!own || e.closest('svg, :disabled, .vh, option') || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const under = [];
    for (let p = e; p; p = p.parentElement) under.unshift(getComputedStyle(p).backgroundColor);
    const [a, b] = [light(over(under)), light(over([...under, css.color]))];
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const px = parseFloat(css.fontSize);
    if (ratio < (px >= 24 || (px >= 18.66 && css.fontWeight >= 700) ? 3 : 4.5)) out.add(own.slice(0, 40) + ' ' + ratio.toFixed(2));
  }
  return [...out];
})()`;

/** Bars that are not on the same line as their number, which happens when a name takes two lines. */
const offLine = `[...document.querySelectorAll('main .barc i')].filter((i) => i.checkVisibility()).map((i) => {
  const text = document.createRange();
  text.selectNodeContents(i.parentElement.nextElementSibling);
  const [a, b] = [i.getBoundingClientRect(), text.getClientRects()[0]];
  return Math.round(Math.abs(a.top + a.bottom - b.top - b.bottom) / 2);
}).filter((d) => d > 3)`;

/** Nothing sticks out, all text can be read, and bars are on the line of their number. */
export async function fits(page: Page): Promise<void> {
  // Colours and bars move to their place first.
  await page.evaluate('Promise.all(document.getAnimations().filter((a) => a.effect.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {})))');
  expect(await page.evaluate(tooWide)).toEqual([]);
  expect(await page.evaluate(tooFaint)).toEqual([]);
  expect(await page.evaluate(offLine)).toEqual([]);
}
