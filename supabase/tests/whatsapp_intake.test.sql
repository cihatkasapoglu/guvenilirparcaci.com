begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);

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

select * from finish();
rollback;
