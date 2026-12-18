import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Stripe from 'stripe';
import { PGlite } from '@electric-sql/pglite';
import {
  CHRISTMAS_ALPHABET,
  CHRISTMAS_CODE,
  classifyStripeEvent,
  generateChristmasCode,
  normaliseAddress,
  normaliseEmail,
  sameCustomer,
} from '../supabase/functions/_shared/christmas-referral.js';
import {
  handlePaymentLinkWebhook,
  verifyStripeSignature,
} from '../supabase/functions/stripe-payment-link-webhook/payment.js';
import { onRequestPost } from '../functions/api/christmas-code.js';

const WHEN = '2026-12-10 12:00:00+00';
const SECRET = 'whsec_test_secret';
const stripe = new Stripe('rk_test_unused_for_signature_fixtures_only', { apiVersion: '2026-09-30.endive' });

function signed(event) {
  const payload = JSON.stringify(event);
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return { payload, header };
}

async function database() {
  const db = new PGlite();
  await db.exec(`
    create schema if not exists auth;
    create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create or replace function auth.jwt() returns jsonb language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
    $$;
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create table public."Orders" (
      id uuid primary key default gen_random_uuid(),
      reference text,
      status text,
      total_amount numeric,
      details jsonb not null default '{}'::jsonb,
      user_id uuid,
      created_at timestamp with time zone default clock_timestamp()
    );
    create or replace function public.place_order(
      p_customer jsonb,
      p_items jsonb,
      p_delivery_method text default 'tracked24',
      p_referral_code text default null,
      p_telegram_token text default null
    ) returns jsonb
    language plpgsql
    as $function$
    declare
      v_id uuid := gen_random_uuid();
      v_ref text := 'LW' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
      v_total numeric := coalesce((p_customer->>'test_total')::numeric, 80);
      v_promo numeric := coalesce((p_customer->>'test_promo')::numeric, 0);
    begin
      insert into public."Orders" (id, reference, status, total_amount, details, user_id)
      values (
        v_id,
        v_ref,
        'Pending',
        v_total,
        jsonb_build_object(
          'customer', p_customer,
          'meta', jsonb_build_object('promotion_discount', v_promo)
        ),
        nullif(p_customer->>'user_id', '')::uuid
      );
      return jsonb_build_object(
        'order_id', v_id,
        'reference', v_ref,
        'items', '[]'::jsonb,
        'total_amount', v_total
      );
    end;
    $function$;
  `);
  const migration = readFileSync(
    new URL('../supabase/migrations/20261205140000_christmas_referral.sql', import.meta.url),
    'utf8',
  );
  await db.exec(migration);
  // Gift vouchers are installed on the live shop before the later fixes.
  for (const gift of ['20261216170000_gift_vouchers.sql', '20261217100000_gift_voucher_check_and_reuse.sql']) {
    await db.exec(readFileSync(new URL('../supabase/migrations/' + gift, import.meta.url), 'utf8'));
  }
  // Later fix: own code falls through to an earned reward, same address allowed.
  await db.exec(readFileSync(
    new URL('../supabase/migrations/20261218173000_christmas_self_code_reward.sql', import.meta.url),
    'utf8',
  ));
  await db.query(`select set_config('christmas.now', $1, false)`, [WHEN]);
  return db;
}

function customer(email, extra = {}) {
  const slug = String(email || 'guest').replace(/[^a-z0-9]/gi, '').slice(0, 16) || 'guest';
  return {
    name: 'Ada Lovelace',
    email,
    address1: `${slug} Lane`,
    postcode: 'SW1A 1AA',
    ...extra,
  };
}

async function place(db, email, code, extra) {
  const result = await db.query(
    `select public.place_order($1::jsonb, '[]'::jsonb, 'tracked24', $2, null) as result`,
    [JSON.stringify(customer(email, extra)), code],
  );
  return result.rows[0].result;
}

async function pay(db, orderId, fingerprint = '') {
  await db.query(`update public."Orders" set status = 'Paid' where id = $1`, [orderId]);
  const result = await db.query(
    `select public.finalise_christmas_referral($1::uuid, $2, $3, $4::timestamptz) as result`,
    [orderId, `pi-${orderId}`, fingerprint || `fp-${orderId}`, WHEN],
  );
  return result.rows[0].result;
}

async function orderTotal(db, orderId) {
  const result = await db.query(
    `select total_amount::float8 as total, status from public."Orders" where id = $1`,
    [orderId],
  );
  return result.rows[0];
}

test('codes are random, unique, and never sequential or personal', () => {
  const codes = new Set();
  for (let index = 0; index < 200; index += 1) codes.add(generateChristmasCode());
  assert.equal(codes.size, 200);
  const values = [...codes].map((code) => {
    assert.match(code, CHRISTMAS_CODE);
    assert.equal(/[01IOL]/.test(code.slice(5)), false);
    let value = 0;
    for (const character of code.slice(5)) {
      value = value * CHRISTMAS_ALPHABET.length + CHRISTMAS_ALPHABET.indexOf(character);
    }
    return value;
  });
  const sorted = [...values].sort((left, right) => left - right);
  let run = 1;
  for (let index = 1; index < sorted.length; index += 1) {
    run = sorted[index] === sorted[index - 1] + 1 ? run + 1 : 1;
    assert.ok(run < 4);
  }
  const seeded = generateChristmasCode(Uint8Array.from([0, 30, 31, 247, 1, 2, 3, 4]));
  assert.equal(seeded, 'XMAS-A9A9BCDE');
  assert.equal(seeded.includes('LWAB12CD34'), false);
  assert.equal(seeded.includes('buyer@'), false);

  const sql = readFileSync(
    new URL('../supabase/migrations/20261205140000_christmas_referral.sql', import.meta.url),
    'utf8',
  );
  const suffix = sql.slice(sql.indexOf('function public.christmas_random_suffix'), sql.indexOf('function public.christmas_audit'));
  assert.match(suffix, /gen_random_uuid/);
  assert.doesNotMatch(suffix, /order_id|email|nextval|clock_timestamp/i);
});

test('email and address matching catches the old self-referral tricks', () => {
  assert.equal(normaliseEmail('Jane.Doe+shop@gmail.com'), 'janedoe@gmail.com');
  assert.equal(normaliseEmail('jane.doe@googlemail.com'), normaliseEmail('janedoe@gmail.com'));
  assert.equal(normaliseEmail('Ada+one@Example.com'), 'ada@example.com');
  assert.equal(
    normaliseAddress({ address1: '10 High Street', postcode: 'sw1a 1aa' }),
    normaliseAddress({ address1: '10  High-Street', postcode: 'SW1A1AA' }),
  );
  assert.equal(sameCustomer(
    { email: 'a.b+x@gmail.com', address1: '1 Lane', postcode: 'AB1 2CD' },
    { email: 'ab@gmail.com', address1: '9 Other', postcode: 'ZZ1 1ZZ' },
  ), true);
});

test('database codes are unique and are not a sequence', async () => {
  const db = await database();
  const result = await db.query(`
    select public.christmas_random_suffix() as suffix
    from generate_series(1, 40)
  `);
  const suffixes = result.rows.map((row) => row.suffix);
  assert.equal(new Set(suffixes).size, suffixes.length);
  for (const suffix of suffixes) {
    assert.match(`XMAS-${suffix}`, CHRISTMAS_CODE);
  }
  const values = suffixes.map((suffix) => [...suffix].reduce(
    (total, character) => total * 32 + CHRISTMAS_ALPHABET.indexOf(character),
    0,
  ));
  const ordered = [...values].sort((left, right) => left - right);
  const consecutive = ordered.filter((value, index) => index > 0 && value === ordered[index - 1] + 1);
  assert.equal(consecutive.length, 0);
});

test('a paid buyer gets one code, a friend gets £15 off that order, and the referrer is thanked only after payment', async () => {
  const db = await database();
  const referrer = await place(db, 'owner@example.com');
  assert.equal(referrer.christmas_discount || 0, 0);
  const tooSoon = await db.query(
    `select public.finalise_christmas_referral($1::uuid, '', '', $2::timestamptz) as result`,
    [referrer.order_id, WHEN],
  );
  assert.equal(tooSoon.rows[0].result.status, 'not_paid');
  assert.equal(tooSoon.rows[0].result.code, '');

  const issued = await pay(db, referrer.order_id);
  assert.match(issued.code, CHRISTMAS_CODE);
  const again = await pay(db, referrer.order_id);
  assert.equal(again.code, issued.code);

  const friend = await place(db, 'friend@example.com', issued.code);
  assert.equal(friend.christmas_status, 'applied');
  assert.equal(Number(friend.christmas_discount), 15);
  assert.equal(Number(friend.total_amount), 65);
  const held = await orderTotal(db, friend.order_id);
  assert.equal(held.total, 65);
  assert.equal(held.status, 'Pending');

  const parallel = await place(db, 'other@example.com', issued.code);
  assert.equal(parallel.christmas_status, 'used');
  assert.equal(Number(parallel.total_amount), 80);

  const rewardsBeforePay = await db.query(`select count(*)::int as count from public.christmas_referral_rewards`);
  assert.equal(rewardsBeforePay.rows[0].count, 0);

  const friendPaid = await pay(db, friend.order_id);
  assert.match(friendPaid.code, CHRISTMAS_CODE);
  assert.notEqual(friendPaid.code, issued.code);
  const rewards = await db.query(
    `select status, owner_email_key from public.christmas_referral_rewards`,
  );
  assert.equal(rewards.rows.length, 1);
  assert.equal(rewards.rows[0].status, 'available');
  assert.equal(rewards.rows[0].owner_email_key, 'owner@example.com');

  const burned = await place(db, 'third@example.com', issued.code);
  assert.notEqual(burned.christmas_status, 'applied');
  assert.equal(Number(burned.total_amount), 80);
});

test('a failed or abandoned checkout does not burn the code, and cancelling frees it', async () => {
  const db = await database();
  const referrer = await place(db, 'owner@example.com');
  const issued = await pay(db, referrer.order_id);
  const friend = await place(db, 'friend@example.com', issued.code);
  const kept = await db.query(
    `select public.release_christmas_hold($1, 'pi_failed', 'checkout.session.async_payment_failed') as result`,
    [friend.reference],
  );
  assert.equal(kept.rows[0].result.status, 'kept');
  const stillHeld = await place(db, 'second@example.com', issued.code);
  assert.equal(stillHeld.christmas_status, 'used');

  const expired = await db.query(
    `select public.release_christmas_hold($1, '', 'checkout.session.expired') as result`,
    [friend.reference],
  );
  assert.equal(expired.rows[0].result.status, 'kept');

  await db.query(`update public."Orders" set status = 'Cancelled' where id = $1`, [friend.order_id]);
  const restored = await orderTotal(db, friend.order_id);
  assert.equal(restored.total, 80);
  const reused = await place(db, 'second@example.com', issued.code);
  assert.equal(reused.christmas_status, 'applied');
  assert.equal(Number(reused.total_amount), 65);
});

test('refunds and disputes void an unused thank-you, flag a spent one, and leave the code used', async () => {
  const db = await database();
  const referrer = await place(db, 'owner@example.com');
  const issued = await pay(db, referrer.order_id);
  const friend = await place(db, 'friend@example.com', issued.code);
  await pay(db, friend.order_id);

  const partial = await db.query(
    `select public.revoke_christmas_reward($1, 'pi_test', 'refund_partial', 500, 6500) as result`,
    [friend.reference],
  );
  assert.equal(partial.rows[0].result.status, 'void');
  assert.equal(partial.rows[0].result.code_stays_used, true);
  const after = await place(db, 'later@example.com', issued.code);
  assert.notEqual(after.christmas_status, 'applied');

  const referrerTwo = await place(db, 'owner-two@example.com');
  const codeTwo = (await pay(db, referrerTwo.order_id)).code;
  const buyer = await place(db, 'buyer-two@example.com', codeTwo);
  await pay(db, buyer.order_id);
  const spentOrder = await place(db, 'owner-two@example.com');
  assert.equal(spentOrder.christmas_status, 'reward_applied');
  assert.equal(Number(spentOrder.total_amount), 65);
  const spentTotal = Number((await orderTotal(db, spentOrder.order_id)).total);
  await pay(db, spentOrder.order_id);
  const flagged = await db.query(
    `select public.revoke_christmas_reward($1, 'pi_test', 'dispute', 6500, 6500) as result`,
    [buyer.reference],
  );
  assert.equal(flagged.rows[0].result.status, 'spent_needs_review');
  const unchanged = await orderTotal(db, spentOrder.order_id);
  assert.equal(unchanged.total, spentTotal);
  const review = await db.query(
    `select status, void_reason from public.christmas_referral_rewards where status = 'spent_needs_review'`,
  );
  assert.equal(review.rows[0].void_reason, 'dispute');
});

test('self-referral, repeat customers, catalogue savings and the offer window are refused', async () => {
  const db = await database();
  const referrer = await place(db, 'Jane.Doe+me@gmail.com', null, {
    address1: '10 High Street',
    postcode: 'SW1A 1AA',
  });
  const issued = await pay(db, referrer.order_id);

  const dotted = await place(db, 'janedoe@googlemail.com', issued.code, {
    address1: '99 Other Road',
    postcode: 'EH1 1AA',
  });
  assert.equal(dotted.christmas_status, 'self');
  assert.equal(Number(dotted.total_amount), 80);

  // Same delivery address alone is allowed since 18 Dec 2026 (different email).
  const sameHouse = await place(db, 'someone@example.com', issued.code, {
    address1: '10 High-Street',
    postcode: 'sw1a1aa',
  });
  assert.equal(sameHouse.christmas_status, 'applied');
  assert.equal(Number(sameHouse.total_amount), 65);
  // Free the code again so the checks below can use it.
  await db.query(`update public."Orders" set status = 'Cancelled' where id = $1`, [sameHouse.order_id]);

  const first = await place(db, 'repeat@example.com');
  await pay(db, first.order_id);
  const repeat = await place(db, 'repeat+alias@example.com', issued.code, {
    address1: '4 New Road',
    postcode: 'M1 1AE',
  });
  assert.equal(repeat.christmas_status, 'not_new');

  const better = await place(db, 'saver@example.com', issued.code, { test_promo: 20, test_total: 80 });
  assert.equal(better.christmas_status, 'catalogue_better');
  assert.equal(Number(better.total_amount), 80);

  await db.query(`select set_config('christmas.now', '2027-01-07 00:00:01+00', false)`);
  const closed = await place(db, 'late@example.com', issued.code, {
    address1: '8 Late Lane',
    postcode: 'B1 1AA',
  });
  assert.equal(closed.christmas_status, 'closed');
  assert.equal(Number(closed.total_amount), 80);
});

test('Stripe events confirm only a captured payment and revoke on refund or dispute', async () => {
  assert.equal(classifyStripeEvent({
    type: 'checkout.session.completed',
    data: { object: { payment_status: 'paid', client_reference_id: 'LWAB12CD34', payment_intent: 'pi_1' } },
  }).action, 'confirm');
  assert.equal(classifyStripeEvent({
    type: 'checkout.session.completed',
    data: { object: { payment_status: 'unpaid', client_reference_id: 'LWAB12CD34' } },
  }).action, 'wait');
  assert.equal(classifyStripeEvent({
    type: 'checkout.session.async_payment_succeeded',
    data: { object: { payment_status: 'paid' } },
  }).action, 'confirm');
  assert.equal(classifyStripeEvent({
    type: 'checkout.session.async_payment_failed',
    data: { object: { client_reference_id: 'LWAB12CD34' } },
  }).action, 'release');
  assert.equal(classifyStripeEvent({
    type: 'checkout.session.expired',
    data: { object: { client_reference_id: 'LWAB12CD34' } },
  }).action, 'release');
  const partial = classifyStripeEvent({
    type: 'charge.refunded',
    data: { object: { amount: 6500, amount_refunded: 500, payment_intent: 'pi_1' } },
  });
  assert.equal(partial.action, 'revoke');
  assert.equal(partial.reason, 'refund_partial');
  const full = classifyStripeEvent({
    type: 'charge.refunded',
    data: { object: { amount: 6500, amount_refunded: 6500, payment_intent: 'pi_1' } },
  });
  assert.equal(full.reason, 'refund_full');
  assert.equal(classifyStripeEvent({
    type: 'charge.refunded',
    data: { object: { amount: 6500, amount_refunded: 0 } },
  }).action, 'ignore');
  assert.equal(classifyStripeEvent({
    type: 'charge.dispute.created',
    data: { object: { amount: 6500, payment_intent: 'pi_1' } },
  }).reason, 'dispute');
  assert.equal(classifyStripeEvent({
    type: 'payment_intent.payment_failed',
    data: { object: {} },
  }).action, 'ignore');

  const events = [];
  const refund = signed({
    id: 'evt_refund',
    type: 'charge.refunded',
    data: { object: { amount: 6500, amount_refunded: 6500, payment_intent: 'pi_1' } },
  });
  const handled = await handlePaymentLinkWebhook({
    payload: refund.payload,
    signature: refund.header,
    secret: SECRET,
    applyEvent: async () => { throw new Error('refunds must not mark an order paid'); },
    onChristmasEvent: async (christmas) => { events.push(christmas); },
  });
  assert.equal(handled.status, 200);
  assert.equal(events[0].action, 'revoke');
  assert.equal(events[0].reason, 'refund_full');

  const failed = signed({
    id: 'evt_fail',
    type: 'checkout.session.async_payment_failed',
    data: { object: { client_reference_id: 'LWAB12CD34' } },
  });
  await handlePaymentLinkWebhook({
    payload: failed.payload,
    signature: failed.header,
    secret: SECRET,
    applyEvent: async () => { throw new Error('a failed payment must not be applied as paid'); },
    onChristmasEvent: async (christmas) => { events.push(christmas.action); },
  });
  assert.equal(events[1], 'release');

  const unpaid = signed({
    id: 'evt_unpaid',
    type: 'checkout.session.completed',
    data: { object: { id: 'cs_1', payment_status: 'unpaid', amount_total: 2000, currency: 'gbp', client_reference_id: 'LWAB12CD34' } },
  });
  let paidCalls = 0;
  await handlePaymentLinkWebhook({
    payload: unpaid.payload,
    signature: unpaid.header,
    secret: SECRET,
    applyEvent: async () => ({ outcome: 'unpaid', marked_paid: false }),
    onPaidOrder: async () => { paidCalls += 1; },
    onChristmasEvent: async () => { paidCalls += 10; },
  });
  assert.equal(paidCalls, 0);

  await assert.rejects(
    verifyStripeSignature(refund.payload, refund.header, 'whsec_wrong'),
    /Invalid Stripe signature/,
  );

  const inactive = await handlePaymentLinkWebhook({
    payload: refund.payload,
    signature: refund.header,
    secret: SECRET,
    applyEvent: async () => { throw new Error('must not mark paid'); },
    onChristmasEvent: async () => {
      const error = new Error('christmas_not_installed');
      throw error;
    },
  });
  assert.equal(inactive.status, 200);
  assert.equal(inactive.body.christmas, 'inactive');
});

test('the offer page does not mint codes and the lookup is rate limited', async () => {
  const page = readFileSync(new URL('../public/christmas.html', import.meta.url), 'utf8');
  const redirects = readFileSync(new URL('../public/_redirects', import.meta.url), 'utf8');
  assert.match(page, /Give a friend £15 for Christmas, get £15 back/);
  assert.match(page, /works once/i);
  assert.doesNotMatch(redirects, /\/christmas\s+\/christmas\.html/);
  assert.match(redirects, /\/refer\s+\/christmas\s+301/);
  assert.match(page, /6 January 2027/);
  assert.match(page, /functions\/v1\/christmas-code-lookup/);
  assert.doesNotMatch(page, /\/api\/christmas-code/);
  assert.doesNotMatch(page, /getRandomValues|christmas_random_suffix|generateChristmasCode/);
  const script = readFileSync(new URL('../public/christmas-offer.js', import.meta.url), 'utf8');
  assert.doesNotMatch(script, /getRandomValues|insert into/i);

  const calls = [];
  const response = await onRequestPost({
    request: new Request('https://www.lumi24.org/api/christmas-code', {
      method: 'POST',
      headers: {
        origin: 'https://www.lumi24.org',
        'content-type': 'application/json',
        'cf-connecting-ip': '203.0.113.8',
      },
      body: JSON.stringify({
        email: 'buyer@example.com',
        reference: 'LWAB12CD34',
        company: '',
      }),
    }),
    env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-role' },
    fetchImpl: async (url, options) => {
      calls.push({ url, body: JSON.parse(options.body) });
      return {
        ok: true,
        json: async () => ({ found: true, code: 'XMAS-7KQ4M9TZ', share_url: 'https://www.lumi24.org/christmas?ref=XMAS-7KQ4M9TZ' }),
      };
    },
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.code, 'XMAS-7KQ4M9TZ');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.p_bucket, '203.0.113.8');
  assert.equal(Object.hasOwn(body, 'email'), false);

  const honeypot = await onRequestPost({
    request: new Request('https://www.lumi24.org/api/christmas-code', {
      method: 'POST',
      headers: { origin: 'https://www.lumi24.org', 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'buyer@example.com', reference: 'LWAB12CD34', company: 'bot' }),
    }),
    env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-role' },
    fetchImpl: async () => { throw new Error('a bot must not reach the database'); },
  });
  assert.equal((await honeypot.json()).found, false);
});
