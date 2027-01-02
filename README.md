# w-dwdata-twexch
A download, storage and resume tool for daily public reports of Taiwan's exchanges (TWSE institutional and margin trading; TAIFEX futures daily quotes and futures institutional trading).

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-dwdata-twexch.svg?style=flat)](https://npmjs.org/package/w-dwdata-twexch) 
[![license](https://img.shields.io/npm/l/w-dwdata-twexch.svg?style=flat)](https://npmjs.org/package/w-dwdata-twexch) 
[![npm download](https://img.shields.io/npm/dt/w-dwdata-twexch.svg)](https://npmjs.org/package/w-dwdata-twexch) 
[![npm download](https://img.shields.io/npm/dm/w-dwdata-twexch.svg)](https://npmjs.org/package/w-dwdata-twexch) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-dwdata-twexch.svg)](https://www.jsdelivr.com/package/npm/w-dwdata-twexch)

## 定位
臺灣證交所籌碼與期交所期貨日報之下載、落檔、續抓與讀取工具

## 何時用 / 不適用
- 適用:取得證交所上市之三大法人買賣超與融資融券(個股與全市場).
- 適用:取得期交所之期貨每日交易行情與三大法人期貨部位,並把行情彙整成主力月份之連續日線.
- 適用:長期補抓落檔(已存妥者不重抓),之後不連網讀取.
- 不適用:股價日線與還原價請用 `w-dwdata-twstock`.
- 不適用:證交所之資料只含上市,上櫃之單日資料請用 `w-dwdata-hub`;期交所之選擇權、大額交易人等其他報表不支援.
- 不適用:美國 CFTC 之持倉報告(COT)請用 `w-dwdata-cftc`.

## API 一覽
<!-- wpt:api:start files=WDwdataTwexch.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WDwdataTwexch |  | 建立臺灣各交易所公開日報之下載、存檔(續抓)、同步與讀取之函數。 |

<!-- wpt:api:end -->

## Installation

### Using npm(ES6 module):
```alias
npm i w-dwdata-twexch
```

Node.js 18 or later (built-in `fetch`). Runtime dependencies: `wsemi` and `w-dwdata-source` (the family's shared base: requests, throttling, retry, unit files, the unit loop, sync and option reading). This package supplies the exchange-specific hooks (`src/sources/twse/`, `src/sources/taifex/`) and the entry functions. Decoding TAIFEX responses uses `TextDecoder('big5')`, which needs a Node.js build with full ICU (the official builds have it).

#### Example:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-dwdata-twexch/blob/master/g-twse.mjs)]
```alias
import WDwdataTwexch from 'w-dwdata-twexch'

async function test() {

    let wd = WDwdataTwexch()

    //補抓並逐日存檔(已存之日不重抓), 三大法人買賣超與融資融券
    let res = await wd.saveData('twse', ['instStock', 'marginStock', 'marginMarket'], { dayStart: '2026-11-02', useShowLog: true })
    console.log(res.status, res.nSaved, res.failed, res.missing)

    //讀取(不連網)
    let r = await wd.readData('twse', 'instStock', '2330', { dayStart: '2026-11-02' })
    console.log(r.rows[0], r.missingDays)
    // => { time: '2026-11-02T00:00:00', code: '2330', name: '台積電', foreignBuy: null, ..., totalNet: ... } []

    //期交所: 臺股期貨之每日行情(每月一個請求)與三大法人; 主力月份之連續日線
    await wd.saveData('taifex', [{ dataset: 'futures', code: 'TX' }, { dataset: 'instFutures', code: 'TXF' }], { dayStart: '2026-07-01' })
    let f = await wd.readData('taifex', { dataset: 'futures', code: 'TX' }, null, { dayStart: '2026-07-01' })
    console.log(wd.aggregateFutures(f.rows)[0])
    // => { time: '2026-07-01T00:00:00', open: 47516, high: 47695, low: 46895, close: 47231, volume: 58925, openInterest: 109005, month: '202607' }

}
test()
```

## 用法

下例以本機假伺服器代替證交所,離線可執行(會寫入 `./data/twse/`);實際使用時不給 `endpoint`,即向來源請求(需連網).

```alias
import http from 'http'
import WDwdataTwexch from 'w-dwdata-twexch/src/WDwdataTwexch.mjs'

let wd = WDwdataTwexch()

//本機假伺服器: 交易日曆(2010年6月之兩個交易日)與三大法人買賣金額統計表(合成之金額)
let server = http.createServer((req, res) => {
    let u = new URL(req.url, 'http://127.0.0.1')
    let body = u.pathname.endsWith('FMTQIK') ?
        { stat: 'OK', date: u.searchParams.get('date'), fields: ['日期'], data: [['99/06/01'], ['99/06/02']] } :
        {
            stat: 'OK',
            date: u.searchParams.get('dayDate'),
            fields: ['單位名稱', '買進金額', '賣出金額', '買賣差額'],
            data: ['自營商', '投信', '外資及陸資', '合計'].map((n) => [n, '1,500', '1,000', '500']),
        }
    res.end(JSON.stringify(body))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
let opt = {
    endpoint: { twse: `http://127.0.0.1:${server.address().port}/rwd/zh/` },
    timeRequestGap: 0,
    fdData: './data',
    dayStart: '2010-06-01',
    dayEnd: '2010-06-02',
}

//補抓並逐日存檔; 再呼叫一次時, 已存之日不重抓
let r1 = await wd.saveData('twse', 'instMarket', opt)
console.log(r1.status, r1.nSaved, r1.nSkipped)
// => saved 2 0
let r2 = await wd.saveData('twse', 'instMarket', opt)
console.log(r2.status, r2.nSaved, r2.nSkipped)
// => upToDate 0 2

//讀取已存之資料(不連網; 全市場之資料集之 symbol 給 null)
let r = await wd.readData('twse', 'instMarket', null, { fdData: './data' })
console.log(r.rows.length, r.rows[0].time, r.rows[0].totalNet, r.missingDays)
// => 2 2010-06-01T00:00:00 500 []

server.close()

//期貨行情彙整為主力月份(成交量最大)之日線(純函數)
let row = { time: '2026-07-01T00:00:00', code: 'TX', session: 'regular', open: 100, high: 110, low: 90, close: 105 }
let bars = wd.aggregateFutures([
    { ...row, month: '202607', volume: 30, openInterest: 50 },
    { ...row, month: '202608', volume: 10, openInterest: 20, close: 108 },
])
console.log(bars[0].month, bars[0].close, bars[0].volume, bars[0].openInterest)
// => 202607 105 40 70
```

## API

`WDwdataTwexch()` returns an object with exactly these keys:

| Key | Signature | Returns |
|---|---|---|
| `downloadData` | `(dataset, timeStart, timeEnd, opt)` | `Promise` → rows (array, ascending by day) or `undefined` when any request fails |
| `saveData` | `(name, dataset or array of datasets, opt)` | `Promise` → result object of `w-dwdata-source` (see below) |
| `syncData` | `(name, dataset or array of datasets, opt)` | `{ run, stop }` (periodic `saveData`, default every 6 hours) |
| `readData` | `(name, dataset, symbol, opt)` | `Promise` → `{ rows, missingDays }` (reads stored files only, asynchronous file reads) |
| `aggregateFutures` | `(rows)` | continuous daily bars of the dominant month from rows of `futures` (pure function; see below) |

`dataset` is a dataset name string, or an object `{ dataset, code }`. The TWSE datasets take no code (giving `code` is rejected); the TAIFEX datasets require `{ dataset, code }` (`'futures'` without a code is rejected). `saveData`/`syncData` also take a non-empty array (TWSE and TAIFEX datasets may be mixed); datasets sharing one report (`marginStock`, `marginMarket`) are fetched once per day.

## Datasets (TWSE, listed securities only)

| `dataset` | Report (after `https://www.twse.com.tw/rwd/zh/`) | Rows per day | Unit | Earliest day |
|---|---|---|---|---|
| `instStock` | `fund/T86?date=YYYYMMDD&selectType=ALLBUT0999&response=json` (excludes warrants) | one per code | shares | 2012-05-02 |
| `instMarket` | `fund/BFI82U?type=day&dayDate=YYYYMMDD&response=json` | one | NTD | 2004-04-07 |
| `marginStock` | `marginTrading/MI_MARGN?date=YYYYMMDD&selectType=ALL&response=json` (融資融券彙總) | one per code | trading units | 2001-01-02 |
| `marginMarket` | same report (信用交易統計) | one | trading units; `marginAmount*` in thousand NTD | 2001-01-02 |

Trading days come from `afterTrading/FMTQIK` (one request per month, shared by the reports of one call on the same Taipei day; Saturday trading days included). Each row's `time` is `'YYYY-MM-DDT00:00:00'` (Taipei date), the same format as the daily bars of `w-dwdata-twstock`, so rows can be aligned by `time`.

Row keys (a key whose column does not exist in that period is `null`; a cell without data — blank, only `-` signs, or JSON `null` — is `null`, and so is a single cell that is not an integer; keys of different definitions are never merged). If every cell with content in a numeric column is not an integer, the source has changed its number format: the day is an unknown format (see Behaviour of saveData) instead of a day of `null` values. With `opt.debug: true`, a report with some cells that are not integers prints one warning per call and report (report name and cell counts only):

- `instStock`: `time, code, name`, then `foreignBuy/Sell/Net` (外資, 2012-05-02 ~ 2017-12-15), `foreignMainlandExDealerBuy/Sell/Net` (外陸資, excluding foreign dealers, since 2017-12-18), `foreignDealerBuy/Sell/Net` (外資自營商, since 2017-12-18), `trustBuy/Sell/Net`, `dealerBuy/Sell` (until 2014-11-28), `dealerNet`, `dealerSelfBuy/Sell/Net`, `dealerHedgeBuy/Sell/Net` (since 2014-12-01), `totalNet`.
- `instMarket`: `time`, and `Buy/Sell/Net` of `dealer`, `dealerSelf`, `dealerHedge`, `trust`, `foreign` (外資), `foreignMainland` (外資及陸資), `foreignMainlandExDealer` (外資及陸資(不含外資自營商)), `foreignDealer` (外資自營商), `total`.
- `marginStock`: `time, code, name, marginBuy, marginSell, marginRedeem, marginPrev, marginBalance, marginLimit, shortBuy, shortSell, shortRedeem, shortPrev, shortBalance, shortLimit, offset, note`.
- `marginMarket`: `time`, and `Buy/Sell/Redeem/Prev/Balance` of `margin`, `short`, `marginAmount`.

To compare foreign investors across 2017-12-18, combine the keys explicitly (e.g. `foreignMainlandExDealerNet + foreignDealerNet` against `foreignNet`); the package does not do it for you.

## Datasets (TAIFEX)

| `dataset` | Form (POST, after `https://www.taifex.com.tw/cht/3/`) | `code` | Unit of request and storage | Earliest |
|---|---|---|---|---|
| `futures` | `futDataDown` (期貨每日交易行情; `down_type=1`, `commodity_id`, `queryStartDate`, `queryEndDate`) | a contract code, `'TX'`, `'MTX'`, … (letters and digits, 1–6, starting with a letter; case-insensitive; `'ALL'` is not accepted) | code × calendar month | TX 1998-07-21, MTX 2001-04-09; other codes from 1998-07-21 |
| `instFutures` | `futContractsDateDown` (三大法人-區分各期貨契約; `commodityId`) | a product code, `'TXF'`, `'MXF'`, … (letters and digits, 1–8), or `'ALL'` (all products) | code × calendar month | the source keeps only the last 3 years (rolling window) |

The responses are Big5 (MS950) CSV attachments; errors and "no data" come as HTTP 200 pages with `alert("…")`. Rows (ascending by day; within a day the source's order):

- `futures`: `time, code, month, session, open, high, low, close, change, changePct, volume, settle, openInterest, lastBid, lastAsk, historyHigh, historyLow, halted, spreadVolume` — `month` is the contract month (`'202607'`), a weekly contract (`'202607W1'`) or a spread (`'202607/202608'`); `session` is `'regular'` (一般) or `'after'` (盤後, the night session; its `settle` and `openInterest` are `null`); `'-'` in the source is `null`; `changePct` is in percent (`'0.97%'` → `0.97`); `halted` keeps the source text (measured always empty). Rows with the same day, month and session but different values do exist in the source and are all kept.
- `instFutures`: `time, product, investor, tradeLong, tradeLongAmount, tradeShort, tradeShortAmount, tradeNet, tradeNetAmount, oiLong, oiLongAmount, oiShort, oiShortAmount, oiNet, oiNetAmount` — `product` (商品名稱) and `investor` (`'自營商'`, `'投信'`, `'外資及陸資'`) are the source's Chinese text; contracts in lots, amounts in thousand NTD. For a code other than `'ALL'`, a response with more than one product (or, for `'TXF'`/`'MXF'`, another product than `'臺股期貨'`/`'小型臺指期貨'`) is rejected as unknown format.

`aggregateFutures(rows)` turns `futures` rows of one code into `{ time, open, high, low, close, volume, openInterest, month }` per day: regular session and single contract months only (no weeklies, no spreads, no night session); OHLC of the **dominant month** (the month with the largest volume whose OHLC are all positive; a `null` volume counts as 0, equal volumes take the earlier month, so the result does not depend on row order); `volume` and `openInterest` summed over all single months (`null` as 0); days whose sums are not positive are skipped. "Dominant" is not "nearest to expiry".

## Storage

`saveData` writes one unit per report per trading day (unit files of `w-dwdata-source`):

```
<opt.fdData>/<name>/twse/<report>/<YYYY>/<YYYY-MM-DD>.body.gz    response bytes as received, gzip-compressed (identical after gunzip)
<opt.fdData>/<name>/twse/<report>/<YYYY>/<YYYY-MM-DD>.head.json  { v: 2, source, report, unit, state, fmt: 'json', endpoint, fetchedAt, size, sha256 }
<opt.fdData>/<name>/twse/FMTQIK/<YYYY>/<YYYY-MM>.json              trading calendar of finished months (response as received)
```

TAIFEX datasets write one unit per dataset, code and calendar month:

```
<opt.fdData>/<name>/taifex/futures/<code>/<YYYY>/<YYYY-MM>.body.gz        the month's response as received (Big5 CSV, or the alert page of a no-data marker)
<opt.fdData>/<name>/taifex/instFutures/<code>/<YYYY>/<YYYY-MM>.body.gz    same, for institutional trading ('ALL' is its own folder)
… .head.json                                                               { v: 2, source: 'taifex', report: '<dataset>/<code>', unit: 'YYYY-MM', state, fmt: 'raw', endpoint, fetchedAt, size, sha256 }
```

The body is written first and the header last (both atomic); a body without a header is a broken unit (`saveData` fetches it again; `readData` rejects a range covering it instead of silently skipping it). `state` is `'data'`, or a no-data marker `'unconfirmed'` / `'notListed'` (TAIFEX: `'unconfirmed'` only). Measured size of one day (2026-11-27): T86 196,421 → 55,511 bytes, MI_MARGN 129,346 → 38,639 bytes, BFI82U 1,769 → 1,132 bytes; one month of TX futures (2026-11, 544 rows) 48,781 bytes before gzip.

## Behaviour of saveData

- A stored unit is skipped only when its header matches (size, SHA-256 of the body, the endpoint in use) **and** its content parses with a known complete column set and the requested date; broken or partial files, and files saved from another endpoint, are fetched again. If the source then has no data for a broken unit, its files are left in place (no no-data marker is written) and the unit is listed in `failed` with kind `unrepaired`, whether or not its body still parses (never in `shrunk`); delete its `.head.json` and `.body.gz` if they can be discarded.
- TWSE: only days past the publication grace are requested (`opt.timeGrace`, default 24 hours after the day's 00:00 Taipei, i.e. from the next day); others are counted in `nPending`. `opt.timeGrace` does not apply to TAIFEX (see below).
- A failed day (including unknown format) goes into `failed` and the other days continue; the next call fetches it again. Rate limiting or blocking (HTTP 429/403 after retries, a `Retry-After` longer than `opt.timeRetryMax`, or a suspected block page — a non-JSON body or a redirect — after retries) and `opt.netFailTimes` consecutive connection failures stop further requests **to the same host only**; skipped units are listed as `notRequested`. Redirects are never followed.
- Empty responses: a trading day past the grace with `很抱歉…` is stored as an `'unconfirmed'` marker and listed in `missing` (not refetched automatically; `opt.recheckMissing: true` rechecks it); `查詢日期小於…` is stored as `'notListed'` (final); `查詢日期大於…` is not stored and listed in `unavailable`. A past month whose trading calendar returns no data is a failure (not "no trading days"); its `failed` entry has the month as `unit`, a kind prefixed with `calendar-` and the number of the calendar request in `request` (each report of the call gets its own entry with the same number). A calendar request that fails prints a log line naming the month as `req[YYYY-MM]`; a past month answered with no data or no trading day prints none.
- Requests held back because a stop set by an earlier call (rate limiting, blocking) is still cooling down print one line per host and call (`kind[notRequested]`, `attempts[0]`; `downloadData` the same); `failed` still lists every unit. Units skipped after a stop within the same call print none.
- Commit by keys (`replace`): the keys of a unit are its codes (T86), its row names (BFI82U) or both (MI_MARGN). A refetched response whose keys do not cover the stored keys (fewer codes, or the same count with a code swapped) keeps the stored file and is listed in `shrunk` (`status` becomes `'anomaly'`); a response identical to the stored body is not rewritten (`nUnchanged`). To accept a legitimate removal at the source, delete that unit's `.head.json` and `.body.gz` and save again.
- `opt.refetchDays` (days; the calendar of their months is fetched again too) and `opt.refetchRecent` (most recent N trading days) refetch stored units, e.g. to pick up later corrections by the source. For TAIFEX datasets the unit is a month: a day in `opt.refetchDays` refetches its month, and `opt.refetchRecent` counts months.

TAIFEX specifics:

- One request per code per month, covering the month from its first day (or the code's earliest day, or the start of the 3-year window) to its last day or today (Taipei), whichever is earlier; the response contains whatever of today is already published (no publication grace; `opt.timeGrace` is not used). A request whose start is after its end or in the future is never sent (the source answers such a request with HTTP 520 after about 40 seconds); an HTTP 520 that still comes back is not retried.
- A stored month whose file was fetched before the month ended (Taipei) is open: it is refetched on the next call, so the rows of its last days are picked up however long the gap between calls; once a file fetched after the month ended is stored it is skipped while valid (this relies on the source publishing a day's rows on that day; later corrections: `opt.refetchDays` / `opt.refetchRecent`). The current month is therefore refetched on every call. If an open month is refetched after it ended and the bytes are identical, only the header (the fetch time) is updated. The commit by keys applies: the keys are the rows' identity (day, month, session for `futures`; day, product, investor for `instFutures`), so a refetch that loses rows keeps the stored file and is listed in `shrunk`; an open month then stays open (requested again on every call until the source covers the stored rows or you delete the unit's two files), while a closed month refetched through `opt.refetchDays` / `opt.refetchRecent` is skipped again once the option is gone.
- Empty responses (a header-only CSV, or `查無資料`): in the current month nothing is written (`nPending`); in a finished month an `'unconfirmed'` marker is written and listed in `missing` (`opt.recheckMissing: true` rechecks it). A temporary empty answer for a finished month also becomes a marker, so watch `missing`; a marker written after the month ended is not rechecked on its own (up to 1.0.1 the previous month was refetched during the whole following month). Months of `instFutures` that lie wholly before the 3-year window are not requested; they are listed in `unavailable` when `opt.dayStart` reaches back to them (without it the range starts at the window); the window's first month is requested from the window's start (a `日期時間錯誤` there is also `unavailable`).
- Months before a known code's first day (TX 1998-07-21, MTX 2001-04-09) are not requested; for other codes `opt.dayStart` defaults to 1998-07-21, so a mistyped code produces one `'unconfirmed'` marker per finished month; for `instFutures` an unknown product code gets `查無資料` (the source does not tell it from a holiday), so each month of the window becomes a marker — check a new code with `downloadData` or a short `opt.dayStart` first.
- A response that was cut short is refetched up to `opt.retryTimes` times and is then an unknown format: rows that do not end with a line break, a row with too few columns, or (`instFutures`) a day and product without all three investors.
- A failed month (unknown format, including a response cut short; HTTP 520) goes into `failed` and the other months continue. A non-CSV page without an alert (including an empty body; a suspected block page) after retries and HTTP 429/403 stop further requests to the TAIFEX host for the rest of the call — TWSE requests of the same call continue; a month that keeps answering such a page therefore holds back the months after it on every call (skip it with `opt.dayStart`).

## Timing

- TWSE: data of a day is requested from the next day (Taipei; `opt.timeGrace`); one request per report per trading day plus one trading calendar per month (shared by the reports of one call; cached once the month is over). With the default gap of 3 s per host, a year of `instStock` (about 245 trading days) takes about 13 minutes.
- TAIFEX: one request per code per month; the current day's rows appear in the response once published (2026-12-02 at 16:28 already contained the day's regular and night sessions). A full TX history (1998-07 to 2026-12, 342 months) takes about 17 minutes, MTX (309 months) about 16 minutes, `instFutures` of one product (37 months of the window) about 2 minutes. A daily `syncData` round requests the current month per TAIFEX code (plus the previous month once after it ends).
- Requests to TWSE and TAIFEX are throttled separately (by host); a call mixing both still sends them one after another, report by report.

Result (from `w-dwdata-source`): `{ status, stopped, kind, httpStatus, attempts, halted, haltedKeys, haltedSources, datasets, fd, nSaved, nMarked, nSkipped, nUnchanged, nPending, first, last, added, changed, failed, missing, shrunk, notInResponse, unavailable }` — `status` is `'failed'` (some unit failed), `'anomaly'` (no failure, but `shrunk`), `'saved'` (something written) or `'upToDate'`. Each `failed` entry is `{ source, report, unit, kind, httpStatus, attempts, request }`; `request` is the sequence number, within the call, of the request whose result the failure is (units that share one request, such as a trading calendar, carry the same number; a request not sent because its host is halted also has a number, with `attempts: 0`); failures that are not a request's own result (such as `unrepaired` or `saveError`) have `null`. `first` and `last` are the earliest and latest unit whose data was written by this call (those counted in `nSaved`), `null` when there is none: a call that only wrote no-data markers (`nMarked`) has `status` `'saved'` and both `null`. `fd` and `haltedKeys` (hosts) are structural fields; do not print the whole object into logs.

## Options

Strict options (given but invalid → rejected, before any request or folder creation; `syncData` throws synchronously). Each key applies to the functions listed; other functions do not read it, so an invalid value there is ignored:

| Key | Functions | Valid values |
|---|---|---|
| `opt` itself | all four | a plain object (`undefined` and `null` count as not given) |
| `opt.proxy` | `downloadData`, `saveData`, `syncData` | must be absent (not supported; for proxies use Node's `NODE_USE_ENV_PROXY=1` with `HTTPS_PROXY`) |
| `opt.endpoint` | `downloadData`, `saveData`, `syncData` | `{ twse: '<http(s) URL>', taifex: '<http(s) URL>' }`; either key may be omitted |
| `opt.fdData` (write target) | `saveData`, `syncData` | a path that is not blank and has no blank segment, no NUL character and no lone surrogate (half of a UTF-16 pair); on Windows also no segment that is a reserved name (`con`, `nul`, `com1`, …), ends with a dot or space, or contains a control character or `<>:"\|?*` (a leading drive such as `D:` is not a segment) |
| `opt.dayStart`, `opt.dayEnd` | `saveData`, `syncData`, `readData` | `'YYYY-MM-DD'`, `dayEnd` not earlier than `dayStart` |
| `opt.refetchDays`, `opt.refetchRecent`, `opt.recheckMissing` | `saveData`, `syncData` | an array of at most 10000 `'YYYY-MM-DD'`; a non-negative integer; a boolean |

A relative `opt.fdData` (the default `'./data'` included) is resolved against the working directory when the function is called; changing the working directory afterwards does not move the files, also not in later rounds of `syncData`. A `..` in `opt.fdData` is removed together with the folder name before it when the file paths are built (by the base package outside Windows), without following a symbolic link: do not put `..` after a folder that is a symbolic link. If the working directory itself contains a blank folder name, a relative `opt.fdData` is refused before any request with `invalid opt.fdData: must not contain a blank path segment` (`readData` too); `syncData` reports this case in each round (`syncDone` with status `'error'`) instead of throwing.

Run options (invalid → default; with `opt.debug: true` a warning goes to `opt.funLog` or `console.warn`): `timeRequestGap` (3000 ms between two requests to the same host, start to start), `retryTimes` (3), `timeRetry` (1000), `timeRetryMax` (60000), `timeRequest` (30000), `timeGrace` (86400000), `netFailTimes` (3), `userAgent` (`'Mozilla/5.0'`), `useShowLog`, `onTrace` (a function), `timeSyncInterval` (21600000, `syncData` only). `readData`'s `opt.fdData` is a read-only source folder: invalid (blank, a blank segment, a NUL character) → default `'./data'` with the same warning; lone surrogates and the Windows names above are not checked there (such a folder does not exist, so the result is empty).

Error messages follow `invalid <name>: must be <kind>` and never include the given value; array elements carry their index (`invalid symbol[1]: …`, `invalid opt.refetchDays[2]: …`). Progress logs carry only the source, report and unit key (never the data name, paths or URLs).

`readData`'s `symbol`: a listed code (`'2330'`, `'2330.TW'`, `'00878'`; case-insensitive) or a non-empty array of codes (then `rows` is an object keyed by code without suffix; key order follows JavaScript property order, so integer-like codes come first in ascending order). Market-wide datasets and the TAIFEX datasets (whose code is given in `{ dataset, code }`) take `null` or `undefined`. `missingDays` lists stored days with an `'unconfirmed'` marker, and stored days on which this dataset has no rows (for TAIFEX datasets: months `'YYYY-MM'` with a marker); days never saved are not listed. Only units within `opt.dayStart`/`opt.dayEnd` are read and checked: a broken file outside the range is not reported.

## Breaking changes

- Later than 1.0.23 (on `w-dwdata-source` 1.0.28):
  - TAIFEX responses cut short: before, an `instFutures` response that ended inside its last number, or that lacked its last rows, was accepted, so the last value was wrong or a day had fewer than three investors; a `futures` response without its final line break was accepted or failed without a retry. Now all of them are retried and, if still incomplete, listed in `failed` with kind `unknownFormat` (`downloadData` returns `undefined`). A month stored like this by an earlier version: `readData` rejects a range covering it, and `saveData` fetches it again. What to do: run `saveData` once over the stored range; for `instFutures` months that have left the source's 3-year window, which cannot be fetched again, read the range without them or delete the unit's two files.
  - TWSE reports in which every cell with content of a numeric column is not an integer (the source changed its number format): before, stored with `null` in the whole column and no notice; now the day is listed in `failed` with kind `unknownFormat`, `downloadData` returns `undefined`, and a day stored like this is rejected by `readData` and fetched again by `saveData`. What to do: look at `failed`, and report the new format.
  - With `opt.debug: true`, a TWSE report with some cells that are not integers prints one warning per call and report; before, nothing. What to do: nothing.
  - `futures` rows whose trading session has the name of a built-in object property (such as `constructor`): before, accepted with a function or an object as `session`; now an unknown format like any other unknown session. What to do: nothing.
  - TAIFEX numbers written as `-0`: before, `-0`; now `0`. What to do: nothing, unless the code tells them apart with `Object.is`.
  - `opt.fdData` of `saveData`/`syncData`: before, a last folder name containing a control character or `<>:"|?*` on Windows was refused with a message naming `settings.root` (`syncData` reported it in each round instead of throwing), and a lone surrogate failed as `saveError` only after downloading; now both are refused before any request with a message naming `opt.fdData`, and `syncData` throws. What to do: use another folder name; update comparisons with the old message, and catch the error where `saveError` was expected.
  - A relative `opt.fdData` under a working directory that contains a blank folder name: before, the message named `settings.root` (`readData`: `ctx.root`); now `opt.fdData`. What to do: update comparisons with the old message.
  - Error messages for a `dataset` of `saveData`/`syncData` that is neither a string, a plain object nor an array, and for a `symbol` of `readData` that is neither a string nor an array: now end with `, or a non-empty array of them`. An array whose elements cannot be read: before, `must be a readable array`; now the same message as above. The same values are accepted and rejected as before. What to do: update comparisons with the old messages.
- Later than 1.0.22 (on `w-dwdata-source` 1.0.26):
  - A stored file that is not valid (header missing, size or SHA-256 mismatch, another endpoint) but whose body still parses, when the source has no data for it: before, listed in `shrunk` with `status` `'anomaly'`; now listed in `failed` with kind `unrepaired` and `status` `'failed'`, as for a body that does not parse. The files are left in place as before. What to do: code that looks for this case in `shrunk` should look at the `kind` in `failed`; delete the unit's two files if they can be discarded.
  - `syncData`, `run()` after `stop()` while the stopped round is still finishing: before, `syncSkip` was emitted and the new round waited for a whole `opt.timeSyncInterval`; now the new round starts as soon as the old one ends (never in parallel), without `syncSkip`. What to do: code that detects this case by `syncSkip` should look at the following `syncRun`.
  - `syncData`, `run()` inside the `syncDone` callback: before, skipped until the next interval; now starts a new round at once. What to do: a callback that calls `run()` unconditionally loops without pause; add a condition.
  - `syncData`, `stop()` inside the `gate` or `attempt` callback: before, that request was still sent; now it is not. What to do: nothing.
  - `opt.fdData` of `saveData`/`syncData`: before, a blank path, a path with a blank segment and, on Windows, a reserved name, a segment ending with a dot or space, or one containing `<>:"|?*` were used as given; on Windows each of them failed as `saveError` only after downloading. Now they are rejected before any request (see Options). `readData` uses the default `'./data'` for a blank path or a blank segment, and its warning text changed. What to do: use another folder name (outside Windows, rename an existing folder named by spaces only); code that expects `saveError` here should catch the error.
  - `name` made only of full-width spaces: before, accepted; now rejected. The message for any blank name is `invalid name: must be a non-blank string`. What to do: give a name with text; update comparisons with the old message.
  - `opt.onTrace` that is not a function: before, ignored silently even with `opt.debug: true`; now warned about like the other run options. What to do: give a function or leave it out.
  - `aggregateFutures` given an array with holes: before, the runtime's `TypeError` or `invalid rows: must be of one code`; now `invalid rows: must be an array of rows of the futures dataset`. What to do: code that compares the message or the error type should use the new one.
  - `aggregateFutures` on a day whose whole volume is in months without prices, when the months with prices have a `null` and a `0` volume: before, the chosen month depended on the row order; now `null` counts as 0 here too, so the earlier month is taken. What to do: nothing.
- 1.0.2 (on `w-dwdata-source` 1.0.2): `failed` entries have a new field `request`; TAIFEX months are refetched according to when they were fetched (before the month ended) instead of "current and previous month", so a no-data marker of the previous month is no longer rechecked on its own; the reports of one call share the TWSE trading calendar (one request per month and Taipei day, also when it fails), whose log lines name the month as `req[YYYY-MM]`; `readData` rejects a unit that has a body but no header instead of skipping it; a broken stored unit for which the source has no data is kept and listed as `unrepaired` instead of being overwritten by a no-data marker; `opt.timeGrace` accepts any non-negative safe integer (values above 2147483647 were replaced by the default before); `onTrace` has a new `unit` state `'refreshed'`, and the `halt` event of the unit loop also carries `req` and `request`.
- 1.0.x (before the first publish): built on `w-dwdata-source`. `opt.timeInterval` is now `opt.timeRequestGap`; `opt.proxy` is rejected; the header is v2 (`fmt`, `endpoint`, `sha256`; files written by the earlier skeleton are fetched again); `shrunk` entries are `{ nOld, nNew, nLost }` (key counts); `status` may be `'anomaly'`; the result gains `stopped`, `haltedKeys` (host halts; `haltedSources` now lists source-wide halts only), `nUnchanged`, `added`, `changed` and `notInResponse`; calendar failures are recorded under the report being listed with a `calendar-` kind; the calendar cache is `FMTQIK/<YYYY>/<YYYY-MM>.json` (the response as received; caches of the earlier skeleton are not read and the month is fetched again); a stored file that cannot be read is listed as `readError` and left in place; `readData`'s message for a broken file is now `invalid data file: must be a complete file written by the save function (save again to fetch it), report[...] unit[...]`. TAIFEX datasets added (`futures`, `instFutures`, `opt.endpoint.taifex`, `aggregateFutures`); the dataset error message lists them.

## Known limitations

- The reports are web data endpoints without a service guarantee; the request rate limit and the response when blocked were not measured. For a first full history, save in segments with `opt.dayStart`/`opt.dayEnd` and observe.
- Column and row sets are known only from measured days (T86: 2012-05-02, 2017-12-15, 2017-12-18, 2026-11-27; BFI82U: 2004-04-07, 2010-06-01, 2017-12-15, 2017-12-18, 2026-11-27); a day with another set fails as unknown format (listed in `failed`) instead of being guessed.
- Changing `opt.endpoint` (e.g. to a mirror) makes every stored unit be fetched again (the header records the endpoint).
- The cached calendar of a finished month is not revalidated unless a day of that month is given in `opt.refetchDays`.
- Writers are serialized per report folder within one process only; run one writer per folder across processes.
- `stop()` of `syncData` stops issuing requests before the next unit (and during retry waits); a request in flight completes. No `onTrace` event is emitted after `stop()`; calling `run()` again starts a new round and does not resume the stopped one; if the stopped round has not ended yet, the new one starts as soon as it ends (never in parallel).
- TAIFEX: the download forms are not an official API and cannot be read by scripts; other `down_type` values, other reports (options, large traders) and `commodity_id=all` for `futures` are not supported. `instFutures` keeps only 3 years at the source: months that leave the window before they are saved cannot be fetched again (they are listed in `unavailable`), so keep a regular `syncData`; a stored month outside the window that gets corrupted cannot be fetched again either, and `readData` rejects a range covering it (delete that unit's two files or narrow the range); `saveData` leaves such files in place and lists the month as `unrepaired` when the body no longer parses, or in `unavailable` when it still does (e.g. only the header is lost). A month stored before it ended and not saved again until the window has started to cut into it cannot be completed: the shorter response lacks the dropped days, so it is listed in `shrunk` until the month leaves the window.
- TAIFEX: a `futures` response that lacks its last rows and still ends with a line break cannot be told from a complete one (the number of rows per day varies); the commit by keys keeps an already stored month from losing rows this way. The same holds for an `instFutures` response that ends exactly after the third investor of a day or product: the days or products after it are missing without notice. `instFutures` expects the three investors for every day and product, as measured; if the source ever published fewer, that month would fail as an unknown format.
- TWSE: whether a column has changed its number format is judged by the cells with content of that day; a column that is blank for the whole day is accepted as no data.
- TAIFEX: Big5 decoding uses the WHATWG `big5` decoder of Node.js (MS950 characters outside it would decode as U+FFFD; the measured columns and values are all inside it).

## Testing

`npm test` runs unit and api tests against local fake servers (`listen(0)`; the fake TAIFEX server answers Big5 CSV, alert pages and HTTP 520 without waiting); every non-local connection is blocked (`w-dwdata-source/test/tools/netGuard.mjs`), and time is injected with the fake clock of `w-dwdata-source/test/tools/fakeTimers.mjs`. The hooks are also checked with `w-dwdata-source`'s `checkAdapterContract`; TAIFEX parsers are checked with responses measured on 2026-12-02 (`test/fixtures/taifex-*.csv`, stored as UTF-8 and re-encoded to Big5 by `test/tools/big5.mjs`). The live check against TWSE (10 requests) and TAIFEX (9 requests) is manual and not part of `npm test`:

```alias
node test/tools/liveNetwork.mjs --out <folder> [--part twse|taifex]
```

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-dwdata-twexch/global.html).
