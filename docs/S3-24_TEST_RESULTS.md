# S3-24: ödeme hatası ve eşzamanlılık test raporu

- **Tarih:** 4 Aralık 2026
- **Dal:** `feature/s3-23-delivery-status` (`feature/s3-30-review-moderation` üstüne kurulu)
- **Ortam:** Node 24.22, Windows 11, SQLite (better-sqlite3), her test kendi bellek içi veritabanında

Testler gerçek geliştirme veritabanına dokunmaz. Uçtan uca denemede de geçici bir veritabanı dosyası kullanıldı.

## Sonuç

| Kontrol | Sonuç |
| --- | --- |
| Backend testleri (`npm run test --workspace @cs308/backend`) | 360 / 360 geçti |
| Frontend testleri (`vitest`) | 36 / 36 geçti |
| Production build | Başarılı |

## Kabul ölçütüne göre senaryolar

| Senaryo (PDF S3-24) | Nerede | Sonuç |
| --- | --- | --- |
| Banka reddi: sipariş, ödeme, stok ve sepet değişmez | `checkout.test.js` (U17), `checkoutRoutes.test.js` | Geçti |
| Banka ulaşılamaz: hiçbir şey alınmaz, aynı anahtar tekrar denenebilir | `checkout.test.js`, `checkoutRoutes.test.js` (503) | Geçti |
| İşlem ortasında hata: stok, sipariş, ödeme ve sepet birlikte geri alınır | `checkout.test.js` (yazma sırasında tetiklenen hata) | Geçti |
| Ödeme sürerken stok değişirse koruma devreye girer | `checkout.test.js` | Geçti |
| Tekrar istek: aynı anahtar ilk sonucu döndürür, ikinci ödeme olmaz | `checkout.test.js` (U18), `checkoutRoutes.test.js` | Geçti |
| Çift tıklama: aynı anahtarla aynı anda 3 istek, tek sipariş | `checkoutRoutes.test.js` | Geçti |
| Son ürün: iki müşteri aynı anda alır, yalnız biri başarılı, stok eksiye inmez | `checkout.test.js`, `checkoutRoutes.test.js` | Geçti |
| Yanlış kullanıcı: başka müşterinin siparişi, faturası, PDF'i ve e-postası | `orders.test.js` (U20), uçtan uca deneme | 404, geçti |
| Yanlış rol: müşteri, sales manager ve support agent teslimat durumunu değiştiremez | `deliveries.test.js` | 403, geçti |
| İki yönetici aynı siparişi aynı anda ilerletir: yalnız biri uygulanır | `deliveries.test.js` | Geçti |
| Süresi dolmuş oturum checkout ve teslimatta kontrollü 401 alır | `deliveries.test.js` | Geçti |

## Testlerin hatayı gerçekten yakaladığının kontrolü

Korumaları tek tek bilerek bozdum ve testlerin kırıldığını gördüm (mutasyon testi):

- **S3-20/21/22:** 13 korumanın 13'ü yakalandı. İlk turda yakalanmayan korunmuş stok yazma için yeni bir test eklendi.
- **S3-23:** 9 korumanın 8'i yakalandı. Yakalanmayan tek koşul gereksizdi: okuma ve yazma zaten aynı kilitli transaction içinde. Bu yüzden ölü kod olarak kaldırıldı.

## Uçtan uca deneme (gerçek API süreci)

Adımlar sırayla:

1. Müşteri kaydı ve sepete ürün.
2. Ödeme: 201.
3. Fatura JSON'u ve PDF'i (`application/pdf`); e-posta kaydı `pending`.
4. Teslimattan önce puan vermek: 403.
5. Yönetici adım atlamaya çalışır: 409 `skipped_step`.
6. `in-transit` ve `delivered`: 200; müşteri geçmişinde zamanlar görünür.
7. Puan: 200. Yorum: 201, `pending`.
8. Onaydan önce yorum herkese görünmez. Yönetici onaylar, sonra görünür.
9. İkinci müşteri birinci siparişin PDF'ine, e-posta durumuna ve tekrar gönderimine erişemez: 404. Teslimatı değiştiremez: 403.

Türkçe karakterli ad ve adres (`Şükrü Çağlar Öğüt`, `İnönü Mah. ... Üsküdar, İstanbul`) JSON'da ve PDF metninde doğru çıktı.

## Kapsam dışı ve sınırlar

- **Tek süreç:** testler tek Node süreci ve tek SQLite dosyasıyla çalıştı. Birden çok sunucu sürecinin aynı dosyaya yazması denenmedi; korumayı `IMMEDIATE` transaction kilidi sağlıyor.
- **E-posta:** SMTP ayarlanmadığı için gerçek gönderim denenmedi; kayıt `pending` kaldı.
- **Tarayıcı testleri:** Playwright E2E (`npm run test:e2e`) bu raporda çalıştırılmadı. S3-17 kapsamında.
- **Bug:** bu turda kendi alanımda (checkout, sipariş, fatura erişimi, teslimat) yeniden üretilebilir yeni bir hata bulunmadı. Bu yüzden yeni bug raporu açılmadı.
