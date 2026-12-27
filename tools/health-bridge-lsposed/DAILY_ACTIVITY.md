# Optional daily activity bridge

The existing v1 JSON envelope optionally adds `dailyActivity` (only when records exist and the existing include-workouts/activity toggle is enabled). Older readers may ignore it. Fields: calendar `date` (ISO), stable `sourceId`, and only available metrics. `distanceMeters` here specifically means walking distance. Missing values are omitted, explicitly measured zero totals are retained. Daily activity is not the sum of workouts.

Verified Zepp mapping from the existing DATE_DATA export and parser tests:
* DATE calendar date (strict YYYY-MM-DD or YYYYMMDD)
* SUMMARY.stp.ttl -> steps
* SUMMARY.stp.wk -> walking distance metres
* SUMMARY.stp.dis is total distance and stp.cal is step calorie estimate, **not** exported as walking distance or full-day active calories.
* Daily walking-average heart rate, floors, exercise minutes and full-day active calories have no verified source mapping; omitted. Existing individual workout avg/max HR remain unchanged.

Verified HeyTap Health v6.10.15 mapping (from official Room DAO & ViewModel bytecode):
* `DBSportDataStat` (`WHERE sport_mode BETWEEN -3 AND -2 GROUP BY COALESCE(ssoid, ''), date`):
  * `date` (`YYYYMMDD` integer) -> strict calendar `date` (`YYYY-MM-DD`)
  * `MAX(total_steps)` -> `steps` (count; explicit `0` retained)
  * `MAX(total_distance)` -> `distanceMeters` (meters; explicit `0` retained; UI divides by `1000f` for km)
  * `MAX(total_altitude_offset)` -> `floors` (`0.1m` decimeters `/ 30` = `3m`/floor; explicit `0` retained; verified in `stephistory2/datamanager/s.d`)
  * `MAX(total_workout_minutes)` -> `exerciseMinutes` (minutes; explicit `0` retained; verified in `ci0/d.apply`)
  * `MAX(total_calories)` -> `activeCaloriesKcal` (small calories `/ 1000.0`, rounded to 0.1 kcal; explicit `0` retained; verified in `s.d`, `t.apply`, `ci0/d.apply`)
* `DBHeartRateDataStatTable`:
  * `walk_avg_hr` (fallback: `metadata.walkAvgHR`, verified in `s.b(HeartRateDataStat)`) -> `walkingAvgHeartRate` (bpm, valid range `30..250`; `0` or missing is omitted as `null`).
* `sourceId`: `heytap:d:YYYY-MM-DD`. Repeated identical rows collapse; conflicting multi-account same-day snapshots are omitted.

Repeated identical daily rows collapse. Conflicting same-day snapshots are omitted instead of guessing which device/account is authoritative. Cloud watermark covers eligible latest 64 rows per DB and table row count for both Zepp and HeyTap, so same-day totals can sync without a new workout. Explicit export covers all readable dates; older in-place edits outside watermark window may need manual upload. Local notification includes latest 7 daily records within existing compact URL size limit. Full export includes all eligible rows.

HeyTap full ZIP export omits the raw 289k-row `DBHeartRate` dump in favor of daily summary tables (`sport_daily_stat.csv`, `heart_rate_daily_stat.csv`, `sleep_day_stat.csv`, `sleep_index.csv`, `spo2_daily_stat.csv`, `wrist_temp_stat.csv`, `physical_mental_stat.csv`, `stress_daily_stat.csv`, `strength_actions.csv`, `track_metadata.csv`, `ecg.csv`) with buffered CSV output and a 120s `:SportDaemonService` timeout.
