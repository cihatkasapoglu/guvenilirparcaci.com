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
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!appSecret || !accessToken || !graphVersion || !supabaseUrl || !serviceKey) {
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
        for (const message of value.messages ?? []) {
          const sender = normalizePhone(String(message.from ?? ""));
          const messageId = String(message.id ?? "");
          if (!sender || !messageId) continue;

          const { data: firms, error: firmError } = await supabase
            .from("firms").select("id,phone,whatsapp,status")
            .eq("status", "active");
          if (firmError) throw firmError;
          const firm = (firms ?? []).find((row: { phone: string; whatsapp: string | null }) =>
            [row.phone, row.whatsapp].some((n) => n && normalizePhone(n) === sender)
          );
          if (!firm) continue;

          const { data: memberships, error: membershipError } = await supabase
            .from("memberships").select("id")
            .eq("firm_id", firm.id).eq("status", "active")
            .gt("ends_at", new Date().toISOString()).limit(1);
          if (membershipError) throw membershipError;
          if (!memberships?.length) continue;

          // Provision a daily campaign for every eligible active firm, including firms
          // that join after this migration. ignoreDuplicates preserves an admin pause.
          const { error: provisionError } = await supabase
            .from("whatsapp_listing_campaigns")
            .upsert({ firm_id: firm.id, quota: 10 }, { onConflict: "firm_id", ignoreDuplicates: true });
          if (provisionError) throw provisionError;

          const { data: campaign, error: campaignError } = await supabase
            .from("whatsapp_listing_campaigns").select("id,quota,used_count,usage_date,is_active")
            .eq("firm_id", firm.id).maybeSingle();
          if (campaignError) throw campaignError;
          if (!campaign?.is_active) continue;
          const turkeyDate = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit",
          }).format(new Date());
          const usedToday = campaign.usage_date === turkeyDate ? campaign.used_count : 0;
          if (usedToday >= campaign.quota) continue;

          if (message.type === "image" && message.image?.id) {
            const { data: alreadyReceived, error: duplicateError } = await supabase
              .from("whatsapp_listing_intakes").select("id")
              .eq("photo_message_id", messageId).maybeSingle();
            if (duplicateError) throw duplicateError;
            if (alreadyReceived) continue;

            const pendingSince = new Date(Date.now() - 15 * 60 * 1000).toISOString();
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
            if (title.length < 2 || title.length > 65) continue;
            const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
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
            const { error: pairError } = await supabase.rpc("pair_whatsapp_listing_intake", {
              p_intake_id: candidates[0].id,
              p_title: title,
              p_title_message_id: messageId,
            });
            if (pairError) throw pairError;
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
