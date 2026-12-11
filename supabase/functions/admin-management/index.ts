import { createClient } from "npm:@supabase/supabase-js@2";

const origin = Deno.env.get("SITE_ORIGIN") ?? "https://guvenilirparcaci.com";
const cors = {
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function adminMoveDraftImagesToPublic(admin: any, listingId: string) {
  const { data: images, error } = await admin.from("listing_images")
    .select("id,r2_object_key").eq("listing_id", listingId);
  if (error) throw new Error("Fotoğraf kayıtları okunamadı: " + error.message);
  if (!images?.length || images.length > 5) throw new Error("İlanın 1-5 fotoğrafı olmalıdır.");
  for (const image of images) {
    const key = String(image.r2_object_key ?? "");
    if (key.startsWith("listings/" + listingId + "/")) continue;
    if (!key.startsWith("drafts/" + listingId + "/")) throw new Error("Fotoğrafın taslak depolama yolu geçersiz.");
    const publicKey = key.replace(/^drafts\//, "listings/");
    const { data: file, error: downloadError } = await admin.storage.from("site-images-drafts").download(key);
    if (downloadError || !file) throw new Error("Taslak fotoğrafı okunamadı: " + key);
    const { error: uploadError } = await admin.storage.from("site-images").upload(publicKey, file, {
      contentType: file.type || "image/jpeg", upsert: true,
    });
    if (uploadError) throw new Error("Fotoğraf yayın alanına aktarılamadı: " + uploadError.message);
    const { error: updateError } = await admin.from("listing_images").update({ r2_object_key: publicKey })
      .eq("id", image.id).eq("listing_id", listingId);
    if (updateError) {
      await admin.storage.from("site-images").remove([publicKey]);
      throw new Error("Fotoğraf kaydı güncellenemedi: " + updateError.message);
    }
    const { error: removeError } = await admin.storage.from("site-images-drafts").remove([key]);
    if (removeError) console.error("[admin-management] private photo cleanup failed:", key, removeError);
  }
}
async function adminMovePublicImagesToDraft(admin: any, listingId: string) {
  const { data: images, error } = await admin.from("listing_images")
    .select("id,r2_object_key").eq("listing_id", listingId);
  if (error) throw new Error("Fotoğraf kayıtları okunamadı: " + error.message);
  for (const image of images ?? []) {
    const key = String(image.r2_object_key ?? "");
    if (!key.startsWith("listings/" + listingId + "/")) continue;
    const draftKey = key.replace(/^listings\//, "drafts/");
    const { data: file, error: downloadError } = await admin.storage.from("site-images").download(key);
    if (downloadError || !file) throw new Error("Yayın fotoğrafı taslak alana geri alınamadı: " + key);
    const { error: uploadError } = await admin.storage.from("site-images-drafts").upload(draftKey, file, {
      contentType: file.type || "image/jpeg", upsert: true,
    });
    if (uploadError) throw new Error("Fotoğraf taslak alana geri alınamadı: " + uploadError.message);
    const { error: updateError } = await admin.from("listing_images").update({ r2_object_key: draftKey })
      .eq("id", image.id).eq("listing_id", listingId);
    if (updateError) throw new Error("Fotoğraf kaydı taslak alana döndürülemedi: " + updateError.message);
    await admin.storage.from("site-images").remove([key]);
  }
}


Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return json({ error: "Yönetici girişi gereklidir." }, 401);
    const url = Deno.env.get("SUPABASE_URL");
    const anon = Deno.env.get("SUPABASE_ANON_KEY");
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anon || !service) return json({ error: "Sunucu ayarları tamamlanmamış." }, 500);

    const session = createClient(url, anon, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await session.auth.getUser(authorization.slice(7));
    const user = authData.user;
    if (authError || !user?.email_confirmed_at) return json({ error: "Doğrulanmış yönetici hesabıyla giriş yapın." }, 403);

    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: adminRow, error: adminError } = await admin.from("admin_users")
      .select("user_id").eq("user_id", user.id).maybeSingle();
    if (adminError || !adminRow) return json({ error: "Bu hesap yönetici olarak yetkilendirilmemiş." }, 403);

    const body = await req.json();
    const action = body.action;
    const page = Math.max(1, Math.min(10000, Number(body.page) || 1));
    const pageSize = Math.max(1, Math.min(50, Number(body.pageSize) || 20));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    if (action === "firm_detail") {
      if (typeof body.firmId !== "string" || !body.firmId) return json({ error: "Firma numarası gereklidir." }, 400);
      const { data, error } = await admin.from("firms")
        .select("id,name,contact_name,tax_or_identity_number,phone,whatsapp,email,province,district,address,description,status,created_at,email_verified_at")
        .eq("id", body.firmId).maybeSingle();
      if (error || !data) return json({ error: "Firma bilgileri alınamadı." }, 404);
      return json({ success: true, data });
    }

    if (action === "whatsapp_intakes") {
      const { data, error, count } = await admin.from("whatsapp_listing_intakes")
        .select("id,firm_id,sender_phone,title,status,received_at,media_object_key,campaign_id,listing_id,firms(name)", { count: "exact" })
        .order("received_at", { ascending: false }).range(from, to);
      if (error) return json({ error: "WhatsApp gelen ilanları alınamadı." }, 500);
      const { data: campaigns, error: campaignError } = await admin.from("whatsapp_listing_campaigns")
        .select("firm_id,quota,used_count,usage_date,is_active");
      if (campaignError) return json({ error: "Günlük WhatsApp kotası okunamadı." }, 500);
      const campaignByFirm = new Map((campaigns ?? []).map((c: any) => [c.firm_id, c]));
      const turkeyDate = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit",
      }).format(new Date());
      const listingIds = (data ?? []).map((item: any) => item.listing_id).filter(Boolean);
      let listingById = new Map<string, any>();
      let photoByListing = new Map<string, string>();
      if (listingIds.length) {
        const { data: listings, error: listingError } = await admin.from("listings")
          .select("id,listing_number,title,status,price_type,price_try,view_count,province,district,firms(name)")
          .in("id", listingIds);
        if (listingError) return json({ error: "WhatsApp ilan detayları alınamadı." }, 500);
        listingById = new Map((listings ?? []).map((listing: any) => [listing.id, listing]));
        const { data: images, error: imageError } = await admin.from("listing_images")
          .select("listing_id,r2_object_key,display_order").in("listing_id", listingIds)
          .order("display_order", { ascending: true });
        if (imageError) return json({ error: "WhatsApp ilan fotoğrafları alınamadı." }, 500);
        for (const photo of images ?? []) {
          if (photoByListing.has(photo.listing_id)) continue;
          const key = String(photo.r2_object_key ?? "");
          if (key.startsWith("listings/")) {
            const { data: publicData } = admin.storage.from("site-images").getPublicUrl(key);
            if (publicData?.publicUrl) photoByListing.set(photo.listing_id, publicData.publicUrl);
          } else if (key.startsWith("drafts/")) {
            const { data: signed } = await admin.storage.from("site-images-drafts").createSignedUrl(key, 900);
            if (signed?.signedUrl) photoByListing.set(photo.listing_id, signed.signedUrl);
          }
        }
      }
      const rows = await Promise.all((data ?? []).map(async (item: any) => {
        let photoUrl = item.listing_id ? photoByListing.get(item.listing_id) ?? null : null;
        if (!photoUrl && item.media_object_key) {
          const { data: signed } = await admin.storage.from("site-images-drafts")
            .createSignedUrl(item.media_object_key, 900);
          photoUrl = signed?.signedUrl ?? null;
        }
        const campaign: any = campaignByFirm.get(item.firm_id);
        const usedToday = campaign?.usage_date === turkeyDate ? campaign.used_count : 0;
        return { ...item, listing: item.listing_id ? listingById.get(item.listing_id) ?? null : null,
          photo_url: photoUrl, daily_used: usedToday, daily_quota: campaign?.quota ?? 10,
          campaign_active: campaign?.is_active ?? false };
      }));
      return json({ success: true, data: rows, total: count ?? 0, page, pageSize });
    }

    if (action === "whatsapp_intake_detail") {
      if (typeof body.intakeId !== "string") return json({ error: "WhatsApp kayıt numarası gereklidir." }, 400);
      const { data, error } = await admin.from("whatsapp_listing_intakes")
        .select("id,title,status").eq("id", body.intakeId).maybeSingle();
      if (error || !data) return json({ error: "WhatsApp kaydı bulunamadı." }, 404);
      return json({ success: true, data });
    }

    if (action === "set_whatsapp_intake_title") {
      const intakeId = typeof body.intakeId === "string" ? body.intakeId : "";
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!intakeId || title.length < 5 || title.length > 65) {
        return json({ error: "Başlık 5-65 karakter arasında olmalıdır." }, 400);
      }
      const { data: intake, error: readError } = await admin.from("whatsapp_listing_intakes")
        .select("id,status,listing_id").eq("id", intakeId).maybeSingle();
      if (readError || !intake) return json({ error: "WhatsApp kaydı bulunamadı." }, 404);
      if (intake.listing_id || !["waiting_title", "ambiguous"].includes(intake.status)) {
        return json({ error: "Bu kayıt için başlık girilemez." }, 409);
      }
      const { data: paired, error: pairError } = await admin.rpc("pair_whatsapp_listing_intake", {
        p_intake_id: intake.id, p_title: title, p_title_message_id: "admin:" + crypto.randomUUID(),
      });
      if (pairError) return json({ error: "Başlık kaydedilemedi." }, 500);
      if (!paired?.ok) return json({ error: "Başlık kaydedilemedi: " + (paired?.reason || "işlem başarısız") }, 409);
      await admin.from("admin_logs").insert({
        admin_user_id: user.id, action: "whatsapp_intake_title_set",
        target_type: "whatsapp_listing_intake", target_id: intake.id, details: { title },
      });
      return json({ success: true });
    }

    if (action === "update_whatsapp_listing_title") {
      const intakeId = typeof body.intakeId === "string" ? body.intakeId : "";
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!intakeId || title.length < 5 || title.length > 65) {
        return json({ error: "Başlık 5-65 karakter arasında olmalıdır." }, 400);
      }

      const { data: intake, error: intakeReadError } = await admin.from("whatsapp_listing_intakes")
        .select("id,listing_id").eq("id", intakeId).maybeSingle();
      if (intakeReadError || !intake) return json({ error: "WhatsApp kaydı bulunamadı." }, 404);
      if (!intake.listing_id) return json({ error: "Bu WhatsApp kaydına bağlı ilan bulunamadı." }, 409);

      const { data: listing, error: listingReadError } = await admin.from("listings")
        .select("id,slug,title,description,listing_number")
        .eq("id", intake.listing_id).maybeSingle();
      if (listingReadError || !listing) return json({ error: "İlan bulunamadı." }, 404);

      const suffix = String(listing.slug ?? "").split("-").pop() || crypto.randomUUID().slice(0, 8);
      const slugBase = title.toLocaleLowerCase("tr-TR")
        .replaceAll("ı", "i").replaceAll("ğ", "g").replaceAll("ü", "u")
        .replaceAll("ş", "s").replaceAll("ö", "o").replaceAll("ç", "c")
        .normalize("NFD").replace(/[\\u0300-\\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 90);
      const nextSlug = (slugBase || "whatsapp-ilan") + "-" + suffix;

      const { error: listingUpdateError } = await admin.from("listings")
        .update({ title, description: title, slug: nextSlug })
        .eq("id", listing.id);
      if (listingUpdateError) return json({ error: "İlan başlığı güncellenemedi: " + listingUpdateError.message }, 500);

      const { error: intakeUpdateError } = await admin.from("whatsapp_listing_intakes")
        .update({ title, updated_at: new Date().toISOString() })
        .eq("id", intake.id);
      if (intakeUpdateError) {
        await admin.from("listings")
          .update({ title: listing.title, description: listing.description, slug: listing.slug })
          .eq("id", listing.id);
        return json({ error: "WhatsApp kayıt başlığı güncellenemedi." }, 500);
      }

      await admin.from("admin_logs").insert({
        admin_user_id: user.id, action: "whatsapp_listing_title_updated",
        target_type: "listing", target_id: listing.id,
        details: { intake_id: intake.id, previous_title: listing.title, title },
      });

      const githubToken = Deno.env.get("GITHUB_SEO_TOKEN");
      if (githubToken) {
        try {
          const response = await fetch(
            "https://api.github.com/repos/cihatkasapoglu/guvenilirparcaci.com/actions/workflows/generate-seo-listings.yml/dispatches",
            {
              method: "POST",
              headers: {
                "Authorization": "Bearer " + githubToken,
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ ref: "main" }),
            },
          );
          if (!response.ok) console.error("[admin-management] SEO refresh after WhatsApp title edit failed:", response.status, await response.text());
        } catch (dispatchError) {
          console.error("[admin-management] SEO refresh after WhatsApp title edit failed:", dispatchError);
        }
      }

      return json({ success: true, listingId: listing.id, title });
    }

    if (action === "whatsapp_intake_categories") {
      const { data, error } = await admin.from("categories")
        .select("id,name").eq("is_active", true).order("sort_order").order("name");
      if (error) return json({ error: "Kategoriler alınamadı." }, 500);
      return json({ success: true, data: data ?? [] });
    }

    if (action === "convert_whatsapp_intake") {
      const intakeId = typeof body.intakeId === "string" ? body.intakeId : "";
      const categoryId = Number(body.categoryId);
      const partType = body.partType;
      if (!intakeId || !Number.isInteger(categoryId) || !["new", "used"].includes(partType)) {
        return json({ error: "Kategori ve parça türü seçilmelidir." }, 400);
      }
      const { data: intake, error: intakeError } = await admin.from("whatsapp_listing_intakes")
        .select("id,firm_id,title,photo_message_id,media_object_key,media_mime_type,status,listing_id")
        .eq("id", intakeId).maybeSingle();
      if (intakeError || !intake) return json({ error: "WhatsApp kaydı bulunamadı." }, 404);
      if (intake.listing_id) return json({ success: true, listingId: intake.listing_id });
      if (intake.status !== "needs_review" || !intake.title || intake.title.length < 5) {
        return json({ error: "Bu kayıt henüz taslak ilana dönüştürülemez." }, 400);
      }
      const extension = intake.media_mime_type === "image/png" ? "png"
        : intake.media_mime_type === "image/webp" ? "webp" : "jpg";
      const objectKey = `drafts/${intake.id}/${intake.photo_message_id}.${extension}`;
      const { data: photo, error: photoError } = await admin.storage
        .from("site-images-drafts").download(intake.media_object_key);
      if (photoError || !photo) return json({ error: "WhatsApp fotoğrafı okunamadı." }, 500);
      const { error: uploadError } = await admin.storage.from("site-images-drafts")
        .upload(objectKey, photo, { contentType: intake.media_mime_type, upsert: false });
      if (uploadError && !String(uploadError.message).toLowerCase().includes("already exists")) {
        return json({ error: "Fotoğraf taslak alana aktarılamadı." }, 500);
      }
      const slugBase = String(intake.title).toLocaleLowerCase("tr-TR")
        .replaceAll("ı", "i").replaceAll("ğ", "g").replaceAll("ü", "u")
        .replaceAll("ş", "s").replaceAll("ö", "o").replaceAll("ç", "c")
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 90);
      const { data: listingId, error: createError } = await admin.rpc("create_whatsapp_draft_listing", {
        p_intake_id: intake.id, p_listing_id: intake.id, p_category_id: categoryId,
        p_part_type: partType, p_slug: (slugBase || "whatsapp-ilan") + "-" + crypto.randomUUID().slice(0, 8),
        p_object_key: objectKey,
      });
      if (createError) {
        // Keep the private object: a network timeout may hide a committed RPC.
        // The deterministic intake/listing UUID makes a retry safe.
        return json({ error: createError.message || "Taslak ilan oluşturulamadı." }, 400);
      }
      await admin.storage.from("site-images-drafts").remove([intake.media_object_key]);
      await admin.from("admin_logs").insert({
        admin_user_id: user.id, action: "whatsapp_intake_converted",
        target_type: "listing", target_id: listingId, details: { intake_id: intake.id, category_id: categoryId, part_type: partType },
      });
      return json({ success: true, listingId });
    }

    if (action === "reject_whatsapp_intake") {
      if (typeof body.intakeId !== "string") return json({ error: "Gelen kayıt numarası gereklidir." }, 400);
      const { data: rejected, error: rejectError } = await admin.rpc(
        "reject_whatsapp_listing_intake", { p_intake_id: body.intakeId },
      );
      if (rejectError) return json({ error: "Gelen kayıt reddedilemedi." }, 500);
      if (!rejected) return json({ error: "Bu kayıt başka bir işlem tarafından zaten güncellendi." }, 409);
      await admin.from("admin_logs").insert({
        admin_user_id: user.id, action: "whatsapp_intake_rejected",
        target_type: "whatsapp_listing_intake", target_id: body.intakeId, details: {},
      });
      return json({ success: true });
    }

    if (action === "dashboard") {
      const [firms, listings, pendingPayments, complaints, memberships, users, favorites, views] = await Promise.all([
        admin.from("firms").select("id", { count: "exact", head: true }),
        admin.from("listings").select("id", { count: "exact", head: true }),
        admin.from("payment_notifications").select("id", { count: "exact", head: true }).eq("status", "pending"),
        admin.from("complaints").select("id", { count: "exact", head: true }).in("status", ["new", "reviewing"]),
        admin.from("memberships").select("id", { count: "exact", head: true }).eq("status", "active").gt("ends_at", new Date().toISOString()),
        admin.from("profiles").select("id", { count: "exact", head: true }),
        admin.from("favorites").select("listing_id", { count: "exact", head: true }),
        admin.from("listing_views").select("id", { count: "exact", head: true }),
      ]);
      const failed = [firms,listings,pendingPayments,complaints,memberships,users,favorites,views].find(x=>x.error);
      if (failed) return json({ error: "Gösterge paneli istatistikleri alınamadı." }, 500);
      return json({ success: true, stats: {
        firms: firms.count ?? 0, listings: listings.count ?? 0,
        pendingPayments: pendingPayments.count ?? 0, openComplaints: complaints.count ?? 0,
        activeMemberships: memberships.count ?? 0, users: users.count ?? 0,
        favorites: favorites.count ?? 0, views: views.count ?? 0,
      }});
    }

    if (action === "membership_reminders") {
      const cutoff = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      const { data, error } = await admin.from("memberships")
        .select("id,firm_id,ends_at,status,firms(name,phone,whatsapp),packages(name)")
        .eq("status", "active").not("ends_at", "is", null)
        .lte("ends_at", cutoff).order("ends_at", { ascending: true }).limit(500);
      if (error) return json({ error: "Üyelik hatırlatma listesi alınamadı." }, 500);
      return json({ success: true, data: data ?? [], total: (data ?? []).length });
    }

    if (action === "list") {
      const kind = body.kind;
      let query: any;
      if (kind === "firms") query = admin.from("firms").select("id,name,slug,email,phone,province,district,status,created_at", { count: "exact" }).order("created_at", { ascending: false });
      else if (kind === "payments") query = admin.from("payment_notifications").select("id,firm_id,package_id,membership_id,sender_name,amount_try,status,submitted_at,admin_note,firms(name),packages(name,listing_quota,price_try)", { count: "exact" }).order("submitted_at", { ascending: false });
      else if (kind === "complaints") query = admin.from("complaints").select("id,listing_id,email,reason,explanation,status,admin_note,created_at", { count: "exact" }).order("created_at", { ascending: false });
      else if (kind === "listings") query = admin.from("listings").select("id,listing_number,firm_id,title,slug,status,province,district,price_try,price_type,view_count,created_at,expires_at,firms(name)", { count: "exact" }).order("created_at", { ascending: false });
      else if (kind === "packages") query = admin.from("packages").select("id,name,listing_quota,price_try,duration_days,is_active", { count: "exact" }).order("listing_quota");
      else if (kind === "featured") query = admin.from("featured_listings").select("id,listing_id,price_try,duration_days,starts_at,ends_at,payment_status,status,created_at,listings(title)", { count: "exact" }).order("created_at", { ascending: false });
      else return json({ error: "Liste türü geçersiz." }, 400);

      if (kind === "listings") {
        const { data: whatsappRows, error: whatsappError } = await admin.from("whatsapp_listing_intakes")
          .select("listing_id").not("listing_id", "is", null);
        if (whatsappError) return json({ error: "WhatsApp ilan bağlantıları okunamadı." }, 500);
        const whatsappListingIds = (whatsappRows ?? []).map((row: any) => row.listing_id).filter(Boolean);
        if (whatsappListingIds.length) query = query.not("id", "in", "(" + whatsappListingIds.join(",") + ")");
      }
      const { data, error, count } = await query.range(from, to);
      if (error) return json({ error: "Yönetim listesi alınamadı." }, 500);
      return json({ success: true, kind, data, total: count ?? 0, page, pageSize });
    }

    if (action === "approve_payment" || action === "reject_payment") {
      if (typeof body.notificationId !== "string") return json({ error: "Ödeme bildirimi numarası gereklidir." }, 400);
      const rpc = action === "approve_payment" ? "approve_payment_notification" : "reject_payment_notification";
      const args = action === "approve_payment"
        ? { p_notification_id: body.notificationId, p_admin_note: body.adminNote ?? null }
        : { p_notification_id: body.notificationId, p_admin_note: body.adminNote ?? "" };
      const { data, error } = await session.rpc(rpc, args);
      if (error) return json({ error: error.message }, 400);
      return json({ success: true, result: data });
    }

    if (action === "update_firm_status") {
      if (typeof body.firmId !== "string" || !["active", "suspended"].includes(body.status)) return json({ error: "Firma veya durum bilgisi geçersiz." }, 400);
      const { data: firm, error } = await admin.from("firms").update({ status: body.status })
        .eq("id", body.firmId).select("id,name,status").single();
      if (error) return json({ error: "Firma durumu değiştirilemedi." }, 400);
      await admin.from("admin_logs").insert({ admin_user_id: user.id, action: "firm_status_updated", target_type: "firm", target_id: firm.id, details: { status: body.status } });
      return json({ success: true, firm });
    }


    if (action === "admin_subcategories") {
      const categoryId = Number(body.categoryId);
      if (!Number.isSafeInteger(categoryId) || categoryId < 1) return json({ error: "Kategori seçimi geçersiz." }, 400);
      const { data, error } = await admin.from("subcategories")
        .select("id,name").eq("category_id", categoryId).eq("is_active", true)
        .order("sort_order").order("name");
      if (error) return json({ error: "Alt kategoriler alınamadı." }, 500);
      return json({ success: true, data: data ?? [] });
    }

    if (action === "admin_listing_details") {
      const listingId = typeof body.listingId === "string" ? body.listingId : "";
      if (!listingId) return json({ error: "İlan numarası gereklidir." }, 400);
      const { data: listing, error: listingError } = await admin.from("listings")
        .select("id,firm_id,category_id,subcategory_id,part_type,title,description,fuel_type,engine_code,oem_number,price_type,price_try,status")
        .eq("id", listingId).maybeSingle();
      if (listingError || !listing) return json({ error: "İlan bulunamadı." }, 404);
      if (!["draft", "withdrawn"].includes(listing.status)) return json({ error: "Yalnızca taslak ilanlar düzenlenebilir." }, 409);
      const [{ data: compat, error: compatError }, { data: models, error: modelsError }, { data: subcategories, error: subcategoryError }, { data: images, error: imagesError }] = await Promise.all([
        admin.from("listing_vehicle_compatibilities").select("vehicle_model_id,year_from,year_to").eq("listing_id", listingId),
        admin.from("vehicle_models").select("id,name,vehicle_brands(name)").eq("is_active", true).order("name").limit(1500),
        admin.from("subcategories").select("id,name").eq("category_id", listing.category_id).eq("is_active", true).order("sort_order").order("name"),
        admin.from("listing_images").select("id,r2_object_key").eq("listing_id", listingId).order("display_order"),
      ]);
      const { data: categories, error: categoriesError } = await admin.from("categories")
        .select("id,name").eq("is_active", true).order("sort_order").order("name");
      if (compatError || modelsError || subcategoryError || imagesError || categoriesError) return json({ error: "İlan düzenleme bilgileri alınamadı." }, 500);
      const photos = await Promise.all((images ?? []).map(async (img: any) => {
        const key = String(img.r2_object_key ?? "");
        if (key.startsWith("drafts/")) {
          const { data: signed } = await admin.storage.from("site-images-drafts").createSignedUrl(key, 900);
          return { id: img.id, url: signed?.signedUrl ?? null };
        }
        if (key.startsWith("listings/")) {
          const { data: pub } = admin.storage.from("site-images").getPublicUrl(key);
          return { id: img.id, url: pub?.publicUrl ?? null };
        }
        return { id: img.id, url: null };
      }));
      return json({ success: true, listing, photos, compatibilities: compat ?? [], categories: categories ?? [], subcategories: subcategories ?? [], models: (models ?? []).map((m: any) => ({
        id: m.id, name: m.name, brand: m.vehicle_brands?.name ?? "",
      })) });
    }

    if (action === "admin_save_listing") {
      const listingId = typeof body.listingId === "string" ? body.listingId : "";
      const description = typeof body.description === "string" ? body.description.trim() : "";
      const fuelType = typeof body.fuelType === "string" ? body.fuelType.trim() : "";
      const engineCode = typeof body.engineCode === "string" ? body.engineCode.trim() : "";
      const oemNumber = typeof body.oemNumber === "string" ? body.oemNumber.trim() : "";
      const categoryId = body.categoryId === "" || body.categoryId == null ? null : Number(body.categoryId);
      const subcategoryId = body.subcategoryId === "" || body.subcategoryId == null ? null : Number(body.subcategoryId);
      const modelIds = Array.isArray(body.modelIds) ? body.modelIds.map(Number) : [];
      const yearFrom = body.yearFrom === "" || body.yearFrom == null ? null : Number(body.yearFrom);
      const yearTo = body.yearTo === "" || body.yearTo == null ? null : Number(body.yearTo);
      if (!listingId || description.length < 2 || description.length > 10000 ||
          (categoryId !== null && (!Number.isSafeInteger(categoryId) || categoryId < 1)) ||
          categoryId === null ||
          (subcategoryId !== null && (!Number.isSafeInteger(subcategoryId) || subcategoryId < 1)) ||
          modelIds.length < 1 || modelIds.length > 20 ||
          modelIds.some((id: number) => !Number.isSafeInteger(id) || id < 1) ||
          (yearFrom !== null && (!Number.isInteger(yearFrom) || yearFrom < 1900 || yearFrom > 2100)) ||
          (yearTo !== null && (!Number.isInteger(yearTo) || yearTo < 1900 || yearTo > 2100)) ||
          (yearFrom !== null && yearTo !== null && yearTo < yearFrom)) {
        return json({ error: "Açıklama, en az bir araç modeli ve geçerli model yılı bilgisi girin." }, 400);
      }
      const { data: listing, error: readError } = await admin.from("listings")
        .select("id,firm_id,category_id,subcategory_id,part_type,title,slug,price_type,price_try,status")
        .eq("id", listingId).maybeSingle();
      if (readError || !listing) return json({ error: "İlan bulunamadı." }, 404);
      if (!["draft", "withdrawn"].includes(listing.status)) return json({ error: "Yalnızca taslak ilanlar düzenlenebilir." }, 409);
      const { data: savedId, error: saveError } = await admin.rpc("save_firm_listing", {
        p_firm_id: listing.firm_id,
        p_listing_id: listingId,
        p_payload: {
          category_id: categoryId, subcategory_id: subcategoryId,
          part_type: listing.part_type, title: listing.title, slug: listing.slug,
          description, fuel_type: fuelType, engine_code: engineCode, oem_number: oemNumber,
          price_type: listing.price_type, price_try: listing.price_type === "ask" ? null : listing.price_try,
        },
        p_compatibilities: modelIds.map((vehicle_model_id: number) => ({
          vehicle_model_id, year_from: yearFrom, year_to: yearTo,
        })),
      });
      if (saveError) return json({ error: saveError.message || "İlan bilgileri kaydedilemedi." }, 400);
      await admin.from("admin_logs").insert({
        admin_user_id: user.id, action: "admin_listing_edited", target_type: "listing",
        target_id: listingId, details: { model_ids: modelIds, year_from: yearFrom, year_to: yearTo },
      });
      return json({ success: true, listingId: savedId });
    }

    if (action === "admin_publish_listing") {
      const listingId = typeof body.listingId === "string" ? body.listingId : "";
      if (!listingId) return json({ error: "İlan numarası gereklidir." }, 400);
      const { data: listing, error: readError } = await admin.from("listings")
        .select("id,firm_id,status,description,category_id").eq("id", listingId).maybeSingle();
      if (readError || !listing) return json({ error: "İlan bulunamadı." }, 404);
      if (!["draft", "withdrawn"].includes(listing.status)) return json({ error: "Yalnızca taslak ilanlar yayına alınabilir." }, 409);
      const { data: activeCategory, error: categoryCheckError } = await admin.from("categories")
        .select("id").eq("id", listing.category_id).eq("is_active", true).maybeSingle();
      if (categoryCheckError) return json({ error: "İlan kategorisi kontrol edilemedi." }, 500);
      if (!activeCategory) return json({ error: "Önce ilan için doğru ana kategoriyi seçin ve kaydedin." }, 409);
      if (!listing.description || listing.description.trim().length < 2 ||
          listing.description.startsWith("WhatsApp üzerinden otomatik oluşturulan taslaktır")) {
        return json({ error: "Önce ilan açıklamasını yönetici olarak tamamlayın." }, 409);
      }
      const { count: compatibilityCount, error: compatibilityError } = await admin.from("listing_vehicle_compatibilities")
        .select("id", { count: "exact", head: true }).eq("listing_id", listingId);
      if (compatibilityError) return json({ error: "Araç uyumluluğu kontrol edilemedi." }, 500);
      if (!compatibilityCount) return json({ error: "Önce en az bir araç marka/model uyumluluğu ekleyin." }, 409);
      const { data: published, error: publishError } = await admin.rpc("publish_firm_listing", {
        p_firm_id: listing.firm_id, p_listing_id: listingId,
      });
      if (publishError) return json({ error: publishError.message || "İlan yayınlanamadı." }, 400);
      try {
        await adminMoveDraftImagesToPublic(admin, listingId);
      } catch (moveError) {
        const detail = moveError instanceof Error ? moveError.message : String(moveError);
        await admin.from("listings").update({ status: "withdrawn" }).eq("id", listingId).eq("firm_id", listing.firm_id);
        try { await adminMovePublicImagesToDraft(admin, listingId); } catch (rollbackError) {
          console.error("[admin-management] image rollback failed:", rollbackError);
        }
        return json({ error: "İlan yayınlanamadı; fotoğraflar güvenli taslak alanına geri alındı.", detail }, 500);
      }
      await admin.from("admin_logs").insert({
        admin_user_id: user.id, action: "admin_listing_published", target_type: "listing",
        target_id: listingId, details: { firm_id: listing.firm_id },
      });
      // Keep administrator-published listings in sync with the public SEO pages.
      // SEO dispatch is best-effort: a dispatch failure must not undo publication.
      const githubToken = Deno.env.get("GITHUB_SEO_TOKEN");
      if (!githubToken) {
        console.error("[admin-management] GITHUB_SEO_TOKEN is not configured; scheduled SEO generation will handle this listing.");
      } else {
        try {
          const dispatchResponse = await fetch(
            "https://api.github.com/repos/cihatkasapoglu/guvenilirparcaci.com/actions/workflows/generate-seo-listings.yml/dispatches",
            {
              method: "POST",
              headers: {
                "Authorization": "Bearer " + githubToken,
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ ref: "main" }),
            },
          );
          if (!dispatchResponse.ok) {
            const detail = await dispatchResponse.text();
            console.error("[admin-management] SEO workflow dispatch failed:", dispatchResponse.status, detail);
          }
        } catch (dispatchError) {
          console.error("[admin-management] SEO workflow dispatch request failed:", dispatchError);
        }
      }
      return json({ success: true, listingId, published });
    }

    if (action === "moderate_listing") {
      if (typeof body.listingId !== "string" || !["withdrawn", "removed"].includes(body.status)) return json({ error: "İlan denetim bilgileri geçersiz." }, 400);
      const note = typeof body.adminNote === "string" ? body.adminNote.trim().slice(0, 2000) : "";
      if (note.length < 5) return json({ error: "İşlem nedeni en az 5 karakter olmalıdır." }, 400);
      const { data: current, error: readError } = await admin.from("listings").select("id,title,status,firm_id").eq("id", body.listingId).maybeSingle();
      if (readError || !current) return json({ error: "İlan bulunamadı." }, 404);
      if (current.status === "removed" || current.status === "withdrawn") return json({ error: "Bu ilan zaten yayında değil." }, 400);
      if (body.status === "withdrawn" && current.status !== "published" && current.status !== "expired") return json({ error: "Yalnızca yayındaki veya süresi dolmuş ilanlar yayından kaldırılabilir." }, 400);
      const { data: listing, error } = await admin.from("listings")
        .update({ status: body.status, updated_at: new Date().toISOString() })
        .eq("id", body.listingId).select("id,title,status,firm_id").single();
      if (error) return json({ error: "İlanın durumu değiştirilemedi." }, 400);
      await admin.from("admin_logs").insert({ admin_user_id: user.id, action: "listing_moderated", target_type: "listing", target_id: listing.id, details: { status: listing.status, note } });
      return json({ success: true, listing });
    }

    if (action === "update_package") {
      const id = Number(body.packageId), quota = Number(body.listingQuota), price = Number(body.priceTry), days = Number(body.durationDays);
      if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(quota) || quota < 1 ||
          !Number.isFinite(price) || price < 0 || price > 10000000 ||
          !Number.isSafeInteger(days) || days < 1 || days > 365) return json({ error: "Paket bilgileri geçersiz." }, 400);
      const { data: pkg, error } = await admin.from("packages")
        .update({ listing_quota: quota, price_try: price, duration_days: days, is_active: body.isActive !== false })
        .eq("id", id).select("*").single();
      if (error) return json({ error: "Paket güncellenemedi." }, 400);
      await admin.from("admin_logs").insert({ admin_user_id: user.id, action: "package_updated", target_type: "package", target_id: String(id), details: { listing_quota: quota, price_try: price, duration_days: days, is_active: body.isActive !== false } });
      return json({ success: true, package: pkg });
    }

    if (action === "moderate_complaint") {
      if (typeof body.complaintId !== "string" || !["new", "reviewing", "resolved", "dismissed"].includes(body.status)) return json({ error: "Şikâyet bilgileri geçersiz." }, 400);
      const { data: complaint, error } = await admin.from("complaints")
        .update({ status: body.status, admin_note: typeof body.adminNote === "string" ? body.adminNote.slice(0, 2000) : null, reviewed_by: user.id, reviewed_at: new Date().toISOString() })
        .eq("id", body.complaintId).select("id,status").single();
      if (error) return json({ error: "Şikâyet güncellenemedi." }, 400);
      await admin.from("admin_logs").insert({ admin_user_id: user.id, action: "complaint_moderated", target_type: "complaint", target_id: complaint.id, details: { status: complaint.status } });
      return json({ success: true, complaint });
    }

    if (action === "get_bank_transfer_info") {
      const { data, error } = await admin.from("site_settings").select("setting_value")
        .eq("setting_key", "bank_transfer_info").maybeSingle();
      if (error) return json({ error: "Banka hesap bilgileri alınamadı." }, 500);
      const values = data?.setting_value ?? {};
      return json({ success: true, accountHolder: String(values.account_holder ?? ""),
        iban: String(values.iban ?? "") });
    }

    if (action === "set_bank_transfer_info") {
      const accountHolder = typeof body.accountHolder === "string" ? body.accountHolder.trim().slice(0, 120) : "";
      const iban = typeof body.iban === "string" ? body.iban.replace(/\s+/g, "").toUpperCase().slice(0, 34) : "";
      if (accountHolder.length < 2 || !/^TR[0-9]{24}$/.test(iban)) return json({ error: "Hesap sahibi veya IBAN bilgisi geçersiz." }, 400);
      const { error } = await admin.from("site_settings").upsert({ setting_key: "bank_transfer_info",
        setting_value: { account_holder: accountHolder, iban } }, { onConflict: "setting_key" });
      if (error) return json({ error: "Banka hesap bilgileri kaydedilemedi." }, 400);
      await admin.from("admin_logs").insert({ admin_user_id: user.id, action: "bank_transfer_info_updated",
        target_type: "site_setting", target_id: "bank_transfer_info", details: { account_holder: accountHolder, iban_last4: iban.slice(-4) } });
      return json({ success: true });
    }

    if (action === "get_featured_settings") {
      const { data, error } = await admin.from("site_settings")
        .select("setting_key,setting_value")
        .in("setting_key", ["featured_price", "featured_duration_days"]);
      if (error) return json({ error: "Öne çıkarma ayarları alınamadı." }, 500);
      const values = Object.fromEntries((data ?? []).map((x: any) => [x.setting_key, x.setting_value]));
      return json({ success: true, priceTry: Number(values.featured_price ?? 299),
        durationDays: Number(values.featured_duration_days ?? 7) });
    }

    if (action === "set_featured_settings") {
      const price = Number(body.priceTry), days = Number(body.durationDays);
      if (!Number.isFinite(price) || !Number.isInteger(days)) return json({ error: "Öne çıkarma ayarları geçersiz." }, 400);
      const { error } = await session.rpc("admin_update_featured_settings", { p_price_try: price, p_duration_days: days });
      if (error) return json({ error: error.message }, 400);
      return json({ success: true });
    }

    if (action === "approve_featured") {
      if (typeof body.featuredId !== "string") return json({ error: "Öne çıkarma kaydı gerekli." }, 400);
      const { data: row, error: readError } = await admin.from("featured_listings")
        .select("id,listing_id,duration_days,status,payment_status").eq("id", body.featuredId).single();
      if (readError || !row || row.status !== "pending" || row.payment_status !== "pending") return json({ error: "Onay bekleyen öne çıkarma kaydı bulunamadı." }, 404);
      const now = new Date();
      const ends = new Date(now.getTime() + row.duration_days * 86400000).toISOString();
      const { data: updated, error } = await admin.from("featured_listings")
        .update({ payment_status: "approved", status: "active", starts_at: now.toISOString(), ends_at: ends, approved_by: user.id })
        .eq("id", row.id).select("id,status,starts_at,ends_at").single();
      if (error) return json({ error: "Öne çıkarma etkinleştirilemedi." }, 400);
      await admin.from("admin_logs").insert({ admin_user_id: user.id, action: "featured_approved", target_type: "featured_listing", target_id: row.id, details: { listing_id: row.listing_id } });
      return json({ success: true, featured: updated });
    }

    if (action === "reject_featured") {
      if (typeof body.featuredId !== "string") return json({ error: "Öne çıkarma kaydı gerekli." }, 400);
      const { data, error } = await admin.from("featured_listings")
        .update({ payment_status: "rejected", status: "cancelled" })
        .eq("id", body.featuredId).eq("status", "pending")
        .select("id,status").single();
      if (error) return json({ error: "Öne çıkarma reddedilemedi." }, 400);
      await admin.from("admin_logs").insert({ admin_user_id: user.id, action: "featured_rejected", target_type: "featured_listing", target_id: data.id, details: {} });
      return json({ success: true, featured: data });
    }

    if (action === "admin_logs") {
      const { data, error, count } = await admin.from("admin_logs")
        .select("id,admin_user_id,action,target_type,target_id,details,created_at", { count: "exact" })
        .order("created_at", { ascending: false }).range(from, to);
      if (error) return json({ error: "İşlem kayıtları alınamadı." }, 500);
      return json({ success: true, data, total: count ?? 0, page, pageSize });
    }

    return json({ error: "Yönetim işlemi tanınmadı." }, 400);
  } catch {
    return json({ error: "Yönetim işlemi tamamlanamadı." }, 500);
  }
});
