import { canAutoPublishClassifiedListing, categoryForTitle, hasExplicitPartTypeForTitle, listingSlug, normalizePhone, partTypeForTitle, subcategoryForTitle, vehicleModelForTitle, validSignature } from "./logic.ts";

import { createClient } from "jsr:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function movePublicImagesToDraft(supabase: any, listingId: string) {
  const { data: images, error } = await supabase.from("listing_images")
    .select("id,r2_object_key").eq("listing_id", listingId);
  if (error) throw new Error("İlan fotoğraf kayıtları okunamadı: " + error.message);
  for (const image of images ?? []) {
    const key = String(image.r2_object_key ?? "");
    if (!key.startsWith("listings/" + listingId + "/")) continue;
    const draftKey = key.replace(/^listings\//, "drafts/");
    const { data: file, error: downloadError } = await supabase.storage.from("site-images").download(key);
    if (downloadError || !file) throw new Error("Yayın fotoğrafı taslağa geri alınamadı: " + key);
    const { error: uploadError } = await supabase.storage.from("site-images-drafts").upload(draftKey, file, {
      contentType: file.type || "image/jpeg", upsert: true,
    });
    if (uploadError) throw new Error("Fotoğraf taslak alana geri alınamadı: " + uploadError.message);
    const { error: updateError } = await supabase.from("listing_images").update({ r2_object_key: draftKey })
      .eq("id", image.id).eq("listing_id", listingId);
    if (updateError) throw new Error("Fotoğraf kaydı taslak alana döndürülemedi: " + updateError.message);
    await supabase.storage.from("site-images").remove([key]);
  }
}

async function moveDraftImagesToPublic(supabase: any, listingId: string) {
  const { data: images, error } = await supabase.from("listing_images")
    .select("id,r2_object_key").eq("listing_id", listingId);
  if (error) throw new Error("İlan fotoğraf kayıtları okunamadı: " + error.message);
  if (!images?.length || images.length > 5) throw new Error("İlanın 1-5 fotoğrafı olmalıdır.");
  try {
    for (const image of images) {
      const key = String(image.r2_object_key ?? "");
      if (key.startsWith("listings/" + listingId + "/")) continue;
      if (!key.startsWith("drafts/" + listingId + "/")) {
        throw new Error("Fotoğrafın taslak depolama yolu geçersiz.");
      }
      const publicKey = key.replace(/^drafts\//, "listings/");
      const { data: file, error: downloadError } = await supabase.storage.from("site-images-drafts").download(key);
      if (downloadError || !file) throw new Error("Taslak fotoğrafı okunamadı: " + key);
      const { error: uploadError } = await supabase.storage.from("site-images").upload(publicKey, file, {
        contentType: file.type || "image/jpeg", upsert: true,
      });
      if (uploadError) throw new Error("Fotoğraf yayın alanına aktarılamadı: " + uploadError.message);
      const { error: updateError } = await supabase.from("listing_images").update({ r2_object_key: publicKey })
        .eq("id", image.id).eq("listing_id", listingId);
      if (updateError) {
        await supabase.storage.from("site-images").remove([publicKey]);
        throw new Error("Fotoğraf kaydı güncellenemedi: " + updateError.message);
      }
      const { error: removeError } = await supabase.storage.from("site-images-drafts").remove([key]);
      if (removeError) console.error("[whatsapp-listing-intake] private photo cleanup failed:", key, removeError);
    }
  } catch (error) {
    try { await movePublicImagesToDraft(supabase, listingId); }
    catch (rollbackError) {
      console.error("[whatsapp-listing-intake] photo rollback failed:", rollbackError);
    }
    throw error;
  }
}

async function dispatchListingSeo() {
  const githubToken = Deno.env.get("GITHUB_SEO_TOKEN");
  if (!githubToken) return;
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
    if (!response.ok) console.error("[whatsapp-listing-intake] SEO workflow dispatch failed:", response.status, await response.text());
  } catch (error) {
    console.error("[whatsapp-listing-intake] SEO workflow dispatch request failed:", error);
  }
}


Deno.serve(async (req: Request) => {
  const verifyToken = Deno.env.get("META_VERIFY_TOKEN") || "";
  if (req.method === "GET") {
    const url = new URL(req.url);
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    if (mode === "subscribe" && verifyToken && token === verifyToken && challenge) {
      return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
    }
    return new Response("Forbidden", { status: 403 });
  }

  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const appSecret = Deno.env.get("META_APP_SECRET") || "";
  const accessToken = Deno.env.get("META_ACCESS_TOKEN") || "";
  const graphVersion = Deno.env.get("META_GRAPH_API_VERSION") || "";
  const expectedPhoneNumberId = Deno.env.get("META_PHONE_NUMBER_ID") || "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!appSecret || !accessToken || !graphVersion || !expectedPhoneNumberId || !supabaseUrl || !serviceKey) {
    console.error("[whatsapp-listing-intake] Missing required secrets.");
    return json({ error: "Webhook is not configured" }, 500);
  }

  const raw = await req.text();
  if (!(await validSignature(raw, req.headers.get("X-Hub-Signature-256"), appSecret))) {
    return json({ error: "Invalid signature" }, 401);
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const payload = JSON.parse(raw);
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value ?? {};
        if (String(value.metadata?.phone_number_id ?? "") !== expectedPhoneNumberId) continue;
        for (const message of value.messages ?? []) {
          const sender = normalizePhone(String(message.from ?? ""));
          const messageId = String(message.id ?? "");
          if (!sender || !messageId) continue;

          const { data: matchedFirms, error: firmError } = await supabase.rpc("find_whatsapp_firm", {
            p_sender_phone: sender,
          });
          if (firmError) throw firmError;
          // Refuse ambiguous duplicate phone ownership rather than routing a message to the wrong firm.
          if (!matchedFirms || matchedFirms.length !== 1) continue;
          const firm = matchedFirms[0];

          // A firm-entered WhatsApp number is only a claim until that same number
          // sends a signed Meta webhook message to this business number.
          // This first inbound message proves control and activates the route.
          if (normalizePhone(String(firm.whatsapp ?? "")) === sender) {
            const { error: activateRouteError } = await supabase
              .from("whatsapp_firm_phone_routes")
              .update({ is_active: true, updated_at: new Date().toISOString() })
              .eq("phone_e164", sender).eq("firm_id", firm.id);
            if (activateRouteError) throw activateRouteError;
            const { error: createRouteError } = await supabase
              .from("whatsapp_firm_phone_routes")
              .upsert({ phone_e164: sender, firm_id: firm.id, is_active: true },
                { onConflict: "phone_e164", ignoreDuplicates: true });
            if (createRouteError) throw createRouteError;
          }

          const { data: memberships, error: membershipError } = await supabase
            .from("memberships").select("id")
            .eq("firm_id", firm.id).eq("status", "active")
            .lte("starts_at", new Date().toISOString())
            .gt("ends_at", new Date().toISOString()).limit(1);
          if (membershipError) throw membershipError;
          if (!memberships?.length) continue;

          const turkeyDate = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit",
          }).format(new Date());

          // Provision a daily campaign for every eligible active firm, including firms
          // that join after this migration. ignoreDuplicates preserves an admin pause.
          const { error: provisionError } = await supabase
            .from("whatsapp_listing_campaigns")
            .upsert({
              firm_id: firm.id, quota: 10, used_count: 0,
              usage_date: turkeyDate, is_active: true,
            }, { onConflict: "firm_id", ignoreDuplicates: true });
          if (provisionError) throw provisionError;

          const { data: campaign, error: campaignError } = await supabase
            .from("whatsapp_listing_campaigns").select("id,quota,used_count,usage_date,is_active")
            .eq("firm_id", firm.id).maybeSingle();
          if (campaignError) throw campaignError;
          if (!campaign?.is_active) continue;
          const usedToday = campaign.usage_date === turkeyDate ? campaign.used_count : 0;
          if (usedToday >= campaign.quota) continue;

          const pendingSince = new Date(Date.now() - 15 * 60 * 1000).toISOString();
          const { error: expireError } = await supabase
            .from("whatsapp_listing_intakes")
            .update({ status: "expired", updated_at: new Date().toISOString() })
            .eq("firm_id", firm.id).eq("status", "waiting_title")
            .lt("received_at", pendingSince);
          if (expireError) throw expireError;

          if (message.type === "image" && message.image?.id) {
            const dayStart = new Date(turkeyDate + "T00:00:00+03:00").toISOString();
            const { count: photosToday, error: dailyPhotoCountError } = await supabase
              .from("whatsapp_listing_intakes")
              .select("id", { count: "exact", head: true })
              .eq("firm_id", firm.id)
              .gte("created_at", dayStart)
              .not("status", "in", "(rejected,expired)");
            if (dailyPhotoCountError) throw dailyPhotoCountError;
            if ((photosToday ?? 0) >= campaign.quota) continue;

            const { data: alreadyReceived, error: duplicateError } = await supabase
              .from("whatsapp_listing_intakes").select("id")
              .eq("photo_message_id", messageId).maybeSingle();
            if (duplicateError) throw duplicateError;
            if (alreadyReceived) continue;

            const { data: pending, error: pendingError } = await supabase
              .from("whatsapp_listing_intakes").select("id")
              .eq("firm_id", firm.id).eq("status", "waiting_title")
              .gte("received_at", pendingSince);
            if (pendingError) throw pendingError;

            if ((pending?.length ?? 0) > 0) {
              const pendingIds = pending!.map((x: { id: string }) => x.id);
              const { error: markAmbiguousError } = await supabase
                .from("whatsapp_listing_intakes")
                .update({ status: "ambiguous", updated_at: new Date().toISOString() })
                .in("id", pendingIds);
              if (markAmbiguousError) throw markAmbiguousError;
            }

            const mediaId = String(message.image.id);
            const mediaMetaResponse = await fetch(
              `https://graph.facebook.com/${graphVersion}/${mediaId}`,
              { headers: { Authorization: `Bearer ${accessToken}` } },
            );
            if (!mediaMetaResponse.ok) throw new Error("Meta media metadata request failed");
            const mediaMeta = await mediaMetaResponse.json();
            const mime = String(mediaMeta.mime_type ?? "");
            if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) continue;
            const mediaUrl = String(mediaMeta.url ?? "");
            if (!mediaUrl) throw new Error("Meta did not return a media URL");
            const mediaResponse = await fetch(mediaUrl, {
              headers: { Authorization: `Bearer ${accessToken}` },
            });
            if (!mediaResponse.ok) throw new Error("Meta media download failed");
            const bytes = new Uint8Array(await mediaResponse.arrayBuffer());
            if (bytes.length < 1 || bytes.length > 8 * 1024 * 1024) continue;

            const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
            const objectKey = `whatsapp-intake/${firm.id}/${messageId}.${ext}`;
            const { error: uploadError } = await supabase.storage
              .from("site-images-drafts")
              .upload(objectKey, bytes, { contentType: mime, upsert: false });
            if (uploadError && !String(uploadError.message).toLowerCase().includes("already exists")) {
              throw uploadError;
            }

            const { error: insertError } = await supabase
              .from("whatsapp_listing_intakes")
              .upsert({
                campaign_id: campaign.id, firm_id: firm.id, sender_phone: sender,
                photo_message_id: messageId, media_object_key: objectKey,
                media_mime_type: mime,
                status: (pending?.length ?? 0) > 0 ? "ambiguous" : "waiting_title",
              }, { onConflict: "photo_message_id", ignoreDuplicates: true });
            if (insertError) throw insertError;
            continue;
          }

          if (message.type === "text" && message.text?.body) {
            const title = String(message.text.body).trim();
            if (title.length < 5 || title.length > 65) continue;
            const since = pendingSince;
            const { data: candidates, error: candidateError } = await supabase
              .from("whatsapp_listing_intakes").select("id")
              .eq("firm_id", firm.id).eq("status", "waiting_title")
              .gte("received_at", since).order("received_at", { ascending: false }).limit(2);
            if (candidateError) throw candidateError;
            if (!candidates?.length) continue;
            if (candidates.length !== 1) {
              const ids = candidates.map((x: { id: string }) => x.id);
              const { error } = await supabase.from("whatsapp_listing_intakes")
                .update({ status: "ambiguous", updated_at: new Date().toISOString() }).in("id", ids);
              if (error) throw error;
              continue;
            }
            const { data: paired, error: pairError } = await supabase.rpc("pair_whatsapp_listing_intake", {
              p_intake_id: candidates[0].id,
              p_title: title,
              p_title_message_id: messageId,
            });
            if (pairError) throw pairError;
            if (!paired?.ok) continue;

            // Only confidently classified submissions are eligible for automatic publication.
            // Missing/ambiguous category, subcategory conflict, or vehicle model stays in the admin queue.
            const inferredCategoryId = categoryForTitle(title);
            const { data: subcategoryRows, error: subcategoryLookupError } = await supabase
              .from("subcategories")
              .select("id,category_id,name")
              .eq("is_active", true);
            if (subcategoryLookupError) throw subcategoryLookupError;
            const matchedSubcategory = subcategoryForTitle(title, subcategoryRows ?? []);
            const categoryId = inferredCategoryId ?? matchedSubcategory?.category_id ?? null;

            const { data: vehicleRows, error: vehicleLookupError } = await supabase
              .from("vehicle_models")
              .select("id,name,brand_id,vehicle_brands!inner(name,is_active,vehicle_types(name))")
              .eq("is_active", true)
              .eq("vehicle_brands.is_active", true);
            if (vehicleLookupError) throw vehicleLookupError;
            const matchedVehicleModelId = vehicleModelForTitle(
              title,
              (vehicleRows ?? []).map((model: any) => {
                const brand = Array.isArray(model.vehicle_brands)
                  ? model.vehicle_brands[0] : model.vehicle_brands;
                const vehicleType = Array.isArray(brand?.vehicle_types)
                  ? brand.vehicle_types[0] : brand?.vehicle_types;
                return {
                  id: model.id,
                  name: model.name,
                  brand_id: model.brand_id,
                  brand: { name: brand?.name ?? "", vehicle_type: vehicleType?.name ?? "" },
                };
              }),
            );

            const subcategoryCategoryId = matchedSubcategory?.category_id ?? null;
            const classificationReady = canAutoPublishClassifiedListing(
              categoryId, subcategoryCategoryId, matchedVehicleModelId,
            ) && hasExplicitPartTypeForTitle(title);
            if (!classificationReady) {
              console.info("[whatsapp-listing-intake] submission routed to admin review:", {
                intakeId: candidates[0].id,
                categoryMatched: categoryId !== null,
                vehicleModelMatched: matchedVehicleModelId !== null,\n              partTypeExplicit: hasExplicitPartTypeForTitle(title),
                subcategoryConflict: categoryId !== null && subcategoryCategoryId !== null &&
                  categoryId !== subcategoryCategoryId,
              });
              continue;
            }

            const { data: activeCategory, error: activeCategoryError } = await supabase
              .from("categories").select("id").eq("id", categoryId).eq("is_active", true).maybeSingle();
            if (activeCategoryError) throw activeCategoryError;
            if (!activeCategory) {
              console.info("[whatsapp-listing-intake] inactive category routed to admin review:", candidates[0].id);
              continue;
            }

            const { data: intake, error: intakeReadError } = await supabase
              .from("whatsapp_listing_intakes")
              .select("id,title,media_object_key,media_mime_type,listing_id")
              .eq("id", candidates[0].id).single();
            if (intakeReadError) throw intakeReadError;
            if (intake.listing_id) continue;

            // Intake UUID doubles as the listing UUID so Meta retries cannot create duplicates.
            const listingId = intake.id;
            const extension = intake.media_mime_type === "image/png" ? "png"
              : intake.media_mime_type === "image/webp" ? "webp" : "jpg";
            const targetKey = "drafts/" + listingId + "/" + messageId + "." + extension;
            const { data: photo, error: photoError } = await supabase.storage
              .from("site-images-drafts").download(intake.media_object_key);
            if (photoError || !photo) throw new Error("Eşleşen WhatsApp fotoğrafı taslak ilana aktarılamadı.");

            const { error: targetUploadError } = await supabase.storage
              .from("site-images-drafts").upload(targetKey, photo, {
                contentType: intake.media_mime_type, upsert: false,
              });
            if (targetUploadError && !String(targetUploadError.message).toLowerCase().includes("already exists")) {
              throw targetUploadError;
            }

            const { data: createdListingId, error: createListingError } = await supabase.rpc(
              "create_whatsapp_draft_listing",
              {
                p_intake_id: intake.id,
                p_listing_id: listingId,
                p_category_id: categoryId,
                p_subcategory_id: matchedSubcategory?.category_id === categoryId ? matchedSubcategory.id : null,
                p_vehicle_model_id: matchedVehicleModelId,
                p_part_type: partTypeForTitle(title),
                p_slug: listingSlug(title),
                p_object_key: targetKey,
              },
            );
            if (createListingError) {
              // Keep the private object: a network timeout may hide a committed RPC.
              throw createListingError;
            }
            if (createdListingId) {
              const { error: cleanupError } = await supabase.storage
                .from("site-images-drafts").remove([intake.media_object_key]);
              if (cleanupError) console.error("[whatsapp-listing-intake] source photo cleanup failed", cleanupError);

              // The listing description is the title; no 20-character minimum is applied.
              // The publish RPC independently rechecks firm status, active membership, photo count and quota.
              try {
                await moveDraftImagesToPublic(supabase, listingId);
                const { error: publishError } = await supabase.rpc("publish_firm_listing", {
                  p_firm_id: firm.id,
                  p_listing_id: listingId,
                });
                if (publishError) throw publishError;
                await dispatchListingSeo();
                console.info("[whatsapp-listing-intake] listing automatically published:", listingId);
              } catch (publishError) {
                try { await movePublicImagesToDraft(supabase, listingId); }
                catch (rollbackError) {
                  console.error("[whatsapp-listing-intake] failed to restore private listing photos:", rollbackError);
                }
                const { error: reviewUpdateError } = await supabase.from("whatsapp_listing_intakes")
                  .update({ status: "needs_review", updated_at: new Date().toISOString() })
                  .eq("id", intake.id);
                if (reviewUpdateError) throw reviewUpdateError;
                console.warn("[whatsapp-listing-intake] classified listing requires admin publication:", listingId, publishError);
              }
            }
          }
        }
      }
    }
    return json({ received: true });
  } catch (error) {
    console.error("[whatsapp-listing-intake] processing failed:", error);
    return json({ error: "Webhook processing failed" }, 500);
  }
});
