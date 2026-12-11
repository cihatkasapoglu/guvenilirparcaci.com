export function normalizePhone(value: string): string {
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = "90" + digits.slice(1);
  if (digits.length === 10) digits = "90" + digits;
  return digits;
}

export function categoryForTitle(title: string): number | null {
  const t = title.toLocaleLowerCase("tr-TR");
  const rules: Array<[number, RegExp]> = [
    [2, /şanzıman|sanziman|vites|volan/],
    [3, /kapı|kapi|kaput|çamurluk|camurluk|tampon|bagaj|panjur|marşpiyel|kaporta|karoser/],
    [7, /fren|kaliper|balata|abs|fren diski|debriyaj/],
    [8, /klima|kalorifer|radyatör|radyator|soğutma|sogutma|fan motoru|kompresör|kompresor/],
    [9, /egzoz|katalizör|katalizor|susturucu|partikül|partikul/],
    [10, /filtre/],
    [12, /jant|lastik|bijon|stepne/],
    [5, /enjektör|enjektor|yakıt pompası|yakit pompasi|benzin pompası|mazot pompası|şamandıra|samandira|ateşleme|atesleme|bobin|buji/],
    [6, /\\baks\\b|rot başı|rot basi|amortisör|amortisor|salıncak|salincak|direksiyon|porya/],
    [4, /far|stop lambası|stop lambasi|sinyal|ayna|alternatör|alternator|marş motoru|mars motoru|tesisat|beyin|ecu|sensör|sensor/],
    [1, /motor|silindir|piston|krank|subap|supap|turbo|sandık|sandak|silindir kapağı|silindir kapagi/],
    [11, /manifold|kasnak|kasnağı|kasnagi|kayış|kayis|zincir|mekanik|pompa|rulman/],
  ];
  return rules.find(([, pattern]) => pattern.test(t))?.[0] ?? null;
}

export function canAutoPublishClassifiedListing(
  categoryId: number | null,
  subcategoryCategoryId: number | null,
  vehicleModelId: number | null,
): boolean {
  if (!Number.isSafeInteger(categoryId) || (categoryId ?? 0) < 1) return false;
  if (!Number.isSafeInteger(vehicleModelId) || (vehicleModelId ?? 0) < 1) return false;
  if (subcategoryCategoryId !== null && subcategoryCategoryId !== categoryId) return false;
  return true;
}

export function hasExplicitPartTypeForTitle(title: string): boolean {
  return /sıfır|sifir|yeni|0\\s*km|sandık|sandak|çıkma|cikma|ikinci\\s*el|2\\.\\s*el|kullanılmış|kullanilmis|revizyonlu/i.test(title);
}

export function partTypeForTitle(title: string): "new" | "used" {
  return /sıfır|sifir|yeni|0\s*km|sandık|sandak/i.test(title) ? "new" : "used";
}

export function listingSlug(title: string): string {
  const base = title.toLocaleLowerCase("tr-TR")
    .replaceAll("ı", "i").replaceAll("ğ", "g").replaceAll("ü", "u")
    .replaceAll("ş", "s").replaceAll("ö", "o").replaceAll("ç", "c")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 90);
  return (base || "whatsapp-ilan") + "-" + crypto.randomUUID().slice(0, 8);
}

export async function validSignature(raw: string, signature: string | null, secret: string): Promise<boolean> {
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


export function normalizeCatalogText(value: string): string {
  return value.toLocaleLowerCase("tr-TR")
    .replaceAll("ı", "i")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function containsCatalogPhrase(haystack: string, phrase: string): boolean {
  const h = " " + normalizeCatalogText(haystack) + " ";
  const p = " " + normalizeCatalogText(phrase) + " ";
  return p.length > 2 && h.includes(p);
}

export type SubcategoryCandidate = { id: number; category_id: number; name: string };

export function subcategoryForTitle(
  title: string,
  subcategories: SubcategoryCandidate[],
): SubcategoryCandidate | null {
  const aliases: Record<string, string[]> = {
    "yakit samandirasi": ["samandira", "depo samandirasi", "yakit samandirasi"],
  };
  const matches = subcategories.filter((item) => {
    const itemName = normalizeCatalogText(item.name);
    return containsCatalogPhrase(title, item.name) ||
      (aliases[itemName] ?? []).some((alias) => containsCatalogPhrase(title, alias));
  });
  if (!matches.length) return null;
  const longest = Math.max(...matches.map((item) => normalizeCatalogText(item.name).length));
  const best = matches.filter((item) => normalizeCatalogText(item.name).length === longest);
  const categoryIds = new Set(best.map((item) => item.category_id));
  if (categoryIds.size !== 1) return null;
  return best.sort((a, b) => a.id - b.id)[0];
}

export type VehicleModelCandidate = {
  id: number;
  name: string;
  brand_id: number;
  brand: { name: string; vehicle_type?: string } | { name: string; vehicle_type?: string }[] | null;
};

export function vehicleModelForTitle(
  title: string,
  models: VehicleModelCandidate[],
): number | null {
  const aliases: Record<string, string[]> = {
    volkswagen: ["vw"],
    "mercedes benz": ["mercedes"],
    "land rover": ["landrover"],
    "alfa romeo": ["alfa"],
  };
  const matches: Array<{ id: number; score: number }> = [];
  for (const model of models) {
    const brandRecord = Array.isArray(model.brand) ? model.brand[0] : model.brand;
    const brandName = brandRecord?.name ?? "";
    if (!brandName || !model.name) continue;
    const brandMatches = [brandName, ...(aliases[normalizeCatalogText(brandName)] ?? [])]
      .some((name) => containsCatalogPhrase(title, name));
    if (!brandMatches || !containsCatalogPhrase(title, model.name)) continue;
    const vehicleType = brandRecord?.vehicle_type ?? "";
    const titleHintsCommercial = /hafif ticari|panelvan|kamyonet|ticari/i.test(title);
    const titleHintsMinibus = /minib[uü]s|midib[uü]s/i.test(title);
    const titleHintsPassenger = /otomobil|binek|sedan|hatchback|station wagon|suv/i.test(title);
    const commercialModels = new Set([
      "doblo", "ducato", "fiorino", "scudo", "talento", "qubo",
      "transit", "connect", "courier", "custom", "combo", "vivaro",
      "expert", "partner", "berlingo", "jumpy", "caddy", "crafter",
    ]);
    let typeBonus = 0;
    if (titleHintsMinibus && /minib[uü]s|midib[uü]s/i.test(vehicleType)) typeBonus = 100;
    else if (titleHintsCommercial && /hafif ticari|ticari|kamyonet/i.test(vehicleType)) typeBonus = 100;
    else if (titleHintsPassenger && /otomobil/i.test(vehicleType)) typeBonus = 100;
    else if (!titleHintsMinibus && !titleHintsCommercial && !titleHintsPassenger &&
      commercialModels.has(normalizeCatalogText(model.name)) &&
      /hafif ticari/i.test(vehicleType)) typeBonus = 20;
    else if (!titleHintsMinibus && !titleHintsCommercial && !titleHintsPassenger && /otomobil/i.test(vehicleType)) typeBonus = 10;
    matches.push({
      id: model.id,
      score: normalizeCatalogText(brandName).length + normalizeCatalogText(model.name).length + typeBonus,
    });
  }
  if (!matches.length) return null;
  matches.sort((a, b) => b.score - a.score || a.id - b.id);
  const bestScore = matches[0].score;
  const bestIds = [...new Set(matches.filter((item) => item.score === bestScore).map((item) => item.id))];
  return bestIds.length === 1 ? bestIds[0] : null;
}
