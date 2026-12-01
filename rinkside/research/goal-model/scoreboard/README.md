# Prospective scoreboard

Frozen models scored only on games played on or after **2026-11-11** (frozen 2026-11-10 21:10 UTC). Updated 2026-12-01 00:23 UTC.

**Verdict date: 2027-04-16** (end of the 2026-27 regular season). Weekly numbers before then are progress reports, not results: looking every week and stopping when it looks good would be fooling ourselves.

## Shot model: 137 games, 11134 shots, 802 goals

| Model | Log loss | AUC | Predicted goals |
|---|---|---|---|
| sgp_monthly | 0.21970 | 0.789 | 772 |
| sgp | 0.21974 | 0.789 | 776 |
| standard | 0.22161 | 0.782 | 771 |
| sgp_no_change | 0.22185 | 0.781 | 775 |
| moneypuck | 0.22266 | 0.777 | 782 |
| rinkside | 0.23254 | 0.749 | 773 |

SGP vs each model (log loss x 10,000, + = SGP better, 95% game-level bootstrap):

| vs | Gain | 95% interval | Resamples SGP better |
|---|---|---|---|
| sgp_no_change | +21.1 | +7.9 to +34.2 | 100% |
| standard | +18.7 | +2.4 to +35.4 | 99% |
| sgp_monthly | -0.4 | -4.8 to +4.0 | 44% |
| rinkside | +128.0 | +97.1 to +158.7 | 100% |
| moneypuck | +29.2 | +3.9 to +54.5 | 99% |

Excluding the 64 shots MoneyPuck marks with 0 s defender time on ice (a stoppage artifact that leaks the result): SGP vs MoneyPuck +41.9 (+20.0 to +64.5). Indicative only, since that field is related to the outcome.

By strength (log loss):

| | Shots | sgp | sgp_no_change | standard | sgp_monthly | rinkside | moneypuck |
|---|---|---|---|---|---|---|---|
| 5v5 | 8817 | 0.20329 | 0.20624 | 0.20575 | 0.20318 | 0.21694 | 0.20717 |
| other strengths | 2317 | 0.28233 | 0.28125 | 0.28199 | 0.28256 | 0.29191 | 0.28164 |

MoneyPuck's xG is known to use outcome-related fields on some shots (e.g. power-play goals); compare at 5v5 for the cleanest read.
Coverage: MoneyPuck 98.6% of shots; our inputs: shift data 100.0%, handedness 100.0%, shot speed 96.2%.

Goalie goals-against error (RMSE, 38 goalies with 150+ shots): sgp 3.32, sgp_no_change 3.31, standard 3.33, sgp_monthly 3.32, rinkside 3.48, moneypuck 3.31

## Chances tonight

| Target | Team-games | RMSE model | RMSE matchup avg | RMSE league avg |
|---|---|---|---|---|
| y_xgf | 276 | 0.756 | 0.772 | 0.824 |
| y_ff | 276 | 7.396 | 7.494 | 8.393 |
| y_hd | 276 | 4.362 | 4.421 | 4.547 |
| y_gf | 276 | 1.590 | 1.610 | 1.611 |

Early weeks are noisy: wait for the intervals to settle before reading much into them.
