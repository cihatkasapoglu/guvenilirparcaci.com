begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(20);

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
  where phone_e164 = '90500000001'), false,
  'new firm WhatsApp route starts pending verification');
select is((select id from public.find_whatsapp_firm('90500000001') limit 1),
  '22222222-2222-4222-8222-222222222222'::uuid,
  'firm WhatsApp field matches the sender');
select is((select count(*)::integer from public.find_whatsapp_firm('90500000002')), 0,
  'ordinary contact phone is never used for WhatsApp matching');

update public.firms
set whatsapp = '05500000003'
where id = '22222222-2222-4222-8222-222222222222';

select is((select is_active from public.whatsapp_firm_phone_routes
  where phone_e164 = '90500000001'), false,
  'old WhatsApp route remains inactive after a number change');
select is((select is_active from public.whatsapp_firm_phone_routes
  where phone_e164 = '90500000003'), false,
  'new WhatsApp route requires ownership verification');

select * from finish();
rollback;
