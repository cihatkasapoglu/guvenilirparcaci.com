import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const URL="https://ugqsazhpfnqiqonhvkcb.supabase.co",KEY="sb_publishable_pfYeKe4n7HqXZBsuzb-1bA_4GFBwWlJ";
const db=createClient(URL,KEY),$=id=>document.getElementById(id);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=(v,t)=>t==="ask"||v==null?"Fiyat sorunuz":new Intl.NumberFormat("tr-TR",{style:"currency",currency:"TRY",maximumFractionDigits:0}).format(v);
const imageUrl=k=>k&&/^(firms|listings)\//.test(k)?db.storage.from("site-images").getPublicUrl(k).data.publicUrl:"";
const params=new URLSearchParams(location.search),number=params.get("no")||location.pathname.match(/-(\d{7,12})\/?$/)?.[1]||null;const requestedSlug=params.get("slug");if(number&&requestedSlug)history.replaceState(null,"","/ilan/"+requestedSlug+"-"+number+"/");
function error(message){$("detailContent").className="detail-error";$("detailContent").textContent=message;}
async function withTimeout(task,ms){
 let timer;
 try {
  return await Promise.race([task,new Promise((_,reject)=>{timer=window.setTimeout(()=>reject(new Error("İlan bilgileri 15 saniye içinde alınamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.")),ms);})]);
 } finally { window.clearTimeout(timer); }
}
async function load(){
 if(!number||!/^\d{1,12}$/.test(number)){error("İlan numarası geçersiz.");return;}
 const {data:listing,error:listingError}=await withTimeout(db.from("listings").select("id,title,description,price_try,price_type,part_type,province,district,firm_id,listing_number,engine_code,fuel_type,oem_number,published_at,category_id").eq("listing_number",number).eq("status","published").gt("expires_at",new Date().toISOString()).maybeSingle(),15000);
 if(listingError)throw listingError;if(!listing){error("Bu ilan artık yayında değil veya bulunamadı.");return;}
 const [photosResult,firmResult,categoryResult]=await Promise.all([
  db.from("listing_images").select("r2_object_key,display_order").eq("listing_id",listing.id).order("display_order"),
  db.from("public_firm_directory").select("id,name,slug,phone,whatsapp,logo_object_key,province,district,address,description").eq("id",listing.firm_id).maybeSingle(),
  listing.category_id?db.from("categories").select("name").eq("id",listing.category_id).maybeSingle():Promise.resolve({data:null,error:null})
 ]);
 if(photosResult.error||firmResult.error||categoryResult.error)throw photosResult.error||firmResult.error||categoryResult.error;
 const firm=firmResult.data||{},photos=(photosResult.data||[]).map(x=>imageUrl(x.r2_object_key)).filter(Boolean),phone=String(firm.phone||"").replace(/\D/g,""),wa=String(firm.whatsapp||firm.phone||"").replace(/\D/g,"");
 const waNumber=wa.startsWith("90")?wa:wa.startsWith("0")?"9"+wa:"90"+wa;
 const part=listing.part_type==="new"?"Sıfır Parça":"Oto Çıkma Parça";
 const message=["Merhaba, guvenilirparcaci.com üzerinden ilanınızı gördüm.","","İlan: "+listing.title,"İlan numarası: "+listing.listing_number].join("\n");
 const waUrl=waNumber?"https://wa.me/"+waNumber+"?text="+encodeURIComponent(message):"";
 const specs=[["Kategori",categoryResult.data?.name||"Belirtilmemiş"],["Parça türü",part],["Motor kodu",listing.engine_code||"Belirtilmemiş"],["Yakıt",listing.fuel_type||"Belirtilmemiş"],["OEM numarası",listing.oem_number||"Belirtilmemiş"],["Konum",[listing.province,listing.district].filter(Boolean).join(" / ")||"Belirtilmemiş"],["İlan numarası",listing.listing_number],["İlan tarihi",listing.published_at?new Date(listing.published_at).toLocaleDateString("tr-TR"):"Belirtilmemiş"]];
 $("detailContent").className="detail-layout";
 $("detailContent").innerHTML='<section class="detail-card detail-gallery-card"><div class="detail-gallery">'+(photos.length?'<img class="detail-main-image" id="mainPhoto" src="'+esc(photos[0])+'" alt="'+esc(listing.title)+'">':'<div class="detail-main-image" style="display:grid;place-items:center;color:#667085">Fotoğraf bulunmuyor</div>')+'</div>'+(photos.length>1?'<div class="detail-thumbs">'+photos.map((url,i)=>'<button type="button" class="'+(!i?'active':'')+'" data-photo="'+i+'" aria-label="Fotoğraf '+(i+1)+'"><img src="'+esc(url)+'" alt=""></button>').join("")+'</div>':"")+'</section>'+
 '<section class="detail-card"><div class="detail-type">'+esc(part)+'</div><h1 class="detail-title">'+esc(listing.title)+'</h1><p class="detail-price">'+esc(money(listing.price_try,listing.price_type))+'</p></section>'+
 '<section class="detail-card"><div class="detail-firm">'+(imageUrl(firm.logo_object_key)?'<img class="detail-firm-logo" src="'+esc(imageUrl(firm.logo_object_key))+'" alt="'+esc(firm.name||"Firma")+' logosu">':"")+'<div><div class="detail-firm-name">'+esc(firm.name||"Satıcı firma")+'</div><div class="detail-location">'+esc([firm.province||listing.province,firm.district||listing.district].filter(Boolean).join(" / "))+'</div></div></div><div class="detail-contact">'+(phone?'<a href="tel:'+esc(phone)+'">Telefonla ara</a>':"")+(waUrl?'<a class="whatsapp" href="'+esc(waUrl)+'" target="_blank" rel="noopener noreferrer">WhatsApp</a>':"")+'</div></section>'+
 '<section class="detail-card"><h2 style="font-size:16px;margin:0 0 11px">İlan bilgileri</h2><div class="detail-specs">'+specs.map(([k,v])=>'<div class="detail-spec"><b>'+esc(k)+'</b>'+esc(v)+'</div>').join("")+'</div></section>'+
 '<section class="detail-card"><h2 style="font-size:16px;margin:0 0 9px">İlan açıklaması</h2><div class="detail-description">'+esc(listing.description||"Açıklama eklenmemiş.")+'</div></section>'+
 '<div class="detail-foot">GüvenilirParçacı · <a href="/app/ilanlar/">Diğer ilanları keşfet</a></div>';
 const main=$("mainPhoto");if(main){main.addEventListener("click",()=>{ $("lightboxImage").src=main.src;$("lightbox").classList.add("open");});document.querySelectorAll("[data-photo]").forEach(button=>button.addEventListener("click",()=>{const index=Number(button.dataset.photo);main.src=photos[index];document.querySelectorAll("[data-photo]").forEach(x=>x.classList.toggle("active",x===button));}));}
}
$("closeLightbox").addEventListener("click",()=>$("lightbox").classList.remove("open"));
$("lightbox").addEventListener("click",e=>{if(e.target===$("lightbox"))$("lightbox").classList.remove("open");});
load().catch(e=>{console.error(e);error("İlan bilgileri şu anda yüklenemedi. Lütfen tekrar dene.");});
if("serviceWorker" in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("/app/sw.js",{scope:"/app/"}).catch(()=>{}));