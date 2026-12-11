import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const SUPABASE_URL = "https://ugqsazhpfnqiqonhvkcb.supabase.co";
const SUPABASE_KEY = "sb_publishable_pfYeKe4n7HqXZBsuzb-1bA_4GFBwWlJ";
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = id => document.getElementById(id);
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money = value => value == null ? "Fiyat sorunuz" : new Intl.NumberFormat("tr-TR",{style:"currency",currency:"TRY",maximumFractionDigits:0}).format(value);
const slugify = value => String(value || "").toLocaleLowerCase("tr-TR").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/ı/g,"i").replace(/ğ/g,"g").replace(/ü/g,"u").replace(/ş/g,"s").replace(/ö/g,"o").replace(/ç/g,"c").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,100).replace(/-+$/g,"") || "yedek-parca-ilani";
const listingHref = row => "/ilan/" + slugify(row.title) + "-" + encodeURIComponent(row.listing_number) + "/";
const imageUrl = key => key && (key.startsWith("firms/") || key.startsWith("listings/")) ? supabase.storage.from("site-images").getPublicUrl(key).data.publicUrl : "";
let page = 0, perPage = 12, partType = "", requestId = 0;
const params = new URLSearchParams(location.search);
$("query").value = params.get("q") || "";
const initialPart = params.get("part");
if (initialPart === "new" || initialPart === "used") partType = initialPart;
function updateChips(){document.querySelectorAll("[data-part]").forEach(button=>button.classList.toggle("selected",button.dataset.part===partType));}
function renderEmpty(message, error=false){$("results").innerHTML='<div class="'+(error?"empty-card error-card":"empty-card")+'">'+esc(message)+'</div>';$("pagination").innerHTML="";}
async function loadListings(){
 const current = ++requestId;
 $("status").textContent = "Yükleniyor…";
 $("results").innerHTML='<div class="loading-card">İlanlar yükleniyor…</div>';
 const query = $("query").value.trim();
 let ranked = null;
 if(/^\d+$/.test(query)){
  const {data,error}=await supabase.from("listings").select("id").eq("listing_number",query).eq("status","published").gt("expires_at",new Date().toISOString()).limit(1);
  if(error)throw error;
  if(data?.length)ranked=[{listing_id:data[0].id,total_count:1}];
 }
 if(!ranked){
  const {data,error}=await supabase.rpc("search_marketplace_listings_vehicle",{
   p_query:query,p_category_id:null,p_part_type:partType||null,p_brand_ids:null,p_model_ids:null,
   p_province:null,p_district:null,p_fuel_type:null,p_min_price:null,p_max_price:null,
   p_sort:$("sort").value||"new",p_limit:perPage,p_offset:page*perPage,p_year:null
  });
  if(error)throw error;
  ranked=data||[];
 }
 if(current!==requestId)return;
 const ids=(ranked||[]).map(item=>item.listing_id);
 const total=Number(ranked?.[0]?.total_count||0);
 $("count").textContent=total.toLocaleString("tr-TR")+" ilan";
 if(!ids.length){renderEmpty("Bu aramaya uygun ilan bulunamadı. Farklı kelimeler deneyebilirsin.");$("status").textContent="";return;}
 const {data:rows,error}=await supabase.from("listings").select("id,title,slug,price_try,part_type,province,district,firm_id,listing_number").in("id",ids);
 if(error)throw error;
 if(current!==requestId)return;
 const byId=new Map((rows||[]).map(row=>[row.id,row]));
 const listings=ids.map(id=>byId.get(id)).filter(Boolean);
 const [imagesResult,firmsResult,featuredResult]=await Promise.all([
  supabase.from("listing_images").select("listing_id,r2_object_key,display_order").in("listing_id",ids).order("display_order"),
  supabase.from("public_firm_directory").select("id,name").in("id",[...new Set(listings.map(row=>row.firm_id))]),
  supabase.from("featured_listings").select("listing_id").eq("status","active").eq("payment_status","approved").lte("starts_at",new Date().toISOString()).gt("ends_at",new Date().toISOString()).in("listing_id",ids)
 ]);
 if(current!==requestId)return;
 if(imagesResult.error||firmsResult.error||featuredResult.error)throw imagesResult.error||firmsResult.error||featuredResult.error;
 const imageMap=new Map(),firmMap=new Map((firmsResult.data||[]).map(row=>[row.id,row.name]));
 for(const image of imagesResult.data||[])if(image.r2_object_key&&!image.r2_object_key.startsWith("drafts/")&&!imageMap.has(image.listing_id))imageMap.set(image.listing_id,image.r2_object_key);
 const featured=new Set((featuredResult.data||[]).map(row=>String(row.listing_id)));
 $("results").innerHTML=listings.map(row=>{
  const image=imageUrl(imageMap.get(row.id));
  return '<a class="listing-card" href="'+esc(listingHref(row))+'">'+(featured.has(String(row.id))?'<span class="featured-label">ÖNE ÇIKAN</span>':"")+'<div class="listing-media">'+(image?'<img src="'+esc(image)+'" alt="'+esc(row.title)+'" loading="lazy">':"Fotoğraf yok")+'</div><div class="listing-info"><div class="listing-title">'+esc(row.title)+'</div><div class="listing-price">'+esc(money(row.price_try))+'</div><div class="listing-badges"><span class="listing-badge '+(row.part_type==="new"?"new":"")+'">'+(row.part_type==="new"?"Sıfır parça":"Çıkma parça")+'</span></div><div class="listing-sub">'+esc([row.province,row.district].filter(Boolean).join(" / "))+'<br><span class="listing-firm">'+esc(firmMap.get(row.firm_id)||"")+'</span></div></div></a>';
 }).join("");
 $("status").textContent=query?"Arama sonuçları": "";
 const pages=Math.ceil(total/perPage);
 $("pagination").innerHTML='<button type="button" id="previous" '+(page===0?"disabled":"")+'>← Önceki</button><button type="button" id="next" '+(page>=pages-1?"disabled":"")+'>Sonraki →</button>';
 $("previous").addEventListener("click",()=>{if(page>0){page--;loadListings().catch(showError);window.scrollTo({top:0,behavior:"smooth"});}});
 $("next").addEventListener("click",()=>{if(page<pages-1){page++;loadListings().catch(showError);window.scrollTo({top:0,behavior:"smooth"});}});
}
function showError(error){console.error(error);$("status").textContent="";renderEmpty("İlanlar şu anda yüklenemedi. Lütfen tekrar dene.",true);}
$("searchForm").addEventListener("submit",event=>{event.preventDefault();page=0;loadListings().catch(showError);});
$("sort").addEventListener("change",()=>{page=0;loadListings().catch(showError);});
document.querySelectorAll("[data-part]").forEach(button=>button.addEventListener("click",()=>{partType=button.dataset.part;page=0;updateChips();loadListings().catch(showError);}));
updateChips();
loadListings().catch(showError);
if("serviceWorker" in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("/app/sw.js",{scope:"/app/"}).catch(()=>{}));