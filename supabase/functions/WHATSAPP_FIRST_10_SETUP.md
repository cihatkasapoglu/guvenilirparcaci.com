# WhatsApp Günlük 10 İlan — pilot kurulumu

Bu özellik, aktif üyeliği olan tüm firmaların WhatsApp fotoğraf + hemen ardından gelen başlık mesajlarını alır. Her firma için Türkiye saatiyle takvim günü başına en fazla 10 eşleşmiş ilan kabul edilir. Fotoğraflar `site-images-drafts` özel bucket'ında tutulur; ilanlar otomatik yayımlanmaz.

## Akış

- Gönderen numara yalnızca firmanın `whatsapp` alanıyla eşleştirilir; normal iletişim telefonu kullanılmaz. Firma `whatsapp` alanına yeni bir numara kaydettiğinde yönlendirme önce pasif oluşturulur; aynı numaradan imzalı Meta webhook mesajı geldiğinde numara sahipliği doğrulanır ve yönlendirme etkinleştirilir. Başka firmaya ait mevcut numara rotası üzerine yazılmaz.
- Numara doğrulamasından sonra aktif üyelik ve aktif kampanya kontrol edilir. Üyeliği aktif olmayan firmaya ilan alımı yapılmaz.
- Fotoğraf mesajı özel depoya alınır.
- Sonraki 15 dakika içinde gelen tek bir metin mesajı, tek bekleyen fotoğraf varsa başlık olarak eşleştirilir.
- Birden fazla eşleşmemiş fotoğraf varsa ilgili fotoğraflar `ambiguous` olarak işaretlenir; sistem tahmin ederek eşleştirme yapmaz. Yönetici panelinden başlık girilerek manuel eşleştirme yapılabilir.
- Eşleşen her fotoğraf + başlık günlük 10'luk sayacı atomik olarak artırır.
- Başlıktan kategori güvenilir anahtar kelimelerle belirlenebiliyorsa sistem otomatik olarak gerçek bir `draft` ilanı oluşturur, fotoğrafı `listing_images` tablosuna bağlar ve firma il/ilçe bilgisini kullanır.
- Parça türü başlıkta `sıfır/yeni/0 km/sandık` ifadesi varsa `new`, aksi durumda `used`; fiyat türü `ask` olarak atanır.
- Araç uyumluluğu ve açıklama henüz WhatsApp mesajında bulunmadığı için taslakta tamamlanması gereken alanlar olarak kalır. Bilinmeyen kategori veya 5 karakterden kısa başlıklar yönetici kuyruğunda bekler; sistem kategori uydurmaz.
- Taslaklar hiçbir zaman otomatik yayımlanmaz. Firma veya yönetici eksik araç uyumluluğu ve açıklamayı tamamladıktan sonra normal ilan yayınlama akışı kullanılmalıdır.

## Supabase hazırlığı

1. Sırasıyla `supabase/migrations/20261207170000_whatsapp_listing_intake.sql` ve `supabase/migrations/20261207170001_auto_whatsapp_new_firms.sql` migration dosyalarını uygula. İlk dosya günlük 10 ilan kampanyası, özel gelen kutusu, numara yönlendirmesi ve taslak oluşturma fonksiyonlarını kurar; ikinci dosya mevcut ve yeni firmalara otomatik kampanya tanımlar ve WhatsApp numarası değişikliklerini yönetir.
2. `site-images-drafts` bucket'ının private olduğundan emin ol.
3. Edge Function secrets bölümüne şu değerleri ekle:
   - `META_VERIFY_TOKEN` — Meta webhook doğrulaması için kendin belirleyeceğin uzun rastgele değer
   - `META_APP_SECRET` — Meta uygulamasının App Secret değeri
   - `META_ACCESS_TOKEN` — WhatsApp Cloud API erişim token'ı
   - `META_GRAPH_API_VERSION` — Meta uygulamasında kullanılan Graph API sürümü
   - `META_PHONE_NUMBER_ID` — WhatsApp Manager > API Setup ekranında 0850 510 21 10 numarasına ait **Phone number ID** (WABA Account ID değildir)
   - standart `SUPABASE_URL` ve `SUPABASE_SERVICE_ROLE_KEY`
4. `whatsapp-listing-intake` Edge Function'ını dağıt.
5. Yönetici tarafından yayınlanan ilanların SEO sayfalarını hemen tetiklemek istenirse `GITHUB_SEO_TOKEN` Edge Function secret'ı olarak eklenebilir. Token ilgili depoda Actions workflow dispatch yetkisine sahip olmalıdır. Bu secret yoksa ana daldaki 5 dakikalık SEO zamanlayıcısı ilan sayfalarını yine oluşturur.

## Meta webhook

- Callback URL: `https://<PROJECT_REF>.supabase.co/functions/v1/whatsapp-listing-intake`
- Verify token: Supabase'te tanımlanan `META_VERIFY_TOKEN` ile aynı olmalı.
- Webhook alanı: `messages`
- Meta uygulamasında WhatsApp hesabı / telefon numarası için webhook aboneliği tamamlanmalı.

## Önemli

- Meta Business Suite Inbox'ta mesajların görünmesi tek başına Cloud API webhook'unun çalıştığını kanıtlamaz.
- Bu kaynak kodu PR üzerinden inceleme içindir; migration veya Edge Function canlı Supabase projesine otomatik uygulanmaz.
- Migration ve Edge Function dağıtımı, Meta webhook aboneliği, yönetici paneli testi ve Cihat Hyundai ile kontrollü uçtan uca deneme tamamlanmadan üretim kullanımına geçmeyin.
- Token ve App Secret değerlerini GitHub'a, sohbete veya HTML dosyalarına yazmayın.


## Yönetici inceleme ve yayınlama

1. Yönetici panelinde **WhatsApp Günlük 10 İlan** bölümünden başlık bekleyen veya belirsiz kayıtları açın.
2. Fotoğrafı kontrol edin; gerekiyorsa başlık girin. Kategori/parça türünü seçip **Taslak oluştur** işlemini yapın.
3. **İlanlar** bölümünde ilgili taslağı **Düzenle** ile açın; açıklama, alt kategori, araç marka/model ve varsa yıl, yakıt, motor kodu ve OEM bilgilerini tamamlayın.
4. Kaydedin. Ardından aynı ilan için **Yayına al** düğmesine ayrıca basın. Aktif üyelik, paket kotası, araç uyumluluğu ve fotoğraf sayısı yeniden doğrulanır.

The admin panel includes a **WhatsApp Günlük 10 İlan** queue for unmatched titles, ambiguous photo/title pairs, and submissions whose category could not be classified. Administrators can open a short-lived signed link to each private photo and reject an intake. Rejected paired submissions release their reserved daily slot if rejected on the same Turkey-local calendar day. Automatically created listings appear as ordinary unpublished drafts in the firm's seller panel and the admin listings area. Nothing is published automatically.
