begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(26);

select has_table('public', 'whatsapp_listing_campaigns', 'daily campaign table exists');
select has_table('public', 'whatsapp_listing_intakes', 'private intake queue exists');
select has_table('public', 'whatsapp_firm_phone_routes', 'firm phone routing table exists');

select ok((select relrowsecurity from pg_class where oid = 'public.whatsapp_listing_campaigns'::regclass),
  'campaign table has row level security enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.whatsapp_listing_intakes'::regclass),
  'intake table has row level security enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.whatsapp_firm_phone_routes'::regclass),
  'phone routes table has row level security enabled');

select ok(not has_table_privilege('anon', 'public.whatsapp_listing_intakes', 'SELECT'),
  'anonymous users cannot read private intake rows');
select ok(not has_function_privilege('anon', 'public.find_whatsapp_firm(text)', 'EXECUTE'),
  'anonymous users cannot execute the firm lookup function');
select ok(has_function_privilege('service_role', 'public.find_whatsapp_firm(text)', 'EXECUTE'),
  'webhook service role can execute the firm lookup function');

select ok(exists (
  select 1 from pg_indexes
  where schemaname = 'public'
    and tablename = 'whatsapp_firm_phone_routes'
    and indexname = 'whatsapp_firm_phone_routes_firm_id_idx'
), 'firm route foreign key has a supporting index');

select ok((select prosecdef from pg_proc where oid = 'public.provision_whatsapp_for_firm()'::regprocedure),
  'firm provisioning trigger is security definer');
select ok((select proconfig @> ARRAY['search_path=pg_catalog, public, pg_temp']
  from pg_proc where oid = 'public.provision_whatsapp_for_firm()'::regprocedure),
  'firm provisioning trigger uses a hardened search path');

select ok(exists (
  select 1 from pg_trigger
  where tgrelid = 'public.firms'::regclass
    and tgname = 'firms_provision_whatsapp_intake'
    and not tgisinternal
), 'new firms automatically receive WhatsApp intake provisioning');
select ok(exists (
  select 1 from pg_trigger
  where tgrelid = 'public.firms'::regclass
    and tgname = 'firms_update_whatsapp_intake'
    and not tgisinternal
), 'WhatsApp number changes update the verified route');

insert into auth.users (id, aud, role, email)
values (
  '11111111-1111-4111-8111-111111111111',
  'authenticated',
  'authenticated',
  'whatsapp-intake-test@example.invalid'
);

insert into public.firms (
  id, owner_user_id, name, slug, contact_name, phone, whatsapp, email,
  tax_or_identity_number, province, district, address
) values (
  '22222222-2222-4222-8222-222222222222',
  '11111111-1111-4111-8111-111111111111',
  'WhatsApp Intake Test',
  'whatsapp-intake-test',
  'Test Owner',
  '05500000002',
  '05500000001',
  'whatsapp-intake-firm@example.invalid',
  '9999999999',
  'Ankara',
  'Çankaya',
  'Test adresi'
);

select is((select count(*)::integer from public.whatsapp_listing_campaigns
  where firm_id = '22222222-2222-4222-8222-222222222222'), 1,
  'new firm automatically receives a daily listing campaign');
select is((select is_active from public.whatsapp_firm_phone_routes
  where phone_e164 = '905500000001'), false,
  'new firm WhatsApp route starts pending verification');
select is((select id from public.find_whatsapp_firm('905500000001') limit 1),
  '22222222-2222-4222-8222-222222222222'::uuid,
  'firm WhatsApp field matches the sender');
select is((select count(*)::integer from public.find_whatsapp_firm('905500000002')), 0,
  'ordinary contact phone is never used for WhatsApp matching');

update public.firms
set whatsapp = '05500000003'
where id = '22222222-2222-4222-8222-222222222222';

select is((select is_active from public.whatsapp_firm_phone_routes
  where phone_e164 = '905500000001'), false,
  'old WhatsApp route remains inactive after a number change');
select is((select is_active from public.whatsapp_firm_phone_routes
  where phone_e164 = '905500000003'), false,
  'new WhatsApp route requires ownership verification');

insert into public.whatsapp_listing_intakes (
  id, campaign_id, firm_id, sender_phone, photo_message_id, media_object_key, media_mime_type
)
select
  '33333333-3333-4333-8333-333333333333'::uuid,
  campaign.id,
  firm.id,
  '905500000001',
  'wamid.whatsapp-test-photo-1',
  'whatsapp-intake/22222222-2222-4222-8222-222222222222/test-photo-1.jpg',
  'image/jpeg'
from public.whatsapp_listing_campaigns campaign
join public.firms firm on firm.id = campaign.firm_id
where firm.id = '22222222-2222-4222-8222-222222222222';

select is((public.pair_whatsapp_listing_intake(
  '33333333-3333-4333-8333-333333333333',
  'Hyundai test motor komple',
  'wamid.whatsapp-test-title-1'
)->>'ok')::boolean, true, 'valid photo and title pair is accepted');
select is((select status from public.whatsapp_listing_intakes
  where id = '33333333-3333-4333-8333-333333333333'), 'needs_review',
  'paired intake enters administrator review');
select is((select used_count from public.whatsapp_listing_campaigns
  where firm_id = '22222222-2222-4222-8222-222222222222'), 1,
  'successful pair atomically consumes one daily slot');
select is(public.reject_whatsapp_listing_intake(
  '33333333-3333-4333-8333-333333333333'
), true, 'administrator can reject a paired intake');
select is((select used_count from public.whatsapp_listing_campaigns
  where firm_id = '22222222-2222-4222-8222-222222222222'), 0,
  'same-day rejection releases the reserved daily slot');

update public.whatsapp_listing_campaigns
set used_count = quota
where firm_id = '22222222-2222-4222-8222-222222222222';

insert into public.whatsapp_listing_intakes (
  id, campaign_id, firm_id, sender_phone, photo_message_id, media_object_key, media_mime_type
)
select
  '44444444-4444-4444-8444-444444444444'::uuid,
  campaign.id,
  firm.id,
  '905500000003',
  'wamid.whatsapp-test-photo-2',
  'whatsapp-intake/22222222-2222-4222-8222-222222222222/test-photo-2.jpg',
  'image/jpeg'
from public.whatsapp_listing_campaigns campaign
join public.firms firm on firm.id = campaign.firm_id
where firm.id = '22222222-2222-4222-8222-222222222222';

select is((public.pair_whatsapp_listing_intake(
  '44444444-4444-4444-8444-444444444444',
  'Hyundai test second motor',
  'wamid.whatsapp-test-title-2'
)->>'reason'), 'daily_quota_reached',
  'the eleventh listing is rejected when the daily quota is full');

select * from finish();
rollback;
