# Sprint 3: checkout ve sipariş API'si (S3-20, S3-21, S3-22)

Bu dal SCRUM-16, 17 ve 18'deki checkout, ödeme ve sipariş geçmişi ekranlarının bağlanacağı backend'i ekler.
Dal `scrum-14` üstüne kurulu, çünkü sepet ve sipariş tabloları orada.

## Uçlar

| Metot | Yol | Kim | Ne yapar |
| --- | --- | --- | --- |
| POST | `/api/checkout` | Giriş yapmış müşteri | Sunucudaki sepeti ödenmiş siparişe çevirir |
| GET | `/api/orders` | Giriş yapmış müşteri | Kendi siparişleri, yeniden eskiye |
| GET | `/api/orders/:id` | Sahibi, product manager, sales manager | Tek sipariş |
| GET | `/api/orders/:id/invoice` | Sahibi, product manager, sales manager | Fatura verisi (ekran ve PDF için) |
| GET | `/api/orders/:id/invoice.pdf` | Sahibi, product manager, sales manager | Sipariş anındaki verilerle PDF fatura indirir |
| GET | `/api/orders/:id/invoice/email` | Sahibi, product manager, sales manager | Fatura e-postasının gönderim durumu |
| POST | `/api/orders/:id/invoice/email/retry` | Sahibi, product manager, sales manager | Başarısız e-posta için yeni gönderim denemesi |
| GET | `/api/deliveries?status=` | Product manager | Ödenmiş siparişlerin teslimat listesi (S3-23) |
| PATCH | `/api/deliveries/:id` | Product manager | Siparişi bir sonraki duruma geçirir (S3-23) |

Başkasının siparişini açan müşteri 404 alır; böylece sipariş numaraları yoklanamaz. Support agent şimdilik 403 alır.

## Checkout isteği

```http
POST /api/checkout
Idempotency-Key: 0b6f9c1e-6f5e-4c8e-9d3a-1f2e3d4c5b6a
Content-Type: application/json

{
  "payment": { "cardNumber": "4242 4242 4242 4242", "cardHolder": "Ayse Yilmaz",
               "expiryMonth": 12, "expiryYear": 2030, "cvc": "123" },
  "deliveryAddress": "İsteğe bağlı; verilmezse profildeki ev adresi",
  "expectedTotalCents": 25998
}
```

- **`Idempotency-Key` zorunlu.** Her ödeme denemesinde `crypto.randomUUID()` ile yeni bir anahtar üret, ama aynı denemeyi tekrar gönderirken (çift tıklama, yanıt kaybı, yenileme) aynı anahtarı kullan. Aynı anahtar ilk sonucu döndürür, ikinci kez ödeme almaz.
- **Tutar sunucuda hesaplanır.** `expectedTotalCents` yalnızca kontrol içindir: ekrandaki toplam eskiyse 409 döner.
- **Sepet sunucudaki sepettir** (`/api/cart`). Checkout'tan önce tarayıcı sepetinin `/api/cart/import` ile aktarılmış olması gerekir.

## Yanıtlar

| Durum | Gövde | Anlamı |
| --- | --- | --- |
| 201 | `{ order, replayed: false }` | Ödeme onaylandı, sipariş `processing` |
| 200 | `{ order, replayed: true }` | Aynı anahtar tekrar geldi, ilk sipariş döndü |
| 400 | `{ error, fields? }` | Boş sepet, eksik anahtar, hatalı kart veya adres |
| 401 / 403 | `{ error }` | Giriş yok / müşteri değil |
| 402 | `{ error, code: "payment_declined", replayed }` | Banka reddetti; stok, sipariş ve sepet değişmedi |
| 409 | `{ error, code: "stock_changed", items: [{ productId, name, requested, available }] }` | Stok yetmiyor veya ürün kaldırılmış |
| 409 | `{ error, code: "price_changed", totalCents }` | Fiyat değişmiş; yeni toplamı göster |
| 503 | `{ error }` | Banka ulaşılamadı; hiçbir şey alınmadı, aynı anahtarla tekrar denenebilir |

`order`:

```json
{
  "id": 1, "status": "processing", "createdAt": "2026-11-27T10:50:16.360Z",
  "customerName": "Ayse Yilmaz", "deliveryAddress": "Orta Mah. 27, Tuzla, Istanbul",
  "totalCents": 25998, "currency": "USD",
  "items": [{ "productId": "p-101", "name": "Studio Headphones", "unitPriceCents": 12999, "quantity": 2, "lineTotalCents": 25998 }],
  "payment": { "status": "completed", "amountCents": 25998, "cardLast4": "4242" }
}
```

`invoice`: `number` (`INV-000001`), `orderId`, `issuedAt`, `customer { name, email }`, `deliveryAddress`, `items`, `totalCents`, `currency`, `payment`.

## Deneme bankası

Luhn ve son kullanma kontrolünden geçen her kart onaylanır. Şu iki numara her seferinde reddedilir:

| Kart | Sonuç |
| --- | --- |
| `4242 4242 4242 4242` | Onay |
| `4000 0000 0000 0002` | `Card declined` |
| `4000 0000 0000 9995` | `Insufficient funds` |

Kart numarası ve CVC hiçbir tabloya yazılmaz, yalnızca son dört hane saklanır (PDF madde 17).

## Nasıl çalışıyor

- **Tek transaction.** Stok kontrolü, banka, stok düşme, sipariş, kalemler, ödeme, sepetin boşalması ve deneme kaydı aynı `IMMEDIATE` transaction içinde. Biri hata verirse hepsi geri alınır.
- **Önce banka.** Banka hiçbir şey yazılmadan önce çağrılır; red gelirse stok ve sipariş hiç değişmez.
- **Son ürün.** Stok `stock >= adet` koşuluyla düşülür, eksiye inemez. Aynı son ürünü iki müşteri aynı anda alamaz.
- **Anlık kopya.** Sipariş satın alma anındaki ürün adını, fiyatını, alıcı adını ve adresi saklar. Katalog veya profil sonradan değişse de geçmiş ve fatura değişmez.

## Veritabanı (migration 5)

- `orders`: `status` (`processing`, `in-transit`, `delivered`), `total_cents`, `customer_name`, `delivery_address`. Eski siparişler `processing` olur.
- `payments`: `card_last4`.
- `checkout_attempts`: `(user_id, idempotency_key)` başına bir sonuç.

Migration 6 ürün puanlarını, migration 7 fatura e-posta kayıtlarını ve migration 8 yorum onay alanlarını ekler.
Migration 9 siparişin yola çıktığı ve teslim edildiği zamanı (`in_transit_at`, `delivered_at`) ekler. Bir sonraki migration v10 olmalı.

## Teslimat (S3-23)

Sipariş yalnızca bir adım ileri gider: `processing` → `in-transit` → `delivered`. Teslim edilen sipariş bir daha değişmez.
Müşterinin puan ve yorum hakkı sipariş `delivered` olunca açılır (S3-28).

`GET /api/deliveries` önce açık teslimatları (processing, sonra in-transit), sonra teslim edilenleri verir;
`?status=processing|in-transit|delivered` ile süzülebilir. Yalnızca ödemesi tamamlanmış siparişler listelenir.

```json
{
  "deliveryId": 1, "orderId": 1,
  "customer": { "id": 5, "name": "Ayse Yilmaz", "email": "ayse@example.com" },
  "deliveryAddress": "Orta Mah. 27, Tuzla, Istanbul",
  "items": [{ "productId": "p-101", "name": "Studio Headphones", "quantity": 2 }],
  "totalCents": 25998, "status": "processing", "completed": false, "nextStatus": "in-transit",
  "createdAt": "...", "inTransitAt": null, "deliveredAt": null
}
```

`PATCH /api/deliveries/:id` gövdesi `{ "status": "in-transit" }` ya da `{ "status": "delivered" }`.

| Durum | Anlamı |
| --- | --- |
| 200 `{ delivery }` | Durum ilerledi, zaman kaydedildi |
| 400 | Bilinmeyen durum (`shipped`, `in_transit` gibi) |
| 404 | Sipariş yok ya da ödenmemiş |
| 409 `{ code: "invalid_transition", reason, currentStatus, allowedNext }` | Adım atlama (`skipped_step`), geri dönüş (`backward`), aynı durum (`already_in_status`) veya teslim edilmiş sipariş (`already_delivered`) |

Ekran için `nextStatus` alanı bir sonraki düğmenin etiketini verir; `null` ise düğme gösterilmez.
Müşterinin `GET /api/orders` yanıtında da `inTransitAt` ve `deliveredAt` bulunur.

## Fatura e-postası

Başarılı ödeme, ödeme anındaki müşteri e-posta adresiyle bir gönderim kaydı oluşturur.
Arka plan işlemi aynı PDF'yi ek olarak gönderir. Eski siparişler için toplu gönderim başlatılmaz.
`backend/.env` dosyasında `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` ve sağlayıcı gerektiriyorsa
`SMTP_USER` ile `SMTP_PASSWORD` değerlerini ayarlayın. Demo için kayıt sırasında test posta
kutusunun adresini kullanın. SMTP ayarı yoksa yeni faturalar kuyrukta bekler.

Durum uç noktası `{ delivery: { status, attempts, sentAt } }` döndürür.
Durumlar `pending`, `sending`, `sent` ve `failed`. `sent` SMTP sunucusunun mesajı kabul
ettiğini belirtir. Başarısız gönderim `POST .../email/retry` ile tekrar kuyruğa alınır
(202). Bekleyen, gönderilen veya işlemdeki kayıt için tekrar deneme 409 döndürür.
Yeniden deneme ödeme veya sipariş oluşturmadan aynı kayıt üzerinden işler. SMTP sonucu
kesinti yüzünden kaydedilemezse deneme 10 dakika sonra başarısız sayılır. Böyle bir durumda
yeniden denemeden önce test posta kutusunu kontrol edin.

### Gmail ile gerçek gönderim

Demo planı faturanın gerçek bir posta kutusuna PDF eki olarak ulaşmasını istiyor; yerel posta
yakalayıcı tek başına yeterli değil. Kod değişmeden Gmail ile şöyle çalışır:

1. Gönderici Gmail hesabında **2-Step Verification**'ı açın (Google uygulama şifresini yalnız bu
   durumda verir; normal şifreyle SMTP girişini 2022'den beri kabul etmiyor).
2. https://myaccount.google.com/apppasswords sayfasında `Orbit Store` adıyla bir uygulama şifresi
   oluşturun. 16 harflidir.
3. `backend/.env` içinde: `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_FROM` ve
   `SMTP_USER` aynı Gmail adresi, `SMTP_PASSWORD` uygulama şifresi. Bu dosya Git'e girmez;
   şifreyi commit'e, sohbete veya gruba yazmayın. Demo sunucusu kimin bilgisayarında çalışacaksa
   ayar o bilgisayarın `backend/.env` dosyasında olmalıdır.
4. `npm run check:smtp` çalıştırın. Komut Gmail'e sunucunun kullandığı ayarlarla giriş yapar,
   şifreyi göstermez ve sorun varsa ne yapılacağını tek cümleyle söyler (örneğin normal şifre
   girildiyse "16-letter App password" uyarısı).
5. Uygulamayı başlatın, gerçek bir adresle müşteri hesabı açıp sipariş verin ve gelen kutusunu
   (spam dahil) kontrol edin.

Demodan sonra uygulama şifresi aynı sayfadan silinebilir; 2-Step kapatılırsa da iptal olur.

**Doğrulama (11 Aralık 2026):** `main` (`a75796e`) üzerinde Gmail SMTP (465, TLS) ile verilen
1 numaralı siparişin faturası (`INV-000001`) ilk denemede `sent` oldu ve PDF eki gerçek bir
okul posta kutusuna ulaştı. Adres ve şifre bu belgeye yazılmamıştır.

## Kapsam dışında kalanlar

- **S3-06:** ürün yöneticisinin teslimat ekranı. Teslimat API'si S3-23 ile hazır.
- **S3-05 ve S3-09:** yıldız puanı formu ve ürün sayfasındaki puan özeti. Puan API'si S3-29 ile hazır.
- **S3-10:** ürün yöneticisinin yorum onay ekranı. Onay ve ret API'si S3-30 ile hazır.

Fatura ad/adres/ürün/fiyat verileri sipariş anından gelir; müşteri e-postası şu anda
güncel kullanıcı kaydından okunur. PDF dosyası ve e-posta gönderimi bu JSON ucunun parçası değildir.
Güncel ortak arayüz sözleşmesi: [SCRUM-20_API_CONTRACT.md](SCRUM-20_API_CONTRACT.md).
Bu belge ve checkout uygulaması özgün S3-20/S3-21/S3-22 katkısıdır; gerçek Jira
SCRUM-20, ortak sözleşme/entegrasyon görevidir ve farklı bir plan maddesidir.
