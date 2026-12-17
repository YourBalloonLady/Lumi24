-- Gift voucher step 2 for the Lumi24 shop: check a code before the order, and
-- let a code be reused while an earlier order with it is still unpaid.
-- Tim runs this once in the Supabase SQL editor on project qketnqhfjfxbqiuqevnh,
-- after "01 gift voucher SQL.sql". Run the whole file together. Safe to run again.
--
-- 1) check_voucher_code(p_code, p_total): read-only. Never reserves, holds or
--    uses a code. p_total is the basket total the customer sees (after any
--    basket discount, plus delivery). For a valid GIFT code it returns the 10%
--    amount and the new total, rounded exactly as place_order rounds it.
--    A code counts as used only when an order with it has been PAID.
--    Christmas (XMAS-) codes are not checked here; checkout says they are
--    applied when the order is placed.
-- 2) A GIFT code held by an unpaid (Pending) order no longer blocks a new
--    order. Both orders get the 10%. The first one to be paid redeems the code.
--    If a second order with the same code is also paid, it keeps its discount
--    and is flagged: order meta gift_flag = 'paid_twice', gift_status =
--    'duplicate', plus a 'duplicate_paid' row in gift_voucher_audit.

-- Allow several unpaid holds on one code; still only one paid (confirmed) use.
drop index if exists public.gift_voucher_one_live_code;
create unique index if not exists gift_voucher_one_confirmed_code
  on public.gift_voucher_redemptions (code_id)
  where status = 'confirmed';

alter table public.gift_voucher_redemptions
  drop constraint if exists gift_voucher_redemption_status;
alter table public.gift_voucher_redemptions
  add constraint gift_voucher_redemption_status
  check (status in ('held', 'confirmed', 'released', 'duplicate'));

create or replace function public.apply_gift_voucher_to_order(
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
  v_code text := pg_catalog.upper(pg_catalog.regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
  v_order_id uuid;
  v_order public."Orders"%rowtype;
  v_voucher public.gift_voucher_codes%rowtype;
  v_christmas numeric := 0;
  v_total numeric(12, 2);
  v_taken numeric(12, 2);
  v_new numeric(12, 2);
  v_reason text := '';
begin
  if v_code !~ '^GIFT-' then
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

  if v_code !~ '^GIFT-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$' then
    v_reason := 'invalid';
  else
    select * into v_voucher
    from public.gift_voucher_codes
    where code_key = v_code
    for update;

    begin
      v_christmas := coalesce((v_order.details #>> '{meta,christmas_discount}')::numeric, 0);
    exception when others then
      v_christmas := 0;
    end;

    if v_voucher.id is null or v_voucher.voided_at is not null then
      v_reason := 'invalid';
    elsif v_voucher.expires_at < v_now then
      v_reason := 'expired';
    elsif v_christmas > 0 then
      v_reason := 'christmas';
    elsif exists (
      select 1 from public.gift_voucher_redemptions live
      where live.code_id = v_voucher.id and live.status = 'confirmed'
    ) then
      v_reason := 'used';
    else
      v_total := pg_catalog.round(coalesce(v_order.total_amount, 0), 2);
      v_taken := pg_catalog.round(v_total * v_voucher.percent / 100, 2);
      v_new := v_total - v_taken;
      if v_taken <= 0 then
        v_reason := 'invalid';
      else
        insert into public.gift_voucher_redemptions (
          code_id, order_id, buyer_email_key, status, discount_amount, total_before
        ) values (
          v_voucher.id, v_order.id,
          pg_catalog.lower(pg_catalog.btrim(coalesce(p_customer->>'email', v_order.details #>> '{customer,email}', ''))),
          'held', v_taken, v_total
        );
        update public."Orders"
        set total_amount = v_new,
            details = pg_catalog.jsonb_set(
              coalesce(details, '{}'::jsonb),
              '{meta}',
              coalesce(details->'meta', '{}'::jsonb) || pg_catalog.jsonb_build_object(
                'gift_status', 'held',
                'gift_code', v_voucher.code,
                'gift_discount', v_taken,
                'gift_total_before', v_total
              ),
              true
            )
        where id = v_order.id;
        insert into public.gift_voucher_audit (action, code, order_id, detail)
        values ('held', v_voucher.code, v_order.id, pg_catalog.jsonb_build_object('discount', v_taken, 'total_before', v_total));
        return p_result || pg_catalog.jsonb_build_object(
          'total_amount', v_new,
          'gift_status', 'applied',
          'gift_discount', v_taken,
          'gift_message', public.gift_voucher_message('applied')
        );
      end if;
    end if;
  end if;

  insert into public.gift_voucher_audit (action, code, order_id, detail)
  values ('rejected', pg_catalog.left(v_code, 40), v_order.id, pg_catalog.jsonb_build_object('reason', v_reason));
  return p_result || pg_catalog.jsonb_build_object(
    'gift_status', v_reason,
    'gift_discount', 0,
    'gift_message', public.gift_voucher_message(v_reason)
  );
end;
$function$;

create or replace function public.gift_voucher_on_order_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_new text := pg_catalog.lower(coalesce(new.status, ''));
  v_old text := pg_catalog.lower(coalesce(old.status, ''));
  v_paid_like constant text[] := array['paid', 'packed', 'shipped', 'dispatched', 'delivered', 'completed'];
  v_redemption public.gift_voucher_redemptions%rowtype;
  v_winner uuid;
  v_before numeric(12, 2);
begin
  if v_new = v_old then
    return new;
  end if;

  if v_new = any (v_paid_like) then
    select * into v_redemption
    from public.gift_voucher_redemptions
    where order_id = new.id and status in ('held', 'released', 'duplicate')
    order by case status when 'held' then 0 else 1 end, created_at desc
    limit 1
    for update;
    if v_redemption.id is null then
      return new;
    end if;

    -- Serialise payments that use the same code.
    perform 1 from public.gift_voucher_codes where id = v_redemption.code_id for update;

    select order_id into v_winner
    from public.gift_voucher_redemptions
    where code_id = v_redemption.code_id and status = 'confirmed'
    limit 1;

    if v_winner is null or v_winner = new.id then
      update public.gift_voucher_redemptions
      set status = 'confirmed', confirmed_at = pg_catalog.clock_timestamp(), released_at = null
      where id = v_redemption.id;
      update public."Orders"
      set details = pg_catalog.jsonb_set(coalesce(details, '{}'::jsonb), '{meta}',
            coalesce(details->'meta', '{}'::jsonb) || pg_catalog.jsonb_build_object('gift_status', 'confirmed'), true)
      where id = new.id;
    else
      -- Another order already paid with this code. Keep this order's discount, flag it.
      update public.gift_voucher_redemptions
      set status = 'duplicate', confirmed_at = pg_catalog.clock_timestamp()
      where id = v_redemption.id;
      update public."Orders"
      set details = pg_catalog.jsonb_set(coalesce(details, '{}'::jsonb), '{meta}',
            coalesce(details->'meta', '{}'::jsonb) || pg_catalog.jsonb_build_object(
              'gift_status', 'duplicate', 'gift_flag', 'paid_twice'), true)
      where id = new.id;
      insert into public.gift_voucher_audit (action, code, order_id, detail)
      values ('duplicate_paid', coalesce(new.details #>> '{meta,gift_code}', ''), new.id,
              pg_catalog.jsonb_build_object('first_paid_order_id', v_winner));
    end if;
    return new;
  end if;

  if v_new in ('cancelled', 'canceled') and not (v_old = any (v_paid_like)) then
    update public.gift_voucher_redemptions
    set status = 'released', released_at = pg_catalog.clock_timestamp()
    where order_id = new.id and status = 'held';
    if found then
      begin
        v_before := (new.details #>> '{meta,gift_total_before}')::numeric;
      exception when others then
        v_before := null;
      end;
      update public."Orders"
      set total_amount = coalesce(v_before, total_amount),
          details = pg_catalog.jsonb_set(
            coalesce(details, '{}'::jsonb), '{meta}',
            (coalesce(details->'meta', '{}'::jsonb) || pg_catalog.jsonb_build_object('gift_status', 'released'))
              - 'gift_discount' - 'gift_total_before',
            true
          )
      where id = new.id;
      insert into public.gift_voucher_audit (action, code, order_id, detail)
      values ('released', coalesce(new.details #>> '{meta,gift_code}', ''), new.id, pg_catalog.jsonb_build_object('from', v_old));
    end if;
  end if;
  return new;
end;
$function$;

-- Read-only check for the checkout Apply button.
create or replace function public.check_voucher_code(
  p_code text,
  p_total numeric default null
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
begin
  if v_code = '' then
    return pg_catalog.jsonb_build_object('kind', 'none', 'valid', false, 'reason', 'empty',
      'message', 'Enter a code first.');
  end if;

  if v_code ~ '^XMAS-' then
    return pg_catalog.jsonb_build_object('kind', 'christmas', 'valid', null, 'reason', 'checked_at_order',
      'message', 'Your Christmas code will be checked and applied when you place the order.');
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

revoke all on function public.check_voucher_code(text, numeric) from public;
grant execute on function public.check_voucher_code(text, numeric) to anon, authenticated, service_role;
revoke all on function public.apply_gift_voucher_to_order(jsonb, jsonb, text) from public, anon, authenticated;
revoke all on function public.gift_voucher_on_order_status() from public, anon, authenticated;

-- Check: gift_codes should be 50.
select
  (select count(*) from public.gift_voucher_codes) as gift_codes,
  (select count(*) from public.gift_voucher_redemptions where status = 'confirmed') as gift_codes_used_paid,
  (select count(*) from public.gift_voucher_redemptions where status = 'held') as gift_codes_on_unpaid_orders;
