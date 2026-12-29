import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../public/christmas.js', import.meta.url), 'utf8');
const checkout = fs.readFileSync(new URL('../public/checkout.html', import.meta.url), 'utf8');

function mount(sourceText) {
  const context = {
    module: { exports: {} },
    window: {},
    document: undefined,
    Date
  };
  vm.createContext(context);
  vm.runInContext(sourceText, context);
  return context.module.exports;
}

test('Christmas decorations stay off and never decorate a page', () => {
  const api = mount(source);
  assert.equal(api.enabled, false);
  assert.equal(api.active(), false);
  assert.doesNotMatch(source, /lumi-xmas|Season's greetings|lumi-xmas-snow|lumi-xmas-hat/);
  assert.doesNotMatch(source, /stripe|losewell|payment-link|payment link|discount|localStorage/i);
});

test('storefront pages no longer load the Christmas theme script', () => {
  const pages = fs.readdirSync(new URL('../public/', import.meta.url))
    .filter(name => name.endsWith('.html'));
  for (const name of pages) {
    const html = fs.readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');
    assert.equal(html.includes('/christmas.js'), false, name);
    assert.equal(html.includes('lumi-xmas'), false, name);
    assert.equal(html.includes("Season's greetings"), false, name);
  }
});

test('checkout still uses Payment Links and keeps the January promo codes', () => {
  assert.match(checkout, /stripe-payment-link\.js/);
  assert.match(checkout, /id="christmasCode"/);
  assert.match(checkout, /XMAS10/);
  assert.match(checkout, /GIFT-/);
  assert.match(checkout, /XMAS-/);
  assert.match(checkout, /<script src="\/nye\.js"><\/script>/);
  assert.doesNotMatch(checkout, /christmas\.js/);
  assert.doesNotMatch(checkout, /posting-notice/);
});
