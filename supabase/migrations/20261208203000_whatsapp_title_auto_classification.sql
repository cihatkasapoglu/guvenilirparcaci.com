create or replace function public.create_whatsapp_draft_listing(
  p_intake_id uuid,
  p_listing_id uuid,
  p_category_id bigint,
  p_subcategory_id bigint,
  p_vehicle_model_id bigint,
  p_part_type text,
  p_slug text,
  p_object_key text
)
returns uuid
language plpgsql
set search_path = public
as $function$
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
  if p_part_type is null or p_part_type not in ('new','used') then
    raise exception 'Parça türü geçersiz.';
  end if;
  if not exists (
    select 1 from public.categories
    where id = p_category_id and (is_active or slug = 'yonetici-secimi-bekliyor')
  ) then raise exception 'Kategori geçersiz.'; end if;

  if p_subcategory_id is not null and not exists (
    select 1 from public.subcategories
    where id = p_subcategory_id and category_id = p_category_id and is_active = true
  ) then raise exception 'Alt kategori seçimi geçersiz.'; end if;

  if p_vehicle_model_id is not null and not exists (
    select 1
    from public.vehicle_models vm
    join public.vehicle_brands vb on vb.id = vm.brand_id
    where vm.id = p_vehicle_model_id and vm.is_active = true and vb.is_active = true
  ) then raise exception 'Araç modeli seçimi geçersiz.'; end if;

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
    id, firm_id, category_id, subcategory_id, part_type, title, slug, description,
    price_type, price_try, province, district, status
  ) values (
    p_listing_id, v_firm.id, p_category_id, p_subcategory_id, p_part_type,
    v_intake.title, p_slug, v_intake.title,
    'ask', null, v_firm.province, v_firm.district, 'draft'
  );

  insert into public.listing_images (listing_id, r2_object_key, display_order, is_cover)
  values (p_listing_id, p_object_key, 1, true);

  if p_vehicle_model_id is not null then
    insert into public.listing_vehicle_compatibilities (
      listing_id, vehicle_model_id, year_from, year_to
    ) values (
      p_listing_id, p_vehicle_model_id, 2000, 2027
    );
  end if;

  update public.whatsapp_listing_intakes
  set listing_id = p_listing_id, status = 'converted', updated_at = now()
  where id = p_intake_id;

  return p_listing_id;
end;
$function$;

revoke all on function public.create_whatsapp_draft_listing(uuid,uuid,bigint,bigint,bigint,text,text,text) from public, anon, authenticated;
grant execute on function public.create_whatsapp_draft_listing(uuid,uuid,bigint,bigint,bigint,text,text,text) to service_role;
