# Prospective scoreboard

Frozen models scored only on games played on or after **2026-11-11** (frozen 2026-11-10 21:10 UTC). Updated 2026-12-21 20:29 UTC.

**Verdict date: 2027-04-16** (end of the 2026-27 regular season). Weekly numbers before then are progress reports, not results: looking every week and stopping when it looks good would be fooling ourselves.

## Shot model: 292 games, 23906 shots, 1715 goals

| Model | Log loss | AUC | Predicted goals |
|---|---|---|---|
| sgp | 0.21848 | 0.788 | 1705 |
| sgp_monthly | 0.21856 | 0.788 | 1701 |
| standard | 0.22044 | 0.782 | 1689 |
| sgp_no_change | 0.22050 | 0.781 | 1706 |
| moneypuck | 0.22069 | 0.780 | 1700 |
| rinkside | 0.23300 | 0.744 | 1692 |

SGP vs each model (log loss x 10,000, + = SGP better, 95% game-level bootstrap):

| vs | Gain | 95% interval | Resamples SGP better |
|---|---|---|---|
| sgp_no_change | +20.2 | +11.6 to +28.8 | 100% |
| standard | +19.6 | +8.6 to +30.5 | 100% |
| sgp_monthly | +0.8 | -2.7 to +4.2 | 66% |
| rinkside | +145.2 | +121.8 to +166.9 | 100% |
| moneypuck | +22.1 | +4.2 to +39.1 | 99% |

Excluding the 142 shots MoneyPuck marks with 0 s defender time on ice (a stoppage artifact that leaks the result): SGP vs MoneyPuck +32.4 (+18.2 to +46.8). Indicative only, since that field is related to the outcome.

By strength (log loss):

| | Shots | sgp | sgp_no_change | standard | sgp_monthly | rinkside | moneypuck |
|---|---|---|---|---|---|---|---|
| 5v5 | 18966 | 0.20096 | 0.20346 | 0.20324 | 0.20106 | 0.21498 | 0.20360 |
| other strengths | 4940 | 0.28575 | 0.28592 | 0.28647 | 0.28574 | 0.30220 | 0.28630 |

MoneyPuck's xG is known to use outcome-related fields on some shots (e.g. power-play goals); compare at 5v5 for the cleanest read.
Coverage: MoneyPuck 99.4% of shots; our inputs: shift data 100.0%, handedness 100.0%, shot speed 95.9%.

Goalie goals-against error (RMSE, 65 goalies with 150+ shots): sgp 5.06, sgp_no_change 5.05, standard 4.97, sgp_monthly 5.02, rinkside 5.28, moneypuck 5.03

## Chances tonight

| Target | Team-games | RMSE model | RMSE matchup avg | RMSE league avg |
|---|---|---|---|---|
| y_xgf | 584 | 0.799 | 0.812 | 0.864 |
| y_ff | 584 | 7.918 | 7.977 | 8.817 |
| y_hd | 584 | 4.557 | 4.582 | 4.704 |
| y_gf | 584 | 1.619 | 1.647 | 1.659 |

Early weeks are noisy: wait for the intervals to settle before reading much into them.
