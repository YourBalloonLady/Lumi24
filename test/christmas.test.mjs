import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../public/christmas.js', import.meta.url), 'utf8');
const checkout = fs.readFileSync(new URL('../public/checkout.html', import.meta.url), 'utf8');

function element(tag) {
  const node = {
    tag,
    id: '',
    className: '',
    textContent: '',
    innerHTML: '',
    children: [],
    style: {
      setProperty(name, value) {
        this[name] = value;
      }
    },
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    getAttribute(name) {
      return this.attributes[name];
    },
    get parentNode() {
      return this.parent || null;
    },
    appendChild(child) {
      this.children.push(child);
      child.parent = this;
      return child;
    },
    prepend(child) {
      this.children.unshift(child);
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
    getBoundingClientRect() {
      return { width: 480, height: 240, left: 120, top: 160, right: 600, bottom: 400 };
    }
  };
  node.classList = {
    add(name) {
      const parts = node.className.split(/\s+/).filter(Boolean);
      if (!parts.includes(name)) parts.push(name);
      node.className = parts.join(' ');
    },
    contains(name) {
      return node.className.split(/\s+/).includes(name);
    }
  };
  node.querySelector = selector => queryAll(node, selector)[0] || null;
  node.querySelectorAll = selector => queryAll(node, selector);
  node.closest = selector => {
    let current = node;
    while (current) {
      if (matches(current, selector)) return current;
      current = current.parent;
    }
    return null;
  };
  return node;
}

function classesOf(node) {
  return new Set(String(node.className || '').split(/\s+/).filter(Boolean));
}

function matches(node, selector) {
  const simple = selector.trim();
  if (simple.startsWith('.')) {
    return simple.slice(1).split('.').every(name => classesOf(node).has(name));
  }
  const parts = simple.match(/^([a-z0-9-]*)((?:\.[a-z0-9_-]+)*)$/i);
  if (!parts) return false;
  if (parts[1] && node.tag !== parts[1]) return false;
  if (!parts[2]) return !!parts[1];
  return parts[2].slice(1).split('.').every(name => classesOf(node).has(name));
}

function descendants(node, found = []) {
  for (const child of node.children || []) {
    found.push(child);
    descendants(child, found);
  }
  return found;
}

function queryAll(root, selector) {
  const selectors = selector.split(',').map(part => part.trim());
  return descendants(root).filter(node => selectors.some(part => {
    if (!part.includes(' ')) return matches(node, part);
    const bits = part.split(/\s+/);
    if (!matches(node, bits[bits.length - 1])) return false;
    let current = node.parent;
    for (let i = bits.length - 2; i >= 0; i--) {
      while (current && !matches(current, bits[i])) current = current.parent;
      if (!current) return false;
      if (i > 0) current = current.parent;
    }
    return true;
  }));
}

function mount(sourceText, pathname, options = {}) {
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
    querySelector(selector) {
      return queryAll(html, selector)[0] || null;
    },
    querySelectorAll(selector) {
      return queryAll(html, selector);
    }
  };
  for (const node of options.nodes || []) body.appendChild(node);
  const listeners = {};
  const context = {
    module: { exports: {} },
    window: {
      location: { pathname },
      matchMedia(query) {
        return { matches: (options.media || {})[query] === true };
      },
      requestAnimationFrame(fn) {
        fn();
        return 1;
      },
      addEventListener(type, fn) {
        listeners[type] = fn;
      },
      getComputedStyle() {
        return { position: 'static' };
      }
    },
    document: doc,
    Date: {
      parse: Date.parse,
      now: () => options.now
    },
    setTimeout,
    Math
  };
  context.window.window = context.window;
  vm.createContext(context);
  vm.runInContext(sourceText, context);
  return { api: context.module.exports, doc, listeners };
}

test('the season stays on through 6 January 2027 and switches off after that', () => {
  const { api } = mount(source, '/index.html', { now: Date.parse('2026-12-04T12:00:00Z') });
  assert.equal(api.enabled, true);
  assert.equal(api.endsAt, Date.parse('2027-01-06T23:59:59Z'));
  assert.equal(api.bannerText, "Season's greetings from Lumi24");
  assert.equal(api.active(Date.parse('2026-12-04T12:00:00Z')), true);
  assert.equal(api.active(Date.parse('2027-01-06T23:59:59Z')), true);
  assert.equal(api.active(Date.parse('2027-01-07T00:00:00Z')), false);
});

test('the manual switch removes the festive layer even inside the season', () => {
  const off = source.replace(
    'var LUMI_CHRISTMAS_ENABLED = true;',
    'var LUMI_CHRISTMAS_ENABLED = false;'
  );
  const { api, doc } = mount(off, '/index.html', { now: Date.parse('2026-12-20T12:00:00Z') });
  assert.equal(api.enabled, false);
  assert.equal(api.active(Date.parse('2026-12-20T12:00:00Z')), false);
  assert.equal(doc.getElementById('lumi-xmas-banner'), null);
  assert.equal(doc.documentElement.classList.contains('lumi-xmas'), false);
});

test('a customer page gets a greeting, sparse snow, and no motion when requested', () => {
  const visual = element('div');
  visual.className = 'hero-visual';
  const photo = element('img');
  photo.className = 'hero-product-image';
  visual.appendChild(photo);
  const brand = element('a');
  brand.className = 'navbar-brand';
  const logo = element('img');
  logo.className = 'site-logo';
  brand.appendChild(logo);
  const { doc } = mount(source, '/index.html', {
    now: Date.parse('2026-12-04T15:00:00Z'),
    nodes: [visual, brand]
  });
  const banner = doc.getElementById('lumi-xmas-banner');
  const style = doc.getElementById('lumi-xmas-style');
  const snow = doc.getElementById('lumi-xmas-snow');
  assert.equal(banner.textContent.includes("Season's greetings from Lumi24") || banner.innerHTML.includes("Season's greetings from Lumi24"), true);
  assert.match(style.textContent, /pointer-events:none/);
  assert.match(style.textContent, /prefers-reduced-motion:reduce/);
  assert.equal(snow.children.length, 18);
  assert.equal(brand.querySelector('.lumi-xmas-hat').style.visibility, 'visible');
  const heroHat = visual.querySelector('.lumi-xmas-hero-hat');
  assert.equal(heroHat.parent.className, 'lumi-xmas-logo-wrap');
  assert.match(style.textContent, /lumi-xmas-hero-hat\{[^}]*visibility:visible/);

  const quiet = mount(source, '/index.html', {
    now: Date.parse('2026-12-04T15:00:00Z'),
    media: { '(prefers-reduced-motion: reduce)': true, '(max-width: 768px)': true }
  });
  assert.equal(quiet.doc.getElementById('lumi-xmas-snow'), null);
  assert.equal(quiet.doc.getElementById('lumi-xmas-banner') !== null, true);
});

test('mobile snow is sparse, admin stays plain, and checkout keeps its payment page', () => {
  const mobile = mount(source, '/products.html', {
    now: Date.parse('2026-12-04T15:00:00Z'),
    media: { '(max-width: 768px)': true }
  });
  assert.equal(mobile.doc.getElementById('lumi-xmas-snow').children.length, 8);

  const admin = mount(source, '/admin.html', { now: Date.parse('2026-12-04T15:00:00Z') });
  assert.equal(admin.doc.getElementById('lumi-xmas-banner'), null);

  const hero = element('section');
  hero.className = 'hero';
  const desk = mount(source, '/checkout.html', {
    now: Date.parse('2026-12-04T15:00:00Z'),
    nodes: [hero]
  });
  assert.notEqual(desk.doc.getElementById('lumi-xmas-banner'), null);
  assert.equal(hero.querySelector('.lumi-xmas-frost'), null);
  assert.match(checkout, /stripe-payment-link\.js/);
  assert.match(checkout, /<script src="\/christmas\.js"><\/script>/);
  assert.doesNotMatch(source, /stripe|losewell|payment-link|payment link|discount|localStorage/i);
});

test('the greeting is included after site navigation on public pages', () => {
  const pages = fs.readdirSync(new URL('../public/', import.meta.url))
    .filter(name => name.endsWith('.html'));
  for (const name of pages) {
    const html = fs.readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');
    if (!html.includes('/site-nav.js')) continue;
    const navAt = html.indexOf('/site-nav.js');
    const xmasAt = html.indexOf('/christmas.js');
    assert.equal(xmasAt > navAt, true, name);
  }
});
