# e-Stat source coverage

This inventory records the latest period present in the repository's bundled
e-Stat data across the active refresh source families, based on the successful
refresh on 2026-11-08. It describes data coverage, not the date a release was
published. The source metadata and data files listed below are the evidence
for each period. The actual-value snapshot is currently the migrated June
baseline. The catalog-driven refresh path discovers the latest confirmed
source period (2026-08 as of 2026-11-08); publishing that candidate will advance
the bundled snapshot and these item rows.

| Source                                                                                                    | Frequency / series                                                                                  | Latest period in this snapshot                          | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Consumer Price Index (CPI), file `statInfId=000040482945`                                                 | Monthly, 2025-base connected national series                                                        | 2026-09                                                 | `data/source/cpi_data2025_long.csv`; `data/source/cpi_data2025_long.metadata.json` (`period.end`)                                                                                                                                                                                                                                                                                                                                                              |
| Consumption Trend Index (CTI), official monthly, `statInfId=000040499070`, `000040499082`, `000040499028` | Monthly, basic and distribution-adjusted long series                                                | 2026-08                                                 | `data/source/official-cti-2025-long-term/000040499070.normalized.csv`; `data/source/official-cti-2025-long-term/000040499070.metadata.json`; `data/source/official-cti-2025-long-term/000040499082.normalized.csv`; `data/source/official-cti-2025-long-term/000040499082.metadata.json`; `data/source/official-cti-2025-long-term/000040499028.normalized.csv`; `data/source/official-cti-2025-long-term/000040499028.metadata.json` (`latestPublishedMonth`) |
| CTI, basic monthly, `statInfId=000040499069`                                                              | Monthly, 22 basic series                                                                            | 2026-08                                                 | `data/source/cti_data2025.csv`; `data/source/cti_data2025.metadata.json` (`period.end`)                                                                                                                                                                                                                                                                                                                                                                        |
| CTI, distribution-adjusted monthly, `statInfId=000040499087`                                              | Monthly, 22 adjusted series                                                                         | 2026-08                                                 | `data/source/cti_data2025_distribution_adjusted.csv`; `data/source/cti_data2025_distribution_adjusted.metadata.json` (`period.end`)                                                                                                                                                                                                                                                                                                                            |
| CTI, adjusted quarterly, `statInfId=000040499087`                                                         | Quarterly, distribution-adjusted nominal series                                                     | 2026 Q2                                                 | `data/source/cti_data2025_distribution_adjusted_quarterly.csv`; `data/source/cti_data2025_distribution_adjusted_quarterly.metadata.json` (`adoptedRange.end`)                                                                                                                                                                                                                                                                                                  |
| Wages and employment, long series, `statInfId=000032189777`                                               | Monthly, six wage, hours, employment, and part-time series                                          | 2026-08                                                 | `data/source/total_earning.csv`; `data/source/contractual_earnings.csv`; `data/source/scheduled_earnings.csv`; `data/source/total_worked_hours.csv`; `data/source/employment_indices.csv`; `data/source/part_time_worker_ratio.csv`; `data/source/employment_indices.metadata.json`; `data/source/part_time_worker_ratio.metadata.json` (`period.end`)                                                                                                         |
| Monthly Labour Survey actual-value source snapshot, catalog-discovered `実数原表`                         | Bundled confirmed cross-section, distinct from the long series; item-level coverage is listed below | 2026-06 (bundled); 2026-08 (latest confirmed available) | `data/source/monthly_labor_statistics_actual_snapshot.csv`; `.metadata.json` (`period`); `.xls`. The August candidate is discoverable from the official e-Stat catalog and is not included in the bundled snapshot until publish.                                                                                                                                                                                                                              |
| Population statistics, `statInfId=000031831366`                                                           | Monthly, nationwide population by age group                                                         | 2026-09                                                 | `data/source/population_statistics.csv`; `data/source/population_statistics.metadata.json` (`period.end`)                                                                                                                                                                                                                                                                                                                                                      |

The CTI monthly and quarterly outputs are listed separately even when they
share a source table, because their frequencies and coverage boundaries differ.
The Monthly Labour Survey actual-value snapshot is separate from the monthly
long series because it has a different definition. For future refreshes, take
each latest period from the corresponding metadata and confirm it against the
published CSV before updating this table.

## e-Stat の週次点検と更新

週1回を目安に公式の公表予定と更新情報を確認し、同じ周期で `--check` を実行する。
対象の公表後と訂正告知後は随時確認する。予定日は公表見込みで、データの収録期間とは
異なる。予定日に取得できない場合は、翌営業日を目安に再確認する。

- 全系列は公表予定と統計データの更新情報を確認する。[e-Stat 公表予定](https://www.e-stat.go.jp/release-calendar)、[更新情報](https://www.e-stat.go.jp/help/data-definition-information/update-information)
- CPI は全国結果の公表時期と正誤情報を確認する。全国結果は原則として毎月19日を含む週の金曜に公表され、東京区部速報と全国結果で対象月が異なる。[CPI 公表時期](https://www.stat.go.jp/data/cpi/4-1.htm)、[CPI 概要と正誤情報](https://www.stat.go.jp/data/cpi/gaiyou.html)
- CTI は月次結果と訂正告知を確認する。CTI マクロの遡及改定は月次、ミクロ季節調整値は毎年1月分の公表時に行われる。[総務省統計局 CTI](https://www.stat.go.jp/data/cti/index.html)、[CTI の概要](https://www.stat.go.jp/data/cti/index2.htm)、[CTI 正誤情報](https://www.stat.go.jp/data/seigo/cti/index.html)
- 賃金長期系列と実数原表 snapshot は毎月勤労統計調査の対象であり、速報・確報と後日の訂正を確認する。[厚生労働省 毎月勤労統計調査](https://www.mhlw.go.jp/toukei/list/30-1.html)
- 人口系列は労働力調査の「15歳以上人口（年齢階級（10歳階級）別）」月次表を取り込む。公表後の表差し替えや正誤情報を確認する。[労働力調査 主な結果](https://www.stat.go.jp/data/roudou/2.html)、[労働力調査 正誤情報](https://www.stat.go.jp/data/seigo/roudou/)

点検では候補を取得して品質検証まで行う。

```sh
pnpm data:refresh --check
```

実行には `ESTAT_APP_ID` が必要で、環境変数または `.env.local` から読み込む。
CLI が出力する report path の JSON は、最初にトップレベルの `status` を確認する。
`status: "validated"` なら、各 `sources[]` の `result`、`coverage`、`validation`、
`revisionAudit`、`sourceCandidate`、トップレベルの `quality` と `outputDiffs` を見る。
`outputDiffs[].status` は `unchanged`、
`changed`、`added`、`removed`、`missing` または `not-evaluated` となる。
`not-evaluated` は候補の評価を開始する前に失敗し、canonical と候補の比較が
行われていない状態を示す。

- `status: "validated"` で全 `outputDiffs[].status` が `unchanged` なら、
  検証済みで公開対象に差分はない。
- `status: "validated"` で差分があれば、coverage の期間・系列、品質検証、
  改訂監査、候補表の同一性と差分を確認してから公開を判断する。
- `status: "runtime-quality-suite-failed"` なら、`sources[].sourceCandidate.runtimeQualityDiagnostics`
  の失敗テスト・ケースを確認し、関連する `revisionAudit` と公式の訂正情報を照合する。
  この診断は失敗時に限り含まれる場合がある。
- `actuals-same-period-revision-approval-required` は実数原表の同期間改訂を示す。
  `monthly-labor-actuals` の `coverage.start` と
  `revisionAudit.actualsSnapshot.approval.sourceSha256` を確認し、確報 workbook と
  既存 snapshot の値を照合する。改訂を確認して承認する場合は、report の期間と
  SHA-256 をそのまま使う。
- それ以外の `status` は取得または検証失敗として扱う。report のトップレベル
  `errorCode` と CLI の標準エラーに表示された失敗コード・report path を確認する。
  取得・検証に失敗した場合は公開判断を保留する。

e-Stat API の `getStatsList` には `updatedDate` 検索条件がある。現行 CLI は CPI
候補検索でこの条件を指定せず、候補一覧を検索して期間、系列、履歴改訂を検査する。
CTI・賃金・労働力調査・実数原表は公式ファイルやカタログを取得し、取得データを
品質検証する。[e-Stat API FAQ](https://www.e-stat.go.jp/api/api-dev/faq)

公開する場合は通常の refresh を再実行する。候補を取り直して検証するため、
直前の `--check` と候補が異なる場合は report の差分を改めて確認する。

```sh
pnpm data:refresh
```

公開 run の report で `status` が `published` または `unchanged` であること、
各 source の coverage・改訂監査・品質結果を確認する。`outputsPublished` は公開した
managed output の path 一覧を示し、`unchanged` では空配列になる。
実数原表の同期間改訂を承認する場合は、確認した期間と workbook SHA-256 を指定する。

```sh
pnpm data:refresh "--approve-actuals-revision=YYYY-MM@<64桁の小文字SHA-256>"
```

この承認は通常の公開 run に限り有効で、`--check` とは併用しない。新しい期間の
追加には同期間改訂の承認は不要。公開後、CSV と metadata の対象期間・値を照合して
coverage 表を更新し、内容を確認してから手動で commit する。

## Adding a required refresh source

When a new required source is added, first commit its stable bundled output
paths and the registry change. The refresh guard requires every managed output
to be tracked, clean, and identical to `HEAD` before semantic-state rebaseline.
Then pin the current state file hash and run check-only migration:

```sh
state_hash="$(sha256sum .data-refresh/semantic-state.json | cut -d ' ' -f1)"
pnpm data:refresh --check --rebaseline-semantic-state="$state_hash"
```

Review the resulting report. If it passes, publish using the same state hash:

```sh
pnpm data:refresh --rebaseline-semantic-state="$state_hash"
```

This explicitly adds new required source identities while preserving all
previously recorded sources and their output manifests. Removed, unknown, or
malformed prior source entries remain blocked.

## Monthly Labour Survey actual-value snapshot: coverage by item

Track the latest period independently for each actual series. In this snapshot,
all five items have a non-missing final observation for 2026-06, marked as a
confirmed result (`確報`). After each successful refresh, update each row from
the matching `series` in the CSV and confirm its period, unit, and revision
against the metadata mapping.

| Actual item                     | Series key             | Latest period                                           | Unit | Revision | Evidence                                                                                 |
| ------------------------------- | ---------------------- | ------------------------------------------------------- | ---- | -------- | ---------------------------------------------------------------------------------------- |
| 現金給与額/総額                 | `total_earning`        | 2026-06 (bundled); 2026-08 (latest confirmed available) | 円   | 確報     | `data/source/monthly_labor_statistics_actual_snapshot.csv`; `.metadata.json` (`mapping`) |
| 現金給与額/きまって支給する給与 | `contractual_earnings` | 2026-06 (bundled); 2026-08 (latest confirmed available) | 円   | 確報     | `data/source/monthly_labor_statistics_actual_snapshot.csv`; `.metadata.json` (`mapping`) |
| 現金給与額/所定内給与           | `scheduled_earnings`   | 2026-06 (bundled); 2026-08 (latest confirmed available) | 円   | 確報     | `data/source/monthly_labor_statistics_actual_snapshot.csv`; `.metadata.json` (`mapping`) |
| 実労働時間数/総数               | `total_worked_hours`   | 2026-06 (bundled); 2026-08 (latest confirmed available) | 時間 | 確報     | `data/source/monthly_labor_statistics_actual_snapshot.csv`; `.metadata.json` (`mapping`) |
| 常用労働者数/本調査期間末       | `employment_indices`   | 2026-06 (bundled); 2026-08 (latest confirmed available) | 人   | 確報     | `data/source/monthly_labor_statistics_actual_snapshot.csv`; `.metadata.json` (`mapping`) |
