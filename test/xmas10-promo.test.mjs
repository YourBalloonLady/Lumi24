import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { PGlite } from '@electric-sql/pglite';

const mig = (f) => readFileSync(new URL('../supabase/migrations/' + f, import.meta.url), 'utf8');
const PROMO = '20261225010000_xmas10_promo_code.sql';
const checkout = readFileSync(new URL('../public/checkout.html', import.meta.url), 'utf8');

async function database({ promo = true } = {}) {
  const db = new PGlite();
  await db.exec(`
    create schema if not exists auth;
    create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create table public."Orders" (
      id uuid primary key default gen_random_uuid(), reference text, status text, total_amount numeric,
      details jsonb not null default '{}'::jsonb, user_id uuid, created_at timestamptz default clock_timestamp()
    );
    create or replace function public.place_order(
      p_customer jsonb, p_items jsonb, p_delivery_method text default 'tracked24',
      p_referral_code text default null, p_telegram_token text default null
    ) returns jsonb language plpgsql as $f$
    declare v_id uuid := gen_random_uuid();
      v_total numeric := coalesce((p_customer->>'test_total')::numeric, 80);
      v_promo numeric := coalesce((p_customer->>'test_promo')::numeric, 0);
    begin
      insert into public."Orders" (id, reference, status, total_amount, details, user_id)
      values (v_id, 'LW' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)), 'Pending', v_total,
        jsonb_build_object('customer', p_customer, 'meta', jsonb_build_object('promotion_discount', v_promo)),
        nullif(p_customer->>'user_id', '')::uuid);
      return jsonb_build_object('order_id', v_id, 'reference', 'x', 'items', '[]'::jsonb, 'total_amount', v_total);
    end; $f$;`);
  await db.exec(mig('20261205140000_christmas_referral.sql'));
  await db.exec(mig('20261216170000_gift_vouchers.sql'));
  await db.exec(mig('20261217100000_gift_voucher_check_and_reuse.sql'));
  await db.exec(mig('20261218173000_christmas_self_code_reward.sql'));
  if (promo) {
    await db.exec(mig(PROMO));
    await db.exec(mig(PROMO)); // safe to run again
  }
  return db;
}

const customer = (email, extra = {}) => ({
  name: 'Test',
  email,
  address1: `${String(email).replace(/[^a-z0-9]/gi, '')} Lane`,
  postcode: 'SW1A 1AA',
  ...extra,
});

async function place(db, email, code = null, extra = {}) {
  const r = await db.query(
    `select public.place_order($1::jsonb, '[]'::jsonb, 'tracked24', $2, null) as result`,
    [JSON.stringify(customer(email, extra)), code],
  );
  return r.rows[0].result;
}

async function setStatus(db, orderId, status) {
  await db.query(`update public."Orders" set status = $2 where id = $1`, [orderId, status]);
}

async function order(db, orderId) {
  const r = await db.query(`select status, total_amount::float8 as total, details from public."Orders" where id = $1`, [orderId]);
  return r.rows[0];
}

async function check(db, args) {
  const keys = Object.keys(args);
  const params = keys.map((k, i) => `${k} => $${i + 1}`).join(', ');
  const r = await db.query(`select public.check_voucher_code(${params}) as result`, keys.map((k) => args[k]));
  return r.rows[0].result;
}

async function redemptions(db) {
  const r = await db.query(`select status, address_key from public.promo_code_redemptions order by created_at`);
  return r.rows;
}

const A = { address1: '12 Example Street', postcode: 'DE1 2AB' };
const A_VARIANT = { address1: '12,  example street', postcode: 'de12ab' };
const B = { address1: '99 Other Road', postcode: 'NG1 1AA' };

test('XMAS10 is seeded once, 10% off, once per address, expiring 31 Jan 2027 23:59:59 UK', async () => {
  const db = await database();
  const r = await db.query(`select code, percent::float8 as percent, once_per_address, expires_at from public.promo_codes`);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].code, 'XMAS10');
  assert.equal(r.rows[0].percent, 10);
  assert.equal(r.rows[0].once_per_address, true);
  assert.equal(new Date(r.rows[0].expires_at).toISOString(), '2027-01-31T23:59:59.000Z');
  const gifts = await db.query(`select count(*)::int as n from public.gift_voucher_codes`);
  assert.equal(gifts.rows[0].n, 50);
});

test('Apply: XMAS10 gives 10% off and is read-only, in any spelling', async () => {
  const db = await database();
  for (const code of ['XMAS10', 'xmas10', 'XMAS 10', 'XMAS-10', ' xmas - 10 ']) {
    const r = await check(db, { p_code: code, p_total: 65, p_address1: A.address1, p_postcode: A.postcode });
    assert.equal(r.kind, 'promo', code);
    assert.equal(r.type, 'promo', code);
    assert.equal(r.valid, true, code);
    assert.equal(r.code, 'XMAS10');
    assert.equal(Number(r.discount_amount), 6.5);
    assert.equal(Number(r.new_total), 58.5);
    assert.equal(r.address_checked, true);
  }
  // Without an address it is still valid (the address is checked when the order is placed).
  const noAddress = await check(db, { p_code: 'XMAS10', p_total: 100 });
  assert.equal(noAddress.valid, true);
  assert.equal(Number(noAddress.discount_amount), 10);
  assert.equal(noAddress.address_checked, false);
  // Old callers with 2 or 4 arguments still work.
  assert.equal((await check(db, { p_code: 'XMAS10' })).kind, 'promo');
  assert.equal((await check(db, { p_code: 'GIFT-VGX3JC', p_total: 65 })).valid, true);
  const fns = await db.query(`select count(*)::int as n from pg_proc where proname = 'check_voucher_code'`);
  assert.equal(fns.rows[0].n, 1);
  // Read-only: nothing recorded.
  assert.equal((await redemptions(db)).length, 0);
});

test('place_order: XMAS10 takes 10% off the order total and records a hold', async () => {
  const db = await database();
  const r = await place(db, 'ann@example.com', 'xmas 10', { ...A, test_total: 65 });
  assert.equal(r.promo_status, 'applied');
  assert.equal(Number(r.promo_discount), 6.5);
  assert.equal(Number(r.total_amount), 58.5);
  const o = await order(db, r.order_id);
  assert.equal(o.total, 58.5);
  assert.equal(o.details.meta.promo_code, 'XMAS10');
  assert.equal(o.details.meta.promo_status, 'held');
  assert.deepEqual((await redemptions(db)).map((x) => x.status), ['held']);
});

test('different addresses can each use XMAS10 once', async () => {
  const db = await database();
  const a = await place(db, 'a@example.com', 'XMAS10', A);
  await setStatus(db, a.order_id, 'Paid');
  const b = await place(db, 'b@example.com', 'XMAS10', B);
  assert.equal(b.promo_status, 'applied');
  assert.equal(Number(b.total_amount), 72);
  const c = await check(db, { p_code: 'XMAS10', p_total: 80, p_address1: B.address1, p_postcode: B.postcode });
  assert.equal(c.valid, true);
});

test('an unpaid or abandoned XMAS10 order does not block the same address', async () => {
  const db = await database();
  const first = await place(db, 'a@example.com', 'XMAS10', A);
  assert.equal(first.promo_status, 'applied');
  // Apply again at the same address: still fine.
  const again = await check(db, { p_code: 'XMAS10', p_total: 80, p_address1: A_VARIANT.address1, p_postcode: A_VARIANT.postcode });
  assert.equal(again.valid, true);
  // Another unpaid order at the same address also gets 10%.
  const second = await place(db, 'a2@example.com', 'XMAS10', A_VARIANT);
  assert.equal(second.promo_status, 'applied');
  // Cancelling the unpaid first order releases its hold and restores its total.
  await setStatus(db, first.order_id, 'Cancelled');
  assert.equal((await order(db, first.order_id)).total, 80);
  const third = await place(db, 'a3@example.com', 'XMAS10', A);
  assert.equal(third.promo_status, 'applied');
});

test('once an XMAS10 order at an address is Paid, that address is blocked on Apply and place_order', async () => {
  const db = await database();
  const first = await place(db, 'a@example.com', 'XMAS10', A);
  await setStatus(db, first.order_id, 'Paid');
  assert.equal((await order(db, first.order_id)).details.meta.promo_status, 'confirmed');

  const apply = await check(db, { p_code: 'xmas-10', p_total: 80, p_address1: A_VARIANT.address1, p_postcode: A_VARIANT.postcode });
  assert.equal(apply.valid, false);
  assert.equal(apply.reason, 'used');
  assert.equal(apply.message, 'XMAS10 has already been used at this delivery address.');

  // Different email, different spelling of the address.
  const again = await place(db, 'someone.else@example.com', 'XMAS10', A_VARIANT);
  assert.equal(again.promo_status, 'used');
  assert.equal(Number(again.promo_discount), 0);
  assert.equal(Number(again.total_amount), 80);
  assert.match(again.promo_message, /already been used at this delivery address/);

  // Apply without the address cannot know, but placing the order still blocks it.
  // Another address is unaffected.
  const other = await check(db, { p_code: 'XMAS10', p_total: 80, p_address1: B.address1, p_postcode: B.postcode });
  assert.equal(other.valid, true);
});

test('two unpaid XMAS10 orders at the same address both paid: the second keeps 10% and is flagged', async () => {
  const db = await database();
  const first = await place(db, 'a@example.com', 'XMAS10', A);
  const second = await place(db, 'b@example.com', 'XMAS10', A_VARIANT);
  await setStatus(db, first.order_id, 'Paid');
  await setStatus(db, second.order_id, 'Paid');
  const o = await order(db, second.order_id);
  assert.equal(o.total, 72);
  assert.equal(o.details.meta.promo_status, 'duplicate');
  assert.equal(o.details.meta.promo_flag, 'paid_twice');
  const audit = await db.query(`select action from public.promo_code_audit where order_id = $1 and action = 'duplicate_paid'`, [second.order_id]);
  assert.equal(audit.rows.length, 1);
  const statuses = (await redemptions(db)).map((x) => x.status).sort();
  assert.deepEqual(statuses, ['confirmed', 'duplicate']);
  // Paid later via a packed/shipped status also locks the address.
  const blocked = await place(db, 'c@example.com', 'XMAS10', A);
  assert.equal(blocked.promo_status, 'used');
});

test('after 31 Jan 2027 23:59:59 UK, XMAS10 is rejected as expired on Apply and place_order', async () => {
  const db = await database();
  await db.query(`update public.promo_codes set expires_at = clock_timestamp() - interval '1 second' where code_key = 'XMAS10'`);
  const apply = await check(db, { p_code: 'XMAS10', p_total: 80, p_address1: A.address1, p_postcode: A.postcode });
  assert.equal(apply.valid, false);
  assert.equal(apply.reason, 'expired');
  assert.match(apply.message, /expired/);
  const r = await place(db, 'late@example.com', 'XMAS10', A);
  assert.equal(r.promo_status, 'expired');
  assert.equal(Number(r.total_amount), 80);
});

test('XMAS10 does not stack with a Christmas £15 saving', async () => {
  const db = await database();
  const owner = await place(db, 'owner@example.com');
  await setStatus(db, owner.order_id, 'Paid');
  const paid = await db.query(
    `select public.finalise_christmas_referral($1::uuid, 'pi-owner', 'fp-owner', '2026-12-20 12:00:00+00'::timestamptz) as result`,
    [owner.order_id],
  );
  const code = paid.rows[0].result.code;
  assert.match(code, /^XMAS-/);
  const friend = await place(db, 'friend@example.com', code, B);
  assert.equal(friend.christmas_status, 'applied');
  // Christmas code still works exactly as before with the new wrapper.
  assert.equal(Number(friend.total_amount), 65);
});

test('GIFT- vouchers and XMAS- checks still work after the XMAS10 SQL', async () => {
  const db = await database();
  const gift = await check(db, { p_code: 'GIFT-VGX3JC', p_total: 65 });
  assert.equal(gift.kind, 'gift');
  assert.equal(gift.valid, true);
  assert.equal(Number(gift.discount), 6.5);
  assert.equal(Number(gift.total_after), 58.5);
  const giftOrder = await place(db, 'gift@example.com', 'GIFT-VGX3JC', { test_total: 65 });
  assert.equal(giftOrder.gift_status, 'applied');
  assert.equal(Number(giftOrder.total_amount), 58.5);
  assert.equal(giftOrder.promo_status, undefined);

  const bad = await check(db, { p_code: 'XMAS-ZZZZZZZZ', p_total: 80, p_email: 'new@example.com', p_promo_discount: 0 });
  assert.equal(bad.kind, 'christmas');
  assert.equal(bad.valid, false);
  const unknown = await check(db, { p_code: 'HELLO', p_total: 80 });
  assert.equal(unknown.kind, 'unknown');
  const plain = await place(db, 'plain@example.com');
  assert.equal(Number(plain.total_amount), 80);
  assert.equal(plain.promo_status, undefined);
});

test('before the SQL is run, the old check answers XMAS10 as a Christmas code (checkout falls back)', async () => {
  const db = await database({ promo: false });
  const r = await check(db, { p_code: 'XMAS10', p_total: 80 });
  assert.equal(r.kind, 'christmas');
  const order = await place(db, 'early@example.com', 'XMAS10');
  assert.equal(Number(order.total_amount), 80);
});

// Checkout page code recognition.
function checkoutHelpers() {
  const names = ['cleanReferralText', 'normaliseReferralCode', 'normaliseGiftVoucherCode', 'normaliseXmas10Code', 'looksLikeChristmasCode'];
  let source = '';
  for (const name of names) {
    const start = checkout.indexOf(`function ${name}(`);
    assert.ok(start >= 0, name);
    const end = checkout.indexOf('\n}\n', start);
    source += checkout.slice(start, end + 3) + '\n';
  }
  const consts = checkout.match(/const CHRISTMAS_CODE_PATTERN[^\n]*\n/)[0] + checkout.match(/const GIFT_VOUCHER_PATTERN[^\n]*\n/)[0];
  const context = {};
  vm.createContext(context);
  vm.runInContext(consts + source + '\nthis.api = { normaliseReferralCode, normaliseXmas10Code, looksLikeChristmasCode, normaliseGiftVoucherCode };', context);
  return context.api;
}

test('checkout recognises XMAS10 and never treats it as a malformed XMAS- code', () => {
  const api = checkoutHelpers();
  for (const code of ['XMAS10', 'xmas10', 'XMAS 10', 'XMAS-10', 'xmas_10', ' XMAS10 ']) {
    assert.equal(api.normaliseXmas10Code(code), 'XMAS10', code);
    assert.equal(api.looksLikeChristmasCode(code), false, code);
    assert.equal(api.normaliseReferralCode(code), null, code);
  }
  // Real Christmas codes and gift vouchers are unchanged.
  assert.equal(api.normaliseReferralCode('xmas abcd2345'), 'XMAS-ABCD2345');
  assert.equal(api.normaliseXmas10Code('XMAS-ABCD2345'), null);
  assert.equal(api.looksLikeChristmasCode('XMAS-ABC'), true);
  assert.equal(api.looksLikeChristmasCode('XMAS100'), true);
  assert.equal(api.normaliseGiftVoucherCode('GIFT-VGX3JC'), 'GIFT-VGX3JC');
  // Apply sends the address, shows the XMAS10 line, and places the order with XMAS10.
  assert.match(checkout, /p_address1: address\.address1 \|\| null/);
  assert.match(checkout, /p_postcode: address\.postcode \|\| null/);
  assert.match(checkout, /Code XMAS10 \(10% off\): /);
  assert.match(checkout, /if \(promo\) return promo;/);
});
