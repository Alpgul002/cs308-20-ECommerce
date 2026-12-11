# Ozan’ın CS308 ara demo rehberi

> **10 Aralık güncellemesi:** Bu dosya 4 Aralık tesliminin tarihsel kaydıdır. Yönetici teslimat/yorum ekranları, yıldız puanlama ve resmî fatura ekranları artık ortak sürümde var. Güncel tam demo sırası, test kanıtları ve kalan işler için [11 Aralık demo rehberini](PROGRESS_DEMO_RUNBOOK.md) kullan. Aşağıdaki eski test sayıları ve “ekranlar yok” notları güncel durum değildir.

4 Aralık 2026 · Sürüm adayı `feature/ozan-sprint3-demo` · Node.js 24

## Bugün prova yapmak için

Proje klasöründe aşağıdaki iki komutu çalıştır. Mağazayı tarayıcıda aç. Her prova kendine ait bir SQLite dosyası ve yalnızca bu bilgisayarda çalışan bir SMTP posta kutusu oluşturur.

```sh
npm ci
npm run demo
```

- **Mağaza** — http://127.0.0.1:5173/
- **Müşteri** — `customer@orbit.test`
- **Ürün yöneticisi** — `product@orbit.test`
- **Şifre** — Terminal her başlatmada iki demo hesabı için yeni bir prova şifresi gösterir.
- **Posta kutusu** — Ödeme sonrası terminale yazılan `.eml` dosyasını aç. Ekteki PDF, faturadır.
- **Durdurma** — Terminalde Ctrl+C. Bir sonraki prova yeni bir veri tabanıyla başlar. Önceki provanın dosyaları terminalde gösterilen geçici klasörde bulunur.

## Senin üç dakikalık bölümün

1. Mağazada **Computing** seç ve **tactile** ara. Bu kelime klavyenin açıklamasında geçer. Bir ürünü açıp model, seri numarası, stok ve garanti alanlarını göster. Ürün listesine döndüğünde filtrenin korunduğunu göster.
2. Klavyenin stok adedini not et. Sepete ekle ve **Checkout** ile müşteri hesabına gir. Sepet korunur. **Continue to payment** ile **Card declined** deneme kartını seç. İsim olarak `Demo Buyer`, ay olarak `12`, yıl olarak `2099`, güvenlik kodu olarak `123` gir. Reddi göster. Aynı ekranda **Approved** kartını ve güvenlik kodunu tekrar girip ödemeyi tamamla.
3. Sipariş numarasını, fatura numarasını ve ödenen tutarı göster. **Download PDF invoice** ile dosyayı indir. **Continue shopping** ile aynı filtreye dön. Stok bir adet azalmış ve sepet boşalmıştır. **My profile → My orders** altında aynı sipariş ve PDF bağlantısı bulunur.
4. Hoca “Banka onayladı ama tarayıcı yanıtı alamadıysa ne olur?” diye sorarsa ödeme denemesinin müşteriye bağlı tek anahtarı olduğunu açıkla. Aynı sayfada tekrar deneme anahtarı korur. Yenilemeden sonra ekran kayıtlı sonucu okur. İki ayrı müşteri son ürünü birlikte almaya çalıştığında yalnızca biri başarılı olur. Bu vakaların sonuçları Playwright raporunda **E04** ve **E07** altında bulunur.

Kart ve CVC tarayıcı depolamasına yazılmaz. Sekme yalnızca müşteriyle ilişkilendirilmiş ödeme denemesi anahtarını tutar. Yenileme sonrası geri kazanım için tarayıcının oturum depolamasına izin vermesi gerekir.

## Jira görevleri ve kanıtları

| Jira | Plan | Senin teslimin | Kanıt |
| --- | --- | --- | --- |
| SCRUM-19 | S3-13 | Çalışır backend, katalog ve takımın kayıt, checkout ve sipariş ekranları aynı aday dalda. Eski dal geçmişleri korunur. | İki ebeveynli Git birleştirmeleri, temiz kurulum, SCRUM-19 tarayıcı testleri |
| SCRUM-20 | S3-14 | Endpoint, rol, kuruş, hata kodu, sepet düzeltmeleri ve tekrar ödeme kuralları yürürlükteki kodla eşleşir. | [API sözleşmesi](SCRUM-20_API_CONTRACT.md), istemci hata testleri, ödeme sonucu erişim testi |
| SCRUM-21 | S3-15 | Sepet ve login gerçek ödeme servisine bağlanır. Oturum kaybı, ret, fiyat ve stok değişimi, kayıp yanıt ve yenileme denenmiştir. | `e2e/scrum25-checkout.spec.js`, `backend/test/checkoutReceipt.test.js` |
| SCRUM-24 | S3-16 | Son birim alındığında katalog ve detay güncellenir. Açıklama araması, URL filtreleri, sıralama ve dokuz ürün alanı korunur. | `e2e/scrum24.spec.js`, `e2e/scrum12.spec.js`, `frontend/src/storefront-refresh.test.jsx` |
| SCRUM-25 | S3-17 | Birleşik sürümde E01–E08 testleri çalıştırıldı. Müşteri ve yönetici oturumları ayrıdır. | Aşağıdaki senaryo tablosu ve Playwright raporu |
| SCRUM-26 | S3-18 | İzole prova komutu, sürüm adayı, test kanıtları ve sunum akışı hazır. | Bu rehber, kaynak dalların kimlikleri ve doğrulama sonuçları |

## Yeniden çalıştırma

```sh
npm test
npm run build
npx playwright install chromium
npm run test:e2e
npx playwright show-report
```

Kayıp yanıttan geri kazanımı tarayıcıda canlı izlemek için `npm run test:e2e -- --headed --grep "lost response"` çalıştır. Mağaza provası 5173, tarayıcı testleri 5174 ve 4001 portlarını kullanır. Otomatik testler geçici veritabanları ve sentetik hesaplarla çalışır.

4 Aralık temiz Linux kopyasında Node 24.22.3 ile `npm ci`, 361 backend testi, 72 frontend testi, üretim derlemesi ve 28 Playwright senaryosu geçti. Playwright 1.65 ve Chromium 158 ile çalıştırıldı. Bu 28 senaryo tarayıcı ve HTTP entegrasyon kontrollerini birlikte içerir. Backend toplamı da birim ve entegrasyon testlerini birlikte içerir. Yeni izole testlerin dördü ödeme denemesi anahtarını, biri eski katalog yanıtını kontrol eder. E2E ve tarihsel testler dersin yeni unit test sayısına eklenmemelidir.

| Senaryo | Çalıştırılan kontrol | Kanıt düzeyi |
| --- | --- | --- |
| E01 | Ürün adı ve açıklamasıyla arama, fiyat ve popülerlik sırası, stoksuz ürüne erişim ve dokuz alan | Gerçek mağaza ve SQLite |
| E02 | İki ürünlü misafir sepeti, yenileme, hesap sepetiyle birleşim, girişsiz checkout reddi | Tarayıcı ve HTTP |
| E03 | Tek sipariş, güncel stok, boşalan sepet, ekran faturası, indirilen PDF ile SMTP ekinin birebir eşleşmesi | Tarayıcı ve yerel SMTP alıcısı |
| E04 | Banka reddi, fiyat ve stok uyuşmazlığı, banka onayından sonra yanıt kaybı, tekrar istek ve yenileme | Tarayıcı, gerçek checkout ve test bankası |
| E05 | Yöneticinin izinli durum geçişleri, müşterinin her aşamada yeni oturumdan sipariş geçmişini açması | Yönetici API'si ve müşteri ekranı |
| E06 | Teslim öncesi engel, teslimden sonra anında yıldız ortalaması, yorumun onay ve ret sonrası görünürlüğü | Puan ve yönetici kararı API üzerinden, yorum gönderimi ve görünürlüğü müşteri ekranında |
| E07 | İki oturum son ürünü aynı anda almaya çalışır. Yalnızca biri satın alabilir. Diğeri siparişi, PDF'yi ve yönetici işlemlerini açamaz. | Ayrı oturumlar, gerçek HTTP istekleri ve SQLite |
| E08 | API süreci gerçekten kapatılıp açılır. Sepet, sipariş, fatura, puan ve onaylı yorum korunur. Başarısız e-posta tekrar gönderilir ve tek ödeme kalır. | Normal sunucu başlangıcı, disk veritabanı ve yerel SMTP alıcısı |

Takımın ayrı [SCRUM-30 taslak PR’ındaki test](https://github.com/Alpgul002/cs308-20-ECommerce/pull/8) bu adayın temiz kopyasında ayrıca çalıştı. Stoğu sıfıra düşen misafir ürünü girişte silindiğinde kullanıcıya **Removed** ve **Stock changed** bildirimi gösterildi. Bu tek test, yukarıdaki 28 ve Ozan'ın katkı sayısından ayrı tutulur.

## Birleşim ve ekip teslimi

| Kaynak | Adayın içerdiği revizyon |
| --- | --- |
| Ortak backend, PDF, mail, moderasyon ve teslimat | `feature/s3-23-delivery-status` · `bd13eaf` |
| Ekibin checkout, sipariş geçmişi ve kayıt ekranları | `feature/s3-checkout-orders` · `8e7bbb5` |
| Ozan'ın önceki entegrasyon ve sözleşme çalışması | `feature/ozan-scrum19-20` · `2d1d88d` |

Eski Jira görevlerinin commitleri ve ekip üyelerinin özellikleri kendi Git geçmişleriyle gelir. Adayın değişiklikleri entegrasyon, geri kazanım, katalog kontrolü, test ve teslimata aittir. 4 Aralık çalışmasında Codex desteği kullanıldı.

**Resmî kapanış için açık kalanlar**

- Takımdan bir inceleyici ortak API sözleşmesini ve sürüm adayını onaylamalı. Sonra ortak dala birleştirme, sürüm etiketi ve Jira kayıtlarına kanıt bağlantıları eklenebilir.
- Plan gerçek bir test hesabında alınmış PDF eki istiyor. Buradaki e-posta kanıtı yerel SMTP posta kutusuna aittir. Dış sağlayıcı denemesinde ekip, izinli test alıcısı ve kendi SMTP ayarlarıyla normal `npm run dev` girişini kullanmalı. Ayar alanları `backend/.env.example` dosyasındadır.
- Ürün yöneticisinin teslimat ve yorum onayı ekranları, yıldız giriş/özet ekranı ve e-posta durum/yeniden gönderim ekranı bu adayda yok. İlgili servisler test edildi. Canlı gösterim için bu ekranları ilgili sahipler getirir.
- Bir ekip üyesinin kendi makinesinde prova yapması, takımın Jira ve toplantı kayıtları, bug ve yeni unit test toplamları ile kişisel commit kabulü ekipçe doğrulanmalı.

## Entegrasyonda düzeltilen iki somut sorun

**Temiz kurulum.** Kayıt ekranları dalıyla backend dalı ilk kez birlikte kurulduğunda `npm ci`, `jsdom@26.1.0` ve alt bağımlılıklarını kilit dosyasında bulamadı. Ortak kilit dosyası güncellendi. Temiz kopyadaki kurulum ve tüm kayıt ekranı testleri geçti.

**Sipariş geçmişinden PDF indirme.** Yeni `My orders` ekranı, PDF bağlantısının bulunduğu eski bileşenin yerini aldı. Entegrasyonda bağlantı ödenmiş siparişlerin yeni kartlarına ve onay sayfasına bağlandı. E03, sipariş geçmişindeki bağlantıyı, dosya indirmeyi ve gelen eki kontrol eder.
