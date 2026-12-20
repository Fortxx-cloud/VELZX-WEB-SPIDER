# VELZX-WEB-SPIDER

Lapisan adaptasi VELZX di atas mesin crawler matang **projectdiscovery/katana** (MIT).
Engine asli tidak ditulis ulang: `upstream/katana` adalah clone apa adanya, dan
`src/` hanya menambah TUI ASCII, penyimpanan SQLite, API lokal, pencarian, dan ekspor.

## Upstream & atribusi

- Upstream: https://github.com/projectdiscovery/katana
- Commit yang di-clone: `4c88cd24322b6b189a0230ec01bdff0e8554f1cc` (2026-12-20)
- Lisensi upstream: MIT (`upstream/katana/LICENSE.md`, © 2022 ProjectDiscovery)
- Binary dibuild dari source tanpa patch: `upstream/katana/bin/katana`
- Kode di `src/`, `migrations/`, `test/`, `public/` adalah tambahan VELZX (MIT).
  Kredit dan copyright upstream tetap milik ProjectDiscovery; lihat `NOTICE.md`.

## Instalasi (Termux)

```bash
cd ~/VELZX-WEB-SPIDER
bash scripts/build-engine.sh        # go build ./cmd/katana -> upstream/katana/bin/katana
node --test test/                   # 14 test
```

Prasyarat: Go 1.27.5+ (sudah ada di Termux), Node 22+ (node:sqlite), Python 3.12+
hanya untuk fixture server (`npm run fixture`).

## Pemakaian

```bash
node src/cli.js run https://example.com --depth 2 --max-pages 50 --rate 5 --wait
node src/cli.js run https://example.com --depth 2 --tui       # animasi laba-laba
node src/cli.js api --port 8787                               # API untuk Hermes
node src/cli.js runs
node src/cli.js stats  <public_id>
node src/cli.js pages  <public_id> [--status 404]
node src/cli.js search <public_id> <kata kunci>
node src/cli.js export <public_id> --format csv|jsonl|json
```

### API lokal (127.0.0.1:8787)

| Method | Path | Fungsi |
|---|---|---|
| GET | `/health` | status layanan |
| POST | `/runs` | mulai crawl `{url,depth,maxPages,rateLimit}` |
| GET | `/runs` | daftar run |
| GET | `/runs/:id` | run + stats |
| GET | `/runs/:id/stats` | realtime stats |
| GET | `/runs/:id/pages?limit&offset&status` | halaman |
| GET | `/runs/:id/search?q=` | FTS5 |
| GET | `/runs/:id/export?format=csv` | ekspor |
| POST | `/runs/:id/pause|resume|stop` | kontrol |

`:id` = `public_id` (mis. `run_mxvr35uopgt4f`).

## Kontrol Hermes

Hermes memakai HTTP API di atas (curl/`node`), atau `node src/cli.js ...`.
Tidak ada perubahan config global Hermes, gateway, atau routing.

## Visi / TUI

`src/tui.js` merender bingkai ASCII: laba-laba 8 kaki dengan pose yang berganti tiap
frame (animasi nyata, bukan logo statis), peta jaring + node halaman dengan status
`[OK]/[->]/[ERR]`, statistik real-time (pages/ok/errors/edges/bytes/byStatus), dan
daftar queue/discovered terakhir. Tombol: `p` pause, `r` resume, `s` stop, `q` quit.

## Data

- `data/spider.db` — SQLite (node:sqlite, WAL; tabel runs/pages/edges/queue/events + FTS5 `pages_fts`).
- `data/runs/<public_id>.jsonl` — output mentah katana (tetap disimpan).
- `data/exports/` — hasil ekspor.

## Batasan

- Mode standar saja (tanpa headless browser) agar hemat RAM di Android.
- `-mdp` membatasi jumlah halaman per domain; untuk situs publik pakai `--rate` kecil.
- Resume memakai file checkpoint katana (`~/.config/katana/resume-*.cfg`).
- `upstream/katana` tidak boleh diedit; perubahan engine harus lewat flag/config.

## Lisensi

MIT — lihat `LICENSE` (adaptasi VELZX) dan `upstream/katana/LICENSE.md` (upstream).
