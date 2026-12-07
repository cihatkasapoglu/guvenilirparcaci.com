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
    [5, /enjektör|enjektor|yakıt pompası|yakit pompasi|benzin pompası|mazot pompası|ateşleme|atesleme|bobin|buji/],
    [6, /\\baks\\b|rot başı|rot basi|amortisör|amortisor|salıncak|salincak|direksiyon|porya/],
    [4, /far|stop lambası|stop lambasi|sinyal|ayna|alternatör|alternator|marş motoru|mars motoru|tesisat|beyin|ecu|sensör|sensor/],
    [1, /motor|silindir|piston|krank|subap|supap|turbo|sandık|sandak|silindir kapağı|silindir kapagi/],
    [11, /manifold|kasnak|kasnağı|kasnagi|kayış|kayis|zincir|mekanik|pompa|rulman/],
  ];
  return rules.find(([, pattern]) => pattern.test(t))?.[0] ?? null;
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
