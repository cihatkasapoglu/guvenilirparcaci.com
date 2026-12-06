-- Automatically provision WhatsApp intake for every newly registered firm.
-- Campaigns are created at firm registration; membership is still checked by the webhook.
-- Phone routing is created only when the normalized number belongs to one firm.
create or replace function public.provision_whatsapp_for_new_firm()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_raw text;
  v_digits text;
  v_phone text;
begin
  insert into public.whatsapp_listing_campaigns
    (firm_id, quota, used_count, usage_date, is_active)
  values
    (new.id, 10, 0, (now() at time zone 'Europe/Istanbul')::date, true)
  on conflict (firm_id) do nothing;

  foreach v_raw in array array[new.phone, new.whatsapp]
  loop
    if coalesce(trim(v_raw), '') = '' then
      continue;
    end if;

    v_digits := regexp_replace(v_raw, '[^0-9]', '', 'g');
    if left(v_digits, 2) = '00' then
      v_digits := substr(v_digits, 3);
    end if;
    if left(v_digits, 1) = '0' and length(v_digits) = 11 then
      v_digits := '90' || right(v_digits, 10);
    elsif length(v_digits) = 10 then
      v_digits := '90' || v_digits;
    end if;

    if v_digits !~ '^90[0-9]{10}$' then
      continue;
    end if;

    -- Do not create a route if another firm already has this number in either field.
    if exists (
      select 1
      from public.firms f
      cross join lateral unnest(array[f.phone, f.whatsapp]) as n(value)
      where f.id <> new.id
        and case
          when left(regexp_replace(coalesce(n.value, ''), '[^0-9]', '', 'g'), 2) = '00'
            then substr(regexp_replace(coalesce(n.value, ''), '[^0-9]', '', 'g'), 3)
          when left(regexp_replace(coalesce(n.value, ''), '[^0-9]', '', 'g'), 1) = '0'
               and length(regexp_replace(coalesce(n.value, ''), '[^0-9]', '', 'g')) = 11
            then '90' || right(regexp_replace(coalesce(n.value, ''), '[^0-9]', '', 'g'), 10)
          when length(regexp_replace(coalesce(n.value, ''), '[^0-9]', '', 'g')) = 10
            then '90' || regexp_replace(coalesce(n.value, ''), '[^0-9]', '', 'g')
          else regexp_replace(coalesce(n.value, ''), '[^0-9]', '', 'g')
        end = v_digits
    ) then
      continue;
    end if;

    insert into public.whatsapp_firm_phone_routes
      (phone_e164, firm_id, is_active)
    values
      (v_digits, new.id, true)
    on conflict (phone_e164) do nothing;
  end loop;

  return new;
end;
$$;

drop trigger if exists firms_provision_whatsapp_intake on public.firms;
create trigger firms_provision_whatsapp_intake
after insert on public.firms
for each row execute function public.provision_whatsapp_for_new_firm();

revoke all on function public.provision_whatsapp_for_new_firm() from public, anon, authenticated;
