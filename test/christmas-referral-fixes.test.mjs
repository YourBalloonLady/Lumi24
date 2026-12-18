import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const WHEN = '2026-12-18 12:00:00+00';
const mig = (f) => readFileSync(new URL('../supabase/migrations/' + f, import.meta.url), 'utf8');
const FIX = '20261218173000_christmas_self_code_reward.sql';

async function database({ fix = true } = {}) {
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
  if (fix) {
    await db.exec(mig(FIX));
    await db.exec(mig(FIX)); // safe to run again
  }
  await db.query(`select set_config('christmas.now', $1, false)`, [WHEN]);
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

async function pay(db, orderId, fingerprint = '') {
  await db.query(`update public."Orders" set status = 'Paid' where id = $1`, [orderId]);
  const r = await db.query(
    `select public.finalise_christmas_referral($1::uuid, $2, $3, $4::timestamptz) as result`,
    [orderId, `pi-${orderId}`, fingerprint || `fp-${orderId}`, WHEN],
  );
  return r.rows[0].result;
}

async function rewardsFor(db, emailKey) {
  const r = await db.query(
    `select status, amount::float8 as amount from public.christmas_referral_rewards where owner_email_key = $1 order by created_at`,
    [emailKey],
  );
  return r.rows;
}

const HOUSE = { address1: '71 Uffington Drive', postcode: 'RG12 9JG' };

test('housemate with a different email at the code owner\'s address gets £15 off and the owner gets the £15 thank-you', async () => {
  const db = await database();
  // Sophie: regular customer, several paid orders at the address, gets a code.
  await pay(db, (await place(db, 'sophie@example.com', null, HOUSE)).order_id);
  const sophie = await pay(db, (await place(db, 'sophie@example.com', null, HOUSE)).order_id);
  assert.match(sophie.code, /^XMAS-/);

  // Before the fix this was refused.
  const before = await database({ fix: false });
  await pay(before, (await place(before, 'sophie@example.com', null, HOUSE)).order_id);
  const sophieBefore = await pay(before, (await place(before, 'sophie@example.com', null, HOUSE)).order_id);
  const callumBefore = await place(before, 'callum@example.com', sophieBefore.code, { address1: '71 uffington drive', postcode: 'RG129JG' });
  assert.ok(['self', 'not_new'].includes(callumBefore.christmas_status));
  assert.equal(Number(callumBefore.total_amount), 80);

  // Callum: new email, same address (written differently).
  const callum = await place(db, 'callum@example.com', sophie.code, { address1: '71 uffington drive', postcode: 'RG129JG' });
  assert.equal(callum.christmas_status, 'applied');
  assert.equal(Number(callum.christmas_discount), 15);
  assert.equal(Number(callum.total_amount), 65);

  const paid = await pay(db, callum.order_id);
  assert.equal(paid.reward, 'available');
  const rewards = await rewardsFor(db, 'sophie@example.com');
  assert.equal(rewards.length, 1);
  assert.equal(rewards[0].status, 'available');
  assert.equal(rewards[0].amount, 15);

  // Sophie spends her thank-you on her next order with the box blank.
  const sophieNext = await place(db, 'sophie@example.com', null, HOUSE);
  assert.equal(sophieNext.christmas_status, 'reward_applied');
  assert.equal(Number(sophieNext.total_amount), 65);
});

test('a different email at an address with earlier paid orders can use someone else\'s code', async () => {
  const db = await database();
  const owner = await pay(db, (await place(db, 'owner@example.com')).order_id);
  await pay(db, (await place(db, 'resident@example.com', null, HOUSE)).order_id);
  const housemate = await place(db, 'housemate@example.com', owner.code, HOUSE);
  assert.equal(housemate.christmas_status, 'applied');
  const paid = await pay(db, housemate.order_id);
  assert.equal(paid.reward, 'available');
  assert.equal((await rewardsFor(db, 'owner@example.com')).length, 1);
});

test('same email or same account is still self, and falls through to an earned thank-you', async () => {
  const db = await database();
  const owner = await pay(db, (await place(db, 'Owner.One@example.com')).order_id);
  const friend = await place(db, 'friend@example.com', owner.code);
  assert.equal(friend.christmas_status, 'applied');
  await pay(db, friend.order_id);

  const ownWithReward = await place(db, 'Owner.One@example.com', owner.code);
  assert.equal(ownWithReward.christmas_status, 'reward_applied');
  assert.equal(Number(ownWithReward.total_amount), 65);

  const alias = await pay(db, (await place(db, 'alias@example.com')).order_id);
  const ownNoReward = await place(db, 'alias+shop@example.com', alias.code);
  assert.equal(ownNoReward.christmas_status, 'self');
  assert.equal(Number(ownNoReward.total_amount), 80);

  const dotted = await place(db, 'OWNER.ONE@example.com', owner.code, { address1: 'Elsewhere', postcode: 'ZZ1 1ZZ' });
  assert.notEqual(dotted.christmas_status, 'applied');

  // Same signed-in account, different email.
  const uid = '11111111-1111-4111-8111-111111111111';
  const acct = await pay(db, (await place(db, 'acct@example.com', null, { user_id: uid })).order_id);
  const sameAccount = await place(db, 'other-email@example.com', acct.code, { user_id: uid });
  assert.equal(sameAccount.christmas_status, 'self');
});

test('an email that has already paid for an order is still not_new', async () => {
  const db = await database();
  const owner = await pay(db, (await place(db, 'owner@example.com')).order_id);
  await pay(db, (await place(db, 'repeat@example.com')).order_id);
  const repeat = await place(db, 'repeat+again@example.com', owner.code);
  assert.equal(repeat.christmas_status, 'not_new');
  assert.equal(Number(repeat.total_amount), 80);
});

test('same payment card as the code owner still withholds the thank-you', async () => {
  const db = await database();
  const ownerOrder = await place(db, 'owner@example.com');
  await db.query(`update public."Orders" set status = 'Paid' where id = $1`, [ownerOrder.order_id]);
  const owner = (await db.query(
    `select public.finalise_christmas_referral($1::uuid, 'pi-owner', 'fp-shared', $2::timestamptz) as result`,
    [ownerOrder.order_id, WHEN],
  )).rows[0].result;
  const friend = await place(db, 'friend@example.com', owner.code);
  assert.equal(friend.christmas_status, 'applied');
  const paid = await pay(db, friend.order_id, 'fp-shared');
  assert.equal(paid.reward, 'withheld_self');
  assert.equal((await rewardsFor(db, 'owner@example.com')).length, 0);
});

test('spaces in a code and gift vouchers still behave', async () => {
  const db = await database();
  const owner = await pay(db, (await place(db, 'owner@example.com')).order_id);
  const spaced = await place(db, 'friend@example.com', ` ${owner.code.slice(0, 6)} ${owner.code.slice(6)} `);
  assert.equal(spaced.christmas_status, 'applied');
  const gift = await place(db, 'gift@example.com', 'GIFT-VGX3JC');
  assert.equal(gift.gift_status, 'applied');
  assert.equal(Number(gift.total_amount), 72);
});
