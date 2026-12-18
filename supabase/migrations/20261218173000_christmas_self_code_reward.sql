-- Christmas referral fix for the Lumi24 shop: let a code owner still spend
-- their earned £15 thank-you when their own code is sitting in the code box.
-- Tim runs this once in the Supabase SQL editor on project qketnqhfjfxbqiuqevnh.
-- Run the whole file together. It is safe to run again.
--
-- What changes:
--   Before: if the buyer's own XMAS- code was in the checkout code box (for
--   example because they once opened their own share link), the code was
--   rejected as "self" and the check stopped there, so a £15 thank-you they
--   had earned from a friend's paid order was not applied.
--   After: a "self" code is still not used, but the order then carries on to
--   the earned-reward step, exactly as if the box had been left blank. If no
--   thank-you is available, the answer is the same as before.
--   The incoming code also has spaces removed before it is checked.
-- Nothing else changes: friend codes, rewards, gift vouchers, totals and the
-- place_order chain (including the gift voucher wrapper) are untouched.
-- No orders, codes or rewards are modified by running this file.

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
