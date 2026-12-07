# A1 — benchmark under Amendment 1 (engine 1fe59f4f, model unchanged from M4)

| Airframe | n | Status | MAPE % | Median signed % | Within ±10 % | Scatter floor % | Bar % | Pass |
|---|---:|---|---:|---:|---:|---:|---:|---|
| minidx3-mod | 1 | D | 31.9 | 31.9 | 0/1 | 0.0 | 10.0 | FAIL |
| minidx3-mod | 10 | E | 35.1 | 30.0 | 0/10 | 11.4 | 16.4 | FAIL |
| minidx3-std | 3 | E | 6.2 | 5.9 | 3/3 | 0.0 | 10.0 | PASS |
| top-shot | 1 | D | 4.2 | -4.2 | 1/1 | 0.0 | 10.0 | PASS |
| top-shot | 5 | E | 4.2 | -4.7 | 5/5 | 3.4 | 10.0 | PASS |
| adventurer | 1 | D | 2.4 | 2.4 | 1/1 | 0.0 | 10.0 | PASS |
| adventurer | 1 | E | 15.0 | 15.0 | 0/1 | 0.0 | 10.0 | FAIL |
| emerald-streak | 10 | E | 9.1 | -6.9 | 7/10 | 3.4 | 10.0 | PASS |

G69N E: bar 16.4 %, model 35.1 % — FAIL. Adventurer E (n = 1): FAIL at 15.0 %.
