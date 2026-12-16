-- Gift vouchers for the Lumi24 shop (printed Christmas cards, 10% off, one code per card).
-- Tim runs this once in the Supabase SQL editor on project qketnqhfjfxbqiuqevnh.
-- Run the whole file together. It is safe to run again.
--
-- How it works:
--   The customer types a GIFT-XXXXXX code in the checkout code box. The code is
--   sent as p_referral_code to place_order, the same way an XMAS code is.
--   10% is taken off the order total (products after any basket discount, plus
--   delivery), the same way the £15 Christmas saving is taken off. The customer
--   pays the lower total through the same Payment Link.
--   Placing the order only reserves (holds) the code. The code is marked
--   redeemed (confirmed) when the order is Paid. If the order is cancelled
--   before it is paid (including the 24-hour auto-cancel), the hold is released
--   and the code can be used again, and the unpaid order total is put back.
--   A gift voucher is not combined with a Christmas £15 saving: if a Christmas
--   code or thank-you is already on the order, the voucher is not used.
--   XMAS codes and orders without a gift code behave exactly as before.
--   Each voucher expires at 23:59 UK time on 16 June 2027.
--
-- A GIFT- code is hidden from the existing place_order chain (it is passed on
-- as no code), so the old referral handling inside it never sees a GIFT- code.
-- The gift step at the end still reads the real code.

create table if not exists public.gift_voucher_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  code_key text not null unique,
  percent numeric(5, 2) not null default 10,
  created_at timestamp with time zone not null default pg_catalog.clock_timestamp(),
  expires_at timestamp with time zone not null default '2027-06-16 23:59:59+01',
  voided_at timestamp with time zone,
  constraint gift_voucher_code_format check (code_key ~ '^GIFT-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$'),
  constraint gift_voucher_percent check (percent > 0 and percent <= 100)
);

create table if not exists public.gift_voucher_redemptions (
  id uuid primary key default gen_random_uuid(),
  code_id uuid not null references public.gift_voucher_codes (id),
  order_id uuid not null,
  buyer_email_key text not null default '',
  status text not null,
  discount_amount numeric(12, 2) not null default 0,
  total_before numeric(12, 2),
  created_at timestamp with time zone not null default pg_catalog.clock_timestamp(),
  confirmed_at timestamp with time zone,
  released_at timestamp with time zone,
  constraint gift_voucher_redemption_status check (status in ('held', 'confirmed', 'released'))
);

create unique index if not exists gift_voucher_one_live_code
  on public.gift_voucher_redemptions (code_id)
  where status in ('held', 'confirmed');

create unique index if not exists gift_voucher_one_live_order
  on public.gift_voucher_redemptions (order_id)
  where status in ('held', 'confirmed');

create table if not exists public.gift_voucher_audit (
  id bigint generated always as identity primary key,
  action text not null,
  code text not null default '',
  order_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamp with time zone not null default pg_catalog.clock_timestamp()
);

alter table public.gift_voucher_codes enable row level security;
alter table public.gift_voucher_redemptions enable row level security;
alter table public.gift_voucher_audit enable row level security;
revoke all on table public.gift_voucher_codes from public, anon, authenticated;
revoke all on table public.gift_voucher_redemptions from public, anon, authenticated;
revoke all on table public.gift_voucher_audit from public, anon, authenticated;

create or replace function public.gift_voucher_message(p_reason text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case p_reason
    when 'applied' then
      'Your 10% gift voucher is on this order. It is confirmed only when the payment clears. Each voucher works once.'
    when 'used' then
      'This gift voucher has already been used. The order is at the normal price.'
    when 'expired' then
      'This gift voucher has expired. The order is at the normal price.'
    when 'christmas' then
      'A Christmas saving is already on this order, so the gift voucher has not been used.'
    else
      'This gift voucher cannot be used on this order. The order is at the normal price.'
  end;
$function$;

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
      where live.code_id = v_voucher.id and live.status in ('held', 'confirmed')
    ) then
      v_reason := 'used';
    else
      v_total := pg_catalog.round(coalesce(v_order.total_amount, 0), 2);
      v_taken := pg_catalog.round(v_total * v_voucher.percent / 100, 2);
      v_new := v_total - v_taken;
      if v_taken <= 0 then
        v_reason := 'invalid';
      else
        begin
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
        exception when unique_violation then
          v_reason := 'used';
        end;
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

-- Mark the voucher redeemed when its order is paid. Also covers an order that
-- was cancelled unpaid (code released) and later marked paid by hand.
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
  v_before numeric(12, 2);
begin
  if v_new = v_old then
    return new;
  end if;

  if v_new = any (v_paid_like) then
    update public.gift_voucher_redemptions
    set status = 'confirmed', confirmed_at = pg_catalog.clock_timestamp(), released_at = null
    where order_id = new.id and status = 'held';

    if not found and v_old in ('cancelled', 'canceled') then
      select * into v_redemption
      from public.gift_voucher_redemptions
      where order_id = new.id and status = 'released'
      order by created_at desc limit 1;
      if v_redemption.id is not null and not exists (
        select 1 from public.gift_voucher_redemptions live
        where live.code_id = v_redemption.code_id and live.status in ('held', 'confirmed')
      ) then
        begin
          update public.gift_voucher_redemptions
          set status = 'confirmed', confirmed_at = pg_catalog.clock_timestamp()
          where id = v_redemption.id;
        exception when unique_violation then
          null;
        end;
      end if;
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

drop trigger if exists gift_voucher_order_status on public."Orders";
create trigger gift_voucher_order_status
after update of status on public."Orders"
for each row
execute function public.gift_voucher_on_order_status();

-- Wrap place_order: the existing chain (including Christmas) first, unchanged,
-- then the gift voucher.
do $gift_wrap$
begin
  if to_regprocedure('public.place_order_before_gift(jsonb,jsonb,text,text,text)') is null then
    if to_regprocedure('public.place_order(jsonb,jsonb,text,text,text)') is null then
      raise exception 'place_order was not found. Nothing was changed.';
    end if;
    alter function public.place_order(jsonb, jsonb, text, text, text)
      rename to place_order_before_gift;
  end if;
end;
$gift_wrap$;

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
  if to_regprocedure('public.place_order_before_gift(jsonb,jsonb,text,text,text)') is null then
    raise exception using errcode = 'P0001', message = 'Checkout is not available.';
  end if;

  if pg_catalog.upper(pg_catalog.btrim(coalesce(p_referral_code, ''))) ~ '^GIFT-' then
    v_inner_code := null;
  end if;

  v_result := public.place_order_before_gift(
    p_customer, p_items, p_delivery_method, v_inner_code, p_telegram_token
  );

  begin
    return public.apply_gift_voucher_to_order(v_result, p_customer, p_referral_code);
  exception when others then
    return v_result;
  end;
end;
$function$;

revoke all on function public.place_order_before_gift(jsonb, jsonb, text, text, text)
  from public, anon, authenticated;
grant execute on function public.place_order(jsonb, jsonb, text, text, text)
  to anon, authenticated, service_role;
revoke all on function public.gift_voucher_message(text) from public, anon, authenticated;
revoke all on function public.apply_gift_voucher_to_order(jsonb, jsonb, text) from public, anon, authenticated;
revoke all on function public.gift_voucher_on_order_status() from public, anon, authenticated;

-- The 50 printed codes. Running this again does not duplicate them.
insert into public.gift_voucher_codes (code, code_key, percent, expires_at)
select v.code, v.code, 10, '2027-06-16 23:59:59+01'
from (values
  ('GIFT-VGX3JC'),
  ('GIFT-QUCBX3'),
  ('GIFT-YPRQJB'),
  ('GIFT-SKS3ZE'),
  ('GIFT-937WCB'),
  ('GIFT-48W8ZA'),
  ('GIFT-ETYCRC'),
  ('GIFT-F7MZ5K'),
  ('GIFT-VVGUBM'),
  ('GIFT-WVAHXC'),
  ('GIFT-BJWGKT'),
  ('GIFT-7DSJAF'),
  ('GIFT-SHYG8E'),
  ('GIFT-SFRD6W'),
  ('GIFT-9AFVPT'),
  ('GIFT-HJ2K39'),
  ('GIFT-ZGR9NA'),
  ('GIFT-RTBWR7'),
  ('GIFT-32S76J'),
  ('GIFT-RCBPQ2'),
  ('GIFT-HMMUDS'),
  ('GIFT-5QRUTR'),
  ('GIFT-CBNN7V'),
  ('GIFT-9TSQ4T'),
  ('GIFT-BQVTY4'),
  ('GIFT-WAEZRY'),
  ('GIFT-39JR7S'),
  ('GIFT-JZEKJF'),
  ('GIFT-PWMD8B'),
  ('GIFT-P8HDW8'),
  ('GIFT-3MYFXT'),
  ('GIFT-KK5XXV'),
  ('GIFT-P34Y7D'),
  ('GIFT-7DK3SV'),
  ('GIFT-ATBJQD'),
  ('GIFT-ZPE949'),
  ('GIFT-TB8DTR'),
  ('GIFT-SYNFA6'),
  ('GIFT-6JMXTH'),
  ('GIFT-VTXAWF'),
  ('GIFT-CCGCVH'),
  ('GIFT-QD5YNH'),
  ('GIFT-EGN2U9'),
  ('GIFT-A6WY98'),
  ('GIFT-YPRFH9'),
  ('GIFT-KEBZW8'),
  ('GIFT-F372D9'),
  ('GIFT-Q5S8XS'),
  ('GIFT-QA4VDE'),
  ('GIFT-SN3BQ2')
) as v(code)
on conflict (code_key) do nothing;

-- Check: should show 50 codes, 0 used.
select
  (select count(*) from public.gift_voucher_codes) as gift_codes,
  (select count(*) from public.gift_voucher_redemptions where status in ('held', 'confirmed')) as gift_codes_in_use;
