-- Christmas referral for the Lumi24 shop.
-- Tim runs this once in the Supabase SQL editor. Deploying the website does
-- not run it, and this file does not change existing credit balances.
--
-- A buyer receives a code only after their order is Paid. A friend's £15 is
-- taken off the order total (the same Payment Link, a lower amount to enter).
-- The referrer's £15 is created at that same confirmed-payment moment.
-- An unpaid order only reserves the code. Cancelling it frees the code.

create table if not exists public.christmas_referral_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  code_key text not null unique,
  owner_email text not null,
  owner_email_key text not null,
  owner_user_id uuid,
  owner_order_id uuid not null unique,
  owner_address_key text not null default '',
  owner_fingerprint text not null default '',
  created_at timestamp with time zone not null default pg_catalog.clock_timestamp(),
  expires_at timestamp with time zone not null
);

create table if not exists public.christmas_referral_redemptions (
  id uuid primary key default gen_random_uuid(),
  code_id uuid not null references public.christmas_referral_codes (id),
  order_id uuid not null,
  buyer_email_key text not null,
  buyer_address_key text not null default '',
  status text not null,
  discount_amount numeric(12, 2) not null default 0,
  total_before numeric(12, 2),
  promo_before numeric(12, 2),
  payment_intent text not null default '',
  card_fingerprint text not null default '',
  flag text not null default '',
  created_at timestamp with time zone not null default pg_catalog.clock_timestamp(),
  confirmed_at timestamp with time zone,
  released_at timestamp with time zone,
  constraint christmas_redemption_status check (status in ('held', 'confirmed', 'released'))
);

create unique index if not exists christmas_redemption_one_live_code
  on public.christmas_referral_redemptions (code_id)
  where status in ('held', 'confirmed');

create unique index if not exists christmas_redemption_one_live_order
  on public.christmas_referral_redemptions (order_id)
  where status in ('held', 'confirmed');

create table if not exists public.christmas_referral_rewards (
  id uuid primary key default gen_random_uuid(),
  redemption_id uuid not null unique references public.christmas_referral_redemptions (id),
  owner_email_key text not null,
  amount numeric(12, 2) not null default 15,
  status text not null,
  reserved_order_id uuid,
  spent_order_id uuid,
  void_reason text not null default '',
  refunded_pence integer,
  original_pence integer,
  created_at timestamp with time zone not null default pg_catalog.clock_timestamp(),
  expires_at timestamp with time zone not null,
  constraint christmas_reward_status check (
    status in ('available', 'reserved', 'spent', 'void', 'spent_needs_review')
  )
);

create unique index if not exists christmas_reward_one_reserved_order
  on public.christmas_referral_rewards (reserved_order_id)
  where status = 'reserved' and reserved_order_id is not null;

create table if not exists public.christmas_referral_audit (
  id bigint generated always as identity primary key,
  action text not null,
  code text not null default '',
  order_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamp with time zone not null default pg_catalog.clock_timestamp()
);

create table if not exists public.christmas_lookup_log (
  id bigint generated always as identity primary key,
  bucket text not null,
  action text not null,
  created_at timestamp with time zone not null default pg_catalog.clock_timestamp()
);

create index if not exists christmas_lookup_log_recent
  on public.christmas_lookup_log (bucket, action, created_at desc);

alter table public.christmas_referral_codes enable row level security;
alter table public.christmas_referral_redemptions enable row level security;
alter table public.christmas_referral_rewards enable row level security;
alter table public.christmas_referral_audit enable row level security;
alter table public.christmas_lookup_log enable row level security;

revoke all on table public.christmas_referral_codes from public, anon, authenticated;
revoke all on table public.christmas_referral_redemptions from public, anon, authenticated;
revoke all on table public.christmas_referral_rewards from public, anon, authenticated;
revoke all on table public.christmas_referral_audit from public, anon, authenticated;
revoke all on table public.christmas_lookup_log from public, anon, authenticated;

create or replace function public.christmas_email_key(p_email text)
returns text
language plpgsql
immutable
set search_path = ''
as $function$
declare
  v_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  v_at integer := pg_catalog.strpos(v_email, '@');
  v_local text;
  v_domain text;
begin
  if v_at < 2 or v_at = pg_catalog.length(v_email) then
    return '';
  end if;
  v_local := pg_catalog.substr(v_email, 1, v_at - 1);
  v_domain := pg_catalog.substr(v_email, v_at + 1);
  if pg_catalog.strpos(v_domain, '@') > 0 then
    return '';
  end if;
  v_local := pg_catalog.split_part(v_local, '+', 1);
  if v_domain = 'googlemail.com' then
    v_domain := 'gmail.com';
  end if;
  if v_domain = 'gmail.com' then
    v_local := pg_catalog.replace(v_local, '.', '');
  end if;
  if v_local = '' or v_domain = '' then
    return '';
  end if;
  return v_local || '@' || v_domain;
end;
$function$;

create or replace function public.christmas_address_key(p_customer jsonb)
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
      pg_catalog.upper(pg_catalog.regexp_replace(coalesce(p_customer->>'postcode', ''), '[^A-Za-z0-9]', '', 'g')) as postcode,
      pg_catalog.upper(pg_catalog.regexp_replace(coalesce(p_customer->>'address1', ''), '[^A-Za-z0-9]', '', 'g')) as line
  ) parts;
$function$;

create or replace function public.christmas_random_suffix()
returns text
language plpgsql
volatile
set search_path = ''
as $function$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  raw bytea;
  index integer := 0;
  value integer;
  suffix text := '';
begin
  -- UUID version 4 is drawn from Postgres's cryptographic random source.
  -- Bytes at or above 248 are skipped so the 31-letter alphabet is unbiased.
  raw := pg_catalog.decode(
    pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '')
      || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''),
    'hex'
  );
  while pg_catalog.length(suffix) < 8 and index < pg_catalog.octet_length(raw) loop
    value := pg_catalog.get_byte(raw, index);
    index := index + 1;
    if value < 248 then
      suffix := suffix || pg_catalog.substr(alphabet, (value % 31) + 1, 1);
    end if;
  end loop;
  if pg_catalog.length(suffix) < 8 then
    return public.christmas_random_suffix();
  end if;
  return suffix;
end;
$function$;

create or replace function public.christmas_audit(
  p_action text,
  p_code text,
  p_order_id uuid,
  p_detail jsonb
) returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  insert into public.christmas_referral_audit (action, code, order_id, detail)
  values (
    pg_catalog.left(coalesce(p_action, ''), 80),
    pg_catalog.left(coalesce(p_code, ''), 40),
    p_order_id,
    coalesce(p_detail, '{}'::jsonb)
  );
end;
$function$;

create or replace function public.christmas_allow_lookup(
  p_bucket text,
  p_action text,
  p_limit integer,
  p_window interval
) returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_bucket text := pg_catalog.left(pg_catalog.btrim(coalesce(p_bucket, '')), 200);
  v_action text := pg_catalog.left(pg_catalog.btrim(coalesce(p_action, '')), 80);
  v_count integer;
begin
  if v_bucket = '' or v_action = '' or p_limit is null or p_limit < 1 then
    return false;
  end if;

  delete from public.christmas_lookup_log
  where created_at < pg_catalog.clock_timestamp() - interval '2 days';

  select count(*) into v_count
  from public.christmas_lookup_log
  where bucket = v_bucket
    and action = v_action
    and created_at > pg_catalog.clock_timestamp() - p_window;

  if v_count >= p_limit then
    return false;
  end if;

  insert into public.christmas_lookup_log (bucket, action)
  values (v_bucket, v_action);
  return true;
end;
$function$;

create or replace function public.christmas_public_message(p_reason text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case p_reason
    when 'applied' then
      '£15 Christmas saving is on this order. It is confirmed only when the payment clears. Each code works once.'
    when 'reward_applied' then
      'Your £15 Christmas thank-you is on this order. It is confirmed when this payment clears.'
    when 'catalogue_better' then
      'Your basket saving is already £15 or more, so the Christmas code has not been used.'
    else
      'This Christmas code cannot be used on this order. The order is at the normal price.'
  end;
$function$;

create or replace function public.apply_christmas_to_order(
  p_result jsonb,
  p_customer jsonb,
  p_code text,
  p_now timestamp with time zone default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamp with time zone := coalesce(
    p_now,
    nullif(pg_catalog.current_setting('christmas.now', true), '')::timestamp with time zone,
    pg_catalog.clock_timestamp()
  );
  v_offer_end timestamp with time zone := '2027-01-06 23:59:59+00';
  v_order_id uuid;
  v_order public."Orders"%rowtype;
  v_customer jsonb := coalesce(p_customer, '{}'::jsonb);
  v_code text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_code, '')));
  v_buyer_email text;
  v_buyer_address text;
  v_buyer_user uuid;
  v_promo numeric(12, 2) := 0;
  v_gross numeric(12, 2);
  v_new numeric(12, 2);
  v_taken numeric(12, 2);
  v_reason text := '';
  v_saved public.christmas_referral_codes%rowtype;
  v_reward public.christmas_referral_rewards%rowtype;
  v_week integer;
  v_all integer;
  v_uid uuid;
begin
  begin
    v_order_id := (p_result->>'order_id')::uuid;
  exception when others then
    return p_result;
  end;
  if v_order_id is null then
    return p_result;
  end if;

  select * into v_order
  from public."Orders"
  where id = v_order_id
  for update;
  if v_order.id is null then
    return p_result;
  end if;

  v_buyer_email := public.christmas_email_key(coalesce(v_customer->>'email', v_order.details #>> '{customer,email}'));
  v_buyer_address := public.christmas_address_key(v_customer);
  if v_buyer_address = '' then
    v_buyer_address := public.christmas_address_key(v_order.details->'customer');
  end if;
  begin
    v_buyer_user := nullif(v_customer->>'user_id', '')::uuid;
  exception when others then
    v_buyer_user := null;
  end;
  begin
    v_uid := auth.uid();
  exception when others then
    v_uid := null;
  end;
  if v_buyer_user is null then
    v_buyer_user := v_uid;
  end if;

  begin
    v_promo := pg_catalog.round(coalesce((v_order.details #>> '{meta,promotion_discount}')::numeric, 0), 2);
  exception when others then
    v_promo := 0;
  end;
  if v_promo < 0 then
    v_promo := 0;
  end if;

  if v_code ~ '^XMAS-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$' then
    if v_now > v_offer_end then
      v_reason := 'closed';
    elsif v_buyer_email = '' then
      v_reason := 'invalid';
    elsif not public.christmas_allow_lookup('email:' || v_buyer_email, 'validate', 20, interval '1 hour')
       or not public.christmas_allow_lookup('code:' || v_code, 'validate', 12, interval '1 hour') then
      v_reason := 'limited';
    else
      select * into v_saved
      from public.christmas_referral_codes
      where code_key = v_code
      for update;

      if v_saved.id is null or v_saved.expires_at < v_now then
        v_reason := 'invalid';
      elsif v_saved.owner_email_key = v_buyer_email
         or (v_buyer_address <> '' and v_saved.owner_address_key = v_buyer_address)
         or (v_buyer_user is not null and v_saved.owner_user_id is not null and v_saved.owner_user_id = v_buyer_user) then
        v_reason := 'self';
      elsif exists (
        select 1
        from public."Orders" earlier
        where earlier.id is distinct from v_order.id
          and pg_catalog.lower(coalesce(earlier.status, '')) in ('paid', 'packed', 'shipped')
          and (
            public.christmas_email_key(earlier.details #>> '{customer,email}') = v_buyer_email
            or (
              v_buyer_address <> ''
              and public.christmas_address_key(earlier.details->'customer') = v_buyer_address
            )
          )
      ) then
        v_reason := 'not_new';
      elsif exists (
        select 1
        from public.christmas_referral_redemptions live
        where live.code_id = v_saved.id
          and live.status in ('held', 'confirmed')
      ) then
        v_reason := 'used';
      else
        select count(*) into v_week
        from public.christmas_referral_rewards
        where owner_email_key = v_saved.owner_email_key
          and status <> 'void'
          and created_at > v_now - interval '7 days';
        select count(*) into v_all
        from public.christmas_referral_rewards
        where owner_email_key = v_saved.owner_email_key
          and status <> 'void';
        if v_week >= 3 or v_all >= 5 then
          v_reason := 'capped';
        elsif v_promo >= 15 then
          v_reason := 'catalogue_better';
        else
          v_gross := coalesce(v_order.total_amount, 0) + v_promo;
          v_taken := least(15::numeric, greatest(v_gross, 0));
          v_new := greatest(0, v_gross - v_taken);
          if v_taken <= 0 or v_new >= coalesce(v_order.total_amount, 0) then
            v_reason := 'invalid';
          else
            begin
              insert into public.christmas_referral_redemptions (
                code_id, order_id, buyer_email_key, buyer_address_key, status,
                discount_amount, total_before, promo_before
              ) values (
                v_saved.id, v_order.id, v_buyer_email, v_buyer_address, 'held',
                v_taken, v_order.total_amount, v_promo
              );
              update public."Orders"
              set total_amount = v_new,
                  details = pg_catalog.jsonb_set(
                    coalesce(details, '{}'::jsonb),
                    '{meta}',
                    coalesce(details->'meta', '{}'::jsonb) || pg_catalog.jsonb_build_object(
                      'promotion_discount', 0,
                      'christmas_status', 'held',
                      'christmas_code', v_saved.code,
                      'christmas_discount', v_taken,
                      'christmas_total_before', v_order.total_amount,
                      'christmas_promo_before', v_promo,
                      'christmas_catalogue_removed', v_promo
                    ),
                    true
                  )
              where id = v_order.id;
              perform public.christmas_audit('held', v_saved.code, v_order.id, pg_catalog.jsonb_build_object('discount', v_taken));
              return p_result || pg_catalog.jsonb_build_object(
                'total_amount', v_new,
                'christmas_status', 'applied',
                'christmas_discount', v_taken,
                'christmas_catalogue_removed', v_promo,
                'christmas_message', public.christmas_public_message('applied')
              );
            exception when unique_violation then
              v_reason := 'used';
            end;
          end if;
        end if;
      end if;
    end if;

    perform public.christmas_audit(
      'rejected',
      v_code,
      v_order.id,
      pg_catalog.jsonb_build_object('reason', v_reason)
    );
    return p_result || pg_catalog.jsonb_build_object(
      'christmas_status', v_reason,
      'christmas_discount', 0,
      'christmas_catalogue_removed', 0,
      'christmas_message', public.christmas_public_message(v_reason)
    );
  end if;

  if v_buyer_email <> '' and v_now <= '2027-01-20 23:59:59+00' then
    if not public.christmas_allow_lookup('email:' || v_buyer_email, 'reward', 20, interval '1 hour') then
      return p_result;
    end if;
    if v_promo >= 15 then
      return p_result || pg_catalog.jsonb_build_object(
        'christmas_status', 'catalogue_better',
        'christmas_discount', 0,
        'christmas_message', public.christmas_public_message('catalogue_better')
      );
    end if;

    select * into v_reward
    from public.christmas_referral_rewards
    where owner_email_key = v_buyer_email
      and status = 'available'
      and expires_at >= v_now
    order by created_at
    limit 1
    for update skip locked;

    if v_reward.id is not null then
      v_gross := coalesce(v_order.total_amount, 0) + v_promo;
      v_taken := least(v_reward.amount, greatest(v_gross, 0));
      v_new := greatest(0, v_gross - v_taken);
      if v_taken > 0 and v_new < coalesce(v_order.total_amount, 0) then
        update public.christmas_referral_rewards
        set status = 'reserved',
            reserved_order_id = v_order.id
        where id = v_reward.id
          and status = 'available';
        if found then
          update public."Orders"
          set total_amount = v_new,
              details = pg_catalog.jsonb_set(
                coalesce(details, '{}'::jsonb),
                '{meta}',
                coalesce(details->'meta', '{}'::jsonb) || pg_catalog.jsonb_build_object(
                  'promotion_discount', 0,
                  'christmas_status', 'reward_held',
                  'christmas_discount', v_taken,
                  'christmas_total_before', v_order.total_amount,
                  'christmas_promo_before', v_promo,
                  'christmas_catalogue_removed', v_promo,
                  'christmas_reward_id', v_reward.id
                ),
                true
              )
          where id = v_order.id;
          perform public.christmas_audit('reward_held', '', v_order.id, pg_catalog.jsonb_build_object('discount', v_taken));
          return p_result || pg_catalog.jsonb_build_object(
            'total_amount', v_new,
            'christmas_status', 'reward_applied',
            'christmas_discount', v_taken,
            'christmas_catalogue_removed', v_promo,
            'christmas_message', public.christmas_public_message('reward_applied')
          );
        end if;
      end if;
    end if;
  end if;

  return p_result;
end;
$function$;

create or replace function public.christmas_restore_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order public."Orders"%rowtype;
  v_meta jsonb;
  v_before numeric(12, 2);
  v_promo numeric(12, 2);
begin
  select * into v_order from public."Orders" where id = p_order_id for update;
  if v_order.id is null then
    return;
  end if;
  if pg_catalog.lower(coalesce(v_order.status, '')) = 'paid' then
    return;
  end if;
  v_meta := coalesce(v_order.details->'meta', '{}'::jsonb);
  if coalesce(v_meta->>'christmas_total_before', '') = '' then
    return;
  end if;
  begin
    v_before := (v_meta->>'christmas_total_before')::numeric;
    v_promo := coalesce((v_meta->>'christmas_promo_before')::numeric, 0);
  exception when others then
    return;
  end;
  v_meta := v_meta || pg_catalog.jsonb_build_object('promotion_discount', v_promo, 'christmas_status', 'released');
  v_meta := v_meta - 'christmas_total_before' - 'christmas_promo_before' - 'christmas_discount'
    - 'christmas_catalogue_removed' - 'christmas_code' - 'christmas_reward_id';
  update public."Orders"
  set total_amount = v_before,
      details = pg_catalog.jsonb_set(coalesce(details, '{}'::jsonb), '{meta}', v_meta, true)
  where id = v_order.id;
end;
$function$;

create or replace function public.release_christmas_for_order(
  p_order_id uuid,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order public."Orders"%rowtype;
  v_count integer := 0;
begin
  select * into v_order from public."Orders" where id = p_order_id for update;
  if v_order.id is null then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;
  if pg_catalog.lower(coalesce(v_order.status, '')) = 'paid' then
    return pg_catalog.jsonb_build_object('status', 'paid');
  end if;

  update public.christmas_referral_redemptions
  set status = 'released',
      released_at = pg_catalog.clock_timestamp()
  where order_id = v_order.id
    and status = 'held';
  get diagnostics v_count = row_count;

  update public.christmas_referral_rewards
  set status = 'available',
      reserved_order_id = null
  where reserved_order_id = v_order.id
    and status = 'reserved';

  perform public.christmas_restore_order(v_order.id);
  perform public.christmas_audit(coalesce(nullif(p_reason, ''), 'released'), '', v_order.id, pg_catalog.jsonb_build_object('redemptions', v_count));
  return pg_catalog.jsonb_build_object('status', 'released', 'order_id', v_order.id);
end;
$function$;

create or replace function public.release_christmas_hold(
  p_order_reference text,
  p_stripe_reference text,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ref text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_order_reference, '')));
  v_order public."Orders"%rowtype;
begin
  if v_ref ~ '^LW[0-9A-F]{8}$' then
    select * into v_order
    from public."Orders"
    where pg_catalog.upper(reference) = v_ref
    for update;
  end if;

  if v_order.id is null then
    perform public.christmas_audit('unmatched_release', '', null, pg_catalog.jsonb_build_object('reason', p_reason, 'reference', v_ref));
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;

  -- A failed card try or an expired Stripe page leaves the pending order
  -- payable at the discounted amount already shown to the customer.
  -- The code stays reserved, not used. Cancelling the order frees it.
  if pg_catalog.lower(coalesce(v_order.status, '')) = 'pending'
     and p_reason in ('checkout.session.async_payment_failed', 'checkout.session.expired') then
    perform public.christmas_audit('kept_hold', '', v_order.id, pg_catalog.jsonb_build_object('reason', p_reason));
    return pg_catalog.jsonb_build_object('status', 'kept', 'order_id', v_order.id);
  end if;

  if pg_catalog.lower(coalesce(v_order.status, '')) in ('cancelled', 'canceled') then
    return public.release_christmas_for_order(v_order.id, p_reason);
  end if;

  perform public.christmas_audit('release_ignored', '', v_order.id, pg_catalog.jsonb_build_object(
    'reason', p_reason,
    'status', v_order.status,
    'payment_intent', pg_catalog.left(coalesce(p_stripe_reference, ''), 80)
  ));
  return pg_catalog.jsonb_build_object('status', 'ignored', 'order_id', v_order.id);
end;
$function$;

create or replace function public.christmas_on_order_cancelled()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if pg_catalog.lower(coalesce(new.status, '')) in ('cancelled', 'canceled')
     and pg_catalog.lower(coalesce(old.status, '')) is distinct from pg_catalog.lower(coalesce(new.status, '')) then
    perform public.release_christmas_for_order(new.id, 'cancelled');
  end if;
  return new;
end;
$function$;

drop trigger if exists christmas_release_cancelled_order on public."Orders";
create trigger christmas_release_cancelled_order
after update of status on public."Orders"
for each row
execute function public.christmas_on_order_cancelled();

create or replace function public.finalise_christmas_referral(
  p_order_id uuid,
  p_stripe_reference text default '',
  p_card_fingerprint text default '',
  p_now timestamp with time zone default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamp with time zone := coalesce(
    p_now,
    nullif(pg_catalog.current_setting('christmas.now', true), '')::timestamp with time zone,
    pg_catalog.clock_timestamp()
  );
  v_offer_end timestamp with time zone := '2027-01-06 23:59:59+00';
  v_reward_end timestamp with time zone := '2027-01-20 23:59:59+00';
  v_order public."Orders"%rowtype;
  v_email text;
  v_address text;
  v_user uuid;
  v_redemption public.christmas_referral_redemptions%rowtype;
  v_code public.christmas_referral_codes%rowtype;
  v_existing text;
  v_new text;
  v_attempt integer;
  v_week integer;
  v_all integer;
  v_self boolean := false;
  v_reward_status text := '';
begin
  select * into v_order from public."Orders" where id = p_order_id for update;
  if v_order.id is null then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;
  if pg_catalog.lower(coalesce(v_order.status, '')) is distinct from 'paid' then
    return pg_catalog.jsonb_build_object('status', 'not_paid', 'code', '');
  end if;

  v_email := public.christmas_email_key(v_order.details #>> '{customer,email}');
  v_address := public.christmas_address_key(v_order.details->'customer');
  begin
    v_user := nullif(v_order.user_id::text, '')::uuid;
  exception when others then
    v_user := null;
  end;

  select * into v_redemption
  from public.christmas_referral_redemptions
  where order_id = v_order.id
    and status in ('held', 'confirmed')
  for update;

  if v_redemption.id is not null and v_redemption.status = 'held' and v_now <= v_reward_end then
    select * into v_code from public.christmas_referral_codes where id = v_redemption.code_id for update;
    v_self := v_code.owner_email_key = v_email
      or (v_address <> '' and v_code.owner_address_key = v_address)
      or (pg_catalog.btrim(coalesce(p_card_fingerprint, '')) <> '' and v_code.owner_fingerprint = pg_catalog.btrim(p_card_fingerprint));

    update public.christmas_referral_redemptions
    set status = 'confirmed',
        confirmed_at = v_now,
        payment_intent = pg_catalog.left(coalesce(p_stripe_reference, ''), 120),
        card_fingerprint = pg_catalog.left(coalesce(p_card_fingerprint, ''), 120),
        flag = case when v_self then 'self_payment' else '' end
    where id = v_redemption.id
      and status = 'held';

    if found and not v_self then
      select count(*) into v_week
      from public.christmas_referral_rewards
      where owner_email_key = v_code.owner_email_key
        and status <> 'void'
        and created_at > v_now - interval '7 days';
      select count(*) into v_all
      from public.christmas_referral_rewards
      where owner_email_key = v_code.owner_email_key
        and status <> 'void';
      if v_week < 3 and v_all < 5 then
        insert into public.christmas_referral_rewards (
          redemption_id, owner_email_key, amount, status, expires_at
        ) values (
          v_redemption.id, v_code.owner_email_key, 15, 'available', v_reward_end
        )
        on conflict (redemption_id) do nothing;
        v_reward_status := 'available';
      else
        v_reward_status := 'capped';
      end if;
    elsif found then
      v_reward_status := 'withheld_self';
    end if;
    perform public.christmas_audit(
      'confirmed',
      v_code.code,
      v_order.id,
      pg_catalog.jsonb_build_object('reward', v_reward_status, 'self', v_self)
    );
  end if;

  update public.christmas_referral_rewards
  set status = 'spent',
      spent_order_id = v_order.id,
      reserved_order_id = null
  where reserved_order_id = v_order.id
    and status = 'reserved';

  if pg_catalog.btrim(coalesce(p_card_fingerprint, '')) <> '' then
    update public.christmas_referral_codes
    set owner_fingerprint = pg_catalog.btrim(p_card_fingerprint)
    where owner_order_id = v_order.id
      and owner_fingerprint = '';
  end if;

  select code into v_existing
  from public.christmas_referral_codes
  where owner_order_id = v_order.id;

  if v_existing is null and v_email <> '' and v_now <= v_offer_end then
    for v_attempt in 1..8 loop
      v_new := 'XMAS-' || public.christmas_random_suffix();
      begin
        insert into public.christmas_referral_codes (
          code, code_key, owner_email, owner_email_key, owner_user_id,
          owner_order_id, owner_address_key, owner_fingerprint, expires_at
        ) values (
          v_new,
          v_new,
          pg_catalog.btrim(coalesce(v_order.details #>> '{customer,email}', '')),
          v_email,
          v_user,
          v_order.id,
          v_address,
          pg_catalog.left(coalesce(p_card_fingerprint, ''), 120),
          v_offer_end
        );
        v_existing := v_new;
        exit;
      exception when unique_violation then
        v_existing := null;
      end;
    end loop;
    if v_existing is not null then
      perform public.christmas_audit('code_issued', v_existing, v_order.id, '{}'::jsonb);
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'status', 'ready',
    'code', coalesce(v_existing, ''),
    'share_url', case
      when coalesce(v_existing, '') = '' then ''
      else 'https://www.lumi24.org/christmas?ref=' || v_existing
    end,
    'reward', v_reward_status
  );
end;
$function$;

create or replace function public.revoke_christmas_reward(
  p_order_reference text,
  p_stripe_reference text,
  p_reason text,
  p_refunded_pence integer default null,
  p_original_pence integer default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ref text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_order_reference, '')));
  v_intent text := pg_catalog.btrim(coalesce(p_stripe_reference, ''));
  v_redemption public.christmas_referral_redemptions%rowtype;
  v_reward public.christmas_referral_rewards%rowtype;
  v_flag text := 'void';
begin
  if p_reason = 'refund_partial' and coalesce(p_refunded_pence, 0) <= 0
     and p_reason is distinct from 'dispute' then
    return pg_catalog.jsonb_build_object('status', 'ignored');
  end if;

  select redemption.* into v_redemption
  from public.christmas_referral_redemptions redemption
  join public."Orders" orders on orders.id = redemption.order_id
  where redemption.status = 'confirmed'
    and (
      (v_intent <> '' and redemption.payment_intent = v_intent)
      or (v_ref ~ '^LW[0-9A-F]{8}$' and pg_catalog.upper(orders.reference) = v_ref)
    )
  order by redemption.confirmed_at desc nulls last
  limit 1
  for update of redemption;

  if v_redemption.id is null then
    perform public.christmas_audit('unmatched_revoke', '', null, pg_catalog.jsonb_build_object(
      'reason', p_reason,
      'reference', v_ref,
      'payment_intent', pg_catalog.left(v_intent, 80)
    ));
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;

  select * into v_reward
  from public.christmas_referral_rewards
  where redemption_id = v_redemption.id
  for update;

  if v_reward.id is null then
    perform public.christmas_audit('revoke_no_reward', '', v_redemption.order_id, pg_catalog.jsonb_build_object('reason', p_reason));
    return pg_catalog.jsonb_build_object('status', 'no_reward', 'order_id', v_redemption.order_id);
  end if;

  if v_reward.status = 'spent' then
    update public.christmas_referral_rewards
    set status = 'spent_needs_review',
        void_reason = pg_catalog.left(coalesce(p_reason, ''), 80),
        refunded_pence = p_refunded_pence,
        original_pence = p_original_pence
    where id = v_reward.id;
    v_flag := 'spent_needs_review';
  elsif v_reward.status in ('available', 'reserved') then
    if v_reward.status = 'reserved' and v_reward.reserved_order_id is not null then
      perform public.release_christmas_for_order(v_reward.reserved_order_id, 'reward_revoked');
    end if;
    update public.christmas_referral_rewards
    set status = 'void',
        reserved_order_id = null,
        void_reason = pg_catalog.left(coalesce(p_reason, ''), 80),
        refunded_pence = p_refunded_pence,
        original_pence = p_original_pence
    where id = v_reward.id
      and status in ('available', 'reserved');
    v_flag := 'void';
  else
    v_flag := v_reward.status;
  end if;

  perform public.christmas_audit('revoked', '', v_redemption.order_id, pg_catalog.jsonb_build_object(
    'reason', p_reason,
    'reward', v_flag,
    'refunded_pence', p_refunded_pence,
    'original_pence', p_original_pence
  ));
  return pg_catalog.jsonb_build_object(
    'status', v_flag,
    'order_id', v_redemption.order_id,
    'code_stays_used', true
  );
end;
$function$;

create or replace function public.christmas_my_codes()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_email text;
  v_key text;
begin
  begin
    v_email := coalesce(auth.jwt()->>'email', '');
  exception when others then
    v_email := '';
  end;
  v_key := public.christmas_email_key(v_email);
  if v_key = '' then
    return pg_catalog.jsonb_build_object('codes', '[]'::jsonb);
  end if;
  if not public.christmas_allow_lookup('account:' || v_key, 'account', 30, interval '1 hour') then
    return pg_catalog.jsonb_build_object('codes', '[]'::jsonb, 'limited', true);
  end if;

  return pg_catalog.jsonb_build_object(
    'codes',
    coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'code', codes.code,
        'share_url', 'https://www.lumi24.org/christmas?ref=' || codes.code
      ) order by codes.created_at desc)
      from public.christmas_referral_codes codes
      where codes.owner_email_key = v_key
    ), '[]'::jsonb)
  );
end;
$function$;

create or replace function public.christmas_lookup_proof(
  p_email text,
  p_reference text,
  p_bucket text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_key text := public.christmas_email_key(p_email);
  v_ref text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_reference, '')));
  v_bucket text := pg_catalog.left(coalesce(nullif(pg_catalog.btrim(p_bucket), ''), 'unknown'), 200);
  v_order public."Orders"%rowtype;
  v_code text;
begin
  if not public.christmas_allow_lookup('ip:' || v_bucket, 'proof', 8, interval '1 hour')
     or (v_key <> '' and not public.christmas_allow_lookup('proof-email:' || v_key, 'proof', 5, interval '1 hour')) then
    return pg_catalog.jsonb_build_object('found', false, 'limited', true);
  end if;

  if v_key = '' or v_ref !~ '^LW[0-9A-F]{8}$' then
    return pg_catalog.jsonb_build_object('found', false);
  end if;

  select * into v_order
  from public."Orders"
  where pg_catalog.upper(reference) = v_ref
    and pg_catalog.lower(coalesce(status, '')) in ('paid', 'packed', 'shipped')
    and public.christmas_email_key(details #>> '{customer,email}') = v_key
  limit 1;

  if v_order.id is null then
    return pg_catalog.jsonb_build_object('found', false);
  end if;

  select code into v_code
  from public.christmas_referral_codes
  where owner_order_id = v_order.id;

  if v_code is null then
    return pg_catalog.jsonb_build_object('found', false);
  end if;

  return pg_catalog.jsonb_build_object(
    'found', true,
    'code', v_code,
    'share_url', 'https://www.lumi24.org/christmas?ref=' || v_code
  );
end;
$function$;

create or replace function public.christmas_admin_report()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_email text;
begin
  begin
    v_email := pg_catalog.lower(pg_catalog.btrim(coalesce(auth.jwt()->>'email', '')));
  exception when others then
    v_email := '';
  end;
  if v_email is distinct from 'luminaweight@gmail.com' then
    return pg_catalog.jsonb_build_object('error', 'not_allowed', 'rows', '[]'::jsonb);
  end if;

  return pg_catalog.jsonb_build_object(
    'rows',
    coalesce((
      select pg_catalog.jsonb_agg(row_data order by created_at desc)
      from (
        select pg_catalog.jsonb_build_object(
          'code', codes.code,
          'owner_email', codes.owner_email,
          'created_at', codes.created_at,
          'expires_at', codes.expires_at,
          'redemption_status', redemption.status,
          'buyer_email_key', redemption.buyer_email_key,
          'order_reference', orders.reference,
          'order_status', orders.status,
          'discount', redemption.discount_amount,
          'flag', redemption.flag,
          'reward_status', reward.status,
          'reward_reason', reward.void_reason,
          'needs_review', reward.status = 'spent_needs_review',
          'refunded_pence', reward.refunded_pence,
          'original_pence', reward.original_pence
        ) as row_data,
        codes.created_at
        from public.christmas_referral_codes codes
        left join public.christmas_referral_redemptions redemption
          on redemption.code_id = codes.id
         and redemption.status in ('held', 'confirmed')
        left join public."Orders" orders on orders.id = redemption.order_id
        left join public.christmas_referral_rewards reward
          on reward.redemption_id = redemption.id
        order by codes.created_at desc
        limit 300
      ) listed
    ), '[]'::jsonb)
  );
end;
$function$;

do $guard$
begin
  if to_regprocedure('public.place_order_before_christmas(jsonb,jsonb,text,text,text)') is null
     and to_regprocedure('public.place_order(jsonb,jsonb,text,text,text)') is not null then
    alter function public.place_order(jsonb, jsonb, text, text, text)
      rename to place_order_before_christmas;
  end if;
end
$guard$;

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
begin
  if to_regprocedure('public.place_order_before_christmas(jsonb,jsonb,text,text,text)') is null then
    raise exception using
      errcode = 'P0001',
      message = 'Checkout is not available.';
  end if;

  v_result := public.place_order_before_christmas(
    p_customer,
    p_items,
    p_delivery_method,
    p_referral_code,
    p_telegram_token
  );

  begin
    return public.apply_christmas_to_order(v_result, p_customer, p_referral_code);
  exception when others then
    return v_result;
  end;
end;
$function$;

revoke all on function public.place_order_before_christmas(jsonb, jsonb, text, text, text)
  from public, anon, authenticated;
grant execute on function public.place_order(jsonb, jsonb, text, text, text)
  to anon, authenticated, service_role;

revoke all on function public.christmas_email_key(text) from public, anon, authenticated;
revoke all on function public.christmas_address_key(jsonb) from public, anon, authenticated;
revoke all on function public.christmas_random_suffix() from public, anon, authenticated;
revoke all on function public.christmas_audit(text, text, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.christmas_allow_lookup(text, text, integer, interval) from public, anon, authenticated;
revoke all on function public.christmas_public_message(text) from public, anon, authenticated;
revoke all on function public.apply_christmas_to_order(jsonb, jsonb, text, timestamp with time zone) from public, anon, authenticated;
revoke all on function public.christmas_restore_order(uuid) from public, anon, authenticated;
revoke all on function public.release_christmas_for_order(uuid, text) from public, anon, authenticated;
revoke all on function public.release_christmas_hold(text, text, text) from public, anon, authenticated;
revoke all on function public.christmas_on_order_cancelled() from public, anon, authenticated;
revoke all on function public.finalise_christmas_referral(uuid, text, text, timestamp with time zone) from public, anon, authenticated;
revoke all on function public.revoke_christmas_reward(text, text, text, integer, integer) from public, anon, authenticated;
revoke all on function public.christmas_lookup_proof(text, text, text) from public, anon, authenticated;
revoke all on function public.christmas_my_codes() from public, anon;
revoke all on function public.christmas_admin_report() from public, anon;

grant execute on function public.finalise_christmas_referral(uuid, text, text, timestamp with time zone) to service_role;
grant execute on function public.release_christmas_hold(text, text, text) to service_role;
grant execute on function public.revoke_christmas_reward(text, text, text, integer, integer) to service_role;
grant execute on function public.christmas_lookup_proof(text, text, text) to service_role;
grant execute on function public.christmas_allow_lookup(text, text, integer, interval) to service_role;
grant execute on function public.christmas_my_codes() to authenticated;
grant execute on function public.christmas_admin_report() to authenticated;
