-- XMAS10 promo code for the Lumi24 shop: 10% off, anyone can use it, once per
-- delivery address, valid until 23:59:59 UK time on 31 January 2027.
-- Tim runs this once in the Supabase SQL editor on project qketnqhfjfxbqiuqevnh.
-- Run the whole file together. It is safe to run again.
--
-- How it works:
--   The customer types XMAS10 (or xmas10, XMAS 10, XMAS-10) in the checkout
--   code box. The code is sent as p_referral_code to place_order, the same way
--   a GIFT- voucher is.
--   10% is taken off the order total (products after any basket discount, plus
--   delivery), exactly as a GIFT- voucher does.
--   XMAS10 does not stack with a Christmas £15 saving (a friend's XMAS- code or
--   an earned £15 thank-you) or with a GIFT- voucher: if one of those is already
--   on the order, XMAS10 is not used.
--   Placing the order only records a hold. The address's use of XMAS10 is
--   locked in only when the order is PAID (Stripe webhook, admin Mark Paid, or
--   any change of the order status to Paid). An unpaid or abandoned order never
--   blocks that address. If the unpaid order is cancelled (including the
--   24-hour auto-cancel), the hold is released and the unpaid total is put back.
--   If two unpaid orders from the same address both use XMAS10 and both get
--   paid, the second keeps its discount and is flagged: order meta
--   promo_flag = 'paid_twice', promo_status = 'duplicate', plus a
--   'duplicate_paid' row in promo_code_audit.
--   "Same delivery address" uses the Christmas address rule: address line 1 and
--   postcode, capitals only, letters and numbers only (so spacing, commas and
--   capitals do not matter).
--   GIFT- vouchers and XMAS- Christmas codes are not changed.
--
-- XMAS10 is hidden from the existing place_order chain (it is passed on as no
-- code), so the Christmas and gift steps never see it. The XMAS10 step at the
-- end still reads the real code.

create table if not exists public.promo_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  code_key text not null unique,
  percent numeric(5, 2) not null default 10,
  once_per_address boolean not null default true,
  created_at timestamp with time zone not null default pg_catalog.clock_timestamp(),
  expires_at timestamp with time zone not null,
  voided_at timestamp with time zone,
  constraint promo_code_percent check (percent > 0 and percent <= 100)
);

create table if not exists public.promo_code_redemptions (
  id uuid primary key default gen_random_uuid(),
  promo_id uuid not null references public.promo_codes (id),
  order_id uuid not null,
  address_key text not null default '',
  buyer_email_key text not null default '',
  status text not null,
  discount_amount numeric(12, 2) not null default 0,
  total_before numeric(12, 2),
  created_at timestamp with time zone not null default pg_catalog.clock_timestamp(),
  confirmed_at timestamp with time zone,
  released_at timestamp with time zone,
  constraint promo_code_redemption_status check (status in ('held', 'confirmed', 'released', 'duplicate'))
);

-- Only one paid (confirmed) use per address; any number of unpaid holds.
create unique index if not exists promo_code_one_confirmed_address
  on public.promo_code_redemptions (promo_id, address_key)
  where status = 'confirmed';

create unique index if not exists promo_code_one_live_order
  on public.promo_code_redemptions (order_id)
  where status in ('held', 'confirmed');

create index if not exists promo_code_redemptions_order
  on public.promo_code_redemptions (order_id);

create table if not exists public.promo_code_audit (
  id bigint generated always as identity primary key,
  action text not null,
  code text not null default '',
  order_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamp with time zone not null default pg_catalog.clock_timestamp()
);

alter table public.promo_codes enable row level security;
alter table public.promo_code_redemptions enable row level security;
alter table public.promo_code_audit enable row level security;
revoke all on table public.promo_codes from public, anon, authenticated;
revoke all on table public.promo_code_redemptions from public, anon, authenticated;
revoke all on table public.promo_code_audit from public, anon, authenticated;

-- The XMAS10 code. Running this again does not duplicate it or change its use.
insert into public.promo_codes (code, code_key, percent, once_per_address, expires_at)
values ('XMAS10', 'XMAS10', 10, true, '2027-01-31 23:59:59+00')
on conflict (code_key) do nothing;

-- Tidies a typed code: XMAS10, xmas10, "XMAS 10", "XMAS-10" all become XMAS10.
create or replace function public.promo_code_key(p_code text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select pg_catalog.upper(pg_catalog.regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
$function$;

-- Same address rule as the Christmas codes: address line 1 + postcode.
create or replace function public.promo_address_key(p_address1 text, p_postcode text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case
    when postcode = '' or line = '' then ''
    else postcode || '|' || line
  end
  from (
    select
      pg_catalog.upper(pg_catalog.regexp_replace(coalesce(p_postcode, ''), '[^A-Za-z0-9]', '', 'g')) as postcode,
      pg_catalog.upper(pg_catalog.regexp_replace(coalesce(p_address1, ''), '[^A-Za-z0-9]', '', 'g')) as line
  ) parts;
$function$;

create or replace function public.promo_code_message(p_reason text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case p_reason
    when 'applied' then
      'Your 10% XMAS10 discount is on this order. It is only used up for this address once the payment clears.'
    when 'used' then
      'XMAS10 has already been used at this delivery address. The order is at the normal price.'
    when 'expired' then
      'The XMAS10 code has expired. The order is at the normal price.'
    when 'christmas' then
      'A Christmas saving is already on this order, so XMAS10 has not been used.'
    when 'gift' then
      'A gift voucher is already on this order, so XMAS10 has not been used.'
    when 'address' then
      'Please enter your delivery address and postcode so XMAS10 can be checked. The order is at the normal price.'
    else
      'XMAS10 cannot be used on this order. The order is at the normal price.'
  end;
$function$;

create or replace function public.apply_promo_code_to_order(
  p_result jsonb,
  p_customer jsonb,
  p_code text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamp with time zone := pg_catalog.clock_timestamp();
  v_key text := public.promo_code_key(p_code);
  v_order_id uuid;
  v_order public."Orders"%rowtype;
  v_promo public.promo_codes%rowtype;
  v_address text;
  v_christmas numeric := 0;
  v_gift numeric := 0;
  v_total numeric(12, 2);
  v_taken numeric(12, 2);
  v_new numeric(12, 2);
  v_reason text := '';
begin
  if v_key <> 'XMAS10' then
    return p_result;
  end if;

  begin
    v_order_id := (p_result->>'order_id')::uuid;
  exception when others then
    return p_result;
  end;
  if v_order_id is null then
    return p_result;
  end if;

  select * into v_order from public."Orders" where id = v_order_id for update;
  if v_order.id is null then
    return p_result;
  end if;

  -- Already applied to this order (for example a repeated call): do nothing.
  if exists (
    select 1 from public.promo_code_redemptions r
    where r.order_id = v_order.id and r.status in ('held', 'confirmed', 'duplicate')
  ) then
    return p_result;
  end if;

  select * into v_promo from public.promo_codes where code_key = 'XMAS10' for update;

  v_address := public.promo_address_key(p_customer->>'address1', p_customer->>'postcode');
  if v_address = '' then
    v_address := public.promo_address_key(
      v_order.details #>> '{customer,address1}',
      v_order.details #>> '{customer,postcode}'
    );
  end if;

  begin
    v_christmas := coalesce((v_order.details #>> '{meta,christmas_discount}')::numeric, 0);
  exception when others then
    v_christmas := 0;
  end;
  begin
    v_gift := coalesce((v_order.details #>> '{meta,gift_discount}')::numeric, 0);
  exception when others then
    v_gift := 0;
  end;

  if v_promo.id is null or v_promo.voided_at is not null then
    v_reason := 'invalid';
  elsif v_promo.expires_at < v_now then
    v_reason := 'expired';
  elsif v_christmas > 0 then
    v_reason := 'christmas';
  elsif v_gift > 0 then
    v_reason := 'gift';
  elsif v_address = '' then
    v_reason := 'address';
  elsif v_promo.once_per_address and exists (
    select 1 from public.promo_code_redemptions used
    where used.promo_id = v_promo.id
      and used.address_key = v_address
      and used.status in ('confirmed', 'duplicate')
  ) then
    v_reason := 'used';
  else
    v_total := pg_catalog.round(coalesce(v_order.total_amount, 0), 2);
    v_taken := pg_catalog.round(v_total * v_promo.percent / 100, 2);
    v_new := v_total - v_taken;
    if v_taken <= 0 then
      v_reason := 'invalid';
    else
      insert into public.promo_code_redemptions (
        promo_id, order_id, address_key, buyer_email_key, status, discount_amount, total_before
      ) values (
        v_promo.id, v_order.id, v_address,
        pg_catalog.lower(pg_catalog.btrim(coalesce(p_customer->>'email', v_order.details #>> '{customer,email}', ''))),
        'held', v_taken, v_total
      );
      update public."Orders"
      set total_amount = v_new,
          details = pg_catalog.jsonb_set(
            coalesce(details, '{}'::jsonb),
            '{meta}',
            coalesce(details->'meta', '{}'::jsonb) || pg_catalog.jsonb_build_object(
              'promo_status', 'held',
              'promo_code', v_promo.code,
              'promo_discount', v_taken,
              'promo_total_before', v_total
            ),
            true
          )
      where id = v_order.id;
      insert into public.promo_code_audit (action, code, order_id, detail)
      values ('held', v_promo.code, v_order.id,
              pg_catalog.jsonb_build_object('discount', v_taken, 'total_before', v_total, 'address_key', v_address));
      return p_result || pg_catalog.jsonb_build_object(
        'total_amount', v_new,
        'promo_status', 'applied',
        'promo_code', v_promo.code,
        'promo_discount', v_taken,
        'promo_message', public.promo_code_message('applied')
      );
    end if;
  end if;

  insert into public.promo_code_audit (action, code, order_id, detail)
  values ('rejected', v_key, v_order.id, pg_catalog.jsonb_build_object('reason', v_reason, 'address_key', v_address));
  return p_result || pg_catalog.jsonb_build_object(
    'promo_status', v_reason,
    'promo_discount', 0,
    'promo_message', public.promo_code_message(v_reason)
  );
end;
$function$;

-- Locks in (or releases) the address's use of XMAS10 when the order status changes.
create or replace function public.promo_code_on_order_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_new text := pg_catalog.lower(coalesce(new.status, ''));
  v_old text := pg_catalog.lower(coalesce(old.status, ''));
  v_paid_like constant text[] := array['paid', 'packed', 'shipped', 'dispatched', 'delivered', 'completed'];
  v_redemption public.promo_code_redemptions%rowtype;
  v_winner uuid;
  v_before numeric(12, 2);
begin
  if v_new = v_old then
    return new;
  end if;

  if v_new = any (v_paid_like) then
    select * into v_redemption
    from public.promo_code_redemptions
    where order_id = new.id and status in ('held', 'released', 'duplicate')
    order by case status when 'held' then 0 else 1 end, created_at desc
    limit 1
    for update;
    if v_redemption.id is null then
      return new;
    end if;

    -- Serialise payments from the same address.
    perform 1 from public.promo_codes where id = v_redemption.promo_id for update;

    select order_id into v_winner
    from public.promo_code_redemptions
    where promo_id = v_redemption.promo_id
      and address_key = v_redemption.address_key
      and status = 'confirmed'
      and order_id <> new.id
    limit 1;

    if v_winner is null then
      update public.promo_code_redemptions
      set status = 'confirmed', confirmed_at = pg_catalog.clock_timestamp(), released_at = null
      where id = v_redemption.id;
      update public."Orders"
      set details = pg_catalog.jsonb_set(coalesce(details, '{}'::jsonb), '{meta}',
            coalesce(details->'meta', '{}'::jsonb) || pg_catalog.jsonb_build_object('promo_status', 'confirmed'), true)
      where id = new.id;
      insert into public.promo_code_audit (action, code, order_id, detail)
      values ('confirmed', coalesce(new.details #>> '{meta,promo_code}', 'XMAS10'), new.id,
              pg_catalog.jsonb_build_object('address_key', v_redemption.address_key));
    else
      -- Another order from this address already paid with XMAS10. Keep this order's discount, flag it.
      update public.promo_code_redemptions
      set status = 'duplicate', confirmed_at = pg_catalog.clock_timestamp()
      where id = v_redemption.id;
      update public."Orders"
      set details = pg_catalog.jsonb_set(coalesce(details, '{}'::jsonb), '{meta}',
            coalesce(details->'meta', '{}'::jsonb) || pg_catalog.jsonb_build_object(
              'promo_status', 'duplicate', 'promo_flag', 'paid_twice'), true)
      where id = new.id;
      insert into public.promo_code_audit (action, code, order_id, detail)
      values ('duplicate_paid', coalesce(new.details #>> '{meta,promo_code}', 'XMAS10'), new.id,
              pg_catalog.jsonb_build_object('first_paid_order_id', v_winner, 'address_key', v_redemption.address_key));
    end if;
    return new;
  end if;

  if v_new in ('cancelled', 'canceled') and not (v_old = any (v_paid_like)) then
    update public.promo_code_redemptions
    set status = 'released', released_at = pg_catalog.clock_timestamp()
    where order_id = new.id and status = 'held';
    if found then
      begin
        v_before := (new.details #>> '{meta,promo_total_before}')::numeric;
      exception when others then
        v_before := null;
      end;
      update public."Orders"
      set total_amount = coalesce(v_before, total_amount),
          details = pg_catalog.jsonb_set(
            coalesce(details, '{}'::jsonb), '{meta}',
            (coalesce(details->'meta', '{}'::jsonb) || pg_catalog.jsonb_build_object('promo_status', 'released'))
              - 'promo_discount' - 'promo_total_before',
            true
          )
      where id = new.id;
      insert into public.promo_code_audit (action, code, order_id, detail)
      values ('released', coalesce(new.details #>> '{meta,promo_code}', 'XMAS10'), new.id, pg_catalog.jsonb_build_object('from', v_old));
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists promo_code_order_status on public."Orders";
create trigger promo_code_order_status
after update of status on public."Orders"
for each row
execute function public.promo_code_on_order_status();

-- Wrap place_order: the existing chain (Christmas, then gift vouchers) first,
-- unchanged, then XMAS10.
do $promo_wrap$
begin
  if to_regprocedure('public.place_order_before_promo(jsonb,jsonb,text,text,text)') is null then
    if to_regprocedure('public.place_order(jsonb,jsonb,text,text,text)') is null then
      raise exception 'place_order was not found. Nothing was changed.';
    end if;
    alter function public.place_order(jsonb, jsonb, text, text, text)
      rename to place_order_before_promo;
  end if;
end;
$promo_wrap$;

create or replace function public.place_order(
  p_customer jsonb,
  p_items jsonb,
  p_delivery_method text default 'tracked24'::text,
  p_referral_code text default null::text,
  p_telegram_token text default null::text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_result jsonb;
  v_inner_code text := p_referral_code;
begin
  if to_regprocedure('public.place_order_before_promo(jsonb,jsonb,text,text,text)') is null then
    raise exception using errcode = 'P0001', message = 'Checkout is not available.';
  end if;

  if public.promo_code_key(p_referral_code) = 'XMAS10' then
    v_inner_code := null;
  end if;

  v_result := public.place_order_before_promo(
    p_customer, p_items, p_delivery_method, v_inner_code, p_telegram_token
  );

  begin
    return public.apply_promo_code_to_order(v_result, p_customer, p_referral_code);
  exception when others then
    return v_result;
  end;
end;
$function$;

revoke all on function public.place_order_before_promo(jsonb, jsonb, text, text, text)
  from public, anon, authenticated;
grant execute on function public.place_order(jsonb, jsonb, text, text, text)
  to anon, authenticated, service_role;

-- Apply button check. Read-only: never reserves, holds or uses a code.
-- Drops the older versions first so there is only one check_voucher_code and
-- calls with the old arguments keep working.
-- GIFT- vouchers and XMAS- Christmas codes are checked exactly as before.
drop function if exists public.check_voucher_code(text, numeric);
drop function if exists public.check_voucher_code(text, numeric, text, numeric);

create or replace function public.check_voucher_code(
  p_code text,
  p_total numeric default null,
  p_email text default null,
  p_promo_discount numeric default 0,
  p_address1 text default null,
  p_postcode text default null
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_code text := pg_catalog.upper(pg_catalog.regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
  v_voucher public.gift_voucher_codes%rowtype;
  v_total numeric(12, 2);
  v_taken numeric(12, 2);
  v_now timestamp with time zone := pg_catalog.clock_timestamp();
  v_promo numeric(12, 2) := pg_catalog.round(greatest(coalesce(p_promo_discount, 0), 0), 2);
  v_email text;
  v_uid uuid;
  v_saved public.christmas_referral_codes%rowtype;
  v_reward public.christmas_referral_rewards%rowtype;
  v_self boolean := false;
  v_week integer;
  v_all integer;
  v_gross numeric(12, 2);
  v_new numeric(12, 2);
  v_reason text := '';
  v_xmas10 public.promo_codes%rowtype;
  v_address text;
begin
  if v_code = '' then
    return pg_catalog.jsonb_build_object('kind', 'none', 'valid', false, 'reason', 'empty',
      'message', 'Enter a code first.');
  end if;

  -- XMAS10 (also xmas10, "XMAS 10", "XMAS-10"). Checked before the XMAS- rules.
  if public.promo_code_key(p_code) = 'XMAS10' then
    v_total := pg_catalog.round(greatest(coalesce(p_total, 0), 0), 2);
    select * into v_xmas10 from public.promo_codes where code_key = 'XMAS10';
    v_address := public.promo_address_key(p_address1, p_postcode);

    if v_xmas10.id is null or v_xmas10.voided_at is not null then
      v_reason := 'invalid';
    elsif v_xmas10.expires_at < v_now then
      v_reason := 'expired';
    elsif v_xmas10.once_per_address and v_address <> '' and exists (
      select 1 from public.promo_code_redemptions used
      where used.promo_id = v_xmas10.id
        and used.address_key = v_address
        and used.status in ('confirmed', 'duplicate')
    ) then
      v_reason := 'used';
    else
      v_taken := pg_catalog.round(v_total * v_xmas10.percent / 100, 2);
      return pg_catalog.jsonb_build_object(
        'kind', 'promo', 'type', 'promo', 'valid', true, 'reason', 'valid',
        'code', v_xmas10.code,
        'percent', v_xmas10.percent,
        'discount', v_taken, 'discount_amount', v_taken,
        'total_before', v_total, 'total_after', v_total - v_taken, 'new_total', v_total - v_taken,
        'address_checked', v_address <> '',
        'expires_at', v_xmas10.expires_at,
        'message', case when v_address <> ''
          then 'Code XMAS10 applied: ' || pg_catalog.trim_scale(v_xmas10.percent)::text || '% off. It is only used up for this address once your order is paid.'
          else 'Code XMAS10 applied: ' || pg_catalog.trim_scale(v_xmas10.percent)::text || '% off. Enter your delivery address and we will confirm it when you place the order.'
        end
      );
    end if;

    return pg_catalog.jsonb_build_object(
      'kind', 'promo', 'type', 'promo', 'valid', false, 'reason', v_reason,
      'code', 'XMAS10', 'discount', 0, 'discount_amount', 0,
      'address_checked', v_address <> '',
      'message', case v_reason
        when 'used' then 'XMAS10 has already been used at this delivery address.'
        when 'expired' then 'The XMAS10 code has expired.'
        else 'This code is not valid. Please check it and try again.'
      end
    );
  end if;

  if v_code ~ '^XMAS' then
    v_total := pg_catalog.round(greatest(coalesce(p_total, 0), 0), 2);
    v_email := public.christmas_email_key(p_email);
    begin
      v_uid := auth.uid();
    exception when others then
      v_uid := null;
    end;

    if v_code !~ '^XMAS-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$' then
      v_reason := 'invalid';
    elsif v_now > '2027-01-06 23:59:59+00' then
      v_reason := 'closed';
    else
      select * into v_saved from public.christmas_referral_codes where code_key = v_code;
      if v_saved.id is null or v_saved.expires_at < v_now then
        v_reason := 'invalid';
      else
        v_self := (v_email <> '' and v_saved.owner_email_key = v_email)
          or (v_uid is not null and v_saved.owner_user_id is not null and v_saved.owner_user_id = v_uid);
        if v_self then
          v_reason := 'self';
        elsif v_email <> '' and exists (
          select 1 from public."Orders" earlier
          where pg_catalog.lower(coalesce(earlier.status, '')) in ('paid', 'packed', 'shipped')
            and public.christmas_email_key(earlier.details #>> '{customer,email}') = v_email
        ) then
          v_reason := 'not_new';
        elsif exists (
          select 1 from public.christmas_referral_redemptions live
          where live.code_id = v_saved.id and live.status in ('held', 'confirmed')
        ) then
          v_reason := 'used';
        else
          select count(*) into v_week from public.christmas_referral_rewards
          where owner_email_key = v_saved.owner_email_key and status <> 'void'
            and created_at > v_now - interval '7 days';
          select count(*) into v_all from public.christmas_referral_rewards
          where owner_email_key = v_saved.owner_email_key and status <> 'void';
          if v_week >= 3 or v_all >= 5 then
            v_reason := 'capped';
          elsif v_promo >= 15 then
            v_reason := 'catalogue_better';
          else
            v_gross := v_total + v_promo;
            v_taken := least(15::numeric, greatest(v_gross, 0));
            v_new := greatest(0, v_gross - v_taken);
            if v_taken <= 0 or v_new >= v_total then
              v_reason := 'invalid';
            else
              return pg_catalog.jsonb_build_object(
                'kind', 'christmas', 'type', 'christmas', 'valid', true, 'reason', 'valid',
                'code', v_saved.code,
                'discount', v_taken, 'discount_amount', v_taken,
                'catalogue_removed', v_promo,
                'total_before', v_total, 'total_after', v_new, 'new_total', v_new,
                'email_checked', v_email <> '',
                'message', case when v_email <> ''
                  then 'Christmas code ' || v_saved.code || ' applied: £15 off.'
                  else 'Christmas code ' || v_saved.code || ' applied: £15 off. Enter your email and we will confirm it when you place the order.'
                end
              );
            end if;
          end if;
        end if;
      end if;
    end if;

    -- Own code: still not used, but an earned £15 thank-you can be spent,
    -- exactly as apply_christmas_to_order does when the order is placed.
    if v_reason = 'self' and v_email <> '' and v_now <= '2027-01-20 23:59:59+00' then
      if v_promo >= 15 then
        v_reason := 'catalogue_better';
      else
        select * into v_reward from public.christmas_referral_rewards
        where owner_email_key = v_email and status = 'available' and expires_at >= v_now
        order by created_at limit 1;
        if v_reward.id is not null then
          v_gross := v_total + v_promo;
          v_taken := least(v_reward.amount, greatest(v_gross, 0));
          v_new := greatest(0, v_gross - v_taken);
          if v_taken > 0 and v_new < v_total then
            return pg_catalog.jsonb_build_object(
              'kind', 'christmas', 'type', 'christmas', 'valid', true, 'reason', 'reward',
              'code', v_code,
              'discount', v_taken, 'discount_amount', v_taken,
              'catalogue_removed', v_promo,
              'total_before', v_total, 'total_after', v_new, 'new_total', v_new,
              'email_checked', true,
              'message', 'Your £15 Christmas thank-you is applied to this order.'
            );
          end if;
        end if;
      end if;
    end if;

    return pg_catalog.jsonb_build_object(
      'kind', 'christmas', 'type', 'christmas', 'valid', false, 'reason', v_reason,
      'code', v_code, 'discount', 0, 'discount_amount', 0,
      'email_checked', v_email <> '',
      'message', case v_reason
        when 'self' then 'This is your own Christmas code, so it cannot be used on your order. Leave the box blank to use a £15 thank-you you have earned.'
        when 'not_new' then 'Christmas codes are for a friend''s first order, and this email has ordered before. The order stays at the normal price.'
        when 'used' then 'This Christmas code has already been used. The order stays at the normal price.'
        when 'capped' then 'This Christmas code cannot be used on this order. The order stays at the normal price.'
        when 'catalogue_better' then 'Your basket saving is already £15 or more, so the Christmas code is not needed.'
        when 'closed' then 'The Christmas offer has ended.'
        else 'This Christmas code is not valid. Please check it and try again.'
      end
    );
  end if;

  if v_code !~ '^GIFT-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$' then
    return pg_catalog.jsonb_build_object('kind', 'unknown', 'valid', false, 'reason', 'invalid',
      'message', 'This code is not valid. Please check it and try again.');
  end if;

  select * into v_voucher from public.gift_voucher_codes where code_key = v_code;

  if v_voucher.id is null or v_voucher.voided_at is not null then
    return pg_catalog.jsonb_build_object('kind', 'gift', 'valid', false, 'reason', 'unknown',
      'message', 'This code is not valid. Please check it and try again.');
  end if;

  if v_voucher.expires_at < pg_catalog.clock_timestamp() then
    return pg_catalog.jsonb_build_object('kind', 'gift', 'valid', false, 'reason', 'expired',
      'message', 'This gift voucher has expired.');
  end if;

  if exists (
    select 1 from public.gift_voucher_redemptions r
    where r.code_id = v_voucher.id and r.status = 'confirmed'
  ) then
    return pg_catalog.jsonb_build_object('kind', 'gift', 'valid', false, 'reason', 'used',
      'message', 'This gift voucher has already been used.');
  end if;

  v_total := pg_catalog.round(greatest(coalesce(p_total, 0), 0), 2);
  v_taken := pg_catalog.round(v_total * v_voucher.percent / 100, 2);

  return pg_catalog.jsonb_build_object(
    'kind', 'gift',
    'valid', true,
    'reason', 'valid',
    'code', v_voucher.code,
    'percent', v_voucher.percent,
    'discount', v_taken,
    'total_before', v_total,
    'total_after', v_total - v_taken,
    'expires_at', v_voucher.expires_at,
    'message', 'Gift voucher applied: ' || pg_catalog.trim_scale(v_voucher.percent)::text || '% off. It is only used up once your order is paid.'
  );
end;
$function$;

revoke all on function public.check_voucher_code(text, numeric, text, numeric, text, text) from public;
grant execute on function public.check_voucher_code(text, numeric, text, numeric, text, text) to anon, authenticated, service_role;
revoke all on function public.promo_code_key(text) from public, anon, authenticated;
revoke all on function public.promo_address_key(text, text) from public, anon, authenticated;
revoke all on function public.promo_code_message(text) from public, anon, authenticated;
revoke all on function public.apply_promo_code_to_order(jsonb, jsonb, text) from public, anon, authenticated;
revoke all on function public.promo_code_on_order_status() from public, anon, authenticated;

-- Check: xmas10_codes should be 1.
select
  (select count(*) from public.promo_codes where code_key = 'XMAS10') as xmas10_codes,
  (select expires_at from public.promo_codes where code_key = 'XMAS10') as xmas10_expires,
  (select count(*) from public.promo_code_redemptions where status = 'confirmed') as xmas10_addresses_used_paid;
