import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('the Christmas posting notice is gone now that posting has resumed', () => {
  const files = fs.readdirSync(new URL('../public/', import.meta.url));
  assert.equal(files.includes('posting-notice.js'), false);
});

test('no storefront or checkout page still shows the Christmas posting banner', () => {
  const dir = new URL('../public/', import.meta.url);
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.html'))) {
    const html = fs.readFileSync(new URL(file, dir), 'utf8');
    assert.equal(html.includes('/posting-notice.js'), false, file);
    assert.equal(html.includes('lumi-posting-notice'), false, file);
    assert.equal(html.includes('Last day to post before Christmas'), false, file);
    assert.equal(html.includes('posting resumes Tue 29 Dec'), false, file);
    assert.equal(html.includes('Last posting day Wed 23 Dec'), false, file);
  }
});

test('checkout still has no Christmas delivery acknowledgement gate', () => {
  const checkout = fs.readFileSync(new URL('../public/checkout.html', import.meta.url), 'utf8');
  assert.equal(checkout.includes('deliveryRestartAck'), false);
  assert.equal(checkout.includes('delivery_restart_acknowledged'), false);
  assert.equal(checkout.includes('Deliveries paused'), false);
  assert.match(checkout, /stripe-payment-link\.js/);
});
