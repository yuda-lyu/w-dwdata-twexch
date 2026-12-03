# 狀態

本檔記載已開發功能之最新狀態(現況);規則見 `sgud/rule/rulebook.md`(藍圖),兩者比對即知尚未做到者.接續工作先讀本檔.

## 版本與依賴

- 套件庫上最新為 1.0.1(`package.json` 亦為 1.0.1).1.0.1 之後之改動(改用 w-dwdata-source 1.0.2,見下)未發布.
- 執行期相依:wsemi ^1.9.94(實裝 1.9.94)、w-dwdata-source ^1.0.2(實裝 1.0.2;家族共用底層).**Level 5**.
- dist 只 `require` `fs`、`path`、`zlib`、`crypto`;已以 1.0.2 重建.

## 功能現況(2026-12-03;改用 w-dwdata-source 1.0.2)

| 功能 | 狀態 | 規則 | 測試 |
|---|---|---|---|
| 請求、單位迴圈、單位檔、依鍵提交、同步、選項之讀取 | 由 w-dwdata-source 提供(第一輪之 `src/core/` 已刪除) | TX-DEP-1、TX-API-2 | 底層自帶;本套件之 `api-twse`、`api-taifex` 驗接線 |
| 證交所 `instStock`、`instMarket`、`marginStock`、`marginMarket` 之鉤子與交易日曆(FMTQIK,跨呼叫快取由來源自理、同一呼叫內跨報表共用;失敗路徑 A19、A20) | 已做 | TX-SRC-TWSE-1~6 | `unit-twseReports`、`unit-twseAdapters`(H1~H6)、`api-twse`(A1~A22) |
| 期交所 `futures`(期貨每日交易行情,代號 × 月)、`instFutures`(三大法人-區分各期貨契約,代號或 ALL × 月,可查窗 3 年)之鉤子;開放中依取得時刻(月中取得者月後重取);tx820 G1~G3、G13 於期交所資料集之證明 | 已做(Gitea #269 併入;原型之解析移入並收嚴) | TX-SRC-TAIFEX-1~5 | `unit-taifexParse`(T1~T10)、`unit-taifexAdapters`(K1~K6)、`api-taifex`(F1~F15) |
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
- 期交所:使用端既有之 Big5 原始月檔不提供匯入函數(重抓約 35 分鐘;舊檔無取得時刻);三大法人之窗外之月無法補回.
- 對 w-dwdata-source 之回饋四列皆已於該套件 1.0.2 處置、本套件已改用其介面(處置列見 `sgud/feedback/feedback.md`).
- 連網核對腳本 `test/tools/liveNetwork.mjs` 之 L3 判準已隨開放中之規則改寫(期交所請求數由 10 降為 9),尚未以改後版本實跑(本輪不得對外部來源發請求);下次連網核對時核之.
- 底層之限制:以符號連結保存之單位檔,`readData` 會略過(回饋見 `sgud/feedback/feedback.md`);本套件不建立連結.

## 最近一次驗證

- 2026-12-03(改用 w-dwdata-source 1.0.2;含獨立外審 9 條之處置):`npm test` 84 passing(證交所與介面 47、期交所 37;全套連跑 5 次、計時相關三檔連跑 10 次無偶發);另一種配置(`npm pack` 安裝之目錄)84 passing;新增改動之變異 16 項全殺;乾淨目錄以 ESM 與 dist 驗五個鍵與交易日曆共用、期交所開放判斷皆同;eslint 0 錯;使用端資訊守門 CLEAN.
- 同日之前一輪(第 2 輪之 b;含獨立複審 8 條之處置):79 passing;期交所之變異 42 項全殺;另一種配置(`npm pack` 安裝之目錄)79 passing;乾淨目錄以 dist 驗五個鍵與兩所之存讀往返 10/10;連網核對 28/28(證交所 10、期交所 10 個請求,無 520).
- 同日第 2 輪之 a:證交所接線之變異 49 項全殺.
