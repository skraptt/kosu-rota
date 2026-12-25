# Koşu Rota

Mesafe ve zemin seç (düz, dalgalı, tepe), bulunduğun yerden başlayan koşu rotaları al, GPX olarak indir.
Kurulum, hesap ve API anahtarı yok. Düz HTML ve JavaScript.

## Kullanım

- **Bilgisayarda:** `index.html` dosyasını Chrome ile aç. Harita sunucusu dosyadan açılan sayfaları engelleyebilir; kalıcı kullanım için aşağıdaki adres daha sağlam.
- **Telefonda:** https://skraptt.github.io/kosu-rota/ adresini aç (GitHub Pages açıkken). Konum izni için sayfanın HTTPS üzerinden açılması gerekir.

## COROS saatine aktarma

1. GPX dosyasını telefonunda COROS uygulamasıyla aç ve kaydet.
2. COROS uygulamasında rota kütüphanesinden rotayı seç, saatinle eşitle.

## Nasıl çalışıyor

1. Başlangıcın çevresindeki 16 yön, yükseklik verisiyle puanlanır; denize düşenler elenir.
2. En iyi 6 aday, yaya yollarına oturtulur ve mesafe tutana kadar büyütülüp küçültülür.
3. Tırmanış, mesafe farkı ve aynı yolu tekrar etme oranına göre en iyi 3 rota gösterilir.

Zemin etiketi km başına tırmanışa göredir: 8 m altı düz, 18 m altı dalgalı, üstü tepeli.
Yükseklik verisi uydu kaynaklıdır; tırmanış saatindekinden farklı çıkabilir.

## Servisler ve gizlilik

| İş | Servis |
| --- | --- |
| Harita | OpenStreetMap |
| Rota | FOSSGIS Valhalla, yedek olarak BRouter |
| Adres arama | Nominatim |
| Yükseklik | AWS Terrain Tiles |

Rota noktaları ve aranan adres bu servislere gönderilir. Son başlangıç noktan yalnızca tarayıcında saklanır.
Rota ve adres servisleri ortak ve ücretsizdir; uygulama saniyede en fazla bir istek atar.

Trafik, aydınlatma ve kapalı yollar kontrol edilmez. Koşmadan önce rotaya haritada bak.

## Test

    node --test test/*.test.js

## Lisans

Kod MIT. Leaflet BSD-2-Clause (`vendor/leaflet/LICENSE`). Harita verisi © OpenStreetMap katkıcıları, ODbL.
