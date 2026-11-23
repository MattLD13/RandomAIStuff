# Prospective scoreboard

Frozen models scored only on games played on or after **2026-11-11** (frozen 2026-11-10 21:10 UTC). Updated 2026-11-23 22:56 UTC.

**Verdict date: 2027-04-16** (end of the 2026-27 regular season). Weekly numbers before then are progress reports, not results: looking every week and stopping when it looks good would be fooling ourselves.

## Shot model: 85 games, 6994 shots, 520 goals

| Model | Log loss | AUC | Predicted goals |
|---|---|---|---|
| sgp | 0.22659 | 0.784 | 488 |
| sgp_monthly | 0.22663 | 0.783 | 486 |
| standard | 0.22873 | 0.776 | 488 |
| sgp_no_change | 0.22898 | 0.775 | 489 |
| moneypuck | 0.22909 | 0.773 | 500 |
| rinkside | 0.24020 | 0.741 | 486 |

SGP vs each model (log loss x 10,000, + = SGP better, 95% game-level bootstrap):

| vs | Gain | 95% interval | Resamples SGP better |
|---|---|---|---|
| sgp_no_change | +23.8 | +5.0 to +40.0 | 99% |
| standard | +21.4 | -1.7 to +43.0 | 97% |
| sgp_monthly | +0.3 | -5.6 to +6.2 | 55% |
| rinkside | +136.0 | +94.4 to +178.2 | 100% |
| moneypuck | +25.0 | -8.2 to +57.3 | 92% |

Excluding the 41 shots MoneyPuck marks with 0 s defender time on ice (a stoppage artifact that leaks the result): SGP vs MoneyPuck +38.6 (+7.8 to +68.7). Indicative only, since that field is related to the outcome.

By strength (log loss):

| | Shots | sgp | sgp_no_change | standard | sgp_monthly | rinkside | moneypuck |
|---|---|---|---|---|---|---|---|
| 5v5 | 5514 | 0.20903 | 0.21220 | 0.21174 | 0.20888 | 0.22304 | 0.21217 |
| other strengths | 1480 | 0.29202 | 0.29148 | 0.29203 | 0.29276 | 0.30413 | 0.29214 |

MoneyPuck's xG is known to use outcome-related fields on some shots (e.g. power-play goals); compare at 5v5 for the cleanest read.
Coverage: MoneyPuck 99.2% of shots; our inputs: shift data 100.0%, handedness 100.0%, shot speed 96.3%.

Goalie goals-against error (RMSE, 15 goalies with 150+ shots): sgp 2.11, sgp_no_change 2.17, standard 2.18, sgp_monthly 2.19, rinkside 2.03, moneypuck 2.30

## Chances tonight

| Target | Team-games | RMSE model | RMSE matchup avg | RMSE league avg |
|---|---|---|---|---|
| y_xgf | 170 | 0.766 | 0.786 | 0.837 |
| y_ff | 170 | 7.532 | 7.682 | 8.617 |
| y_hd | 170 | 4.483 | 4.548 | 4.642 |
| y_gf | 170 | 1.683 | 1.697 | 1.695 |

Early weeks are noisy: wait for the intervals to settle before reading much into them.
