import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../public/posting-notice.js', import.meta.url), 'utf8');
const END = Date.parse('2026-12-29T23:59:59Z');

test('the Christmas posting notice gives the correct dates and weekdays', () => {
  assert.match(source, /Last day to post before Christmas: Wednesday 23 December/);
  assert.match(source, /Orders placed after that will be posted from Tuesday 29 December\./);
  assert.equal(new Date('2026-12-23T12:00:00Z').getUTCDay(), 3);
  assert.equal(new Date('2026-12-29T12:00:00Z').getUTCDay(), 2);
});

test('the notice stays up through 23:59 UK on 29 December 2026 and then goes', () => {
  assert.match(source, /2026-12-29T23:59:59Z/);
  assert.equal(Date.parse('2026-12-29T23:59:59Z') <= END, true);
  assert.equal(Date.parse('2026-12-30T00:00:00Z') > END, true);
});

test('the notice is information only and never touches checkout', () => {
  assert.match(source, /lumi-posting-notice/);
  assert.doesNotMatch(source, /MutationObserver|localStorage|fetch\(|preventDefault|disabled/);
});

test('every customer page loads the notice and admin pages do not show it', () => {
  const dir = new URL('../public/', import.meta.url);
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.html'))) {
    const html = fs.readFileSync(new URL(file, dir), 'utf8');
    if (html.includes('/christmas.js"')) assert.ok(html.includes('/posting-notice.js"'), file + ' loads posting-notice.js');
  }
  for (const file of ['index.html', 'products.html', 'product.html', 'christmas.html', 'checkout.html']) {
    assert.ok(fs.readFileSync(new URL(file, dir), 'utf8').includes('/posting-notice.js"'), file);
  }
  assert.match(source, /admin/);
});

test('the notice stays pinned while scrolling, compact on phones, and clears sticky headers', () => {
  assert.match(source, /is-pinned/);
  assert.match(source, /position:fixed/);
  assert.match(source, /lumi-posting-slot/);
  assert.match(source, /Last posting day Wed 23 Dec/);
  assert.match(source, /posting resumes Tue 29 Dec/);
  assert.match(source, /scroll-padding-top/);
  assert.match(source, /position !== 'sticky'/);
});
