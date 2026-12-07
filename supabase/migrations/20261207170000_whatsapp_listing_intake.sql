-- WhatsApp "İlk 10 İlan Bizden" intake queue.
-- Inbound media remains private until an administrator reviews it.
create table if not exists public.whatsapp_listing_campaigns (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null unique references public.firms(id) on delete cascade,
  quota integer not null default 10 check (quota between 1 and 10),
  used_count integer not null default 0 check (used_count >= 0 and used_count <= quota),
  usage_date date not null default ((now() at time zone 'Asia/Istanbul')::date),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.whatsapp_listing_intakes (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.whatsapp_listing_campaigns(id) on delete cascade,
  firm_id uuid not null references public.firms(id) on delete cascade,
  sender_phone text not null,
  photo_message_id text not null unique,
  title_message_id text unique,
  media_object_key text not null,
  media_mime_type text not null,
  title text,
  listing_id uuid unique references public.listings(id) on delete set null,
  status text not null default 'waiting_title'
    check (status in ('waiting_title','needs_review','ambiguous','expired','rejected','converted')),
  received_at timestamptz not null default now(),
  title_received_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists whatsapp_intakes_firm_status_received_idx
  on public.whatsapp_listing_intakes (firm_id, status, received_at desc);
create index if not exists whatsapp_intakes_campaign_created_idx
  on public.whatsapp_listing_intakes (campaign_id, created_at desc);

alter table public.whatsapp_listing_campaigns enable row level security;
alter table public.whatsapp_listing_intakes enable row level security;

revoke all on public.whatsapp_listing_campaigns from anon, authenticated;
revoke all on public.whatsapp_listing_intakes from anon, authenticated;
grant all on public.whatsapp_listing_campaigns to service_role;
grant all on public.whatsapp_listing_intakes to service_role;

-- Atomic pairing and quota reservation. Only the webhook's service-role client may call this.
create or replace function public.pair_whatsapp_listing_intake(
  p_intake_id uuid,
  p_title text,
  p_title_message_id text
) returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_intake public.whatsapp_listing_intakes%rowtype;
  v_campaign public.whatsapp_listing_campaigns%rowtype;
begin
  if length(trim(coalesce(p_title, ''))) < 5 or length(trim(p_title)) > 65 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_title');
  end if;

  select * into v_intake
  from public.whatsapp_listing_intakes
  where id = p_intake_id
  for update;

  if not found or v_intake.status not in ('waiting_title', 'ambiguous') then
    return jsonb_build_object('ok', false, 'reason', 'not_waiting');
  end if;

  select * into v_campaign
  from public.whatsapp_listing_campaigns
  where id = v_intake.campaign_id
  for update;

  if not found or not v_campaign.is_active then
    return jsonb_build_object('ok', false, 'reason', 'campaign_inactive');
  end if;

  if v_campaign.usage_date <> (now() at time zone 'Asia/Istanbul')::date then
    update public.whatsapp_listing_campaigns
    set used_count = 0, usage_date = (now() at time zone 'Asia/Istanbul')::date, updated_at = now()
    where id = v_campaign.id;
    v_campaign.used_count := 0;
  end if;

  if v_campaign.used_count >= v_campaign.quota then
    return jsonb_build_object('ok', false, 'reason', 'daily_quota_reached');
  end if;

  update public.whatsapp_listing_intakes
  set title = trim(p_title),
      title_message_id = p_title_message_id,
      title_received_at = now(),
      status = 'needs_review',
      updated_at = now()
  where id = p_intake_id;

  update public.whatsapp_listing_campaigns
  set used_count = used_count + 1, updated_at = now()
  where id = v_campaign.id;

  return jsonb_build_object('ok', true, 'used_count', v_campaign.used_count + 1, 'quota', v_campaign.quota);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'reason', 'duplicate_message');
end;
$$;

revoke all on function public.pair_whatsapp_listing_intake(uuid, text, text) from public, anon, authenticated;
grant execute on function public.pair_whatsapp_listing_intake(uuid, text, text) to service_role;

-- Resolve the inbound sender against normalized firm phone fields without loading every firm into the Edge Function.
-- Explicit sender routing takes precedence over duplicate phone numbers on old/test firm records.
create table if not exists public.whatsapp_firm_phone_routes (
  phone_e164 text primary key check (phone_e164 ~ '^90[0-9]{10}alter table public.whatsapp_firm_phone_routes enable row level security;
revoke all on public.whatsapp_firm_phone_routes from public, anon, authenticated;
grant all on public.whatsapp_firm_phone_routes to service_role;

-- The user explicitly confirmed that 0553 738 38 06 belongs to Cihat Hyundai.
insert into public.whatsapp_firm_phone_routes (phone_e164, firm_id, is_active)
select '905537383806', f.id, true
from public.firms f
where lower(trim(f.name)) = 'cihat hyundai' and f.status = 'active'
order by f.created_at desc
limit 1
on conflict (phone_e164) do nothing;

create or replace function public.find_whatsapp_firm(p_sender_phone text)
returns table(id uuid, phone text, whatsapp text, status text)
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  -- An active, explicitly verified route always wins.
  return query
  select f.id, f.phone, f.whatsapp, f.status
  from public.whatsapp_firm_phone_routes r
  join public.firms f on f.id = r.firm_id
  where r.phone_e164 = p_sender_phone
    and r.is_active = true
    and f.status = 'active'
  limit 1;

  if found then
    return;
  end if;

  -- If a route row already claims this number, do not fall back to another
  -- firm. Only its own inactive route may be activated after the matching
  -- firm WhatsApp value proves control in the signed inbound webhook.
  if exists (
    select 1 from public.whatsapp_firm_phone_routes r
    where r.phone_e164 = p_sender_phone
  ) then
    return query
    select f.id, f.phone, f.whatsapp, f.status
    from public.whatsapp_firm_phone_routes r
    join public.firms f on f.id = r.firm_id
    where r.phone_e164 = p_sender_phone
      and r.is_active = false
      and f.status = 'active'
      and exists (
        select 1
        from (select f.whatsapp as value) n
        cross join lateral (
          select regexp_replace(coalesce(n.value, ''), '[^0-9]', '', 'g') as digits
        ) d
        where case
          when length(d.digits) = 12 and left(d.digits, 2) = '90' then d.digits
          when length(d.digits) = 11 and left(d.digits, 1) = '0' then '90' || right(d.digits, 10)
          when length(d.digits) = 10 then '90' || d.digits
          else d.digits
        end = p_sender_phone
      )
    limit 1;
    return;
  end if;

  -- No route exists: allow only one unambiguous active firm WhatsApp match.
  -- The ordinary contact phone is never used for WhatsApp ownership.
  return query
  select f.id, f.phone, f.whatsapp, f.status
  from public.firms f
  where f.status = 'active'
    and exists (
      select 1
      from (select f.whatsapp as value) n
      cross join lateral (
        select regexp_replace(coalesce(n.value, ''), '[^0-9]', '', 'g') as digits
      ) d
      where case
        when length(d.digits) = 12 and left(d.digits, 2) = '90' then d.digits
        when length(d.digits) = 11 and left(d.digits, 1) = '0' then '90' || right(d.digits, 10)
        when length(d.digits) = 10 then '90' || d.digits
        else d.digits
      end = p_sender_phone
    )
  order by f.created_at desc
  limit 2;
end;
$$;

revoke all on function public.find_whatsapp_firm(text) from public, anon, authenticated;
grant execute on function public.find_whatsapp_firm(text) to service_role;

-- Enable daily 10-listing intake for every currently active firm.
-- New firms are provisioned by the webhook on their first eligible message.
insert into public.whatsapp_listing_campaigns (firm_id, quota, used_count, usage_date, is_active)
select f.id, 10, 0, (now() at time zone 'Asia/Istanbul')::date, true
from public.firms f
where f.status = 'active'
on conflict (firm_id) do update
set quota = 10, updated_at = now();


-- Create a private, unpublished listing draft from a matched WhatsApp photo + title.
-- A fixed UUID lets Storage upload and the database write share an idempotent path.
create or replace function public.create_whatsapp_draft_listing(
  p_intake_id uuid,
  p_listing_id uuid,
  p_category_id bigint,
  p_part_type text,
  p_slug text,
  p_object_key text
) returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_intake public.whatsapp_listing_intakes%rowtype;
  v_firm public.firms%rowtype;
begin
  select * into v_intake
  from public.whatsapp_listing_intakes
  where id = p_intake_id
  for update;

  if not found then raise exception 'WhatsApp gelen kaydı bulunamadı.'; end if;
  if v_intake.listing_id is not null then return v_intake.listing_id; end if;
  if v_intake.status <> 'needs_review' or length(trim(coalesce(v_intake.title, ''))) < 5 then
    raise exception 'Kayıt otomatik taslak oluşturmaya uygun değil.';
  end if;
  if p_part_type is null or p_part_type not in ('new','used') then raise exception 'Parça türü geçersiz.'; end if;
  if not exists (select 1 from public.categories where id = p_category_id and is_active) then
    raise exception 'Kategori geçersiz.';
  end if;
  if p_object_key !~ ('^drafts/' || p_listing_id::text || '/[A-Za-z0-9._-]+$') then
    raise exception 'Taslak fotoğraf yolu geçersiz.';
  end if;

  select * into v_firm from public.firms where id = v_intake.firm_id and status = 'active';
  if not found then raise exception 'Aktif firma bulunamadı.'; end if;
  if not exists (
    select 1 from public.memberships m
    where m.firm_id = v_firm.id and m.status = 'active'
      and m.starts_at <= now() and m.ends_at > now()
  ) then raise exception 'Aktif üyelik bulunamadı.'; end if;

  insert into public.listings (
    id, firm_id, category_id, part_type, title, slug, description,
    price_type, price_try, province, district, status
  ) values (
    p_listing_id, v_firm.id, p_category_id, p_part_type, v_intake.title, p_slug,
    'WhatsApp üzerinden otomatik oluşturulan taslaktır. Araç uyumluluğu ve açıklama firma tarafından tamamlanmalıdır.',
    'ask', null, v_firm.province, v_firm.district, 'draft'
  );

  insert into public.listing_images (listing_id, r2_object_key, display_order, is_cover)
  values (p_listing_id, p_object_key, 1, true);

  update public.whatsapp_listing_intakes
  set listing_id = p_listing_id, status = 'converted', updated_at = now()
  where id = p_intake_id;

  return p_listing_id;
end;
$$;

revoke all on function public.create_whatsapp_draft_listing(uuid, uuid, bigint, text, text, text)
  from public, anon, authenticated;
grant execute on function public.create_whatsapp_draft_listing(uuid, uuid, bigint, text, text, text)
  to service_role;


-- Reject an intake and release its daily reservation atomically.
create or replace function public.reject_whatsapp_listing_intake(p_intake_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_intake public.whatsapp_listing_intakes%rowtype;
  v_campaign public.whatsapp_listing_campaigns%rowtype;
  v_today date := (now() at time zone 'Asia/Istanbul')::date;
begin
  select * into v_intake
  from public.whatsapp_listing_intakes
  where id = p_intake_id
  for update;

  if not found or v_intake.status not in ('waiting_title','needs_review','ambiguous') then
    return false;
  end if;

  update public.whatsapp_listing_intakes
  set status = 'rejected', updated_at = now()
  where id = p_intake_id;

  if v_intake.status = 'needs_review' then
    select * into v_campaign
    from public.whatsapp_listing_campaigns
    where id = v_intake.campaign_id
    for update;

    if found and v_campaign.usage_date = v_today and v_campaign.used_count > 0 then
      update public.whatsapp_listing_campaigns
      set used_count = used_count - 1, updated_at = now()
      where id = v_campaign.id;
    end if;
  end if;

  return true;
end;
$$;

revoke all on function public.reject_whatsapp_listing_intake(uuid) from public, anon, authenticated;
grant execute on function public.reject_whatsapp_listing_intake(uuid) to service_role;

),
  firm_id uuid not null references public.firms(id) on delete cascade,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists whatsapp_firm_phone_routes_firm_id_idx
  on public.whatsapp_firm_phone_routes (firm_id);
alter table public.whatsapp_firm_phone_routes enable row level security;
revoke all on public.whatsapp_firm_phone_routes from public, anon, authenticated;
grant all on public.whatsapp_firm_phone_routes to service_role;

-- The user explicitly confirmed that 0553 738 38 06 belongs to Cihat Hyundai.
insert into public.whatsapp_firm_phone_routes (phone_e164, firm_id, is_active)
select '905537383806', f.id, true
from public.firms f
where lower(trim(f.name)) = 'cihat hyundai' and f.status = 'active'
order by f.created_at desc
limit 1
on conflict (phone_e164) do nothing;

create or replace function public.find_whatsapp_firm(p_sender_phone text)
returns table(id uuid, phone text, whatsapp text, status text)
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  -- An active, explicitly verified route always wins.
  return query
  select f.id, f.phone, f.whatsapp, f.status
  from public.whatsapp_firm_phone_routes r
  join public.firms f on f.id = r.firm_id
  where r.phone_e164 = p_sender_phone
    and r.is_active = true
    and f.status = 'active'
  limit 1;

  if found then
    return;
  end if;

  -- If a route row already claims this number, do not fall back to another
  -- firm. Only its own inactive route may be activated after the matching
  -- firm WhatsApp value proves control in the signed inbound webhook.
  if exists (
    select 1 from public.whatsapp_firm_phone_routes r
    where r.phone_e164 = p_sender_phone
  ) then
    return query
    select f.id, f.phone, f.whatsapp, f.status
    from public.whatsapp_firm_phone_routes r
    join public.firms f on f.id = r.firm_id
    where r.phone_e164 = p_sender_phone
      and r.is_active = false
      and f.status = 'active'
      and exists (
        select 1
        from (select f.whatsapp as value) n
        cross join lateral (
          select regexp_replace(coalesce(n.value, ''), '[^0-9]', '', 'g') as digits
        ) d
        where case
          when length(d.digits) = 12 and left(d.digits, 2) = '90' then d.digits
          when length(d.digits) = 11 and left(d.digits, 1) = '0' then '90' || right(d.digits, 10)
          when length(d.digits) = 10 then '90' || d.digits
          else d.digits
        end = p_sender_phone
      )
    limit 1;
    return;
  end if;

  -- No route exists: allow only one unambiguous active firm WhatsApp match.
  -- The ordinary contact phone is never used for WhatsApp ownership.
  return query
  select f.id, f.phone, f.whatsapp, f.status
  from public.firms f
  where f.status = 'active'
    and exists (
      select 1
      from (select f.whatsapp as value) n
      cross join lateral (
        select regexp_replace(coalesce(n.value, ''), '[^0-9]', '', 'g') as digits
      ) d
      where case
        when length(d.digits) = 12 and left(d.digits, 2) = '90' then d.digits
        when length(d.digits) = 11 and left(d.digits, 1) = '0' then '90' || right(d.digits, 10)
        when length(d.digits) = 10 then '90' || d.digits
        else d.digits
      end = p_sender_phone
    )
  order by f.created_at desc
  limit 2;
end;
$$;

revoke all on function public.find_whatsapp_firm(text) from public, anon, authenticated;
grant execute on function public.find_whatsapp_firm(text) to service_role;

-- Enable daily 10-listing intake for every currently active firm.
-- New firms are provisioned by the webhook on their first eligible message.
insert into public.whatsapp_listing_campaigns (firm_id, quota, used_count, usage_date, is_active)
select f.id, 10, 0, (now() at time zone 'Asia/Istanbul')::date, true
from public.firms f
where f.status = 'active'
on conflict (firm_id) do update
set quota = 10, updated_at = now();


-- Create a private, unpublished listing draft from a matched WhatsApp photo + title.
-- A fixed UUID lets Storage upload and the database write share an idempotent path.
create or replace function public.create_whatsapp_draft_listing(
  p_intake_id uuid,
  p_listing_id uuid,
  p_category_id bigint,
  p_part_type text,
  p_slug text,
  p_object_key text
) returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_intake public.whatsapp_listing_intakes%rowtype;
  v_firm public.firms%rowtype;
begin
  select * into v_intake
  from public.whatsapp_listing_intakes
  where id = p_intake_id
  for update;

  if not found then raise exception 'WhatsApp gelen kaydı bulunamadı.'; end if;
  if v_intake.listing_id is not null then return v_intake.listing_id; end if;
  if v_intake.status <> 'needs_review' or length(trim(coalesce(v_intake.title, ''))) < 5 then
    raise exception 'Kayıt otomatik taslak oluşturmaya uygun değil.';
  end if;
  if p_part_type is null or p_part_type not in ('new','used') then raise exception 'Parça türü geçersiz.'; end if;
  if not exists (select 1 from public.categories where id = p_category_id and is_active) then
    raise exception 'Kategori geçersiz.';
  end if;
  if p_object_key !~ ('^drafts/' || p_listing_id::text || '/[A-Za-z0-9._-]+$') then
    raise exception 'Taslak fotoğraf yolu geçersiz.';
  end if;

  select * into v_firm from public.firms where id = v_intake.firm_id and status = 'active';
  if not found then raise exception 'Aktif firma bulunamadı.'; end if;
  if not exists (
    select 1 from public.memberships m
    where m.firm_id = v_firm.id and m.status = 'active'
      and m.starts_at <= now() and m.ends_at > now()
  ) then raise exception 'Aktif üyelik bulunamadı.'; end if;

  insert into public.listings (
    id, firm_id, category_id, part_type, title, slug, description,
    price_type, price_try, province, district, status
  ) values (
    p_listing_id, v_firm.id, p_category_id, p_part_type, v_intake.title, p_slug,
    'WhatsApp üzerinden otomatik oluşturulan taslaktır. Araç uyumluluğu ve açıklama firma tarafından tamamlanmalıdır.',
    'ask', null, v_firm.province, v_firm.district, 'draft'
  );

  insert into public.listing_images (listing_id, r2_object_key, display_order, is_cover)
  values (p_listing_id, p_object_key, 1, true);

  update public.whatsapp_listing_intakes
  set listing_id = p_listing_id, status = 'converted', updated_at = now()
  where id = p_intake_id;

  return p_listing_id;
end;
$$;

revoke all on function public.create_whatsapp_draft_listing(uuid, uuid, bigint, text, text, text)
  from public, anon, authenticated;
grant execute on function public.create_whatsapp_draft_listing(uuid, uuid, bigint, text, text, text)
  to service_role;


-- Reject an intake and release its daily reservation atomically.
create or replace function public.reject_whatsapp_listing_intake(p_intake_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_intake public.whatsapp_listing_intakes%rowtype;
  v_campaign public.whatsapp_listing_campaigns%rowtype;
  v_today date := (now() at time zone 'Asia/Istanbul')::date;
begin
  select * into v_intake
  from public.whatsapp_listing_intakes
  where id = p_intake_id
  for update;

  if not found or v_intake.status not in ('waiting_title','needs_review','ambiguous') then
    return false;
  end if;

  update public.whatsapp_listing_intakes
  set status = 'rejected', updated_at = now()
  where id = p_intake_id;

  if v_intake.status = 'needs_review' then
    select * into v_campaign
    from public.whatsapp_listing_campaigns
    where id = v_intake.campaign_id
    for update;

    if found and v_campaign.usage_date = v_today and v_campaign.used_count > 0 then
      update public.whatsapp_listing_campaigns
      set used_count = used_count - 1, updated_at = now()
      where id = v_campaign.id;
    end if;
  end if;

  return true;
end;
$$;

revoke all on function public.reject_whatsapp_listing_intake(uuid) from public, anon, authenticated;
grant execute on function public.reject_whatsapp_listing_intake(uuid) to service_role;

