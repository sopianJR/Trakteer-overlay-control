# Trakteer Overlay Control — StreamDock plugin

Kontrol widget overlay Trakteer dari tombol macropad StreamDock.
Versi 0.2.2: satu tombol per widget, plus Overlay control dan Test alert. Tanpa knob,
tanpa multi-state.

```
id.trakteer.streamdock.sdPlugin/   paket plugin (ini yang dipasang)
  manifest.json                    deklarasi 16 action (13 tombol widget + 3 lainnya)
  plugin/                          proses Node.js
    index.js                       event StreamDock -> request
    lib/endpoints.js               registry endpoint trakteer-ws + daftar tombol per widget
    lib/trakteer-api.js            bangun + kirim request
    lib/server-url.js              server mana yang boleh menerima stream key (plugin + PI)
    lib/feedback.js                umpan balik tombol
    lib/icons.js                   baca PNG ikon tombol (static/icons) untuk setImage
    lib/press-guard.js             satu request per tombol: tekan beruntun diabaikan
    lib/log-retention.js           hapus log SDK yang lebih tua dari 14 hari saat start
    utils/plugin.js                SDK Mirabox (SDNodeJsSDKV2, tidak dimodifikasi)
  propertyInspector/               UI pengaturan per tombol
  static/                          ikon plugin + key.png
  static/icons/                    ikon tombol (Phosphor, PNG 144x144, dibuat tools/make-key-icons.js)
  static/actions/                  ikon daftar action per widget (Phosphor, PNG 40x40, tool yang sama)
tools/mock-ws-server.js            mock trakteer-ws untuk uji lokal
tools/check-manifest.js            cek manifest/paket
tools/check-property-inspectors.js cek halaman PI dalam satu scope bersama
tools/make-icons.js                ikon plugin/aksi dari logo (tools/assets) + key.png
tools/make-key-icons.js            render ikon Phosphor jadi PNG tombol (npm run icons)
tools/pack.js                      build siap pasang di build/ (npm run pack)
tools/deploy-local.js              pasang build ke Stream Dock di komputer ini (npm run deploy)
test/                              168 test (unit + integrasi + runtime + PI + ikon + pack/deploy + keamanan)
docs/endpoint-map.md               peta endpoint kontrol trakteer-ws
docs/device-compatibility.md       riset perangkat yang didukung
```

## Action yang tersedia

| Action StreamDock | Endpoint | Untuk apa |
|---|---|---|
| Overlay control | `POST /api/controls/:action` | play, pause, next, censor text, censor media |
| Test alert | `GET /api/overlay/alert-queue/test/:mediaType` | memicu alert uji (notification, tts, youtube, tiktok, instagram, voice-note, gambar, gif) — route yang sama dengan tombol test di dashboard |
| Tombol per widget (13) | endpoint per widget | satu tombol untuk tiap widget; dropdown Action hanya berisi action widget itu (lihat tabel di bawah) |
| Widget control (legacy) | endpoint per widget | tombol lama: pilih widget, lalu action. Dipertahankan supaya tombol yang sudah terpasang tetap jalan; untuk tombol baru pakai tombol per widget |

Tombol per widget, dengan ikonnya di daftar action dan di tombol saat baru ditarik:

| Tombol | Widget | Ikon | Catatan |
|---|---|---|---|
| Alert box | alert queue | Megaphone | tanpa action test; test alert lewat tombol **Test alert** |
| Soundboard | soundboard queue + soundboard overlay | MusicNotes | play, pause, next, prev, hold, resume, clear, toggle hide, restart |
| Musicbox | musicbox queue | Playlist | |
| Mabar queue | mabar queue | GameController | |
| QR code | qr-code | QrCode | |
| Activity feed | activity | ListBullets | test event butuh field `Kind` |
| Timer | timer | Timer | add/subtract/set butuh field `Amount` |
| Running text | running text | TextAa | |
| Leaderboard | leaderboard | Trophy | |
| Goal | goal | Target | |
| Milestone | milestone | Medal | |
| Polling | polling | ChartBar | |
| Gacha | gacha | Gift | |

Daftar tombol ada di `WIDGET_BUTTONS` (`plugin/lib/endpoints.js`); UUID-nya
`id.trakteer.streamdock.<id>`. Semua tombol widget memakai satu halaman Property Inspector
(`propertyInspector/widget/`), yang membaca UUID action untuk tahu widget mana yang
ditampilkan. Untuk UUID `widget` (legacy) halaman itu tetap menampilkan pilihan widget.

Tabel lengkap endpoint, action valid, dan field body ada di `docs/endpoint-map.md`.

## Install

Butuh software **Stream Dock** dari Mirabox/HotSpot (atau rebrand-nya: Ajazz
Stream Dock, Press Play, VSDinside, Fifine). Plugin ini **tidak** jalan di software
Elgato Stream Deck maupun Loupedeck — lihat `docs/device-compatibility.md`.

### Dari repo ini, di komputer yang sama (Windows)

Tutup Stream Dock, jalankan:

```bash
npm run deploy
```

lalu buka Stream Dock lagi. Kategori **Trakteer** muncul di daftar action.

`deploy` menjalankan `npm run pack` lalu memasang hasilnya:

- **pack** membuat `build/id.trakteer.streamdock.sdPlugin/`: file plugin plus dependency
  produksi yang dipasang ulang dari lockfile (`npm ci --omit=dev`), tanpa log dan file lokal
  lain. Sekalian dibuat `build/id.trakteer.streamdock.sdPlugin.zip` untuk dibagikan.
- **deploy** mencari folder plugin Stream Dock (`%APPDATA%\HotSpot\StreamDock\plugins`, lalu
  `%APPDATA%\HotSpot\Stream Dock AJAZZ\installedPlugins`), mencadangkan plugin yang terpasang
  ke `build/backups/<waktu>/`, lalu mengganti isinya. Folder `log/` plugin dibiarkan.
  - Tiga backup terakhir disimpan. Letaknya di luar folder plugin supaya Stream Dock tidak
    memuat salinan kedua dengan UUID yang sama.
  - Untuk rollback, salin folder backup kembali ke folder plugin.
  - Folder lain: `npm run deploy -- --dir "<folder plugins>"` atau env `STREAMDOCK_PLUGINS_DIR`.

### Manual

1. Buat build dengan `npm run pack`. Cara lain: `npm ci --omit=dev` di
   `id.trakteer.streamdock.sdPlugin/plugin`, lalu pakai folder plugin itu langsung.
2. Salin `build/id.trakteer.streamdock.sdPlugin` (atau ekstrak zip-nya, yang berisi folder
   yang sama) ke direktori plugin Stream Dock:

   - Windows: `%APPDATA%\HotSpot\StreamDock\plugins\`
   - macOS: `~/Library/Application Support/HotSpot/StreamDock/plugins/`

3. Restart aplikasi Stream Dock.

## Isi token

Tarik salah satu action ke tombol, lalu isi di Property Inspector:

- **Overlay control**: field `Token ID` — stream token dari pengaturan overlay
  Trakteer.
- **Test alert**, semua tombol per widget, dan **Widget control (legacy)**: field
  `Stream key`. Stream key disimpan per tombol, jadi isi di setiap tombol yang dipasang.

Letak stream key: Dashboard → Stream Overlay → Controls → **Stream Deck**. Modal
itu menampilkan URL API lengkap per aksi; nilai `token=` di URL tersebut adalah
stream key yang dipakai action-action di atas. Tombol **Test alert** yang dibuat
dengan versi plugin sebelumnya (field `Token ID` + media `youtube`/`null`/dst)
tetap jalan: nilainya dimigrasikan otomatis saat Property Inspector dibuka.

Token disimpan StreamDock di settings tombol itu saja. Plugin tidak pernah
menuliskannya ke file lain dan tidak pernah memasukkannya ke log: field `token`,
`token_id`, `stream_key`, `key`, dan `passcode` pada query string diganti `***`
sebelum dicatat (`redactUrl` di `lib/trakteer-api.js`). Ada test runtime yang
membaca file log nyata dan gagal kalau kredensial bocor ke sana.

**Jangan bagikan profil StreamDock yang berisi stream key.** StreamDock menyimpan settings
tombol sebagai teks biasa di file profilnya (`%APPDATA%\HotSpot\StreamDock\profiles\…`), jadi
profil yang diekspor atau disalin ikut membawa stream key. Kosongkan kolom Stream key/Token ID
dulu sebelum membagikan profil, atau ganti stream key di dashboard Trakteer kalau terlanjur.

`Server` default `https://ws.trakteer.id`. Untuk dev pakai `http://ws.trakteer.lab`.
Aturannya (`lib/server-url.js`):

- `https://` diterima untuk host mana pun.
- `http://` hanya untuk server di komputer ini atau jaringan lokal (`localhost`, `127.x`,
  `10.x`, `172.16–31.x`, `192.168.x`, `[::1]`) dan nama dev (`*.lab`, `*.test`, `*.local`,
  `*.localhost`). Ke host lain tombol menolak dengan `use https`, karena stream key akan
  lewat internet tanpa enkripsi.
- Alamat yang berisi nama pengguna atau sandi (`https://ws.trakteer.id@host-lain`) ditolak
  dengan `invalid base URL`: kelihatannya server resmi, padahal tujuannya `host-lain`.
- Server selain `https://ws.trakteer.id` tetap boleh, tapi Property Inspector menampilkan
  peringatan berisi host tujuannya. Profil dari orang lain bisa membawa `Server` miliknya;
  stream key yang Anda ketik di tombol itu akan terkirim ke sana. Periksa `Server` sebelum
  mengisi stream key.

## Umpan balik di tombol

Setiap tekan tombol menghasilkan verdict:

- sukses → overlay centang StreamDock (`showOk`) + judul `OK` selama 2,5 detik
- gagal → overlay silang (`showAlert`) + sebab singkat, lalu label kembali

Sebab yang dipetakan: `overlay offline` (404 `room_not_found`, overlay OBS tidak
aktif), `bad stream key` (401), isi error server untuk 400, `payload too large`
(413), `server error` (5xx), `timeout`, dan kode error jaringan. Sebelum request dikirim:
`use https` dan `invalid base URL` (lihat aturan `Server` di atas).

`timeout` (default 8 detik) membatasi seluruh request, dari koneksi sampai byte terakhir,
jadi server yang mengirim jawaban sedikit demi sedikit tidak bisa menahan tombol lebih lama.
Dari isi jawaban hanya 64 KB pertama yang dibaca; isi jawaban hanya dipakai untuk alasan
error, dan verdict tetap diambil dari status HTTP.

Kode error dari server ditampilkan dengan spasi, misalnya `already_spinning` menjadi
`already spinning`, supaya judul tombol bisa membungkusnya per kata.

Satu tombol hanya mengirim satu request pada satu waktu. Tekanan diabaikan selama request
tombol itu masih berjalan, dan selama 500 ms setelah jawabannya datang (`lib/press-guard.js`).
Ini mencegah double-tap atau pantulan tombol mengirim aksi dua kali, misalnya dua kali spin
gacha. Tombol lain tidak ikut tertahan.

Token/stream key yang salah format ditolak sebelum request dikirim.

## Ikon tombol

Setiap tombol tampil dengan ikon Phosphor, paket ikon yang sama dengan dashboard Trakteer
(`@phosphor-icons/react` 2.1.7). Ikon dipilih otomatis dari aksinya: Play untuk play, Plus
untuk tambah waktu timer, dan seterusnya; aksi tanpa ikon sendiri memakai ikon widgetnya
(Gift untuk spin gacha). Aturannya ada di `plugin/lib/endpoints.js`: ikon widget,
`ACTION_ICONS` untuk id aksi yang dipakai bersama, dan `icon` pada aksi tertentu. Di Property
Inspector, field **Icon** bisa menimpanya; **Auto** mengikuti aksi.

Ikon widget juga dipakai di dua tempat lain: ikon tombol per widget di daftar action Stream
Dock (PNG 40x40 di `static/actions/`, ukuran ikon action dari style guide SDK) dan gambar awal
tombol saat baru ditarik (`States.Image` di manifest).

Ikon tombol berupa PNG 144x144 (bobot bold, putih di atas gradien merah logo Trakteer,
`#be1e2d` ke `#db2935`, sama dengan `key.png`) di `static/icons/`, dikirim ke tombol lewat
`setImage`. PNG-nya sudah ada di repo, jadi memasang plugin tidak butuh langkah tambahan. Untuk membuat ulang, misalnya setelah menambah ikon di
registry atau mengubah gaya di `tools/make-key-icons.js`:

```bash
npm install     # di root repo; memasang devDependency (Phosphor dan resvg), bukan dependency plugin
npm run icons
```

Ikon Phosphor berlisensi MIT; pemberitahuannya ada di `static/icons/LICENSE.txt` dan
`static/actions/LICENSE.txt`.

## Cara uji tanpa perangkat

Semua verifikasi di bawah berjalan di WSL/Linux maupun Windows (diuji dengan Node 22),
tanpa StreamDock dan tanpa menyentuh server produksi.

Pasang dependency dulu, di root repo dan di folder plugin. Test runtime menjalankan
proses plugin asli, jadi butuh `ws` dan `log4js` di `plugin/node_modules`:

```bash
npm ci
cd id.trakteer.streamdock.sdPlugin/plugin && npm ci && cd ../..
```

```bash
# cek paket: manifest, UUID vs handler, PI, ikon, syntax
node tools/check-manifest.js

# cek halaman Property Inspector: muat tiap halaman dalam satu scope bersama
# (seperti <script src> di browser), lalu buktikan form terisi.
# Ini yang menangkap SyntaxError "Identifier 'X' has already been declared" —
# node --check tidak bisa, karena ia hanya melihat satu file sekaligus.
# Halaman widget diuji dua kali: mode legacy dan mode tombol per widget.
node tools/check-property-inspectors.js

# 168 test: unit (bangun request, wrap judul, redaksi log, pilihan ikon, tombol per widget,
#                penahan tekan ganda, retensi log, aturan Server, batas waktu+ukuran request,
#                lookup registry yang aman dari key prototype)
#          + integrasi (HTTP ke mock)
#          + runtime (proses plugin nyata lewat fake host StreamDock, termasuk tiap tombol widget,
#                     tekan ganda, dan pembersihan log saat start)
#          + Property Inspector (scope bersama, migrasi setting legacy, mode tombol per widget)
#          + pack/deploy (isi build vs manifest, deploy ke folder sementara)
node --test test/*.test.js

# semuanya
npm run verify
```

Menjalankan mock server sendiri untuk eksplorasi manual:

```bash
node tools/mock-ws-server.js 9123
# stream key yang dianggap valid: mockstreamkey01 (ubah via MOCK_KNOWN_KEY)
# MOCK_ROOM_ONLINE=0 memaksa semua broadcast menjawab 404 room_not_found
curl -i -X POST http://127.0.0.1:9123/api/controls/next \
  -H 'Content-Type: application/json' \
  -d '{"token_id":"mockstreamkey01"}'
```

Mock meniru perilaku server nyata: validasi format token tanpa lookup DB untuk
`/api/controls/:action`, dan lookup stream key + whitelist action untuk endpoint
per widget. Rute statis diprioritaskan di atas rute `:action`, sama seperti
uWebSockets.js.

Untuk uji terhadap server nyata, ganti `Server` di Property Inspector ke
`https://ws.trakteer.id` dan pakai stream key asli. Overlay harus terbuka di OBS,
kalau tidak server menjawab `room_not_found`.

## Sudah diuji di perangkat

Versi 0.1.0 sudah dicoba di aplikasi Stream Dock dengan perangkat StreamDock fisik
(Desember 2026) dan berjalan sesuai harapan. Test otomatis di repo ini tetap memakai fake
host, bukan software vendor.

Penahan tekan ganda (0.2.1) juga sudah dicoba di perangkat (3 Desember 2026): tekan kedua
480 ms setelah Gacha spin diabaikan tanpa request. Tekan setelah jeda 500 ms tetap dikirim,
dan selama gacha masih berputar server menjawab `already spinning`; jeda sengaja dibiarkan
500 ms.

## Yang belum diverifikasi

- Peringatan `Server` (0.2.2) di Property Inspector perangkat: isi `Server` dengan host lain
  harus memunculkan teks peringatan di bawah kolomnya, dan `http://` ke host publik harus
  membuat tombol menampilkan `use https`.
- Tombol per widget (0.2.0) di perangkat: 13 tombol muncul di kategori Trakteer dengan ikon
  40x40-nya, Property Inspector menyembunyikan pilihan widget, dan tombol **Widget control**
  yang sudah terpasang sebelumnya tetap jalan setelah update.
- Apakah versi Stream Dock AJAZZ 1.0/2.0 memenuhi `Software.MinimumVersion`
  `3.10.188.226` di manifest. Kalau plugin tidak muncul di perangkat Ajazz,
  turunkan nilai itu ke `2.9` dan uji ulang.
- Tampilan ikon di tombol asli: apakah judul menimpa ikon, ukuran 144 px terhadap 128 px yang
  disarankan SDK, dan apakah ikon tetap terlihat setelah overlay centang/silang. `ICON_SIZE` dan
  `ICON_TOP` di `tools/make-key-icons.js` disiapkan untuk disetel setelah dicoba di perangkat.
- Perilaku terhadap server produksi (butuh stream key asli).
- Efek tombol **milestone** dan **polling** di overlay yang terbuka. Server kedua
  endpoint itu tidak punya whitelist, jadi nilai `action`/`item`-nya dibaca dari source
  overlay (`useMilestoneWS.js`, `usePollingWS.js`, `apiCatalog.js`; bukti di
  `docs/endpoint-map.md` §5), belum dicoba ke server produksi. Kedua route menjawab 200
  walau overlay tidak terbuka, jadi `OK` di tombol ini belum membuktikan overlay menerima
  perintah. Aksi polling `preview-data-source` tidak disertakan karena `item`-nya JSON.

## Catatan teknis

- Wrapping judul tombol dilakukan di `lib/feedback.js`, bukan oleh SDK. Fungsi
  `setTitle` di SDK (`utils/plugin.js`) memulai akumulator pada `null` lalu
  mengonkatenasi, sehingga judul ter-wrap keluar dengan awalan literal `null`.
  File SDK dibiarkan apa adanya; jalur itu tidak dipakai.
- Gambar tombol memakai PNG lewat `setImage`, bukan SVG. Dokumentasi SDK menyebut SVG
  diterima, tetapi repo ini mencatat laporan SVG data URI tampil hitam di perangkat. Laporan
  itu belum punya sumber dan belum diuji, jadi PNG dipilih karena aman di kedua kemungkinan
  (lihat `docs/device-compatibility.md`).
- Log plugin ditulis SDK ke `log/<tahun>.<bulan>.<tanggal>.log` di folder plugin. Saat
  start, `lib/log-retention.js` menghapus file log berpola itu yang lebih tua dari 14 hari.
  File lain di `log/` tidak disentuh.
- Versi di `manifest.json`, `package.json`, dan `plugin/package.json` harus sama;
  `tools/check-manifest.js` memeriksanya.
- `lib/endpoints.js` dimuat dua cara: `require` oleh proses plugin dan `<script src>`
  oleh Property Inspector, supaya daftar action hanya punya satu sumber. `lib/server-url.js`
  dimuat dengan cara yang sama, supaya tombol dan peringatan di Property Inspector memakai
  aturan `Server` yang sama.
- Lookup ke tabel registry memakai own-property, jadi setting seperti `constructor` atau
  `__proto__` (dari profil yang diedit tangan atau diimpor) dianggap tidak dikenal, bukan
  membaca `Object.prototype`.
- `npm run deploy` menolak jalan kalau folder plugin yang terpasang ternyata symlink atau
  junction, karena mengosongkannya berarti mengosongkan folder yang ditunjuknya.
