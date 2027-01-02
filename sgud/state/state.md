# 狀態

本檔記載已開發功能之最新狀態(現況);規則見 `sgud/rule/rulebook.md`(藍圖),兩者比對即知尚未做到者.接續工作先讀本檔.

## 版本與依賴

- `package.json` 之版本為 1.0.23,`dist` 為該版之建置;〈破壞性變更紀錄〉2027-01-02 一列之改動晚於 1.0.23.
- 執行期相依:wsemi ^1.9.138、w-dwdata-source ^1.0.28(實裝皆同;家族共用底層).**Level 5**.不直接引用 dayjs、不宣告之(由 wsemi 提供).
- dist 之外部相依只 `fs`、`path`、`zlib`、`crypto`(另有 lodash-es 於 `try` 內惰性取內建 `util`,隨 wsemi `getTimeBetween` 帶入).

## 功能現況(2027-01-02)

| 功能 | 狀態 | 規則 | 測試 |
|---|---|---|---|
| 請求、單位迴圈、單位檔、依鍵提交、同步、選項之讀取 | 由 w-dwdata-source 提供(第一輪之 `src/core/` 已刪除) | TX-DEP-1、TX-API-2 | 底層自帶;本套件之 `api-twse`、`api-taifex` 驗接線 |
| 日期與曆法運算(月份序列、月末日、可查窗之加減年、回應日期之存在性)改用 wsemi;`src/days.mjs` 只留字串運算 | 已做 | TX-DAY-1 | `unit-taifexAdapters`(K7~K9)、`unit-taifexParse`(T10、T11)、`unit-twseAdapters`(H5、H7) |
| 證交所 `instStock`、`instMarket`、`marginStock`、`marginMarket` 之鉤子與交易日曆(FMTQIK,跨呼叫快取由來源自理、同一呼叫內跨報表共用;失敗路徑 A19、A20);數值欄全部無法辨認者為格式未知、部分無法辨認者於 `opt.debug` 時提示 | 已做 | TX-SRC-TWSE-1~6 | `unit-twseReports`(U1~U14)、`unit-twseAdapters`(H1~H8)、`api-twse`(A1~A27)、`api-entrances`(E15) |
| 期交所 `futures`(期貨每日交易行情,代號 × 月)、`instFutures`(三大法人-區分各期貨契約,代號或 ALL × 月,可查窗 3 年)之鉤子;開放中依取得時刻(月中取得者月後重取);tx820 G1~G3、G13 於期交所資料集之證明;本體未收完之判定(換行結尾、三種身份別) | 已做(Gitea #269 併入;原型之解析移入並收嚴) | TX-SRC-TAIFEX-1~5、TX-LOOKUP-1 | `unit-taifexParse`(T1~T16)、`unit-taifexAdapters`(K1~K9)、`api-taifex`(F1~F18) |
| 主力月份連續日線 `aggregateFutures`(純函數;陣列之空洞以固定訊息拒絕) | 已做 | TX-SRC-TAIFEX-6 | `unit-taifexAggregate`(G1~G8)、F11 |
| 介面(四函數加 `aggregateFutures`)、資料集之指定(期交所須帶代號)、`readData` 回 `{ rows, missingDays }`、選項之接線(含 `opt.proxy` 拒收、`opt.endpoint.taifex`、各嚴格鍵適用之函數)、JSDoc 與 README 之回傳形狀;存放與讀取之資料夾於呼叫當時定案 | 已做 | TX-API-1~4 | `api-entrances`(E1~E16)、`unit-rootOf`(R1~R3)、`api-twse`、`api-taifex` |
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
| K7 日期輔助 | `unit-adapter`〈fixedOffsetClock〉;月份序列與月末日之呼叫點在本套件(改用 wsemi;`unit-twseAdapters` H5、H7,`unit-taifexAdapters` K7~K9) |
| B1 停抓限同主機 | `api-units`〈限流只停同鍵〉 |
| B2 連線失敗依主機計數 | `api-units`〈同鍵連續netFailTimes次連線失敗即停該鍵〉 |
| B3 空回應五類 | `api-units`〈G2〉;`api-request` 之分類 |
| B4 正文涵蓋、少日不覆蓋 | `api-units`〈G1〉〈依鍵提交replace〉〈單月不合格只該月失敗…刪除中間之月下輪補回〉 |
| B5 stop | `api-units`〈stop: 下一個單位前停止送出〉〈同步之stop於重試等待中生效〉 |
| B6 download | `api-units`〈runRead…runDownload〉 |
| B7 shrunk 時之 missing | `api-units`〈依鍵提交replace〉 |

## 已知缺口與待辦

- Windows 以外之 `opt.fdData` 含 `..` 者:本套件以原寫法交給底層(TX-API-4),底層組檔案路徑時仍依字面消去,`..` 之前為目錄連結者寫讀會落在另一處(回饋 #18);README 已載明勿如此使用.
- 期交所:期貨行情少最後整列而仍以換行結尾者無從判斷(每日之列數不固定);三大法人恰斷於某日或某商品之第三個身份別之後者亦同(其後之日或商品缺漏而無提示);三大法人 `ALL` 之各商品每日三列係依規則檢核,連網核對時一併核之.
- 欄組只知實測之日;他期之組合以格式未知失敗(記入 failed),遇到時以原樣回應補入已知組並加夾具.
- 期交所:使用端既有之 Big5 原始月檔不提供匯入函數(重抓約 35 分鐘;舊檔無取得時刻);三大法人之窗外之月無法補回.
- 對 w-dwdata-source 之回饋四列皆已於該套件 1.0.2 處置、本套件已改用其介面(處置列見 `sgud/feedback/feedback.md`).
- 連網核對腳本 `test/tools/liveNetwork.mjs` 之 L3 判準已隨開放中之規則改寫(期交所請求數由 10 降為 9),尚未以改後版本實跑(本輪不得對外部來源發請求);下次連網核對時核之.

## 最近一次驗證

- **2027-01-02(盤查所列各條之修正,底層 1.0.28)**:期交所截斷之判定、時段之查表、證交所數值欄全部無法辨認、負零、`ismonth`、`strictArr`、`rootName`、`fsGetAbsPath` 各條已做;相對路徑一條於改前即已定案,補案釘住.`npm test` 119 passing(改前 102),外連 0;新案對改前原始碼紅 11 案,改回舊寫法逐條轉紅(收拒相同之三處除外);新舊對拍之差異只有所列各條;機械變異見 `sgud/exp/experience.md` 同日一節.連網核對未重跑.
- **主控補(2026-12-30)**:`aggregateFutures` 於可作主力之月份皆無量而一為 null、一為 0 時,主力月份隨列序改變;改為 null 以 0 計(G8;102 案).
- **tx1794(2026-12-30;兩件外審 10 條之處置,底層 1.0.26)**:成立並於本套件修正 4 條(`aggregateFutures` 之空洞、JSDoc 漏列 `aggregateFutures`、嚴格鍵適用函數之說明、冷卻紀錄之說明);底層已修而於本套件補案 4 條;不成立 2 條(代號帶結尾換行,補案釘住).碼只改 `src/sources/taifex/aggregate.mjs` 一行.`npm test` 101 passing、外連 0;新案對改前原始碼紅 2 案(E12、G7),對底層 1.0.23 紅 8 案;機械變異 10 項全殺;新舊對拍 20,022 組輸入與一輪公開入口之流程皆同.連網核對未重跑.
- 2026-12-03(日期運算改用 wsemi,第 846 項;含外審 6 條之處置):改前 84 passing;改後 `npm test` 89 passing(證交所與介面 48、期交所 41;全套連跑 5 次);另一種配置(`npm pack` 安裝之目錄,wsemi 1.9.97、w-dwdata-source 1.0.4)89 passing;最終版測試對改前原始碼紅 4 案(K7、K8、K9、H5,皆為所記之邊界差異);變異 28 項殺 27、1 項等價;新舊曆法函數對拍只差年份 0000~0099、超界與無效輸入;改前 dist、改後 dist、改後原始碼對本機假來源之請求序列與結果一致;eslint 0 錯.連網核對腳本改用 wsemi 後未實跑(不得對外部來源發請求).
- 2026-12-03(改用 w-dwdata-source 1.0.2;含獨立外審 9 條之處置):`npm test` 84 passing(證交所與介面 47、期交所 37;全套連跑 5 次、計時相關三檔連跑 10 次無偶發);另一種配置(`npm pack` 安裝之目錄)84 passing;新增改動之變異 16 項全殺;乾淨目錄以 ESM 與 dist 驗五個鍵與交易日曆共用、期交所開放判斷皆同;eslint 0 錯;使用端資訊守門 CLEAN.
- 同日之前一輪(第 2 輪之 b;含獨立複審 8 條之處置):79 passing;期交所之變異 42 項全殺;另一種配置(`npm pack` 安裝之目錄)79 passing;乾淨目錄以 dist 驗五個鍵與兩所之存讀往返 10/10;連網核對 28/28(證交所 10、期交所 10 個請求,無 520).
- 同日第 2 輪之 a:證交所接線之變異 49 項全殺.
