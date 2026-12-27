# Optional daily activity bridge

The existing v1 JSON envelope optionally adds `dailyActivity` (only when records exist and the existing include-workouts/activity toggle is enabled). Older readers may ignore it. Fields: calendar `date` (ISO), stable `sourceId`, and only available metrics. `distanceMeters` here specifically means walking distance. Missing values are omitted, explicitly measured zero totals are retained. Daily activity is not the sum of workouts.

Verified Zepp mapping from the existing DATE_DATA export and parser tests:
* DATE calendar date (strict YYYY-MM-DD or YYYYMMDD)
* SUMMARY.stp.ttl -> steps
* SUMMARY.stp.wk -> walking distance metres
* SUMMARY.stp.dis is total distance and stp.cal is step calorie estimate, **not** exported as walking distance or full-day active calories.
* Daily walking-average heart rate, floors, exercise minutes and full-day active calories have no verified source mapping; omitted. Existing individual workout avg/max HR remain unchanged.

Repeated identical daily rows collapse. Conflicting same-day snapshots are omitted instead of guessing which device/account is authoritative. Cloud watermark covers eligible latest 64 rows per DB and table row count, so same-day totals can sync without a new workout. Explicit export covers all readable dates; older in-place edits outside watermark window may need manual upload. Local notification includes latest 7 daily records within existing compact URL size limit. Full export includes all eligible rows.

HeyTap: DBSportDataStat appears in the existing generic ZIP export as sport_daily_stat.csv, but the repository contains no validated column names, units, daily aggregate/account semantics or mapping. Do not assume raw heart rates or workout steps are daily metrics. To support HeyTap reliably, open an existing full data export **locally** and share only the first CSV header row of sport_daily_stat.csv (no other rows or raw values); if metadata JSON columns exist, inspect/share the field names only and describe units/aggregate semantics if known. No account ID, personal dates or values are required for the initial schema review. No daily rows are currently produced for HeyTap. The bridge still exports its existing weight and workout HR values.
