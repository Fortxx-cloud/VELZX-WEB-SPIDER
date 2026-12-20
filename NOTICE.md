VELZX-WEB-SPIDER
================

This project is an adaptation layer, not a crawler engine. The crawler engine is
katana, by ProjectDiscovery, used unmodified.

Upstream
--------
  Project : katana
  Repo    : https://github.com/projectdiscovery/katana
  Commit  : 4c88cd24322b6b189a0230ec01bdff0e8554f1cc (2026-12-20)
  License : MIT
  Copyright (c) 2022 ProjectDiscovery
  Full text: upstream/katana/LICENSE.md

  The binary at upstream/katana/bin/katana is compiled from that source tree with
  `CGO_ENABLED=1 go build ./cmd/katana` and no source modifications.

VELZX additions
---------------
  src/          Node ESM adaptation layer (TUI, DB, API, CLI)
  migrations/   SQLite schema for crawl results
  test/         unit and integration tests
  scripts/      build helper
  docs/         notes
  Copyright (c) 2026 VELZX AI — MIT (see LICENSE)

  No upstream code is claimed as original work here. Feature names, flags and
  behaviour described in the README belong to katana and its authors.