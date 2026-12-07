-- Automatically provision WhatsApp intake for every firm.
-- Campaigns are created at registration; membership is checked independently by the webhook.
-- Only the dedicated WhatsApp field is routed (never the ordinary contact phone).
create or replace function public.provision_whatsapp_for_firm()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_digits text;
  v_old_digits text;
begin
  insert into public.whatsapp_listing_campaigns
    (firm_id, quota, used_count, usage_date, is_active)
  values
    (new.id, 10, 0, (now() at time zone 'Europe/Istanbul')::date, true)
  on conflict (firm_id) do nothing;

  if tg_op = 'UPDATE' and coalesce(old.whatsapp, '') is distinct from coalesce(new.whatsapp, '') then
    v_old_digits := regexp_replace(coalesce(old.whatsapp, ''), '[^0-9]', '', 'g');
    if left(v_old_digits, 2) = '00' then
      v_old_digits := substr(v_old_digits, 3);
    end if;
    if left(v_old_digits, 1) = '0' and length(v_old_digits) = 11 then
      v_old_digits := '90' || right(v_old_digits, 10);
    elsif length(v_old_digits) = 10 then
      v_old_digits := '90' || v_old_digits;
    end if;

    if v_old_digits ~ '^90[0-9]{10}$' then
      update public.whatsapp_firm_phone_routes
      set is_active = false, updated_at = now()
      where phone_e164 = v_old_digits and firm_id = new.id;
    end if;
  end if;

  v_digits := regexp_replace(coalesce(new.whatsapp, ''), '[^0-9]', '', 'g');
  if left(v_digits, 2) = '00' then
    v_digits := substr(v_digits, 3);
  end if;
  if left(v_digits, 1) = '0' and length(v_digits) = 11 then
    v_digits := '90' || right(v_digits, 10);
  elsif length(v_digits) = 10 then
    v_digits := '90' || v_digits;
  end if;

  if v_digits ~ '^90[0-9]{10}$' and not exists (
    select 1
    from public.firms f
    where f.id <> new.id
      and regexp_replace(coalesce(f.whatsapp, ''), '[^0-9]', '', 'g') in
        (v_digits, '0' || right(v_digits, 10), right(v_digits, 10))
  ) then
    -- New or changed numbers remain inactive until the number itself sends
    -- an inbound WhatsApp message; the webhook then verifies control.
    insert into public.whatsapp_firm_phone_routes
      (phone_e164, firm_id, is_active)
    values (v_digits, new.id, false)
    on conflict (phone_e164) do update
      set updated_at = now()
      where public.whatsapp_firm_phone_routes.firm_id = excluded.firm_id;
  end if;

  return new;
end;
$$;

drop trigger if exists firms_provision_whatsapp_intake on public.firms;
drop trigger if exists firms_update_whatsapp_intake on public.firms;
create trigger firms_provision_whatsapp_intake
after insert on public.firms
for each row execute function public.provision_whatsapp_for_firm();

create trigger firms_update_whatsapp_intake
after update of whatsapp on public.firms
for each row execute function public.provision_whatsapp_for_firm();

revoke all on function public.provision_whatsapp_for_firm() from public, anon, authenticated;
