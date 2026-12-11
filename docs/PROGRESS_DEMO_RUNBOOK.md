# 11 Aralık 2026 — beş dakikalık ara demo

Bu rehber prova içindir; sunumda belge/slayt açma. Hocaya yalnızca uygulamayı, uygulamanın ürettiği faturayı ve gerçek e-posta kutusundaki PDF ekini göster. Tek sunucu Ozan; ekip arkadaşlarının önceki katkılarını kendi çalışman olarak anlatma.

## Temiz başlangıç

Node.js 22 veya üzeri (bu çalışma Node 24 ile doğrulandı):

```sh
npm ci
npm run demo
```

Windows'ta `START-DEMO.cmd` de kullanılabilir. Açılan terminali kapatma. Adres: **http://127.0.0.1:5173/**. Aynı makinede başka bir sunucu bu portu kullanıyorsa onu kapat veya `.env.demo` içinde `DEMO_PORT` seç; başlatıcı farklı porta sessizce geçmez.

Her başlatma yeni bir geçici SQLite veritabanı kullanır. Normal `backend/data` dosyası ve ortak katalog tohumu değişmez. Durdurmak için Ctrl+C; yeniden başlatınca stoklar ve hesaplar sıfırdan hazırlanır. Tarayıcıda ana sayfayı yenile; önceki geçici veritabanının oturumu geçersiz olur. Eski prova verileri terminalde yazılan geçici klasörde kalır.

| Ürün | Ad / arama | Başlangıç stoku | Satın alma sonrası |
| --- | --- | ---: | ---: |
| A | Mirrorless Camera — `p-109` | 0 | 0 |
| B | Mechanical Keyboard — `p-105` | **1** | **0** |
| C | Pocket Speaker — `p-102`; açıklama araması **water resistance** | **34** | **33** |

B ve C'den birer adet al: toplam **$229.98**. `In stock only` kapalı olmalı; aksi halde A görünmez. Müşteri başlangıçta giriş yapmamış olmalı.

Yönetici: `product@orbit.test`; şifre terminalde yazılır. `.env.demo` içindeki `DEMO_USERS_PASSWORD` ile sadece yerel prova için sabitlenebilir. Yöneticiyi ayrı tarayıcı profili/gizli pencereyle açıp önceden giriş yap. Aynı profilin iki sekmesi müşteri ve yönetici için ayrı oturum değildir.

## E-posta — kalan zorunlu dış kurulum

Varsayılan **local** mod gerçek SMTP ile `.eml` dosyası üretir ama Gmail/Outlook gibi gerçek bir gelen kutusuna göndermez. Bu, hocanın gerçek e-posta adımının tamamlandığı anlamına gelmez.

1. `.env.demo.example` dosyasını `.env.demo` olarak kopyala. Dosya Git tarafından dışlanır; şifre/anahtarları sohbete veya commit'e yazma.
2. Sağlayıcının SMTP ayarlarını `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_USER`, `SMTP_PASSWORD` alanlarına gir. Sağlayıcı gerektiriyorsa uygulama şifresi kullan.
3. `DEMO_MAIL_MODE=external` yap. Port 465 örtük TLS kullanır; diğer portlarda varsayılan STARTTLS zorunludur. Gerçek sağlayıcı için TLS'yi kapatma.
4. Başlatıcıyı yeniden aç. Terminal **EXTERNAL SMTP** demeli. Yeni müşteri kaydında erişebildiğin gerçek alıcı e-postasını kullan.
5. Deneme satın alımı yap; aynı fatura numaralı PDF'nin gerçekten geldiğini ve açıldığını kontrol et. Spam klasörünü de kontrol et. “Gönderildi” sunucu durumu tek başına gelen kutusu kanıtı değildir.
6. Son provadan sonra uygulamayı yeniden başlat; A/B/C stokları ve yeni müşteri akışı temiz olsun.

SMTP kurulumu 10 Aralık çalışmasında kullanıcı tarafından sonraya bırakıldı. Gerçek dış gelen kutusu teslimi henüz doğrulanmış değildir. Başlatıcının SMTP ayarlarını kullandığı, ayrı yerel alıcıya gerçekten PDF gönderilerek `npm run test:rehearsal` ile kontrol edilir.

## Gösterim sırası

| Süre | Ekranda yap | Kısa İngilizce anlatım |
| --- | --- | --- |
| 0:00–0:15 | Ana sayfa | “Hi, I'm Ozan. We are Team 20, and this is Orbit, our electronics store.” |
| 0:15–0:50 | Kategoriler; ürün detayındaki ID, model, seri no, açıklama, stok, fiyat, garanti, distribütör. A=0, B=1, C=34. | “We have four categories. Product A is unavailable, B has one unit left, and C has plenty of stock.” |
| 0:50–1:35 | Price low to high; Most popular. A'yı adıyla ara, düğme kapalı. B'yi adıyla ara, ekle. C'yi **water resistance** ile bul, ekle. | “Guests can search by name or description, sort products, and keep a shopping bag.” |
| 1:35–3:00 | Bag → Checkout → Create account. Yeni kayıt. Back to bag → Close bag → My profile → Sign out → Sign in. Tekrar Bag → Checkout → Continue to payment. Approved kart, ödeme, View invoice, gerçek e-postadaki PDF. | “Checkout requires an account. The bag survives registration and login. Payment creates the order and invoice, and emails the PDF.” |
| 3:00–3:45 | My orders: Processing. Ana sayfadan B=0, C=33. Yönetici: Manage deliveries; yeni sipariş → In transit → Delivered. Müşteride My profile yeniden aç. | “Stock is reduced once. The delivery department receives the order and advances its status.” |
| 3:45–4:45 | B'ye 4 yıldız → Save rating. B ve C'ye yorum; ikisi de beklemede. Yönetici Moderate comments: C Approve, B Reject. Müşteri ana sayfasından iki ürünü tekrar aç. | “Ratings are immediate after delivery. Comments require approval: C is published, while B is rejected.” |
| 4:45–5:00 | Son sonucu göster, bitir. | “The purchase, delivery and review flow is complete. Thank you.” |

Kayıt otomatik giriş yapar; hocanın ayrı login adımını göstermek için yukarıdaki çıkış/giriş kısa yolunu kullan. Sepet hesapta korunur. Deneme müşteri alanları: isim `Demo Buyer`, vergi no `1234567890`, adres `27 Demo Street, Istanbul`, en az 8 karakter parola. Gerçek e-posta gerekiyorsa `.test` adresi kullanma.

Ödeme: **Approved** test kartını seç, isim `Demo Buyer`, ay `12`, yıl `2099`, CVC `123`. Gerçek banka kartı kullanılmaz. Canlı beş dakikada reddedilen ödeme senaryosuna zaman harcama; soru gelirse mevcut testlerden anlat.

Yorum örnekleri: B “Demo keyboard comment awaiting the manager's decision.”; C “The speaker sounds clear and arrived safely.” B'nin puanı hemen görünür. B/C yorumları onaydan önce herkese açık değildir; C onayından sonra görünür. B reddedilse bile yıldız puanı kalır. Son gösterimde stok filtresi kapalı olmalı; B artık stokta yoktur.

## 24 adımın kontrol listesi

Ana sayfa kategorileri ve ürün özellikleri gösterildikten sonra hocanın numaralarıyla:

| No | Beklenen sonuç | Otomatik kanıt |
| --- | --- | --- |
| 1 | A stok 0; ekleme kapalı | `progress-demo.spec.js` Home/1–3 |
| 2 | B stok 1, sayı görünür | Home/1–3 |
| 3 | C yüksek stok | Home/1–3 |
| 4 | Müşteri misafir | 4–9 |
| 5 | Fiyata göre sıralama | 4–9, artan ve azalan |
| 6 | Popülerliğe göre sıralama | 4–9 |
| 7 | A ad araması ve ekleme engeli | 4–9 |
| 8 | B ad araması ve ekleme | 4–9 |
| 9 | C açıklama araması ve ekleme | 4–9 |
| 10 | Sepette B+C, toplam $229.98 | 10–13 |
| 11 | Checkout giriş ister | 10–13 |
| 12 | Yeni kullanıcı kaydı | 10–13, gerçek form |
| 13 | Kullanıcı girişi | 10–13, çıkış/giriş sonrası sepet korunur |
| 14 | Ödeme ve onay | 14–15 |
| 15 | Ekranda fatura, e-postada PDF | 14–15 yerel SMTP/PDF eşitliği; **gerçek dış kutu manuel açık** |
| 16 | Sipariş Processing | 16–19 |
| 17 | B 1→0, C 34→33 | 16–19 |
| 18 | Yönetici teslimat listesinde yeni sipariş | 16–19, gerçek yönetici ekranı |
| 19 | Processing → In transit → Delivered | 16–19, iki oturumda görünür |
| 20 | B yıldız puanı anında | 20–24 |
| 21 | B yorumu beklemede | 20–24 |
| 22 | C yorumu beklemede | 20–24 |
| 23 | C onay, B ret | 20–24, gerçek yönetici ekranı |
| 24 | Ana sayfadan ürünlerde doğru yorum görünürlüğü | 20–24, misafir görünümü |

`npm run test:demo` bu akışı kendi temiz test veritabanında çalıştırır. Ürün verisi ve yönetici hesabı test kurulumu sırasında hazırlanır; sunulan müşteri/yönetici işlemleri arayüzden yapılır. PDF ve durum doğrulamak için ayrıca salt okunur API kontrolleri vardır. Bu **bir uçtan uca testtir**, 24 yeni unit test diye sayılmaz. Otomasyon süresi insanın beş dakikalık sunum provası yerine geçmez.

## Test ve kapanış

```sh
npm test
npm run build
npx playwright install chromium
npm run test:e2e
npm run test:demo
npm run test:rehearsal
```

Güncel sayılar ve nicelik kontrolü: [teslim durumu](DEMO_READINESS_2026-12-10.md). SCRUM-19/20/21/24/25/26 için teknik kanıtlar hazırlandığında Jira'ya ilgili commit ve test bağlantılarını ekle. Ekip incelemesi, gerçek e-posta, başka makinede kurulum ve sunum provası yapılmadan “tüm kabul koşulları tamam” deme.

Hocaya Ozan'ın katkısı: “I integrated the team's components, aligned API contracts and error handling, covered checkout recovery and stock updates, and verified the complete demo flow.” Önceden arkadaşların yaptığı teslimat, fatura ve yorum ekranlarını yeni yazmış gibi anlatma.
