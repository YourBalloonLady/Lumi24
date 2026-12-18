-- Christmas referral fixes for the Lumi24 shop. ONE file for Tim to run once in
-- the Supabase SQL editor on project qketnqhfjfxbqiuqevnh. Run the whole file
-- together. It is safe to run again. This replaces the earlier
-- "03 referral reward fix SQL.sql"; if that was already run, just run this one.
--
-- 1) Own code in the box: if the buyer's own XMAS- code is in the checkout code
--    box, it is still not used, but the order carries on to apply a £15
--    thank-you they have earned, exactly as if the box had been left blank.
--    The incoming code also has spaces removed before it is checked.
-- 2) Same delivery address is allowed (Tim, 18 Dec 2026): a different person
--    (different email) at the same address as the code owner, or at an address
--    that already has paid orders, can use a friend's XMAS- code and gets £15
--    off. When that order is paid, the code owner still gets their £15
--    thank-you.
--    Still blocked: the same email (including Gmail dots and +aliases) or the
--    same signed-in account as the code owner, and a buyer whose own email has
--    already paid for an order. The same payment card as the code owner still
--    withholds the owner's thank-you, as before.
-- Nothing else changes: gift vouchers, totals and the place_order chain are
-- untouched. No orders, codes or rewards are modified by running this file.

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
  v_code text := pg_catalog.regexp_replace(pg_catalog.upper(coalesce(p_code, '')), '[[:space:]]', '', 'g');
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
  v_self_rejected boolean := false;
  v_before_reward jsonb;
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
         or (v_buyer_user is not null and v_saved.owner_user_id is not null and v_saved.owner_user_id = v_buyer_user) then
        -- Same delivery address alone is allowed (Tim, 18 Dec 2026).
        v_reason := 'self';
      elsif exists (
        select 1
        from public."Orders" earlier
        where earlier.id is distinct from v_order.id
          and pg_catalog.lower(coalesce(earlier.status, '')) in ('paid', 'packed', 'shipped')
          and public.christmas_email_key(earlier.details #>> '{customer,email}') = v_buyer_email
          -- An earlier paid order at the same address no longer counts (Tim, 18 Dec 2026).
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
    if v_reason = 'self' then
      -- The buyer entered their own code (for example it was saved when they
      -- opened their own share link). Do not use it, but still let them spend
      -- a £15 thank-you they have earned, exactly as if the box were blank.
      v_self_rejected := true;
    else
      return p_result || pg_catalog.jsonb_build_object(
        'christmas_status', v_reason,
        'christmas_discount', 0,
        'christmas_catalogue_removed', 0,
        'christmas_message', public.christmas_public_message(v_reason)
      );
    end if;
  end if;

  v_before_reward := p_result;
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

  if v_self_rejected and p_result = v_before_reward then
    -- No earned thank-you was applied, so give the same answer as before.
    return p_result || pg_catalog.jsonb_build_object(
      'christmas_status', 'self',
      'christmas_discount', 0,
      'christmas_catalogue_removed', 0,
      'christmas_message', public.christmas_public_message('self')
    );
  end if;

  return p_result;
end;
$function$;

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
    -- Same delivery address alone no longer withholds the reward (Tim, 18 Dec 2026).
    v_self := v_code.owner_email_key = v_email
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
