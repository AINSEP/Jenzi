# Jenzi startup timing — 2026-12-08

Codex Cloud, Node 24, isolated local shell profiles and Chromium. Timings are monotonic milliseconds, reported rather than gated. Budgets are suggestions, not calibrated limits. Shell-ready is measured from the in-process start through a successful HTTP GET, so it includes fixture setup but not a new Node process. Chromium launch is separate. The Electron binary was not installed on this runner, so Electron-ready and preload spans were instrumented but not measured.

| Step | Observed ms | Provisional ms |
| --- | ---: | ---: |
| Cold shell through HTTP reply | 424–641 | 5000 |
| Cold API composition span | 240–410 | — |
| Cold Vite create/listen span | 25–92 | — |
| Chromium launch | 340–498 | — |
| Cold navigation → FCP, Glide stylesheet withheld, Dashboard visible | 4852–5676 | 2500 |
| Warm restart through HTTP reply | 479–577 | 5000 |
| Warm navigation → FCP | 1440–1688 | 2500 |
| AI agent tab → settings response and usable controls | 386–420 | 500 |
| Cold inventory → rendered rows, real fixture probe deliberately held | 2256–2292 | 2000 |
| Warm inventory response, cached version probe | 6–11 | 300 |
| Seeded Linked warm restart through verified Web and Board replies | 450–1118 | 1000 |
| Settings read/save, same profile before add-ons | 17–20 / 19–21 | — |
| Settings read/save, 30 enabled fake add-ons | 4–9 / 3–4 | — |
| Chat start → SSE headers while fake tool is held | 16–17 | 500 |

The empty profile had no Linked pins and the seven optional pinned guidance bundles were unavailable during the run. Its empty restore is included in cold API composition, not a separate span. The seeded measurement includes full shell restart and checks the two actual loopback endpoints without an on-demand build.

The held-font run still painted before releasing the stylesheet, but exceeded the uncalibrated cold FCP budget. This sample does not isolate the rest of cold Vite/JS work. Warm CLI detection reused its version probe. The rendered cold rows waited for the full batch. The model request used the Settings model-discovery boundary with simulated results and a fake key. Settings GET/POST use the execution ledger without enumerating installed Agent plug-ins. The two small samples are not evidence of a package-walk regression or a speedup.
