# VELZX-WEB-SPIDER — plan

STATUS: IN_PROGRESS

## Objective
Menjalankan mesin crawler matang (projectdiscovery/katana, MIT) di Termux sebagai
mesin riset VELZX, dengan lapisan adaptasi Node (CLI + API lokal + TUI ASCII
animasi + penyimpanan SQLite + pencarian/ekspor). Engine asli tidak ditulis ulang.

## Keputusan audit (bukan asumsi)
| Kandidat | Bahasa | Lisensi | Alasan |
|---|---|---|---|
| **projectdiscovery/katana** | Go | MIT | dipilih: binary tunggal, Go 1.27.5 tersedia, 18k★, aktif (push 2026-12-20), JSONL, `-resume` |
| Scrapy | Python | BSD-3 | butuh Twisted + pip; pip Termux rapuh |
| Crawlee | TS | Apache-2.0 | butuh Playwright/Chromium (RAM besar di Android) |
| Crawl4AI | Python | Apache-2.0 | berat browser |
| Colly | Go | Apache-2.0 | pustaka, bukan CLI jadi |
| Scrapling | Python | BSD-3 | pustaka; fetcher browser berat |

Kriteria: lokal tanpa cloud/API berbayar (semua kandidat lolos), kompatibel Termux
(katana paling ringan: tanpa browser untuk mode standar), aktivitas开发, lisensi
permisif, output terstruktur.

## Arsitektur
- `upstream/katana/` — clone asli (tidak dimodifikasi) + `bin/katana` hasil build.
- `src/` — lapisan adaptasi VELZX (Node ESM, tanpa dependensi eksternal):
  - `db.js` node:sqlite: runs, pages, pages_fts (FTS5), queue, events
  - `extract.js` parsing JSONL katana → baris DB (title, links, depth)
  - `katana.js` spawn/pause/resume/stop/checkpoint
  - `engine.js` orkestrasi + EventEmitter
  - `api.js` HTTP 127.0.0.1 (kontrol + baca + ekspor)
  - `tui.js` animasi laba-laba ASCII + jaring/node + statistik + queue
  - `cli.js` perintah: run, tui, api, runs, search, export, stats
- `bin/velzx-spider` — entry CLI.

## Files in scope
Semua di `~/VELZX-WEB-SPIDER` kecuali `upstream/katana` (read-only, hanya build output).

## Protected
Config Hermes, gateway, routing, proyek VELZX lain, backup lama.

## Verifikasi
- `node --test` (unit + integrasi).
- Crawl nyata ke fixture lokal + situs publik kecil.
- API: health, create run, stats, pages, search, export, pause/resume/stop.
- TUI: snapshot render + animasi frame berubah (diff frame non-kosong).

## Risiko
- RAM Android: mode standar saja (tanpa `-headless`).
- `-resume` katana butuh file resume.cfg dari SIGINT.
- Rate limit situs publik: gunakan `-rl` kecil saat uji.