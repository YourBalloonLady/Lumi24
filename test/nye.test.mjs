import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../public/nye.js', import.meta.url), 'utf8');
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
  return descendants(root).filter(node => selectors.some(part => matches(node, part)));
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
  const context = {
    module: { exports: {} },
    window: {
      location: { pathname },
      matchMedia(query) {
        return { matches: (options.media || {})[query] === true };
      }
    },
    document: doc,
    Date: {
      parse: Date.parse,
      now: () => options.now
    }
  };
  context.window.window = context.window;
  vm.createContext(context);
  vm.runInContext(sourceText, context);
  return { api: context.module.exports, doc };
}

test('the New Year look stays on through 2 January 2027 and switches off after that', () => {
  const { api } = mount(source, '/index.html', { now: Date.parse('2026-12-29T12:00:00Z') });
  assert.equal(api.enabled, true);
  assert.equal(api.endsAt, Date.parse('2027-01-02T23:59:59Z'));
  assert.equal(api.bannerText, "New Year's Eve at Lumi24 · Welcome 2027");
  assert.equal(api.active(Date.parse('2026-12-29T12:00:00Z')), true);
  assert.equal(api.active(Date.parse('2027-01-02T23:59:59Z')), true);
  assert.equal(api.active(Date.parse('2027-01-03T00:00:00Z')), false);
});

test('the manual switch removes the New Year layer even on New Year\'s Eve', () => {
  const off = source.replace(
    'var LUMI_NYE_ENABLED = true;',
    'var LUMI_NYE_ENABLED = false;'
  );
  const { api, doc } = mount(off, '/index.html', { now: Date.parse('2026-12-31T20:00:00Z') });
  assert.equal(api.enabled, false);
  assert.equal(api.active(Date.parse('2026-12-31T20:00:00Z')), false);
  assert.equal(doc.getElementById('lumi-nye-banner'), null);
  assert.equal(doc.documentElement.classList.contains('lumi-nye'), false);
});

test('a customer page gets a New Year banner, sparse sparkle, and no motion when requested', () => {
  const visual = element('div');
  visual.className = 'hero-visual';
  const hero = element('section');
  hero.className = 'hero';
  const { doc } = mount(source, '/index.html', {
    now: Date.parse('2026-12-29T15:00:00Z'),
    nodes: [hero, visual]
  });
  const banner = doc.getElementById('lumi-nye-banner');
  const style = doc.getElementById('lumi-nye-style');
  const sparkles = doc.getElementById('lumi-nye-sparkles');
  assert.equal(banner.textContent.includes("New Year's Eve at Lumi24") || banner.innerHTML.includes("New Year's Eve at Lumi24"), true);
  assert.match(style.textContent, /pointer-events:none/);
  assert.match(style.textContent, /prefers-reduced-motion:reduce/);
  assert.match(style.textContent, /#070b14/);
  assert.match(style.textContent, /#e4c56a/);
  assert.equal(sparkles.children.length, 14);
  assert.notEqual(hero.querySelector('.lumi-nye-glow'), null);
  assert.notEqual(visual.querySelector('.lumi-nye-spark'), null);

  const quiet = mount(source, '/index.html', {
    now: Date.parse('2026-12-29T15:00:00Z'),
    media: { '(prefers-reduced-motion: reduce)': true, '(max-width: 768px)': true }
  });
  assert.equal(quiet.doc.getElementById('lumi-nye-sparkles'), null);
  assert.equal(quiet.doc.getElementById('lumi-nye-banner') !== null, true);
});

test('mobile sparkle is sparse, admin stays plain, and checkout keeps its payment page', () => {
  const mobile = mount(source, '/products.html', {
    now: Date.parse('2026-12-29T15:00:00Z'),
    media: { '(max-width: 768px)': true }
  });
  assert.equal(mobile.doc.getElementById('lumi-nye-sparkles').children.length, 7);

  const admin = mount(source, '/admin.html', { now: Date.parse('2026-12-29T15:00:00Z') });
  assert.equal(admin.doc.getElementById('lumi-nye-banner'), null);

  const hero = element('section');
  hero.className = 'hero';
  const desk = mount(source, '/checkout.html', {
    now: Date.parse('2026-12-29T15:00:00Z'),
    nodes: [hero]
  });
  assert.notEqual(desk.doc.getElementById('lumi-nye-banner'), null);
  assert.equal(hero.querySelector('.lumi-nye-glow'), null);
  assert.match(checkout, /stripe-payment-link\.js/);
  assert.match(checkout, /<script src="\/nye\.js"><\/script>/);
  assert.doesNotMatch(source, /stripe|losewell|payment-link|payment link|discount|localStorage/i);
});

test('the New Year look is included after site navigation on public pages', () => {
  const pages = fs.readdirSync(new URL('../public/', import.meta.url))
    .filter(name => name.endsWith('.html'));
  for (const name of pages) {
    const html = fs.readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');
    if (!html.includes('/site-nav.js')) continue;
    const navAt = html.indexOf('/site-nav.js');
    const nyeAt = html.indexOf('/nye.js');
    assert.equal(nyeAt > navAt, true, name);
  }
  const offer = fs.readFileSync(new URL('../public/christmas.html', import.meta.url), 'utf8');
  assert.match(offer, /\/nye\.js/);
  assert.match(offer, /christmas-offer\.js/);
});
