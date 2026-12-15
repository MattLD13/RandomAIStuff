# Prospective scoreboard

Frozen models scored only on games played on or after **2026-11-11** (frozen 2026-11-10 21:10 UTC). Updated 2026-12-15 08:55 UTC.

**Verdict date: 2027-04-16** (end of the 2026-27 regular season). Weekly numbers before then are progress reports, not results: looking every week and stopping when it looks good would be fooling ourselves.

## Shot model: 241 games, 19643 shots, 1425 goals

| Model | Log loss | AUC | Predicted goals |
|---|---|---|---|
| sgp_monthly | 0.21952 | 0.791 | 1394 |
| sgp | 0.21954 | 0.791 | 1397 |
| sgp_no_change | 0.22147 | 0.784 | 1397 |
| standard | 0.22170 | 0.784 | 1383 |
| moneypuck | 0.22216 | 0.781 | 1395 |
| rinkside | 0.23373 | 0.749 | 1384 |

SGP vs each model (log loss x 10,000, + = SGP better, 95% game-level bootstrap):

| vs | Gain | 95% interval | Resamples SGP better |
|---|---|---|---|
| sgp_no_change | +19.3 | +9.7 to +28.5 | 100% |
| standard | +21.6 | +9.6 to +33.8 | 100% |
| sgp_monthly | -0.2 | -4.0 to +3.4 | 45% |
| rinkside | +141.9 | +115.6 to +166.6 | 100% |
| moneypuck | +26.2 | +8.7 to +43.0 | 100% |

Excluding the 115 shots MoneyPuck marks with 0 s defender time on ice (a stoppage artifact that leaks the result): SGP vs MoneyPuck +35.1 (+19.1 to +50.5). Indicative only, since that field is related to the outcome.

By strength (log loss):

| | Shots | sgp | sgp_no_change | standard | sgp_monthly | rinkside | moneypuck |
|---|---|---|---|---|---|---|---|
| 5v5 | 15604 | 0.20280 | 0.20508 | 0.20517 | 0.20284 | 0.21661 | 0.20564 |
| other strengths | 4039 | 0.28424 | 0.28482 | 0.28556 | 0.28397 | 0.29989 | 0.28600 |

MoneyPuck's xG is known to use outcome-related fields on some shots (e.g. power-play goals); compare at 5v5 for the cleanest read.
Coverage: MoneyPuck 98.6% of shots; our inputs: shift data 100.0%, handedness 100.0%, shot speed 96.0%.

Goalie goals-against error (RMSE, 62 goalies with 150+ shots): sgp 4.47, sgp_no_change 4.46, standard 4.42, sgp_monthly 4.45, rinkside 4.73, moneypuck 4.42

## Chances tonight

| Target | Team-games | RMSE model | RMSE matchup avg | RMSE league avg |
|---|---|---|---|---|
| y_xgf | 486 | 0.805 | 0.819 | 0.874 |
| y_ff | 486 | 7.825 | 7.925 | 8.829 |
| y_hd | 486 | 4.510 | 4.569 | 4.698 |
| y_gf | 486 | 1.661 | 1.687 | 1.709 |

Early weeks are noisy: wait for the intervals to settle before reading much into them.
