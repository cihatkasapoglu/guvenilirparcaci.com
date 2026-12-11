# WhatsApp Günlük 10 İlan — pilot kurulumu

Bu özellik, aktif üyeliği olan firmaların WhatsApp fotoğraf + hemen ardından gelen başlık mesajlarını alır. Her firma için Türkiye saatiyle takvim günü başına en fazla 10 eşleşmiş ilan kabul edilir. Fotoğraflar önce `site-images-drafts` özel bucket'ında tutulur. Marka/model/kategori güvenilir biçimde eşleşirse ilan otomatik yayınlanır; eksik veya çelişkili bilgi varsa yönetici incelemesinde bekler.

## Akış

- Gönderen numara yalnızca firmanın `whatsapp` alanıyla eşleştirilir; normal iletişim telefonu kullanılmaz. Firma `whatsapp` alanına yeni bir numara kaydettiğinde yönlendirme önce pasif oluşturulur; aynı numaradan imzalı Meta webhook mesajı geldiğinde numara sahipliği doğrulanır ve yönlendirme etkinleştirilir. Başka firmaya ait mevcut numara rotası üzerine yazılmaz.
- Numara doğrulamasından sonra aktif üyelik ve aktif kampanya kontrol edilir. Üyeliği aktif olmayan firmaya ilan alımı yapılmaz.
- Fotoğraf mesajı özel depoya alınır.
- Sonraki 15 dakika içinde gelen tek bir metin mesajı, tek bekleyen fotoğraf varsa başlık olarak eşleştirilir.
- Birden fazla eşleşmemiş fotoğraf varsa ilgili fotoğraflar `ambiguous` olarak işaretlenir; sistem tahmin ederek eşleştirme yapmaz. Yönetici panelinden başlık girilerek manuel eşleştirme yapılabilir.
- Eşleşen her fotoğraf + başlık günlük 10'luk sayacı atomik olarak artırır.
- Başlıktan ana kategori ve araç marka/modeli tek bir aktif katalog kaydına eşleşiyorsa sistem gerçek bir taslak ilan oluşturur, fotoğrafı `listing_images` tablosuna bağlar ve firma il/ilçe bilgisini kullanır. Alt kategori eşleşirse eklenir; ana kategoriyle çelişirse otomatik yayın durdurulur.
- Parça türü başlıkta `sıfır/yeni/0 km/sandık` ifadesi varsa `new`, aksi durumda `used`; fiyat türü `ask` olarak atanır.
- Eşleşen araç modeli ilan uyumluluğuna 2000-2027 yıl aralığıyla eklenir. İlan açıklaması başlıkla aynı olur; başlık ve açıklama için 20 karakterlik alt sınır yoktur. WhatsApp başlığı mevcut 5-65 karakter aralığında olmalıdır.
- Kategori veya araç modeli bulunamazsa ya da alt kategori ana kategoriyle çelişirse sistem ilan taslağı oluşturmadan kaydı `needs_review` durumunda yönetici kuyruğunda bırakır. Yönetici kategori/parça türünü seçerek taslak oluşturabilir.
- Sınıflandırması tamamlanan ilanlar `publish_firm_listing` RPC'siyle yayınlanır. Bu işlem firma durumu, aktif üyelik, 1-5 fotoğraf ve paket kotasını yeniden kontrol eder. Bu kontrollerden biri başarısız olursa ilan taslak olarak kalır ve yönetici incelemesine döner. Fotoğraflar yayın alanına yalnızca başarılı yayın akışında taşınır.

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
3. Sınıflandırması eksik kayıtlarda kategori ve parça türünü seçip **Taslak oluştur** işlemini yapın. Ardından **Düzenle** ile açıp eksik araç marka/model ve diğer bilgileri tamamlayın.
4. Kaydedin. **Yayına al** düğmesiyle manuel yayın yapın. Aktif üyelik, paket kotası, araç uyumluluğu ve fotoğraf sayısı yeniden doğrulanır.

The admin panel includes a **WhatsApp Günlük 10 İlan** queue for unmatched titles, ambiguous photo/title pairs, and submissions whose category could not be classified. Administrators can open a short-lived signed link to each private photo and reject an intake. Rejected paired submissions release their reserved daily slot if rejected on the same Turkey-local calendar day. Confidently classified WhatsApp listings are automatically published after membership, quota and photo checks. Unmatched or conflicting classifications stay in the admin review queue; if publication checks fail, the created draft is returned to that queue.
