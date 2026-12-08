# Prospective scoreboard

Frozen models scored only on games played on or after **2026-11-11** (frozen 2026-11-10 21:10 UTC). Updated 2026-12-08 00:49 UTC.

**Verdict date: 2027-04-16** (end of the 2026-27 regular season). Weekly numbers before then are progress reports, not results: looking every week and stopping when it looks good would be fooling ourselves.

## Shot model: 189 games, 15389 shots, 1106 goals

| Model | Log loss | AUC | Predicted goals |
|---|---|---|---|
| sgp_monthly | 0.21962 | 0.787 | 1083 |
| sgp | 0.21970 | 0.787 | 1086 |
| sgp_no_change | 0.22145 | 0.780 | 1085 |
| standard | 0.22172 | 0.780 | 1079 |
| moneypuck | 0.22200 | 0.778 | 1091 |
| rinkside | 0.23263 | 0.747 | 1080 |

SGP vs each model (log loss x 10,000, + = SGP better, 95% game-level bootstrap):

| vs | Gain | 95% interval | Resamples SGP better |
|---|---|---|---|
| sgp_no_change | +17.6 | +6.0 to +27.6 | 100% |
| standard | +20.3 | +5.9 to +33.7 | 100% |
| sgp_monthly | -0.8 | -5.0 to +3.2 | 36% |
| rinkside | +129.3 | +101.2 to +158.3 | 100% |
| moneypuck | +23.1 | +1.3 to +43.2 | 98% |

Excluding the 86 shots MoneyPuck marks with 0 s defender time on ice (a stoppage artifact that leaks the result): SGP vs MoneyPuck +33.2 (+14.5 to +50.5). Indicative only, since that field is related to the outcome.

By strength (log loss):

| | Shots | sgp | sgp_no_change | standard | sgp_monthly | rinkside | moneypuck |
|---|---|---|---|---|---|---|---|
| 5v5 | 12242 | 0.20471 | 0.20689 | 0.20711 | 0.20465 | 0.21742 | 0.20738 |
| other strengths | 3147 | 0.27801 | 0.27811 | 0.27857 | 0.27786 | 0.29179 | 0.27889 |

MoneyPuck's xG is known to use outcome-related fields on some shots (e.g. power-play goals); compare at 5v5 for the cleanest read.
Coverage: MoneyPuck 98.6% of shots; our inputs: shift data 100.0%, handedness 100.0%, shot speed 96.2%.

Goalie goals-against error (RMSE, 54 goalies with 150+ shots): sgp 3.59, sgp_no_change 3.55, standard 3.52, sgp_monthly 3.57, rinkside 3.66, moneypuck 3.51

## Chances tonight

| Target | Team-games | RMSE model | RMSE matchup avg | RMSE league avg |
|---|---|---|---|---|
| y_xgf | 380 | 0.777 | 0.794 | 0.849 |
| y_ff | 380 | 7.545 | 7.660 | 8.567 |
| y_hd | 380 | 4.408 | 4.491 | 4.607 |
| y_gf | 380 | 1.629 | 1.650 | 1.664 |

Early weeks are noisy: wait for the intervals to settle before reading much into them.
