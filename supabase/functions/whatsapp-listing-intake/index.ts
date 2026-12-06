import { createClient } from "jsr:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function normalizePhone(value: string): string {
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = "90" + digits.slice(1);
  if (digits.length === 10) digits = "90" + digits;
  return digits;
}

function categoryForTitle(title: string): number | null {
  const t = title.toLocaleLowerCase("tr-TR");
  const rules: Array<[number, RegExp]> = [
    [2, /şanzıman|sanziman|vites|volan/],
    [3, /kapı|kapi|kaput|çamurluk|camurluk|tampon|bagaj|panjur|marşpiyel|kaporta|karoser/],
    [7, /fren|kaliper|balata|abs|fren diski|debriyaj/],
    [8, /klima|kalorifer|radyatör|radyator|soğutma|sogutma|fan motoru|kompresör|kompresor/],
    [9, /egzoz|katalizör|katalizor|susturucu|partikül|partikul/],
    [10, /filtre/],
    [12, /jant|lastik|bijon|stepne/],
    [5, /enjektör|enjektor|yakıt pompası|yakit pompasi|benzin pompası|mazot pompası|ateşleme|atesleme|bobin|buji/],
    [6, /aks|rot başı|rot basi|amortisör|amortisor|salıncak|salincak|direksiyon|porya/],
    [4, /far|stop lambası|stop lambasi|sinyal|ayna|alternatör|alternator|marş motoru|mars motoru|tesisat|beyin|ecu|sensör|sensor/],
    [1, /motor|silindir|piston|krank|subap|supap|turbo|sandık|sandak|silindir kapağı|silindir kapagi/],
    [11, /manifold|kasnak|kayış|kayis|zincir|mekanik|pompa|rulman/],
  ];
  return rules.find(([, pattern]) => pattern.test(t))?.[0] ?? null;
}

function partTypeForTitle(title: string): "new" | "used" {
  return /sıfır|sifir|yeni|0\s*km|sandık|sandak/i.test(title) ? "new" : "used";
}

function listingSlug(title: string): string {
  const base = title.toLocaleLowerCase("tr-TR")
    .replaceAll("ı", "i").replaceAll("ğ", "g").replaceAll("ü", "u")
    .replaceAll("ş", "s").replaceAll("ö", "o").replaceAll("ç", "c")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 90);
  return (base || "whatsapp-ilan") + "-" + crypto.randomUUID().slice(0, 8);
}

async function validSignature(raw: string, signature: string | null, secret: string): Promise<boolean> {
  if (!signature?.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const hex = [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
  const supplied = signature.slice(7).toLowerCase();
  if (hex.length !== supplied.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ supplied.charCodeAt(i);
  return diff === 0;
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
            if ((photosToday ?? 0) >= 10) continue;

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

            // Create a real but unpublished listing draft when the title maps
            // confidently to a known category. Unknown categories remain in the
            // admin review queue rather than being assigned a misleading category.
            const categoryId = title.length >= 5 ? categoryForTitle(title) : null;
            if (categoryId === null) continue;

            const { data: intake, error: intakeReadError } = await supabase
              .from("whatsapp_listing_intakes")
              .select("id,title,media_object_key,media_mime_type,listing_id")
              .eq("id", candidates[0].id).single();
            if (intakeReadError) throw intakeReadError;
            if (intake.listing_id) continue;

            // Intake UUID doubles as the draft UUID so Meta retries cannot orphan duplicate photo copies.
            const listingId = intake.id;
            const extension = intake.media_mime_type === "image/png" ? "png"
              : intake.media_mime_type === "image/webp" ? "webp" : "jpg";
            const targetKey = `drafts/${listingId}/${messageId}.${extension}`;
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
                p_part_type: partTypeForTitle(title),
                p_slug: listingSlug(title),
                p_object_key: targetKey,
              },
            );
            if (createListingError) {
              // Keep the private object: a network timeout may hide a committed RPC.
              // The deterministic intake/listing UUID makes a retry safe.
              throw createListingError;
            }
            if (createdListingId) {
              const { error: cleanupError } = await supabase.storage
                .from("site-images-drafts").remove([intake.media_object_key]);
              if (cleanupError) console.error("[whatsapp-listing-intake] source photo cleanup failed", cleanupError);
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
