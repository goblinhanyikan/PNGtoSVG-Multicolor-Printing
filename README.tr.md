[English](./README.md)

<p align="center">
  <img src="docs/diagrams/logo-3d.svg" alt="logo.png dosyasının 3D çok renkli ekstrüzyon sembolü" width="128" />
</p>

# PNGtoSVG-Multicolor-Printing
PNG dosyalarını SVG'ye dönüştüren, ardından her renk için ayrı STL dosyaları oluşturan ve PNG dosyalarını çok renkli 3D baskı için hazırlamaya yarayan deneysel bir araçtır. Uygulama açık kaynaklıdır ve MIT lisansı altındadır.

Aracı indirmek istemiyorsanız doğrudan şu adresten kullanabilirsiniz:
https://goblinhanyikan.github.io/PNGtoSVG-Multicolor-Printing/

SORUMLULUK REDDİ: Bu uygulama yapay zeka yardımıyla geliştirilmiştir. Etik nedenlerle yapay zekadan kaçınıyorsanız bunu tamamen anlayışla karşılıyorum.

Tamamen tarayıcı içinde çalışan, bağımlılıksız, küçük bir PNG -> SVG dönüştürücüsüdür.
Yükleme yok, sunucu yok, derleme adımı yok: `index.html` dosyasını açın ve kullanın.

**Canlı araç:** Bu depoda GitHub Pages'i etkinleştirin (aşağıya bakın); uygulama GitHub sunucularında ücretsiz olarak barındırılır.

## Hızlı başlangıç

**Kurulumsuz kullanım:** [canlı aracı](https://goblinhanyikan.github.io/PNGtoSVG-Multicolor-Printing/) açın veya `index.html` dosyasını indirip doğrudan tarayıcınızda (`file://`) çalıştırın.

**Yerel geliştirme (Node.js 22+):**

```bash
make install   # Sabitlenmiş esbuild geliştirme bağımlılığını kurar
make build     # src/ kaynaklarından tek dosya index.html üretir
make ci        # Derleme tazeliğini ve 22 regresyon testini çalıştırır
make serve     # http://127.0.0.1:8765/index.html adresinde önizleme açar
```

## Nasıl çalışır

![PNG'den SVG, STL ve 3MF dönüşüm akışı](docs/diagrams/pipeline.svg)

1. **Nicemleme** — Görüntü performans için küçültülür, ardından ince veya küçük
   renk alanlarının atlanmaması için ağırlıklı piksel histogramı üzerinde tohumlu
   (deterministik) k-means++ kümeleme ile renkler küçük bir palete indirgenir.
2. **Maskeleme** — Her palet rengi için "bu piksel bu renkte" bilgisini tutan
   ikili bir maske oluşturulur. Tamamen saydam pikseller (`alpha = 0`) her zaman
   arka plan sayılır ve asla katmana dönüşmez.
3. **İzleme** — Her maskenin sınırı (delikler dahil) piksel ızgarası kenarları
   boyunca yürünerek 4-bağlantılı kapalı döngüler halinde izlenir. Doğrusal
   noktalar birleştirilir; böylece düz kenarlar her piksel için ayrı nokta yerine
   tek bir doğru parçasına indirgenir.
4. **Birleştirme** — Her renk `fill-rule="evenodd"` özelliğine sahip tek bir
   `<path>` öğesine dönüşür; bu sayede delikler ek işlem gerekmeden doğru
   şekilde işlenir.

Varsayılan ayarlarda (`Pikselsizleştirme = 0`, `Köşe yumuşatma = 0`) çıktı dik
açılı ve piksel doğrulukludur; ikonlar, logolar, piksel art ve düz illüstrasyonlar
için en iyi sonucu verir. **Pikselsizleştirme** artırıldığında komşu renk
sınırları boyunca paylaşılan kübik eğriler uydurulur (ve büyütülmüş piksel art
otomatik algılanır) ancak dikişler boşluksuz kalır. Fotoğraflar da dönüştürülür
ancak posterize ve bloklu görünür; bu bir hata değil, bu yaklaşımın doğal sonucudur.

## Kullanım

- **Mod** — `Tam renkli` yukarıda açıklandığı gibi k-means palet çıkarımı çalıştırır. `Tek renk` ise görüntüyü tek bir mürekkep rengine indirger; çizgi sanatı, şablon veya lazer/vinil kesici dosyaları için uygundur.
- **Palet boyutu** *(yalnızca tam renkli)* — Korunacak renk sayısı. Daha az renk daha sade ve küçük SVG, daha fazla renk orijinale daha yakın sonuç verir.
- **Eşik değeri / Tersine çevir / Mürekkep rengi** *(yalnızca tek renk)* — Eşik değeri mürekkep ile boşluk arasındaki parlaklık sınırını belirler; tersine çevir hangi tarafın doldurulacağını değiştirir; mürekkep rengi dolgu rengini ayarlar.
- **Maks. çalışma boyutu** — Görüntü izlemeden önce bu boyuta küçültülür. Daha yüksek değerler daha fazla ayrıntı korur ancak işlemi yavaşlatır ve daha ağır SVG üretir.
- **Alfa eşiği** — Alfa değeri bu eşiğin altında kalan pikseller saydam kabul edilir ve izlenmez. `alpha = 0` olan pikseller her eşik değerinde dışlanır.
- **Köşe yumuşatma** — `0` değerinde her köşe keskin, piksel doğruluklu dik açı olarak kalır. Değeri artırmak her köşeyi kesip bir eğriyle birleştirerek piksel basamaklarını yumuşatır. Küçük şekillerdeki yüksek değerler, karşı köşelerin çakışmaması için otomatik olarak kırpılır.

  Yumuşatma yalnızca **dış silüet** üzerindeki köşeleri (arka plana/saydamlığa bakan kenarlar veya açık alana bakan delik kenarları) yuvarlar. **İki renk arasındaki dikiş** üzerinde bulunan hiçbir köşe yerinden oynatılmaz. Paylaşılan bir dikişin iki tarafını bağımsız olarak yuvarlamak her iki rengi aynı noktadan geri çeker ve aralarında boşluk açar; bu tarayıcı önizlemesinde zararsız olsa da kesim veya 3D baskıda gerçek bir kusurdur (iki renk/malzeme arasındaki dikiş boşluk değil kapalı bir çizgi olarak kalmalıdır). Bu kural üçlü ve dörtlü renk birleşim noktalarında da geçerlidir.
- **Pikselsizleştirme** (`0-10`, varsayılan `0`) — Piksel basamaklarını düz çizgiler ve kübik eğrilerle değiştirir; kenarlardaki bulanıklığı ve artık noktaları temizler. Renkler arası ortak sınırlar tek seferde uydurulup iki tarafça paylaşılır, böylece boşluk veya çakışma oluşmaz. Büyütülmüş piksel art otomatik algılanarak kendi piksel ızgarasında yumuşatılır. Bilinen sınır: 1 px genişliğindeki çizgiler yüksek değerlerde (çoğunlukla `4` ve üzeri) kopabilir; **Maks. çalışma boyutu** artırıldığında sonuç iyileşir.

Her şey istemci tarafında çalışır; görüntünüz makinenizden asla dışarı çıkmaz.

## Dil

Sağ üstteki dil düğmesi arayüzü İngilizce ve Türkçe arasında değiştirir. Seçiminiz bir sonraki ziyaretiniz için tarayıcıda hatırlanır.

## 3D baskıya uygun mod

![Çok renkli katman hizalama ve 3D dışa aktarım akışı](docs/diagrams/multicolor-export.svg)

"3D baskıya uygun" seçeneğini işaretlediğinizde araç, çok renkli/çok malzemeli baskı iş akışına geçer:

- Palet, sürekli palet boyutu kaydırıcısı yerine **2-8 arası sabit renk sayısı** kaydırıcısına kilitlenir (daha az ve daha büyük bölgeler, geniş bir açık palete göre daha güvenilir şekilde izlenir ve basılır).
- **Baskı genişliği (mm)** ve **Katman kalınlığı (mm)** (varsayılan `100 mm` ve `0.4 mm`), tüm renk katmanlarının paylaştığı gerçek dünya ekstrüzyon boyutlarını belirler. Pozitif olmayan değerler varsayılana sıfırlanır. Koordinatlar görüntü Y-aşağı ekseninden yazıcı Y-yukarı eksenine çevrilir; böylece modeller aynalanmış çıkmaz.
- İzlemeden sonra aşağıda her renk için bir kart içeren **Baskı katmanları** bölümü görünür: küçük bir önizleme, hex renk kodu ve ayrı **SVG** ile **STL** indirme düğmeleri.
- Her renk katmanı SVG'si birleşik görüntüyle aynı `viewBox`/genişlik/yükseklik değerlerini paylaşır; her ikili (binary) STL ise `earcut` ile üçgenlenmiş, delikleri ve köşeden değen pikselleri koruyan kapalı, su geçirmez bir katıdır.
- **Dışa aktarım seçenekleri:**
  - **Renk başına SVG / STL** — Her rengi ayrı indirin (dilimleyicilerde en yüksek başarı oranı).
  - **Tümünü STL olarak indir (.zip)** — Tüm renk katmanlarının ikili STL dosyalarını sıkıştırılmamış (STORE) tek bir ZIP paketinde toplar.
  - **Tümünü 3MF olarak indir (renkli)** — Tüm renkleri tek bir çok parçalı 3MF nesnesi altında birleştirir; standart `<basematerials>` tanımlarına ek olarak Bambu Studio / OrcaSlicer için `Metadata/*.config` filament eşlemelerini içerir.
- Renkler arasındaki dikişler asla yuvarlatılmaz (yukarıya bakın); bu sayede yumuşatma açıkken bile komşu katmanlar aralarında boşluk olmadan tam oturur.

## Uygulama Olarak Kurulum (PWA)

Barındırılan site Google Chrome üzerinden çevrimdışı çalışan bağımsız bir masaüstü veya mobil uygulama olarak kurulabilir:

- **Chrome (Masaüstü):** [Canlı aracı](https://goblinhanyikan.github.io/PNGtoSVG-Multicolor-Printing/) (veya yerelde `make serve`) açın, ardından adres çubuğunun sağındaki **Yükle** simgesine tıklayın ya da Chrome menüsünden (`⋮`) -> **Yayınla, kaydet ve paylaş** -> **Sayfayı uygulama olarak yükle** yolunu izleyin.
- **Chrome (Android):** Siteyi Chrome'da açın, menüden (`⋮`) -> **Uygulamayı yükle** (veya **Ana ekrana ekle**) seçeneğine dokunun.

Kurulduktan sonra servis çalışanı (`sw.js`) uygulama kabuğunu önbelleğe alır; araç kendi penceresinde ve çevrimdışı çalışır. Doğrudan `file://` ile açma davranışı etkilenmez.

## GitHub Pages üzerinde barındırma

1. Bu klasörü yeni bir GitHub deposuna gönderin.
2. Depoda **Settings -> Pages** bölümüne gidin.
3. "Build and deployment" altında **Source** seçeneğini `Deploy from a branch`, dalı `main`, klasörü `/ (root)` olarak ayarlayın.
4. Kaydedin. GitHub sayfayı `https://<kullanici-adiniz>.github.io/<depo-adiniz>/` adresinde yayınlar.

Alternatif olarak **Source: GitHub Actions** seçeneğini seçerek `.github/workflows/pages.yml` iş akışını kullanabilirsiniz; bu akış `main` dalına her gönderimde `index.html` dosyasını derler, tüm testleri çalıştırır ve yalnızca statik web dosyalarını otomatik yayınlar.

## Geliştirme

Kaynak modüller `src/` altında yer alır ve `make build` (`npm run build`) ile kök dizindeki tek dosya `index.html` çıktısına derlenir. Derleme tazeliği ve geometri regresyon testleri için `make ci` (`npm run build:check && npm test`) çalıştırın. Ayrıntılar için bkz. [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) ve [test/README.md](./test/README.md).

## Atıflar

Bu proje earcut v3.2.3 (© Mapbox, ISC Lisansı) içerir.

## Lisans

MIT — bkz. [LICENSE](./LICENSE).
