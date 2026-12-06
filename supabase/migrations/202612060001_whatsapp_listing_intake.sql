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

-- Atomic pairing and quota reservation. Only the webhook's service-role client may call this.
create or replace function public.pair_whatsapp_listing_intake(
  p_intake_id uuid,
  p_title text,
  p_title_message_id text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_intake public.whatsapp_listing_intakes%rowtype;
  v_campaign public.whatsapp_listing_campaigns%rowtype;
begin
  if length(trim(coalesce(p_title, ''))) < 2 or length(trim(p_title)) > 65 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_title');
  end if;

  select * into v_intake
  from public.whatsapp_listing_intakes
  where id = p_intake_id
  for update;

  if not found or v_intake.status <> 'waiting_title' then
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

-- Enable daily 10-listing intake for every currently active firm.
-- New firms are provisioned by the webhook on their first eligible message.
insert into public.whatsapp_listing_campaigns (firm_id, quota, used_count, usage_date, is_active)
select f.id, 10, 0, (now() at time zone 'Asia/Istanbul')::date, true
from public.firms f
where f.status = 'active'
on conflict (firm_id) do update
set quota = 10, is_active = true, updated_at = now();
