# WhatsApp İlk 10 İlan — pilot kurulumu

Bu özellik, Cihat Hyundai için WhatsApp fotoğraf + hemen ardından gelen başlık mesajlarını güvenli bir inceleme kuyruğuna alır. Fotoğraflar `site-images-drafts` özel bucket'ında tutulur; doğrudan herkese açık ilan fotoğrafı yapılmaz. İlanlar otomatik yayımlanmaz.

## Akış

- Gönderen numara, yalnızca aktif firma kayıtlarının `phone` / `whatsapp` alanlarıyla eşleştirilir.
- Aktif üyelik ve aktif kampanya kontrol edilir.
- Fotoğraf mesajı özel depoya alınır.
- Sonraki 15 dakika içinde gelen tek bir metin mesajı, tek bekleyen fotoğraf varsa başlık olarak eşleştirilir.
- Birden fazla eşleşmemiş fotoğraf varsa ilgili fotoğraflar `ambiguous` olarak işaretlenir; sistem tahmin ederek eşleştirme yapmaz.
- Eşleşen her fotoğraf + başlık bir `needs_review` kaydı oluşturur ve 10'luk kampanya sayacını atomik olarak artırır.
- Bu aşama henüz `listings` tablosunda ilan oluşturmaz. Mevcut ilan şeması kategori, parça tipi, fiyat türü, il/ilçe gibi alanları zorunlu tuttuğu için eksik bilgiler boş bırakılabilen ayrı bir gelen ilan kuyruğunda tutulur. Yönetici inceleme ekranı sonraki adımda bu kaydı gerçek ilan taslağına dönüştürecektir.

## Supabase hazırlığı

1. Migration `202612060001_whatsapp_listing_intake.sql` dosyasını uygula.
2. `site-images-drafts` bucket'ının private olduğundan emin ol.
3. Edge Function secrets bölümüne şu değerleri ekle:
   - `META_VERIFY_TOKEN` — Meta webhook doğrulaması için kendin belirleyeceğin uzun rastgele değer
   - `META_APP_SECRET` — Meta uygulamasının App Secret değeri
   - `META_ACCESS_TOKEN` — WhatsApp Cloud API erişim token'ı
   - `META_GRAPH_API_VERSION` — Meta uygulamasında kullanılan Graph API sürümü (ör. `vXX.X`)
   - standart `SUPABASE_URL` ve `SUPABASE_SERVICE_ROLE_KEY`
4. `whatsapp-listing-intake` Edge Function'ını dağıt.

## Meta webhook

- Callback URL: `https://<PROJECT_REF>.supabase.co/functions/v1/whatsapp-listing-intake`
- Verify token: Supabase'te tanımlanan `META_VERIFY_TOKEN` ile aynı olmalı.
- Webhook alanı: `messages`
- Meta uygulamasında WhatsApp hesabı / telefon numarası için webhook aboneliği tamamlanmalı.

## Önemli

- Meta Business Suite Inbox'ta mesajların görünmesi tek başına Cloud API webhook'unun çalıştığını kanıtlamaz.
- Bu kaynak kodu PR üzerinden inceleme içindir; migration veya Edge Function canlı Supabase projesine otomatik uygulanmaz.
- Yönetici inceleme ekranı ve gerçek ilan taslağına dönüştürme adımı tamamlanmadan pilot mesajlarını üretimden göndermeyin.
- Token ve App Secret değerlerini GitHub'a, sohbete veya HTML dosyalarına yazmayın.


## Admin review queue

The admin panel includes a **WhatsApp İlk 10 İlan** queue. Administrators can open a short-lived signed link to each private photo and reject an intake. Rejected paired submissions release their reserved campaign slot. This queue is not yet a listing-creation or publishing workflow: an administrator must not treat a queued item as a real listing until the required category, part type, description, price type, province, and district fields are completed in a future conversion step. Nothing is published automatically.
