const SUPABASE_URL="https://ugqsazhpfnqiqonhvkcb.supabase.co";
const SUPABASE_KEY="sb_publishable_pfYeKe4n7HqXZBsuzb-1bA_4GFBwWlJ";
const $=id=>document.getElementById(id);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=(v,t)=>t==="ask"||v==null?"Fiyat sorunuz":new Intl.NumberFormat("tr-TR",{style:"currency",currency:"TRY",maximumFractionDigits:0}).format(v);
const apiHeaders={apikey:SUPABASE_KEY,Authorization:"Bearer "+SUPABASE_KEY};
const imageUrl=k=>k&&/^(firms|listings)\//.test(k)?SUPABASE_URL+"/storage/v1/object/public/site-images/"+k.split("/").map(encodeURIComponent).join("/"):"";
const params=new URLSearchParams(location.search);
const number=params.get("no")||location.pathname.match(/-(\d{7,12})\/?$/)?.[1]||null;
function showError(message){const el=$("detailContent");if(el){el.className="detail-error";el.textContent=message;}}
async function rest(table,query){
 const url=SUPABASE_URL+"/rest/v1/"+table+"?"+query;
 const response=await fetch(url,{headers:apiHeaders,cache:"no-store"});
 if(!response.ok){const body=await response.text();throw new Error("Veri alınamadı ("+response.status+"): "+body.slice(0,240));}
 return response.json();
}
async function load(){
 if(!number||!/^\d{7,12}$/.test(number)){showError("İlan numarası geçersiz.");return;}
 const q=new URLSearchParams({select:"id,title,description,price_try,price_type,part_type,province,district,firm_id,listing_number,engine_code,fuel_type,oem_number,published_at,category_id",listing_number:"eq."+number,status:"eq.published",expires_at:"gt."+new Date().toISOString(),limit:"1"});
 const rows=await rest("listings",q.toString());
 const listing=rows[0];
 if(!listing){showError("Bu ilan şu anda yayında değil veya bulunamadı. Lütfen firmayla iletişime geçin.");return;}
 const imageQ=new URLSearchParams({select:"r2_object_key,display_order",listing_id:"eq."+listing.id,order:"display_order.asc"});
 const firmQ=new URLSearchParams({select:"id,name,slug,phone,whatsapp,logo_object_key,province,district,address,description",id:"eq."+listing.firm_id,limit:"1"});
 const jobs=[rest("listing_images",imageQ.toString()),rest("public_firm_directory",firmQ.toString()),listing.category_id?rest("categories",new URLSearchParams({select:"name",id:"eq."+listing.category_id,limit:"1"}).toString()):Promise.resolve([])];
 const [photoRows,firmRows,categoryRows]=await Promise.all(jobs);
 const firm=firmRows[0]||{},photos=photoRows.map(x=>imageUrl(x.r2_object_key)).filter(Boolean);
 const phone=String(firm.phone||"").replace(/\D/g,""),wa=String(firm.whatsapp||firm.phone||"").replace(/\D/g,"");
 const waNumber=wa.startsWith("90")?wa:wa.startsWith("0")?"9"+wa:"90"+wa;
 const part=listing.part_type==="new"?"Sıfır Parça":"Oto Çıkma Parça";
 const message=["Merhaba, guvenilirparcaci.com üzerinden ilanınızı gördüm.","","İlan: "+listing.title,"İlan numarası: "+listing.listing_number].join("\n");
 const waUrl=waNumber?"https://wa.me/"+waNumber+"?text="+encodeURIComponent(message):"";
 const specs=[["Kategori",categoryRows[0]?.name||"Belirtilmemiş"],["Parça türü",part],["Motor kodu",listing.engine_code||"Belirtilmemiş"],["Yakıt",listing.fuel_type||"Belirtilmemiş"],["OEM numarası",listing.oem_number||"Belirtilmemiş"],["Konum",[listing.province,listing.district].filter(Boolean).join(" / ")||"Belirtilmemiş"],["İlan numarası",listing.listing_number],["İlan tarihi",listing.published_at?new Date(listing.published_at).toLocaleDateString("tr-TR"):"Belirtilmemiş"]];
 const root=$("detailContent");root.className="detail-layout";
 root.innerHTML='<section class="detail-card detail-gallery-card"><div class="detail-gallery">'+(photos.length?'<img class="detail-main-image" id="mainPhoto" src="'+esc(photos[0])+'" alt="'+esc(listing.title)+'">':'<div class="detail-main-image" style="display:grid;place-items:center;color:#667085">Fotoğraf bulunmuyor</div>')+'</div>'+(photos.length>1?'<div class="detail-thumbs">'+photos.map((url,i)=>'<button type="button" class="'+(!i?"active":"")+'" data-photo="'+i+'" aria-label="Fotoğraf '+(i+1)+'"><img src="'+esc(url)+'" alt=""></button>').join("")+'</div>':"")+'</section>'+
 '<section class="detail-card"><div class="detail-type">'+esc(part)+'</div><h1 class="detail-title">'+esc(listing.title)+'</h1><p class="detail-price">'+esc(money(listing.price_try,listing.price_type))+'</p></section>'+
 '<section class="detail-card"><div class="detail-firm">'+(imageUrl(firm.logo_object_key)?'<img class="detail-firm-logo" src="'+esc(imageUrl(firm.logo_object_key))+'" alt="'+esc(firm.name||"Firma")+' logosu">':"")+'<div><div class="detail-firm-name">'+esc(firm.name||"Satıcı firma")+'</div><div class="detail-location">'+esc([firm.province||listing.province,firm.district||listing.district].filter(Boolean).join(" / "))+'</div></div></div><div class="detail-contact">'+(phone?'<a href="tel:'+esc(phone)+'">Telefonla ara</a>':"")+(waUrl?'<a class="whatsapp" href="'+esc(waUrl)+'" target="_blank" rel="noopener noreferrer">WhatsApp</a>':"")+'</div></section>'+
 '<section class="detail-card"><h2 style="font-size:16px;margin:0 0 11px">İlan bilgileri</h2><div class="detail-specs">'+specs.map(([k,v])=>'<div class="detail-spec"><b>'+esc(k)+'</b>'+esc(v)+'</div>').join("")+'</div></section>'+
 '<section class="detail-card"><h2 style="font-size:16px;margin:0 0 9px">İlan açıklaması</h2><div class="detail-description">'+esc(listing.description||"Açıklama eklenmemiş.")+'</div></section>'+
 '<div class="detail-foot">GüvenilirParçacı · <a href="/app/ilanlar/">Diğer ilanları keşfet</a></div>';
 const main=$("mainPhoto");
 if(main){main.addEventListener("click",()=>{$("lightboxImage").src=main.src;$("lightbox").classList.add("open");});document.querySelectorAll("[data-photo]").forEach(button=>button.addEventListener("click",()=>{main.src=photos[Number(button.dataset.photo)];document.querySelectorAll("[data-photo]").forEach(x=>x.classList.toggle("active",x===button));}));}
}
$("closeLightbox")?.addEventListener("click",()=>$("lightbox").classList.remove("open"));
$("lightbox")?.addEventListener("click",e=>{if(e.target===$("lightbox"))$("lightbox").classList.remove("open");});
load().catch(e=>{console.error("İlan detay yükleme hatası:",e);showError("İlan bilgileri yüklenemedi. Lütfen sayfayı yenileyin. ("+String(e.message||e).slice(0,160)+")");});
