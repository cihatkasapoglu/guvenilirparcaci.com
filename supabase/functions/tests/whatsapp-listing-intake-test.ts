import {
  canAutoPublishClassifiedListing,
  categoryForTitle,
  listingSlug,
  normalizePhone,
  partTypeForTitle,
  validSignature,
  vehicleModelForTitle,
} from "../whatsapp-listing-intake/logic.ts";

Deno.test("phone normalization supports Turkish national and international forms", () => {
  const cases: Array<[string, string]> = [
    ["0553 738 38 06", "905537383806"],
    ["5537383806", "905537383806"],
    ["+90 (553) 738-38-06", "905537383806"],
    ["0090 553 738 38 06", "905537383806"],
  ];
  for (const [input, expected] of cases) {
    if (normalizePhone(input) !== expected) throw new Error("Phone normalization failed: " + input);
  }
});

Deno.test("title categorization recognizes the marketplace category IDs", () => {
  const cases: Array<[string, number | null]> = [
    ["Hyundai Accent Era dizel motor komple", 1],
    ["Volkswagen DSG şanzıman", 2],
    ["Ön tampon", 3],
    ["Sağ far", 4],
    ["Enjektör", 5],
    ["Ön amortisör", 6],
    ["Fren kaliperi", 7],
    ["Klima kompresörü", 8],
    ["Partikül filtresi egzoz", 9],
    ["Yağ filtresi", 10],
    ["Aksesuar kasnağı", 11],
    ["Çelik jant", 12],
    ["Bilinmeyen parça", null],
  ];
  for (const [title, expected] of cases) {
    if (categoryForTitle(title) !== expected) {
      throw new Error("Wrong category for title: " + title);
    }
  }
});

Deno.test("automatic publication requires an unambiguous active category and vehicle model", () => {
  if (!canAutoPublishClassifiedListing(1, 1, 42)) throw new Error("Complete classification should auto-publish");
  if (!canAutoPublishClassifiedListing(1, null, 42)) throw new Error("Missing optional subcategory should not block publication");
  if (canAutoPublishClassifiedListing(null, null, 42)) throw new Error("Missing category must require review");
  if (canAutoPublishClassifiedListing(1, 1, null)) throw new Error("Missing vehicle model must require review");
  if (canAutoPublishClassifiedListing(1, 2, 42)) throw new Error("Conflicting subcategory must require review");
});

Deno.test("vehicle matching requires both brand and model and rejects unresolved matches", () => {
  const models = [
    { id: 11, name: "Accent Era", brand_id: 1, brand: { name: "Hyundai", vehicle_type: "Otomobil" } },
    { id: 12, name: "i20", brand_id: 1, brand: { name: "Hyundai", vehicle_type: "Otomobil" } },
  ];
  if (vehicleModelForTitle("Hyundai Accent Era motor", models) !== 11) {
    throw new Error("Exact brand/model match failed");
  }
  if (vehicleModelForTitle("Hyundai motor", models) !== null) {
    throw new Error("Brand without model must remain unresolved");
  }
});

Deno.test("unspecified part type defaults to used and does not block auto-publication", () => {
  for (const title of ["Hyundai Accent Era motor", "Fiat Egea sağ ön kapı", "BMW 320 far"]) {
    if (!canAutoPublishClassifiedListing(1, null, 42)) {
      throw new Error("A missing part-type label must not block otherwise classified publication: " + title);
    }
    if (partTypeForTitle(title) !== "used") {
      throw new Error("Unspecified part type must default to used: " + title);
    }
  }
  if (partTypeForTitle("Toyota Corolla sıfır far") !== "new") {
    throw new Error("Explicit zero/new wording must still select new stock");
  }
});

Deno.test("part type defaults to used and detects zero/new stock wording", () => {
  if (partTypeForTitle("Accent motor komple") !== "used") throw new Error("Used part type failed");
  if (partTypeForTitle("Sıfır sandık motor") !== "new") throw new Error("New part type failed");
});

Deno.test("listing slug is normalized and unique", () => {
  const first = listingSlug("Şanzıman & Ön Kapı");
  const second = listingSlug("Şanzıman & Ön Kapı");
  if (!first.startsWith("sanziman-on-kapi-") || first === second) {
    throw new Error("Listing slug normalization/uniqueness failed");
  }
});

Deno.test("Meta signature accepts valid HMAC and rejects invalid signatures", async () => {
  const raw = '{"object":"whatsapp_business_account"}';
  const secret = "test-meta-app-secret";
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const hex = [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (!await validSignature(raw, "sha256=" + hex, secret)) throw new Error("Valid signature rejected");
  if (await validSignature(raw, "sha256=" + "0".repeat(64), secret)) throw new Error("Invalid signature accepted");
  if (await validSignature(raw, null, secret)) throw new Error("Missing signature accepted");
});
