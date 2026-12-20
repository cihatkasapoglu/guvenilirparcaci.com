import fs from "node:fs/promises";
import path from "node:path";

// Web ilan detay sayfalarını yeniden üret: Cihat Hyundai dahil tüm yayındaki ilanlar.
// Yeniden yayın tetiklemesi: Supabase ilanlarını her çalışmada güncel SEO sayfalarına dönüştür.
// Topbar düzeltmesi: mevcut ilan sayfalarını yeniden üretmek için tetikleme.
// Yeniden oluşturma tetiklemesi: 1000045 ilanı dahil yayındaki ilan sayfalarını üret.
const API = process.env.SUPABASE_URL || "https://ugqsazhpfnqiqonhvkcb.supabase.co";
const KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_pfYeKe4n7HqXZBsuzb-1bA_4GFBwWlJ";
const SITE = "https://guvenilirparcaci.com";
const OUT = path.join(process.cwd(), "ilan");
// Listing interactions are rendered on the SEO pages; do not use the legacy marketplace viewer.
// Rebuild all direct firm, brand, model and listing URLs after the routing cleanup.
// Firma/marka/model sayfalarının ilk HTML çıktısı arama motorları için içerik taşır.

function slugify(v) {
  return String(v || "").toLocaleLowerCase("tr-TR").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/ı/g, "i").replace(/ğ/g, "g")
    .replace(/ü/g, "u").replace(/ş/g, "s").replace(/ö/g, "o").replace(/ç/g, "c")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 100).replace(/-+$/g, "") || "yedek-parca-ilani";
}
function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function publicImage(key) {
  if (!key || !(key.startsWith("firms/") || key.startsWith("listings/"))) return "";
  return API + "/storage/v1/object/public/site-images/" + key.split("/").map(encodeURIComponent).join("/");
}
function money(value, type) {
  if (type === "ask" || value == null || value === "") return "Fiyat sorunuz";
  return new Intl.NumberFormat("tr-TR", {style:"currency",currency:"TRY",maximumFractionDigits:2}).format(Number(value));
}
function waNumber(value) {
  let n = String(value || "").replace(/\D/g, "");
  if (n.startsWith("90")) return n;
  if (n.startsWith("0")) return "9" + n;
  if (n.length === 10) return "90" + n;
  return n;
}
async function table(name, params) {
  const all = [];
  for (let offset = 0; ; offset += 1000) {
    const u = new URL(API + "/rest/v1/" + name);
    Object.entries(params).forEach(([k,v]) => u.searchParams.set(k,v));
    const res = await fetch(u, {headers:{apikey:KEY,Authorization:"Bearer "+KEY,Range:offset+"-"+(offset+999),"Range-Unit":"items"}});
    if (!res.ok) throw new Error(name+" HTTP "+res.status+": "+(await res.text()).slice(0,400));
    const batch = await res.json();
    all.push(...batch);
    if (batch.length < 1000) break;
  }
  return all;
}
let provinceNames = new Map(), districtNames = new Map();
function locationLabel(value, map) {
  const raw = String(value ?? "").trim();
  return /^\d+$/.test(raw) ? (map.get(raw) || raw) : raw;
}
async function loadLocationNames() {
  const base = "https://raw.githubusercontent.com/volkansenturk/turkiye-iller-ilceler/master/";
  try {
    const [provinceResponse, districtResponse] = await Promise.all([fetch(base + "il.json"), fetch(base + "ilce.json")]);
    if (!provinceResponse.ok || !districtResponse.ok) throw new Error("Adres listesi alınamadı");
    const [provinceJson, districtJson] = await Promise.all([provinceResponse.json(), districtResponse.json()]);
    const provinceTable = provinceJson.find(x => x.type === "table" && x.name === "il");
    const districtTable = districtJson.find(x => x.type === "table" && x.name === "ilce");
    for (const x of provinceTable?.data || []) provinceNames.set(String(x.id), x.name);
    for (const x of districtTable?.data || []) districtNames.set(String(x.id), x.name);
    console.log("İl/ilçe kodları çözüldü: " + provinceNames.size + " il, " + districtNames.size + " ilçe");
  } catch (error) {
    console.warn("İl/ilçe isim listesi yüklenemedi; kayıtlı değerler korunacak:", error.message);
  }
}
function makePage(l, firm, category, subcategory, photos, compat, brandIdsByName) {
  const slug = slugify(l.title) + "-" + l.listing_number;
  const canonical = SITE + "/ilan/" + slug + "/";
  const title = String(l.title || "Yedek parça ilanı");
  const description = String(l.description || title).replace(/\s+/g," ").trim().slice(0,155);
  const urls = photos.map(x => publicImage(x.r2_object_key)).filter(Boolean);
  const cover = urls[0] || "";
  const part = l.part_type === "new" ? "Sıfır Parça" : "Oto Çıkma Parça";
  const price = money(l.price_try,l.price_type);
  const phone = String((firm && firm.phone) || "").replace(/\D/g,"");
  const phoneDigits = phone.startsWith("90") ? phone.slice(2) : (phone.startsWith("0") ? phone.slice(1) : phone);
  const phoneDisplay = phoneDigits.length === 10 ? "+90 " + phoneDigits.slice(0,3) + " " + phoneDigits.slice(3,6) + " " + phoneDigits.slice(6,8) + " " + phoneDigits.slice(8) : (phone ? "+" + (phone.startsWith("90") ? phone : "90" + phone) : "");
  const wa = waNumber((firm && firm.whatsapp) || (firm && firm.phone));
  const firmLogo = publicImage(firm && firm.logo_object_key);
  const firmStoreUrl = firm && firm.slug ? "/" + encodeURIComponent(firm.slug) : "";
  const listingProvince = locationLabel(l.province, provinceNames);
  const listingDistrict = locationLabel(l.district, districtNames);
  const firmProvince = locationLabel(firm && firm.province, provinceNames);
  const firmDistrict = locationLabel(firm && firm.district, districtNames);
  const place = [listingProvince,listingDistrict].filter(Boolean).join(" / ");
  const compatible = compat.length ? compat.map(x => ((x.brand || "")+" "+(x.model || "")).trim()+
    ((x.year_from || x.year_to) ? " ("+[x.year_from,x.year_to].filter(Boolean).join(" - ")+")" : "")).join(", ") : "Belirtilmemiş";
  const categoryUrl = category && category.slug ? "/kategori/" + encodeURIComponent(category.slug) + "/" : "/marketplace/";
  const partUrl = category && category.slug ? categoryUrl + "&part=" + (l.part_type === "new" ? "new" : "used") : "/marketplace/";
  const crumbs = ['<a href="/">Ana sayfa</a>', '<a href="'+esc(partUrl)+'">'+esc(part)+'</a>'];
  if (category && category.name) crumbs.push('<a href="'+esc(categoryUrl)+'">'+esc(category.name)+'</a>');
  if (subcategory && subcategory.name) {
    const subUrl = categoryUrl + "&sub=" + encodeURIComponent(subcategory.id);
    crumbs.push('<a href="'+esc(subUrl)+'">'+esc(subcategory.name)+'</a>');
  }
  const breadcrumbItems = [{name:"Ana sayfa",item:SITE+"/"},{name:part,item:SITE+partUrl}];
  const seenBrands = new Set(), seenModels = new Set();
  for (const x of compat) {
    const brandKey = String(x.brand || "").toLocaleLowerCase("tr-TR");
    if (x.brand && !seenBrands.has(brandKey)) {
      seenBrands.add(brandKey);
      const ids = (brandIdsByName.get(brandKey) || [x.brandId]).filter(Boolean);
      const brandSlug = brandSlugsByName.get(brandKey);
      const brandUrl = brandSlug ? "/marka/" + encodeURIComponent(brandSlug) + "/" : categoryUrl + "&brand=" + encodeURIComponent(ids.join(","));
      crumbs.push('<a href="'+esc(brandUrl)+'">'+esc(x.brand)+'</a>');
      if (brandSlug) breadcrumbItems.push({name:x.brand,item:SITE+brandUrl});
    }
    const modelKey = brandKey + "|" + String(x.model || "").toLocaleLowerCase("tr-TR");
    if (x.model && !seenModels.has(modelKey)) {
      seenModels.add(modelKey);
      const ids = compat.filter(y => String(y.brand || "").toLocaleLowerCase("tr-TR") === brandKey && String(y.model || "").toLocaleLowerCase("tr-TR") === String(x.model).toLocaleLowerCase("tr-TR")).map(y=>y.vehicleModelId).filter(Boolean);
      const brandIds = (brandIdsByName.get(brandKey) || [x.brandId]).filter(Boolean);
      const modelUrl = ids.length ? "/model/" + slugify((x.brand||"")+"-"+x.model) + "-" + ids[0] + "/" : categoryUrl + "&brand=" + encodeURIComponent(brandIds.join(","));
      crumbs.push('<a href="'+esc(modelUrl)+'">'+esc(x.model)+'</a>');
      if (ids.length) breadcrumbItems.push({name:x.model,item:SITE+modelUrl});
    }
  }
  const breadcrumbHtml = crumbs.join(' <span aria-hidden="true">/</span> ');
  if (category && category.name) breadcrumbItems.push({name:category.name,item:SITE+categoryUrl});
  if (subcategory && subcategory.name) breadcrumbItems.push({name:subcategory.name,item:SITE+categoryUrl+"&sub="+encodeURIComponent(subcategory.id)});
  const breadcrumbSchema = {"@context":"https://schema.org","@type":"BreadcrumbList",itemListElement:breadcrumbItems.map((x,i)=>({"@type":"ListItem",position:i+1,name:x.name,item:x.item}))};
  const schema = {"@context":"https://schema.org","@type":"Product",name:title,description:String(l.description||"").slice(0,5000),
    category:(category && category.name)||"Oto yedek parça",sku:String(l.listing_number),url:canonical,image:urls,
    itemCondition:l.part_type==="new"?"https://schema.org/NewCondition":"https://schema.org/UsedCondition",
    seller:{"@type":"AutoPartsStore",name:(firm&&firm.name)||"Güvenilir Parçacı",
      address:{"@type":"PostalAddress",streetAddress:(firm&&firm.address)||"",addressLocality:firmDistrict||listingDistrict||"",
      addressRegion:firmProvince||listingProvince||"",addressCountry:"TR"}}};
  const numericPrice = Number(l.price_try);
  if (l.price_type!=="ask" && l.price_try!=null && Number.isFinite(numericPrice) && numericPrice>0) schema.offers={"@type":"Offer",priceCurrency:"TRY",price:numericPrice,url:canonical};
  const gallery = cover
    ? '<img id="cover" class="hero" src="'+esc(cover)+'" alt="'+esc(title)+'" fetchpriority="high">'+
      (urls.length>1?'<div class="thumbs">'+urls.map((u,i)=>'<button class="thumb'+(i===0?' active':'')+'" type="button" data-image="'+esc(u)+'" aria-label="Ürün fotoğrafı '+(i+1)+'"><img src="'+esc(u)+'" alt="'+esc(title)+' fotoğraf '+(i+1)+'" loading="lazy"></button>').join("")+'</div>':"")
    : '<div class="hero no-photo">Fotoğraf bulunmuyor</div>';
  const published = l.published_at ? new Date(l.published_at).toLocaleDateString("tr-TR") : "";
  const specs = [["Kategori",(category&&category.name)||"Belirtilmemiş"],["Parça türü",part],["Motor kodu",l.engine_code||"Belirtilmemiş"],
    ["Yakıt",l.fuel_type||"Belirtilmemiş"],["OEM numarası",l.oem_number||"Belirtilmemiş"],["Konum",place||"Belirtilmemiş"],
    ["İlan numarası",l.listing_number],["Araç uyumluluğu",compatible],["İlan tarihi",published]];
  const specHtml = specs.map(x=>'<div><b>'+esc(x[0])+'</b>'+esc(x[1])+'</div>').join("");
  const whatsappMessage = [
    "Merhaba, guvenilirparcaci.com üzerinden ilanınızı gördüm. Bu ürün hakkında güncel fiyat bilgisi almak istiyorum.",
    "",
    "İlan: " + title,
    "İlan bağlantısı: " + canonical
  ].join("\n");
  const whatsappUrl = wa ? "https://wa.me/" + wa + "?text=" + encodeURIComponent(whatsappMessage) : "";
  const contact = (phone?'<div class="firm-phone"><span class="firm-phone-label">Telefon numarası</span><a class="firm-phone-number" href="tel:'+esc(phone)+'">'+esc(phoneDisplay)+'</a><a class="btn call-btn" href="tel:'+esc(phone)+'">☎ Telefonla Ara</a></div>':'<div class="firm-phone-missing">Telefon numarası belirtilmemiş</div>')+
    (wa?'<a class="btn whatsapp" href="'+esc(whatsappUrl)+'" target="_blank" rel="noopener noreferrer">WhatsApp ile İletişim</a>':"");
  const descHtml = esc(l.description||"Açıklama eklenmemiş.").replace(/\r\n?/g,"\n").replace(/\n/g,"<br>");

  const schemaText = JSON.stringify(schema).replace(/</g,"\\u003c").replace(/>/g,"\\u003e").replace(/&/g,"\\u0026");
  const breadcrumbSchemaText = JSON.stringify(breadcrumbSchema).replace(/</g,"\\u003c").replace(/>/g,"\\u003e").replace(/&/g,"\\u0026");
  const pageConfig = JSON.stringify({listingId:l.id,categoryId:l.category_id,partType:l.part_type}).replace(/</g,"\\u003c");
  const interactionScript = "<script type=\"module\">import {createClient} from \"https://esm.sh/@supabase/supabase-js@2\";const URL=\"https://ugqsazhpfnqiqonhvkcb.supabase.co\",KEY=\"sb_publishable_pfYeKe4n7HqXZBsuzb-1bA_4GFBwWlJ\",CFG=" + pageConfig + ";const sb=createClient(URL,KEY),$=id=>document.getElementById(id),id=CFG.listingId;async function publicAction(action,payload={}){const r=await fetch(URL+\"/functions/v1/public-interactions\",{method:\"POST\",headers:{\"Content-Type\":\"application/json\",\"apikey\":KEY,\"Authorization\":\"Bearer \"+KEY},body:JSON.stringify({action,listing_id:id,...payload})});const d=await r.json();if(!r.ok)throw new Error(d.error||\"İşlem başarısız.\");return d;}try{let v=localStorage.getItem(\"gp_visitor_id\");if(!v){v=crypto.randomUUID();localStorage.setItem(\"gp_visitor_id\",v);}const r=await publicAction(\"view\",{visitor_id:v});$(\"viewCount\").textContent=\"Görüntülenme: \"+r.views;}catch(e){$(\"viewCount\").textContent=\"Görüntülenme bilgisi şu anda alınamıyor.\";}async function syncFavorite(){const{data:{user}}=await sb.auth.getUser();if(!user){$(\"favoriteBtn\").textContent=\"♡ Favorilere ekle\";return;}const{data,error}=await sb.from(\"favorites\").select(\"listing_id\").eq(\"listing_id\",id).eq(\"user_id\",user.id).maybeSingle();if(error)throw error;$(\"favoriteBtn\").textContent=data?\"♥ Favorilerimden çıkar\":\"♡ Favorilere ekle\";}$(\"favoriteBtn\").addEventListener(\"click\",async()=>{try{const{data:{user}}=await sb.auth.getUser();if(!user){$(\"buyerAuthLink\").href=\"/uye-giris.html?next=\"+encodeURIComponent(location.pathname);$(\"favoriteAuth\").style.display=\"block\";$(\"favoriteStatus\").textContent=\"Favoriler için giriş yapın veya üye olun.\";return;}const{data,error}=await sb.from(\"favorites\").select(\"listing_id\").eq(\"listing_id\",id).eq(\"user_id\",user.id).maybeSingle();if(error)throw error;if(data){const r=await sb.from(\"favorites\").delete().eq(\"listing_id\",id).eq(\"user_id\",user.id);if(r.error)throw r.error;}else{const r=await sb.from(\"favorites\").insert({listing_id:id,user_id:user.id});if(r.error)throw r.error;}await syncFavorite();}catch(e){$(\"favoriteStatus\").textContent=e.message;}});syncFavorite().catch(e=>$(\"favoriteStatus\").textContent=e.message);$(\"complaintForm\").addEventListener(\"submit\",async e=>{e.preventDefault();$(\"complaintStatus\").textContent=\"Gönderiliyor…\";try{await publicAction(\"complaint\",{email:$(\"complaintEmail\").value,reason:$(\"complaintReason\").value,explanation:$(\"complaintExplanation\").value,website:$(\"complaintWebsite\").value});$(\"complaintStatus\").textContent=\"Şikâyetiniz alındı. Teşekkür ederiz.\";$(\"complaintForm\").reset();}catch(e){$(\"complaintStatus\").textContent=e.message;}});async function similar(){const t=$(\"similarListings\");try{let q=sb.from(\"listings\").select(\"id,title,price_try,firm_id,category_id,listing_number\").eq(\"status\",\"published\").gt(\"expires_at\",new Date().toISOString()).neq(\"id\",id).order(\"published_at\",{ascending:false}).limit(8);if(CFG.categoryId)q=q.eq(\"category_id\",CFG.categoryId);else q=q.eq(\"part_type\",CFG.partType);const{data,error}=await q;if(error)throw error;if(!data?.length){t.textContent=\"Şu anda bu ilana benzer başka ilan bulunmuyor.\";return;}const ids=data.map(x=>x.id),fids=[...new Set(data.map(x=>x.firm_id))];const[p,shops]=await Promise.all([sb.from(\"listing_images\").select(\"listing_id,r2_object_key\").in(\"listing_id\",ids).order(\"display_order\"),sb.from(\"public_firm_directory\").select(\"id,name\").in(\"id\",fids)]);if(p.error||shops.error)throw p.error||shops.error;const pm=new Map(),sm=new Map((shops.data||[]).map(x=>[x.id,x.name]));for(const x of p.data||[])if(x.r2_object_key&&!x.r2_object_key.startsWith(\"drafts/\")&&!pm.has(x.listing_id))pm.set(x.listing_id,x.r2_object_key);const img=k=>URL+\"/storage/v1/object/public/site-images/\"+k.split(\"/\").map(encodeURIComponent).join(\"/\");const clean=x=>String(x||\"\").replace(/[&<>\"]/g,\"\");const slug=x=>clean(x).toLocaleLowerCase(\"tr-TR\").normalize(\"NFD\").replace(/[\\u0300-\\u036f]/g,\"\").replace(/ı/g,\"i\").replace(/ğ/g,\"g\").replace(/ü/g,\"u\").replace(/ş/g,\"s\").replace(/ö/g,\"o\").replace(/ç/g,\"c\").replace(/[^a-z0-9]+/g,\"-\").replace(/^-|-$/g,\"\").slice(0,100);t.innerHTML=data.map(x=>'<a class=\"similar-item\" href=\"/ilan/'+slug(x.title)+'-'+x.listing_number+'/\">'+(pm.has(x.id)?'<img loading=\"lazy\" src=\"'+img(pm.get(x.id))+'\" alt=\"'+clean(x.title)+'\">':'<div class=\"similar-noimg\">Fotoğraf yok</div>')+'<div class=\"similar-info\"><b>'+clean(x.title)+'</b><div class=\"similar-price\">'+(x.price_try==null?\"Fiyat sorunuz\":new Intl.NumberFormat(\"tr-TR\",{style:\"currency\",currency:\"TRY\",maximumFractionDigits:2}).format(x.price_try))+'</div><div class=\"small\">'+clean(sm.get(x.firm_id)||\"Satıcı firma\")+'</div></div></a>').join(\"\");}catch(e){t.textContent=\"Benzer ilanlar şu anda yüklenemiyor.\";}}similar();</script>";
  const css = `*{box-sizing:border-box}html,body{margin:0;background:#f4f6f9;color:#172033;font-family:Arial,Helvetica,sans-serif}a{color:inherit}
.gp-topbar{display:block!important;width:100%!important;max-width:none!important;min-height:40px!important;margin:0!important;padding:0!important;background:#172033!important;color:#fff!important;font:13px/1.2 Arial,Helvetica,sans-serif!important;position:relative!important;z-index:1000!important}
.gp-topbar *{box-sizing:border-box!important;font-family:Arial,Helvetica,sans-serif!important}
.gp-topbar-inner{width:100%!important;max-width:1240px!important;min-height:40px!important;margin:0 auto!important;padding:6px 22px!important;display:flex!important;align-items:center!important;justify-content:space-between!important;gap:18px!important}
.gp-topbar-support{display:inline-flex!important;align-items:center!important;gap:8px!important;color:#fff!important;text-decoration:none!important;font-size:13px!important;font-weight:700!important;line-height:1.2!important;white-space:nowrap!important}
.gp-topbar-support svg{display:block!important;position:static!important;width:18px!important;height:18px!important;min-width:18px!important;max-width:18px!important;min-height:18px!important;max-height:18px!important;flex:0 0 18px!important;overflow:hidden!important;transform:none!important;fill:#fff!important;color:#fff!important}
.gp-topbar-tagline{display:block!important;color:#f2f4f7!important;font-size:13px!important;font-weight:650!important;line-height:1.2!important;text-align:center!important;white-space:nowrap!important}
.gp-topbar-social{display:flex!important;align-items:center!important;gap:8px!important}
.gp-topbar-social a{display:inline-flex!important;position:relative!important;align-items:center!important;justify-content:center!important;box-sizing:border-box!important;width:27px!important;height:27px!important;min-width:27px!important;max-width:27px!important;min-height:27px!important;max-height:27px!important;flex:0 0 27px!important;overflow:hidden!important;padding:0!important;margin:0!important;border:1px solid #ffffff47!important;border-radius:50%!important;color:#fff!important;text-decoration:none!important}
.gp-topbar-social svg{display:block!important;position:static!important;width:14px!important;height:14px!important;min-width:14px!important;max-width:14px!important;min-height:14px!important;max-height:14px!important;flex:0 0 14px!important;overflow:hidden!important;transform:none!important;fill:#fff!important;color:#fff!important}
@media(max-width:620px){.gp-topbar-inner{min-height:0!important;padding:8px 12px!important;gap:7px!important;flex-wrap:wrap!important;justify-content:center!important}.gp-topbar-support{font-size:11px!important}.gp-topbar-support svg{width:17px!important;height:17px!important;min-width:17px!important;max-width:17px!important;min-height:17px!important;max-height:17px!important;flex-basis:17px!important}.gp-topbar-tagline{order:3!important;width:100%!important;font-size:10px!important;white-space:normal!important}.gp-topbar-social{gap:6px!important}.gp-topbar-social a{width:25px!important;height:25px!important;min-width:25px!important;max-width:25px!important;min-height:25px!important;max-height:25px!important}}
.header{max-width:1240px;margin:auto;min-height:58px;padding:8px 20px;display:flex;align-items:center;justify-content:space-between;gap:18px}.brand img{display:block;width:220px;height:40px;object-fit:contain;object-position:left center;background:transparent;mix-blend-mode:multiply}.nav{display:flex;gap:14px;align-items:center;flex-wrap:wrap}.nav a{text-decoration:none;font-size:13px;font-weight:700}.nav .login{background:#344054;color:#fff;padding:9px 12px;border-radius:9px}.nav .seller{background:#b42318;color:#fff;padding:9px 12px;border-radius:9px}.wrap{max-width:1100px;margin:auto;padding:18px 22px}.crumb{font-size:13px;color:#667085;margin:0 0 14px}.crumb a{color:#667085;text-decoration:none}.layout{display:grid;grid-template-columns:minmax(0,1.12fr) minmax(300px,1fr) minmax(250px,.78fr);gap:16px;align-items:start}.layout>section:first-child{grid-column:1;grid-row:1/span 2}.layout>section:nth-child(2){grid-column:2;grid-row:1}.layout>section:nth-child(3){grid-column:3;grid-row:1/span 2}.layout>section:nth-child(4){grid-column:2;grid-row:2}.card{min-width:0;background:#fff;border:1px solid #e3e8ef;border-radius:14px;padding:18px;margin-bottom:16px}.hero{width:100%;height:390px;object-fit:contain;background:#f3f5f8;border-radius:10px;cursor:zoom-in}.gp-lightbox{display:none;position:fixed;inset:0;z-index:10020;background:rgba(0,0,0,.94);align-items:center;justify-content:center;padding:54px 18px 24px}.gp-lightbox.open{display:flex}.gp-lightbox img{max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain}.gp-lightbox-close,.gp-lightbox-prev,.gp-lightbox-next{position:absolute;border:0;border-radius:50%;background:rgba(255,255,255,.16);color:#fff;width:44px;height:44px;font-size:28px;line-height:1;cursor:pointer;display:grid;place-items:center}.gp-lightbox-close{top:12px;right:14px}.gp-lightbox-prev{left:12px;top:50%;transform:translateY(-50%)}.gp-lightbox-next{right:12px;top:50%;transform:translateY(-50%)}.gp-lightbox-count{position:absolute;top:22px;left:50%;transform:translateX(-50%);color:#fff;font-size:14px}.hero.no-photo{cursor:default}.no-photo{display:grid;place-items:center;color:#98a2b3}.thumbs{display:flex;gap:8px;overflow:auto;margin-top:10px}.thumb{padding:0;border:2px solid transparent;border-radius:8px;background:#fff;cursor:pointer}.thumb.active{border-color:#b42318}.thumb img{display:block;width:80px;height:70px;object-fit:cover;border-radius:6px}.small{font-size:13px;line-height:1.7;color:#667085}.layout h1{font-size:24px;line-height:1.3;margin:10px 0}.price{font-size:26px;font-weight:800;color:#b42318;margin:14px 0}.listing-title-card h2{font-size:17px;margin:22px 0 12px}.listing-title-card .spec{grid-template-columns:repeat(2,minmax(0,1fr))}.spec{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.spec div{background:#f7f8fa;border-radius:8px;padding:10px;font-size:14px}.spec b{display:block;font-size:12px;color:#667085;margin-bottom:4px}.firm-head{display:flex;align-items:center;gap:12px;margin-bottom:10px}.firm-logo{width:64px;height:64px;flex:0 0 64px;object-fit:contain;border:1px solid #e3e8ef;border-radius:10px;background:#fff;padding:5px}.firmname{min-width:0;font-size:18px;font-weight:800;line-height:1.35;white-space:normal;overflow-wrap:anywhere}.firmname a{color:inherit;text-decoration:none}.firmname a:hover{text-decoration:underline;color:#b42318}.firm-phone{margin:14px 0 4px;padding:12px;background:#f7f8fa;border:1px solid #e5e9f0;border-radius:10px}.firm-phone-label{display:block;color:#667085;font-size:12px;font-weight:700;margin-bottom:4px}.firm-phone-number{display:block;color:#172033;text-decoration:none;font-size:20px;font-weight:800;letter-spacing:.2px;overflow-wrap:anywhere}.firm-phone-missing{margin:12px 0;color:#667085;font-size:13px}.btn{display:block;text-align:center;text-decoration:none;padding:13px;border-radius:9px;background:#b42318;color:#fff;font-weight:800;margin-top:10px}.call-btn{background:#263b57}.whatsapp{background:#087443}.desc{line-height:1.75;overflow-wrap:anywhere}.content-disclaimer{margin:0 0 18px;padding:14px 16px;background:#eef1f5;border-radius:9px;color:#596579;font-size:12px;line-height:1.7}.footer-links{padding-top:4px}.footer{max-width:1100px;margin:28px auto 0;padding:20px 22px;border-top:1px solid #e4e7ec;color:#667085;font-size:13px}.footer a{color:#667085;text-decoration:none;margin-right:14px}.similar-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.similar-item{display:block;min-width:0;text-decoration:none;color:inherit;border:1px solid #e4e7ec;border-radius:10px;overflow:hidden;background:#fff}.similar-item img,.similar-noimg{width:100%;height:130px;object-fit:cover;background:#f2f4f7}.similar-noimg{display:grid;place-items:center;color:#98a2b3;font-size:12px}.similar-info{padding:10px;font-size:14px;line-height:1.4}.similar-price{font-weight:800;color:#b42318;margin-top:7px}.action-btn{display:block;width:100%;padding:12px;border:0;border-radius:9px;background:#172033;color:#fff;font-weight:700;cursor:pointer;margin-top:10px}.interaction form{display:grid;gap:9px}.interaction label{font-size:13px;font-weight:700}.interaction input,.interaction select,.interaction textarea{width:100%;padding:10px;border:1px solid #d0d5dd;border-radius:8px;font:inherit}.honeypot{position:absolute;left:-9999px}@media(max-width:980px){.layout{grid-template-columns:minmax(0,1fr) minmax(280px,.9fr)}.layout>section:first-child{grid-column:1;grid-row:1}.layout>section:nth-child(2){grid-column:2;grid-row:1}.layout>section:nth-child(3){grid-column:1;grid-row:2}}@media(max-width:1100px){.layout{grid-template-columns:minmax(0,1fr)!important;gap:12px!important}.layout>section:first-child,.layout>section:nth-child(2),.layout>section:nth-child(3),.layout>section:nth-child(4){grid-column:1!important;grid-row:auto!important;min-width:0!important;width:100%!important}.layout>section:first-child{order:1}.layout>section:nth-child(2){order:2}.layout>section:nth-child(3){order:3}.layout>section:nth-child(4){order:4}.firm-head{min-width:0}.firmname{min-width:0;white-space:normal;overflow-wrap:break-word;word-break:normal}}@media(max-width:760px){.header{padding:8px 14px;min-height:44px}.brand img{width:132px;height:25px}.nav{gap:6px}.nav a:not(.login):not(.seller){display:none}.nav .login,.nav .seller{font-size:11px;padding:7px 8px}.topbar-inner{font-size:11px;flex-wrap:wrap;justify-content:center}.topbar-tag{width:100%;text-align:center}.wrap{padding:12px}.layout{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}.layout>section:first-child,.layout>section:nth-child(2),.layout>section:nth-child(3){grid-column:1;grid-row:auto;min-width:0}.layout>section:first-child{order:1}.layout>section:nth-child(2){order:2}.layout>section:nth-child(3){order:3}.layout h1{font-size:21px;overflow-wrap:anywhere}.hero{height:270px}.spec{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.card{padding:14px}.footer{padding:18px 14px}.similar-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.similar-item img,.similar-noimg{height:110px}.firm-phone-number{font-size:18px}.firm-head{align-items:flex-start}.firm-logo{width:56px;height:56px;flex-basis:56px}}`;
  return '<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta name="theme-color" content="#f4f6f9"><meta name="robots" content="index,follow"><title>'+esc(title)+' | Güvenilir Parçacı</title>'+
    '<meta name="description" content="'+esc(description)+'"><link rel="canonical" href="'+esc(canonical)+'">'+
    '<meta property="og:site_name" content="Güvenilir Parçacı"><meta property="og:type" content="product"><meta property="og:title" content="'+esc(title)+' | Güvenilir Parçacı">'+
    '<meta property="og:description" content="'+esc(description)+'"><meta property="og:url" content="'+esc(canonical)+'">'+(cover?'<meta property="og:image" content="'+esc(cover)+'">':"")+
    '<meta name="twitter:card" content="summary_large_image"><script type="application/ld+json">'+schemaText+'</script><script type="application/ld+json">'+breadcrumbSchemaText+'</script><style>'+css+'</style></head><body>'+
    "<script id=\"gp-sitewide-topbar-script\">(function(){if(document.querySelector('.gp-topbar'))return;var b=document.createElement('div');b.className='gp-topbar';b.setAttribute('role','complementary');b.setAttribute('aria-label','İletişim ve sosyal medya');b.innerHTML='<div class=\"gp-topbar-inner\"><a class=\"gp-topbar-support\" href=\"https://wa.me/908505102110\" target=\"_blank\" rel=\"noopener noreferrer\" aria-label=\"WhatsApp Destek Hattı 0850 510 21 10\"><svg width=\"18\" height=\"18\" viewBox=\"0 0 24 24\" style=\"width:18px!important;height:18px!important;max-width:18px!important;max-height:18px!important\"><path d=\"M20.52 3.48A11.86 11.86 0 0 0 12.08 0C5.5 0 .15 5.35.15 11.93c0 2.1.55 4.15 1.6 5.96L0 24l6.27-1.64a11.9 11.9 0 0 0 5.8 1.48h.01c6.58 0 11.93-5.35 11.93-11.93 0-3.19-1.24-6.19-3.49-8.43ZM12.08 21.8h-.01a9.9 9.9 0 0 1-5.04-1.38l-.36-.21-3.72.98.99-3.63-.23-.37a9.87 9.87 0 0 1-1.52-5.26c0-5.46 4.44-9.9 9.9-9.9a9.83 9.83 0 0 1 7 2.9 9.83 9.83 0 0 1 2.9 7c0 5.46-4.45 9.87-9.91 9.87Zm5.43-7.4c-.3-.15-1.77-.87-2.04-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.47-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.07-.15-.67-1.62-.92-2.22-.24-.58-.48-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.49s1.07 2.89 1.22 3.09c.15.2 2.1 3.2 5.08 4.49.71.31 1.27.5 1.7.64.71.23 1.36.2 1.87.12.57-.09 1.77-.72 2.02-1.42.25-.7.25-1.3.17-1.42-.07-.13-.27-.2-.57-.35Z\"/></svg><span>WhatsApp Destek Hattı&nbsp; 0850 510 21 10</span></a><div class=\"gp-topbar-tagline\">Türkiye\\'nin Güvenilir Parçacıları</div><div class=\"gp-topbar-social\"><a href=\"https://www.instagram.com/guvenilirparcaci\" target=\"_blank\" rel=\"noopener noreferrer\" aria-label=\"Instagram\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" style=\"width:14px!important;height:14px!important;max-width:14px!important;max-height:14px!important\"><path d=\"M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5Zm0 2.2A2.8 2.8 0 0 0 4.2 7v10A2.8 2.8 0 0 0 7 19.8h10a2.8 2.8 0 0 0 2.8-2.8V7A2.8 2.8 0 0 0 17 4.2H7Zm5 2.3a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11Zm0 2.2a3.3 3.3 0 1 0 0 6.6 3.3 3.3 0 0 0 0-6.6Zm5.7-3.1a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6Z\"/></svg></a><a href=\"https://www.facebook.com/guvenilirparcaci\" target=\"_blank\" rel=\"noopener noreferrer\" aria-label=\"Facebook\"><svg width=\"14\" height=\"14\" style=\"display:block!important;width:14px!important;height:14px!important;max-width:14px!important;max-height:14px!important\" viewBox=\"0 0 24 24\"><path d=\"M13.5 22v-8.7h2.92l.44-3.4H13.5V7.73c0-.98.27-1.65 1.68-1.65H17V3.04C16.68 3 15.58 2.9 14.3 2.9c-2.67 0-4.5 1.63-4.5 4.62V9.9H6.78v3.4H9.8V22h3.7Z\"/></svg></a></div></div>';document.body.insertBefore(b,document.body.firstChild)})();</script>"+'<header class="header"><a class="brand" href="/" aria-label="Güvenilir Parçacı ana sayfa"><img src="/guvenilir-parcaci.jpg" alt="Güvenilir Parçacı"></a><nav class="nav"><a href="/marketplace/">İlanlar</a><a href="/marketplace/kategoriler.html">Kategoriler</a><a href="/marketplace/markalar.html">Markalar</a><a class="login" href="/uye-giris.html">Üye Girişi</a><a class="seller" href="/seller-panel/">Firma Girişi</a></nav></header>'+
    '<main class="wrap"><nav class="crumb" aria-label="Sayfa konumu">'+breadcrumbHtml+'</nav><div class="layout">'+
    '<section class="card">'+gallery+'</section><section class="card listing-title-card"><span class="small">'+esc(part)+'</span><h1>'+esc(title)+'</h1><div class="price">'+esc(price)+'</div></section>'+
    '<section class="card"><div class="firm-head">'+(firmLogo?'<img class="firm-logo" src="'+esc(firmLogo)+'" alt="'+esc((firm&&firm.name)||"Satıcı firma")+' logosu" loading="lazy">':"")+'<div class="firmname">'+(firmStoreUrl?'<a href="'+esc(firmStoreUrl)+'" aria-label="'+esc((firm&&firm.name)||"Satıcı firması")+' mağazasını ziyaret et">'+esc((firm&&firm.name)||"Satıcı firması")+'</a>':esc((firm&&firm.name)||"Satıcı firması"))+'</div></div><p class="small">'+esc([firmProvince||listingProvince,firmDistrict||listingDistrict].filter(Boolean).join(" / "))+'<br>'+esc((firm&&firm.address)||"")+'</p><p class="small">'+esc((firm&&firm.description)||"")+'</p>'+contact+'</section><section class="card listing-details-card"><h2>İlan Bilgileri</h2><div class="spec">'+specHtml+'</div></section></div>'+
    '<section class="card"><h2>İlan açıklaması</h2><div class="desc">'+descHtml+'</div></section><section class="card"><h2>Benzer ilanları inceleyin</h2><div id="similarListings" class="similar-grid">Benzer ilanlar yükleniyor…</div></section><section class="card interaction"><h2>İlan işlemleri</h2><div id="viewCount" class="small">Görüntülenme sayısı yükleniyor…</div><button type="button" id="favoriteBtn" class="action-btn">♡ Favorilere ekle</button><div id="favoriteAuth" style="display:none"><a id="buyerAuthLink" href="/uye-giris.html">Giriş yap veya ücretsiz üye ol →</a></div><div id="favoriteStatus" class="small"></div></section><section class="card interaction"><h2>Bu ilanı şikâyet et</h2><form id="complaintForm"><label>E-posta adresiniz</label><input id="complaintEmail" type="email" maxlength="254" required><label>Şikâyet nedeni</label><select id="complaintReason" required><option value="">Seçiniz</option><option>Yanlış veya yanıltıcı ilan</option><option>Uygunsuz içerik</option><option>Şüpheli veya sahte ürün</option><option>İletişim bilgileri hatalı</option><option>Diğer</option></select><label>Açıklama</label><textarea id="complaintExplanation" minlength="10" maxlength="2000" required></textarea><label class="honeypot">Web sitesi<input id="complaintWebsite" tabindex="-1" autocomplete="off"></label><button class="action-btn" type="submit">Şikâyeti gönder</button><div id="complaintStatus" class="small"></div></form></section></main>'+
    '<footer class="footer"><p class="content-disclaimer">GüvenilirParçacı’da kullanıcılar tarafından oluşturulan ilan, açıklama, görüş ve diğer içeriklerin doğruluğu, eksiksizliği, güncelliği ve yayımlanmasına ilişkin yasal sorumluluk, yürürlükteki mevzuat çerçevesinde içeriği paylaşan kullanıcıya aittir. Platform, kullanıcılar tarafından sağlanan bilgilerin doğruluğunu veya eksiksizliğini garanti etmez. Bir ilan ya da içerikle ilgili sorularınız ve ürünün güncel durumu hakkında bilgi almak için lütfen doğrudan ilan sahibiyle iletişime geçiniz. Bu açıklama, GüvenilirParçacı’nın kanundan doğan yükümlülüklerini ortadan kaldırmaz.</p><div class="footer-links">© '+new Date().getFullYear()+' Güvenilir Parçacı<br><br><a href="/hakkimizda.html">Hakkımızda</a><a href="/iletisim.html">İletişim</a><a href="/uyelik-sozlesmesi.html">Üyelik Sözleşmesi</a><a href="/uyelerinin-hak-ve-yukumlulukleri/">Üyelerinin Hak ve Yükümlülükleri</a><a href="/site-kullanimi/">Site kullanımı</a><a href="/kvkk.html">KVKK</a><a href="/gizlilik.html">Gizlilik</a></div></footer>'+
    '<div id="gpLightbox" class="gp-lightbox" role="dialog" aria-modal="true" aria-label="Büyük ürün fotoğrafı"><button type="button" class="gp-lightbox-close" aria-label="Kapat">×</button><button type="button" class="gp-lightbox-prev" aria-label="Önceki fotoğraf">‹</button><img id="gpLightboxImage" alt="'+esc(title)+'"><button type="button" class="gp-lightbox-next" aria-label="Sonraki fotoğraf">›</button><div id="gpLightboxCount" class="gp-lightbox-count"></div></div>'+
    '<script>(function(){const cover=document.getElementById("cover"),box=document.getElementById("gpLightbox"),big=document.getElementById("gpLightboxImage"),count=document.getElementById("gpLightboxCount");if(!cover||!box||!big)return;let images=[...new Set([cover.src,...[...document.querySelectorAll(".thumb")].map(b=>b.dataset.image)].filter(Boolean))],index=0;function show(i){index=(i+images.length)%images.length;big.src=images[index];count.textContent=(index+1)+" / "+images.length;}function open(){images=[...new Set([cover.src,...[...document.querySelectorAll(".thumb")].map(b=>b.dataset.image)].filter(Boolean))];show(Math.max(0,images.indexOf(cover.src)));box.classList.add("open");document.body.style.overflow="hidden";}function close(){box.classList.remove("open");document.body.style.overflow="";}cover.addEventListener("click",open);document.querySelector(".thumbs")?.addEventListener("click",e=>{const b=e.target.closest(".thumb");if(!b)return;cover.src=b.dataset.image;images=[...new Set([cover.src,...[...document.querySelectorAll(".thumb")].map(x=>x.dataset.image)].filter(Boolean))];document.querySelectorAll(".thumb").forEach(x=>x.classList.toggle("active",x===b));});box.querySelector(".gp-lightbox-close").addEventListener("click",close);box.querySelector(".gp-lightbox-prev").addEventListener("click",()=>show(index-1));box.querySelector(".gp-lightbox-next").addEventListener("click",()=>show(index+1));let touchStartX=0,touchStartY=0;box.addEventListener("touchstart",e=>{if(!box.classList.contains("open")||!e.touches.length)return;touchStartX=e.touches[0].clientX;touchStartY=e.touches[0].clientY;},{passive:true});box.addEventListener("touchend",e=>{if(!box.classList.contains("open")||!e.changedTouches.length)return;const dx=e.changedTouches[0].clientX-touchStartX,dy=e.changedTouches[0].clientY-touchStartY;if(Math.abs(dx)>45&&Math.abs(dx)>Math.abs(dy)*1.2){show(index+(dx<0?1:-1));}},{passive:true});box.addEventListener("click",e=>{if(e.target===box)close();});document.addEventListener("keydown",e=>{if(!box.classList.contains("open"))return;if(e.key==="Escape")close();if(e.key==="ArrowLeft")show(index-1);if(e.key==="ArrowRight")show(index+1);});})();</script>'+interactionScript+'</body></html>';
}

const now = new Date().toISOString();
await loadLocationNames();
const [listings,images,compatRows,firms,categories,subcategories,models,brands] = await Promise.all([
  table("listings",{select:"id,listing_number,title,description,price_try,price_type,part_type,province,district,engine_code,fuel_type,oem_number,category_id,subcategory_id,firm_id,published_at,expires_at,updated_at",status:"eq.published",expires_at:"gt."+now,order:"published_at.desc"}),
  table("listing_images",{select:"listing_id,r2_object_key,display_order,is_cover",order:"display_order.asc"}),
  table("listing_vehicle_compatibilities",{select:"listing_id,vehicle_model_id,year_from,year_to"}),
  table("public_firm_directory",{select:"id,name,slug,phone,whatsapp,province,district,address,description,logo_object_key"}),
  table("categories",{select:"id,name,slug"}),
  table("subcategories",{select:"id,name,category_id"}),
  table("vehicle_models",{select:"id,name,brand_id,slug,is_active"}),
  table("vehicle_brands",{select:"id,name,slug,is_active"})
]);
const firmMap=new Map(firms.map(x=>[String(x.id),x]));
// Static listing pages must only be generated for firms currently present in the public active-firm directory.
const publiclyVisibleFirmIds = new Set(firms.map(x=>String(x.id)));
const publiclyVisibleListings = listings.filter(x=>publiclyVisibleFirmIds.has(String(x.firm_id)));
const storeTemplate = await fs.readFile(path.join(process.cwd(),"marketplace","firma.html"),"utf8");
const brandTemplate = await fs.readFile(path.join(process.cwd(),"marketplace","marka.html"),"utf8");
const modelTemplate = await fs.readFile(path.join(process.cwd(),"marketplace","model.html"),"utf8");
function pageWithMeta(template,title,description,canonical,indexable=true) {
  let html = template;
  const titleStart = html.indexOf("<title>");
  const titleEnd = html.indexOf("</title>",titleStart);
  if (titleStart >= 0 && titleEnd >= 0) html = html.slice(0,titleStart)+"<title>"+esc(title)+"</title>"+html.slice(titleEnd+8);
  html = html.replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="'+esc(description)+'">');
  html = html.replace(/<link rel="canonical" href="[^"]*">/, '<link rel="canonical" href="'+esc(canonical)+'">');
  html = html.replace(/<meta name="robots" content="[^"]*">/, '<meta name="robots" content="'+(indexable?"index,follow":"noindex,follow")+'">');
  const meta = '<meta property="og:type" content="website"><meta property="og:site_name" content="Güvenilir Parçacı"><meta property="og:title" content="'+esc(title)+'"><meta property="og:description" content="'+esc(description)+'"><meta property="og:url" content="'+esc(canonical)+'">';
  return html.replace("</head>",meta+"</head>");
}
function staticListingCards(rows) {
  if (!rows.length) return '<div class="empty">Bu firmanın şu anda yayında aktif ilanı bulunmuyor.</div>';
  return rows.map(l => {
    const photo = (imageMap.get(String(l.id)) || []).sort((a,b)=>(a.display_order||0)-(b.display_order||0))[0];
    const cover = photo ? publicImage(photo.r2_object_key) : "";
    const href = "/ilan/" + slugify(l.title) + "-" + l.listing_number + "/";
    const place = [locationLabel(l.province,provinceNames),locationLabel(l.district,districtNames)].filter(Boolean).join(" / ");
    return '<a class="item" href="'+esc(href)+'">'+(cover?'<img src="'+esc(cover)+'" alt="'+esc(l.title)+'" loading="lazy">':'<div class="noimg">Fotoğraf yok</div>')+'<div class="info"><b>'+esc(l.title)+'</b><div class="price">'+esc(money(l.price_try,l.price_type))+'</div><span class="pill">'+(l.part_type==="new"?"Sıfır parça":"Çıkma parça")+'</span><div class="small">'+esc(place)+'</div><div class="small">İlan No: '+esc(l.listing_number)+'</div></div></a>';
  }).join("");
}
function makeFirmPage(firm) {
  const slug = String(firm.slug || "");
  const title = String(firm.name || "Yedek Parça Firması") + " | Güvenilir Parçacı";
  const place = [locationLabel(firm.province,provinceNames),locationLabel(firm.district,districtNames)].filter(Boolean).join(" / ");
  const description = (String(firm.name || "Yedek parça firması") + " firmasının " + (place ? place + " " : "") + "sıfır ve çıkma yedek parça ilanlarını, telefon ve WhatsApp iletişim bilgilerini inceleyin.").slice(0,155);
  const canonical = SITE + "/" + slug + "/";
  const logo = publicImage(firm.logo_object_key);
  const firmListings = publiclyVisibleListings.filter(x => String(x.firm_id) === String(firm.id));
  const phone = String(firm.phone || "").replace(/\D/g,"");
  const wa = waNumber(firm.whatsapp || firm.phone);
  const schema = {"@context":"https://schema.org","@type":"AutoPartsStore","name":firm.name,"description":String(firm.description||description),"url":canonical,
    "telephone":phone?("+"+phone):undefined,"image":logo||undefined,
    "address":{"@type":"PostalAddress","streetAddress":firm.address||"","addressLocality":locationLabel(firm.district,districtNames),"addressRegion":locationLabel(firm.province,provinceNames),"addressCountry":"TR"}};
  const itemList = {"@context":"https://schema.org","@type":"ItemList","name":String(firm.name||"Firma")+" aktif yedek parça ilanları","numberOfItems":firmListings.length,
    "itemListElement":firmListings.slice(0,50).map((l,i)=>({"@type":"ListItem","position":i+1,"url":SITE+"/ilan/"+slugify(l.title)+"-"+l.listing_number+"/","name":l.title}))};
  const profile = '<section class="store"><div class="profile">'+(logo?'<img class="logo" src="'+esc(logo)+'" alt="'+esc(firm.name)+' logosu">':'<div class="logo" style="display:grid;place-items:center;color:#667085">Firma</div>')+'<div class="identity"><h1>'+esc(firm.name)+'</h1><div class="small">'+esc(place)+'</div></div></div><div class="body">'+(firm.description?'<p>'+esc(firm.description)+'</p>':'<p>'+esc(firm.name)+' firmasının Güvenilir Parçacı üzerindeki yedek parça mağazası.</p>')+(firm.address?'<div class="address">'+esc(firm.address)+'</div>':'')+'<div class="contacts">'+(phone?'<a class="btn" href="tel:'+esc(phone)+'">Telefonla ara</a>':'')+(wa?'<a class="btn wa" href="https://wa.me/'+esc(wa)+'" target="_blank" rel="noopener noreferrer">WhatsApp ile iletişim</a>':'')+'</div></div></section>';
  const initialContent = profile+'<div class="bar"><h2>Firmanın aktif ilanları</h2><span class="small">'+firmListings.length+' ilan</span></div><section class="grid" id="static-firm-listings">'+staticListingCards(firmListings)+'</section>';
  let html = storeTemplate;
  const titleStart = html.indexOf("<title>");
  const titleEnd = html.indexOf("</title>",titleStart);
  if (titleStart >= 0 && titleEnd >= 0) html = html.slice(0,titleStart)+"<title>"+esc(title)+"</title>"+html.slice(titleEnd+8);
  html = html.replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="'+esc(description)+'">');
  const meta = '<link rel="canonical" href="'+esc(canonical)+'"><meta property="og:type" content="website"><meta property="og:site_name" content="Güvenilir Parçacı"><meta property="og:title" content="'+esc(title)+'"><meta property="og:description" content="'+esc(description)+'"><meta property="og:url" content="'+esc(canonical)+'">'+(logo?'<meta property="og:image" content="'+esc(logo)+'">':"")+
    '<script type="application/ld+json">'+JSON.stringify(schema).replace(/</g,"\\u003c")+'</script><script type="application/ld+json">'+JSON.stringify(itemList).replace(/</g,"\\u003c")+'</script>';
  html = html.replace("</head>", meta+"</head>");
  const placeholder = '<div id="content" class="muted">Firma mağazası yükleniyor…</div>';
  if (!html.includes(placeholder)) throw new Error("Firma sayfası içerik alanı bulunamadı.");
  html = html.replace(placeholder,'<div id="content">'+initialContent+'</div>');
  return html;
}
function makeBrandPage(brand, indexable, rows) {
  const slug = String(brand.slug||"");
  const title = String(brand.name||"Araç Markası")+" Yedek Parça İlanları | Güvenilir Parçacı";
  const description = String(brand.name||"Araç markası")+" marka araçlar için yayındaki sıfır ve çıkma yedek parça ilanlarını ve uyumlu modelleri keşfedin.";
  let html = pageWithMeta(brandTemplate,title,description,SITE+"/marka/"+slug+"/",indexable);
  html = html.replace('<h1 id="heading">Marka ilanları</h1>','<h1 id="heading">'+esc(brand.name)+' yedek parça ilanları</h1>');
  html = html.replace('<p id="intro" class="small">Marka ve model uyumlu yedek parçalar</p>','<p id="intro" class="small">'+esc(brand.name)+' araçlarıyla uyumlu yayındaki yedek parça ilanları.</p>');
  html = html.replace('<div id="status" class="small">İlanlar yükleniyor…</div><div class="grid" id="grid"></div>','<div id="status" class="small">'+rows.length+' aktif ilan listeleniyor.</div><div class="grid" id="grid">'+staticListingCards(rows)+'</div>');
  return html;
}
function makeModelPage(model, indexable, rows) {
  const brandName = brandMap.get(String(model.brand_id))||"";
  const slug = slugify(brandName+"-"+model.name)+"-"+model.id;
  const title = brandName+" "+model.name+" Yedek Parça İlanları | Güvenilir Parçacı";
  const description = title+" için yayındaki sıfır ve çıkma, uyumlu yedek parça ilanlarını inceleyin.";
  let html = pageWithMeta(modelTemplate,title,description,SITE+"/model/"+slug+"/",indexable);
  const declaration = 'modelId=params.get("id"),slug=params.get("slug")||(location.pathname.split("/").filter(Boolean).pop()||null)';
  if (!html.includes(declaration)) throw new Error("Model sayfası kimlik alanı bulunamadı.");
  html = html.replace(declaration,'modelId="'+String(model.id)+'",slug=null');
  html = html.replace('<h1 id="heading">Model yedek parça ilanları</h1>','<h1 id="heading">'+esc(brandName+" "+model.name)+' yedek parça ilanları</h1>');
  html = html.replace('<p id="intro" class="small">Araç modelinize uyumlu yedek parçalar</p>','<p id="intro" class="small">'+esc(brandName+" "+model.name)+' araçlarıyla uyumlu yayındaki yedek parça ilanları.</p>');
  html = html.replace('<div id="status" class="small">İlanlar yükleniyor…</div><div class="grid" id="grid"></div>','<div id="status" class="small">'+rows.length+' aktif ilan listeleniyor.</div><div class="grid" id="grid">'+staticListingCards(rows)+'</div>');
  return html;
}

const categoryMap=new Map(categories.map(x=>[String(x.id),x]));
const brandMap=new Map(brands.map(x=>[String(x.id),x.name]));
const modelMap=new Map(models.map(x=>[String(x.id),x]));
const subcategoryMap=new Map(subcategories.map(x=>[String(x.id),x]));
const brandIdsByName=new Map();
const brandSlugsByName=new Map();
for(const b of brands){const k=String(b.name||"").trim().toLocaleLowerCase("tr-TR");if(!brandIdsByName.has(k))brandIdsByName.set(k,[]);brandIdsByName.get(k).push(b.id);if(b.slug&&!brandSlugsByName.has(k))brandSlugsByName.set(k,b.slug);}
const imageMap=new Map();
for(const x of images){if(!x.r2_object_key||x.r2_object_key.startsWith("drafts/"))continue;const id=String(x.listing_id);if(!imageMap.has(id))imageMap.set(id,[]);imageMap.get(id).push(x);}
const compatMap=new Map();
for(const x of compatRows){const id=String(x.listing_id);const model=modelMap.get(String(x.vehicle_model_id));if(!compatMap.has(id))compatMap.set(id,[]);compatMap.get(id).push({...x,vehicleModelId:x.vehicle_model_id,brandId:model?.brand_id||null,model:model?.name||"",brand:model?brandMap.get(String(model.brand_id))||"":""});}
const activeListingIds = new Set(publiclyVisibleListings.map(x=>String(x.id)));
const brandListingIds = new Map(), modelListingIds = new Map();
for (const row of compatRows) {
  const listingId=String(row.listing_id), modelId=String(row.vehicle_model_id), model=modelMap.get(modelId);
  if(!activeListingIds.has(listingId)||!model)continue;
  if(!modelListingIds.has(modelId))modelListingIds.set(modelId,new Set());
  modelListingIds.get(modelId).add(listingId);
  const brandId=String(model.brand_id);
  if(!brandListingIds.has(brandId))brandListingIds.set(brandId,new Set());
  brandListingIds.get(brandId).add(listingId);
}
const listingById=new Map(publiclyVisibleListings.map(x=>[String(x.id),x]));
const rowsFromIds=set=>[...(set||[])].map(id=>listingById.get(id)).filter(Boolean);

await fs.mkdir(OUT,{recursive:true});
for(const item of await fs.readdir(OUT,{withFileTypes:true})){if(item.isDirectory()&&/-\d{7}$/.test(item.name))await fs.rm(path.join(OUT,item.name),{recursive:true,force:true});}

const storeBlocks=[];
const brandBlocks=[];
const modelBlocks=[];
const firmSlugs = new Set(firms.map(x=>String(x.slug||"").trim()).filter(Boolean));
const siteRoot = process.cwd();
for (const item of await fs.readdir(siteRoot,{withFileTypes:true})) {
  if (!item.isDirectory()) continue;
  const marker = path.join(siteRoot,item.name,".gp-generated-firm-page");
  try {
    await fs.access(marker);
    if (!firmSlugs.has(item.name)) await fs.rm(path.join(siteRoot,item.name),{recursive:true,force:true});
  } catch {}
}
for (const firm of firms) {
  const slug = String(firm.slug||"").trim();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new Error("Geçersiz firma mağaza adresi: "+slug);
  const folder = path.join(siteRoot,slug);
  let exists = false;
  try { await fs.access(folder); exists = true; } catch {}
  if (exists) {
    let marked = false;
    try { await fs.access(path.join(folder,".gp-generated-firm-page")); marked = true; } catch {}
    if (!marked) {
      let old = "";
      try { old = await fs.readFile(path.join(folder,"index.html"),"utf8"); } catch {}
      if (!old.includes("/marketplace/firma.html?slug="+slug)) {
        throw new Error("Firma URL klasörü mevcut bir site sayfasıyla çakışıyor: /"+slug+"/");
      }
    }
  }
  await fs.mkdir(folder,{recursive:true});
  await fs.writeFile(path.join(folder,"index.html"),makeFirmPage(firm),"utf8");
  await fs.writeFile(path.join(folder,".gp-generated-firm-page"),"generated\\n","utf8");
  const modified = firm.updated_at || firm.created_at;
  storeBlocks.push("<url><loc>"+SITE+"/"+slug+"/</loc>"+(modified?"<lastmod>"+new Date(modified).toISOString().slice(0,10)+"</lastmod>":"")+"<changefreq>weekly</changefreq><priority>0.7</priority></url>");
}
console.log("Firma mağaza sayfaları üretildi: "+storeBlocks.length);

const activeBrandRows = brands.filter(x=>x.is_active!==false && x.slug);
const activeBrandIdsBySlug = new Map();
for (const brand of activeBrandRows) {
  const slug=String(brand.slug);
  if(!activeBrandIdsBySlug.has(slug))activeBrandIdsBySlug.set(slug,new Set());
  activeBrandIdsBySlug.get(slug).add(String(brand.id));
}
const activeBrands = [...new Map(activeBrandRows.map(x=>[String(x.slug),x])).values()];
const activeBrandIds = new Set(activeBrandRows.map(x=>String(x.id)));
const activeModels = models.filter(x=>x.is_active!==false && activeBrandIds.has(String(x.brand_id)));
for (const [rootName,items,markerName,slugOf,makePage,blocks,kind] of [
  ["marka",activeBrands,".gp-generated-brand-page",x=>String(x.slug||""),makeBrandPage,brandBlocks,"marka"],
  ["model",activeModels,".gp-generated-model-page",x=>slugify((brandMap.get(String(x.brand_id))||"")+"-"+x.name)+"-"+x.id,makeModelPage,modelBlocks,"model"]
]) {
  const root = path.join(siteRoot,rootName);
  await fs.mkdir(root,{recursive:true});
  const valid = new Set(items.map(slugOf));
  for (const item of await fs.readdir(root,{withFileTypes:true})) {
    if (!item.isDirectory()) continue;
    try {
      await fs.access(path.join(root,item.name,markerName));
      if (!valid.has(item.name)) await fs.rm(path.join(root,item.name),{recursive:true,force:true});
    } catch {}
  }
  for (const item of items) {
    const slug = slugOf(item);
    let relatedRows;
    if(kind==="marka") {
      const relatedListingIds=new Set();
      for(const brandId of activeBrandIdsBySlug.get(String(item.slug))||[]) {
        for(const listingId of brandListingIds.get(String(brandId))||[]) relatedListingIds.add(listingId);
      }
      relatedRows=rowsFromIds(relatedListingIds);
    } else {
      relatedRows=rowsFromIds(modelListingIds.get(String(item.id)));
    }
    const indexable = relatedRows.length >= 3;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new Error("Geçersiz "+kind+" adresi: "+slug);
    const folder = path.join(root,slug);
    let exists = false;
    try { await fs.access(folder); exists = true; } catch {}
    if (exists) {
      let marked = false;
      try { await fs.access(path.join(folder,markerName)); marked = true; } catch {}
      if (!marked) throw new Error(kind+" URL klasörü mevcut bir sayfayla çakışıyor: /"+rootName+"/"+slug+"/");
    }
    await fs.mkdir(folder,{recursive:true});
    await fs.writeFile(path.join(folder,"index.html"),makePage(item,indexable,relatedRows),"utf8");
    await fs.writeFile(path.join(folder,markerName),"generated\\n","utf8");
    if(indexable) blocks.push("<url><loc>"+SITE+"/"+rootName+"/"+slug+"/</loc><changefreq>weekly</changefreq><priority>0.6</priority></url>");
  }
}
console.log("Marka sayfaları üretildi: "+brandBlocks.length+"; model sayfaları üretildi: "+modelBlocks.length);

const sitemapPath=path.join(process.cwd(),"sitemap.xml");
const oldSitemap=await fs.readFile(sitemapPath,"utf8");
const staticBlocks=[...oldSitemap.matchAll(/<url>[\s\S]*?<\/url>/g)].map(x=>x[0]).filter(block=>{const match=block.match(/<loc>([^<]+)<\/loc>/);if(!match)return false;const url=new URL(match[1]);const pathname=url.pathname;const parts=pathname.split("/").filter(Boolean);if(pathname.startsWith("/ilan/")||pathname.startsWith("/marka/")||pathname.startsWith("/model/"))return false;if(parts.length===1&&!["marketplace","kategoriler","markalar"].includes(parts[0])&&!parts[0].endsWith(".html"))return false;return ![...firmSlugs].some(slug=>pathname==="/"+slug+"/");});
const dynamicBlocks=[];
for(const l of publiclyVisibleListings){
  if(!l.listing_number||!l.title)continue;
  const slug=slugify(l.title)+"-"+l.listing_number;
  const folder=path.join(OUT,slug);
  await fs.mkdir(folder,{recursive:true});
  await fs.writeFile(path.join(folder,"index.html"),makePage(l,firmMap.get(String(l.firm_id)),categoryMap.get(String(l.category_id)),subcategoryMap.get(String(l.subcategory_id)),(imageMap.get(String(l.id))||[]).sort((a,b)=>(a.display_order||0)-(b.display_order||0)),compatMap.get(String(l.id))||[],brandIdsByName),"utf8");
  const modified=l.updated_at||l.published_at;
  dynamicBlocks.push("<url><loc>"+SITE+"/ilan/"+slug+"/</loc>"+(modified?"<lastmod>"+new Date(modified).toISOString().slice(0,10)+"</lastmod>":"")+"<changefreq>daily</changefreq><priority>0.8</priority></url>");
}
const sitemap='<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  '+[...staticBlocks,...storeBlocks,...brandBlocks,...modelBlocks,...dynamicBlocks].join("\n  ")+'\n</urlset>\n';
await fs.writeFile(sitemapPath,sitemap,"utf8");
console.log("SEO ilan sayfaları üretildi: "+dynamicBlocks.length);

// Tetikleme: yeni yayımlanan ilanların SEO sayfalarını güncel tut.
