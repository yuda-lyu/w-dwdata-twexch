# 狀態

本檔記載已開發功能之最新狀態(現況);規則見 `sgud/rule/rulebook.md`(藍圖),兩者比對即知尚未做到者.接續工作先讀本檔.

## 版本與依賴

- `package.json` 為 1.0.0(首版;發布時 addVersion 升 1.0.1).尚未發布.
- 執行期相依:wsemi ^1.9.94(實裝 1.9.94)、w-dwdata-source ^1.0.1(實裝 1.0.1;家族共用底層).**Level 5**(資料夾改名由主控於發布前執行).
- dist 只 `require` `fs`、`path`、`zlib`、`crypto`.

## 功能現況(2026-12-03,第 2 輪之 b:加入期交所)

| 功能 | 狀態 | 規則 | 測試 |
|---|---|---|---|
| 請求、單位迴圈、單位檔、依鍵提交、同步、選項之讀取 | 由 w-dwdata-source 提供(第一輪之 `src/core/` 已刪除) | TX-DEP-1、TX-API-2 | 底層自帶;本套件之 `api-twse`、`api-taifex` 驗接線 |
| 證交所 `instStock`、`instMarket`、`marginStock`、`marginMarket` 之鉤子與交易日曆(FMTQIK,來源自理之快取;失敗路徑 A19) | 已做 | TX-SRC-TWSE-1~6 | `unit-twseReports`、`unit-twseAdapters`(H1~H6)、`api-twse`(A1~A19) |
| 期交所 `futures`(期貨每日交易行情,代號 × 月)、`instFutures`(三大法人-區分各期貨契約,代號或 ALL × 月,可查窗 3 年)之鉤子;tx820 G1~G3、G13 於期交所資料集之證明 | 已做(Gitea #269 併入;原型之解析移入並收嚴) | TX-SRC-TAIFEX-1~5 | `unit-taifexParse`(T1~T10)、`unit-taifexAdapters`(K1~K6)、`api-taifex`(F1~F13) |
| 主力月份連續日線 `aggregateFutures`(純函數) | 已做 | TX-SRC-TAIFEX-6 | `unit-taifexAggregate`(G1~G6)、F11 |
| 介面(四函數加 `aggregateFutures`)、資料集之指定(期交所須帶代號)、`readData` 回 `{ rows, missingDays }`、選項之接線(含 `opt.proxy` 拒收、`opt.endpoint.taifex`) | 已做 | TX-API-1~3 | `api-entrances`、`api-twse`、`api-taifex` |
| 連網核對(手動) | 2026-12-03 已跑:證交所 10、期交所 10 個請求,28 項全過 | — | `test/tools/liveNetwork.mjs`(`--part twse|taifex`) |
| 上櫃(櫃買中心)、期交所之他種報表(選擇權、大額交易人) | 未做(另案;tx820 §4 第 9 點) | — | — |

## 骨架類測試之去向(第一輪 → w-dwdata-source 自帶之測試)

| 第一輪之案 | 底層之測試(檔〈案名之關鍵字〉) |
|---|---|
| K1 Retry-After | `unit-retryAfter`(8 案) |
| K2 HTTP 分類 | `api-request`〈5xx重試〉〈403用盡〉〈轉址〉〈本體未收完〉 |
| K3 主機節制、與家族他鍵分開 | `unit-gate`〈同鍵之間隔〉〈不同鍵互不等待〉〈不同時基之狀態不混用〉 |
| K4 網址 | `unit-opts`〈toEndpoint〉 |
| K5 單位檔 | `unit-unitStore`(8 案) |
| K6 同步 | `unit-sync`(6 案) |
| K7 日期輔助 | `unit-adapter`〈fixedOffsetClock〉;`monthsOf`、`lastDayOf` 留本套件(`unit-twseAdapters` H5) |
| B1 停抓限同主機 | `api-units`〈限流只停同鍵〉 |
| B2 連線失敗依主機計數 | `api-units`〈同鍵連續netFailTimes次連線失敗即停該鍵〉 |
| B3 空回應五類 | `api-units`〈G2〉;`api-request` 之分類 |
| B4 正文涵蓋、少日不覆蓋 | `api-units`〈G1〉〈依鍵提交replace〉〈單月不合格只該月失敗…刪除中間之月下輪補回〉 |
| B5 stop | `api-units`〈stop: 下一個單位前停止送出〉〈同步之stop於重試等待中生效〉 |
| B6 download | `api-units`〈runRead…runDownload〉 |
| B7 shrunk 時之 missing | `api-units`〈依鍵提交replace〉 |

## 已知缺口與待辦

- 欄組只知實測之日;他期之組合以格式未知失敗(記入 failed),遇到時以原樣回應補入已知組並加夾具.
- 期交所:使用端既有之 Big5 原始月檔不提供匯入函數(重抓約 35 分鐘;舊檔無取得時刻);三大法人之窗外之月無法補回;月中存檔而次月整月未存者停在月中之內容(底層之限制,見回饋).
- 對 w-dwdata-source 之回饋見 `sgud/feedback/feedback.md`(契約檢查以空 Set 之 parsed 驗 keysOf;輔助請求之紀錄單位為 list 且每報表各請求一次;注入之時鐘被包兩層而跨呼叫之冷卻無法以假時鐘驗;以月為單位者無法判斷已存之本體取得於月底之前).待主控提報、底層結案後再升版核對.

## 最近一次驗證

- 2026-12-03(第 2 輪之 b;含獨立複審 8 條之處置):`npm test` 79 passing(證交所與介面 44、期交所 35;連跑 5 次無偶發;`api-taifex`、`unit-taifexAdapters`、`api-entrances` 連跑 20 次無偶發);另一種配置(`npm pack` 安裝之目錄)79 passing;期交所之變異 42 項全殺;eslint 0 錯;乾淨目錄以 dist 驗五個鍵與兩所之存讀往返 10/10;連網核對 28/28(證交所 10、期交所 10 個請求,無 520);使用端資訊守門 CLEAN.
- 同日之前一輪(第 2 輪之 a):證交所接線之變異 49 項全殺.
