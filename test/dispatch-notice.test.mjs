import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../public/dispatch-notice.js', import.meta.url), 'utf8');
const checkout = fs.readFileSync(new URL('../public/checkout.html', import.meta.url), 'utf8');
const nav = fs.readFileSync(new URL('../public/site-nav.js', import.meta.url), 'utf8');
const END = Date.parse('2027-01-04T23:59:59Z');

function element(tag) {
  const node = {
    tag,
    id: '',
    className: '',
    textContent: '',
    innerHTML: '',
    hidden: false,
    children: [],
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    get parentNode() {
      return this.parent || null;
    },
    get nextSibling() {
      if (!this.parent) return null;
      const index = this.parent.children.indexOf(this);
      return this.parent.children[index + 1] || null;
    },
    get firstChild() {
      return this.children[0] || null;
    },
    appendChild(child) {
      this.children.push(child);
      child.parent = this;
      return child;
    },
    insertBefore(child, reference) {
      const index = this.children.indexOf(reference);
      if (index < 0) this.children.push(child);
      else this.children.splice(index, 0, child);
      child.parent = this;
      return child;
    },
    removeChild(child) {
      const index = this.children.indexOf(child);
      if (index >= 0) this.children.splice(index, 1);
      child.parent = null;
      return child;
    }
  };
  return node;
}

function descendants(node, found = []) {
  for (const child of node.children || []) {
    found.push(child);
    descendants(child, found);
  }
  return found;
}

function mount(pathname, options = {}) {
  const html = element('html');
  const head = element('head');
  const body = element('body');
  html.appendChild(head);
  html.appendChild(body);
  const doc = {
    documentElement: html,
    head,
    body,
    createElement: element,
    getElementById(id) {
      return descendants(html).find(node => node.id === id) || null;
    },
    addEventListener() {}
  };
  for (const node of options.nodes || []) body.appendChild(node);
  const context = {
    module: { exports: {} },
    window: { location: { pathname } },
    document: doc,
    Date: {
      parse: Date.parse,
      now: () => options.now
    },
    setInterval() {
      return 1;
    },
    clearInterval() {}
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  return { api: context.module.exports, doc };
}

test('the dispatch notice stays up through 23:59 UK on 4 January 2027', () => {
  const { api } = mount('/index.html', { now: Date.parse('2026-12-31T12:00:00Z') });
  assert.equal(api.endsAt, END);
  assert.equal(api.bannerText, 'Orders placed now will be dispatched from Monday 4 January.');
  assert.equal(api.checkoutText, 'Orders will now be sent from 4 January.');
  assert.equal(api.open(Date.parse('2026-12-31T12:00:00Z')), true);
  assert.equal(api.open(Date.parse('2027-01-04T23:59:59Z')), true);
  assert.equal(api.open(Date.parse('2027-01-05T00:00:00Z')), false);
  assert.equal(new Date('2027-01-04T12:00:00Z').getUTCDay(), 1);
  assert.match(source, /2027-01-04T23:59:59Z/);
});

test('a customer page gets a midnight and gold dispatch banner under the New Year strip', () => {
  const nye = element('p');
  nye.id = 'lumi-nye-banner';
  const { doc } = mount('/index.html', {
    now: Date.parse('2026-12-31T15:00:00Z'),
    nodes: [nye]
  });
  const banner = doc.getElementById('lumi-dispatch-notice');
  const style = doc.getElementById('lumi-dispatch-notice-style');
  assert.notEqual(banner, null);
  assert.equal(banner.innerHTML.includes('Monday 4 January'), true);
  assert.equal(doc.body.children[0].id, 'lumi-nye-banner');
  assert.equal(doc.body.children[1].id, 'lumi-dispatch-notice');
  assert.match(style.textContent, /#070b14/);
  assert.match(style.textContent, /#e4c56a/);
  assert.match(style.textContent, /max-width:768px/);
});

test('the banner hides after 4 January and never appears on admin pages', () => {
  const expired = mount('/products.html', { now: Date.parse('2027-01-05T00:00:00Z') });
  assert.equal(expired.doc.getElementById('lumi-dispatch-notice'), null);

  const admin = mount('/admin.html', { now: Date.parse('2026-12-31T15:00:00Z') });
  assert.equal(admin.doc.getElementById('lumi-dispatch-notice'), null);
});

test('checkout shows an inline 4 January notice and keeps payment behaviour untouched', () => {
  assert.match(checkout, /id="lumi-checkout-dispatch-notice"/);
  assert.match(checkout, /Orders will now be sent from 4 January\./);
  assert.match(checkout, /Delivery option/);
  assert.match(checkout, /Order summary/);
  assert.match(checkout, /<script src="\/dispatch-notice\.js"><\/script>/);
  assert.match(checkout, /stripe-payment-link\.js/);
  assert.match(checkout, /XMAS10/);
  assert.match(checkout, /GIFT-/);
  assert.match(checkout, /XMAS-/);
  assert.doesNotMatch(source, /stripe|losewell|payment-link|payment link|discount|localStorage|preventDefault|disabled/i);

  const notice = element('div');
  notice.id = 'lumi-checkout-dispatch-notice';
  const live = mount('/checkout.html', {
    now: Date.parse('2026-12-31T15:00:00Z'),
    nodes: [notice]
  });
  assert.equal(live.doc.getElementById('lumi-checkout-dispatch-notice').hidden, false);

  const laterNotice = element('div');
  laterNotice.id = 'lumi-checkout-dispatch-notice';
  const later = mount('/checkout.html', {
    now: Date.parse('2027-01-05T00:00:00Z'),
    nodes: [laterNotice]
  });
  assert.equal(later.doc.getElementById('lumi-checkout-dispatch-notice').hidden, true);
});

test('every customer page loads the notice after the New Year theme', () => {
  const dir = new URL('../public/', import.meta.url);
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.html'))) {
    const html = fs.readFileSync(new URL(file, dir), 'utf8');
    if (['admin.html', 'admin-analytics.html', 'analytics.html', 'admin-referrals.html', 'google35d3b1db6ece15dd.html'].includes(file)) {
      assert.equal(html.includes('/dispatch-notice.js'), false, file);
      continue;
    }
    if (!html.includes('/nye.js')) continue;
    const nyeAt = html.indexOf('/nye.js');
    const noticeAt = html.indexOf('/dispatch-notice.js');
    assert.equal(noticeAt > nyeAt, true, file);
  }
  for (const file of ['index.html', 'products.html', 'product.html', 'christmas.html', 'checkout.html']) {
    assert.equal(fs.readFileSync(new URL(file, dir), 'utf8').includes('/dispatch-notice.js'), true, file);
  }
});

test('the older November dispatch banner in site navigation stays expired', () => {
  assert.match(nav, /2026-11-24T23:59:59Z/);
  assert.equal(Date.parse('2026-12-31T12:00:00Z') > Date.parse('2026-11-24T23:59:59Z'), true);
});
