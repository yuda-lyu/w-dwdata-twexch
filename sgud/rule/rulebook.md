# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.過長時依類型拆為`rulebook_<類型>.md`,本檔只留索引.

## 指令

- 全套測試:`npm test`(mocha 平行;本機假伺服器之伺服端為 w-dwdata-source 之 `test/tools/fakeServer.mjs`〔`listen(0)`〕,證交所與期交所之回應邏輯在 `test/tools/fakeTwse.mjs`、`fakeTaifex.mjs`;一切非本機連線由其 `test/tools/netGuard.mjs` 擋下;時鐘以其 `test/tools/fakeTimers.mjs` 注入 `src/runtime.mjs`).全套無瀏覽器 e2e、數秒即畢,改動範圍一律跑全套.
- 單檔:`npx mocha --no-parallel "test/<檔>.test.mjs" --timeout 180000`.
- Lint:`npx eslint --ext .mjs src test toolg g-twse.mjs`(不帶 `--ext .mjs` 會漏掃 `.mjs`).
- 連網核對(手動,不入 `npm test`):`node test/tools/liveNetwork.mjs --out ./tmp/<案名>/live [--part twse|taifex]`;請求數上限證交所 10、期交所 15(各自計數,超過即中止)、同主機間隔 3500 毫秒、不重試;期交所只送起日不晚於迄日且不在未來之請求;派工另有上限者從其上限.
- 建 dist:`node toolg/gDistRollup.mjs`(dist 只 `require` `fs`、`path`、`zlib`、`crypto`;w-dwdata-source 與 wsemi 之 src 打包於內).

## 結構與單一擁有者

依賴:wsemi(L3)與家族共用底層 w-dwdata-source(L4),故本套件為 **Level 5**(2026-12-03 起;資料夾改名由主控於發布前執行).

| 夾/檔 | 職責 | 規則 |
|---|---|---|
| w-dwdata-source(依賴) | 請求(傳輸、HTTP 分類、重試與 Retry-After、以鍵節制與冷卻、停抓)、單位檔(本體＋表頭 v2)、依鍵提交、單位迴圈、讀取、同步、選項之讀取 | 該套件之 `sgud/rule/rulebook_contract.md`(SRC-*) |
| `src/WDwdataTwexch.mjs` | 入口:四函數(選項之讀取次序、資料集分組、交底層之 `runSave`/`runDownload`/`runRead`/`createSync`;執行參數之預設)與 `aggregateFutures` | TX-API-1~4 |
| `src/rootOf.mjs` | 存放與讀取之資料夾之絕對路徑 | TX-API-4 |
| `src/runtime.mjs` | 時鐘之注入接縫(測試) | TX-API-2 |
| `src/datasets.mjs` | 資料集之登錄(兩所)與指定之檢測(代號之有無與檢測) | TX-API-1 |
| `src/days.mjs` | 日期字串之輔助(兩所共用;只有字串運算,曆法運算用 wsemi) | TX-DAY-1 |
| `src/sources/twse/reports.mjs` | 報表定義、解析、本體分類(純函數) | TX-SRC-TWSE-1~3、5 |
| `src/sources/twse/calendar.mjs` | 交易日曆(FMTQIK)與其快取(來源自理之輔助資料) | TX-SRC-TWSE-4 |
| `src/sources/twse/adapters.mjs` | 三報表之鉤子(`defineAdapter`) | TX-SRC-TWSE-6 |
| `src/sources/taifex/csv.mjs` | Big5 之 CSV 與提示頁之判讀、欄值之轉換、身分鍵 | TX-SRC-TAIFEX-2 |
| `src/sources/taifex/futures.mjs`、`institutional.mjs` | 期貨行情、三大法人之欄位與逐列嚴格解析(純函數) | TX-SRC-TAIFEX-1、2 |
| `src/sources/taifex/adapters.mjs` | 兩資料集 × 代號之鉤子(`defineAdapter`;依代號建一次)、回應之分類、代號之檢測 | TX-SRC-TAIFEX-3~5 |
| `src/sources/taifex/aggregate.mjs` | 主力月份連續日線(純函數) | TX-SRC-TAIFEX-6 |

盤點:本套件只經公開入口引用底層——`grep -rn "w-dwdata-source/src/" src` 只得 `WDwdataSource.mjs`;測試只引用其 `test/tools/`(`fakeServer`、`fakeTimers`、`resetGates`、`netGuard`、`adapterContract`).本套件不自寫底層已提供之機制(請求、節制、存檔、補抓、假伺服器);交易日曆之跨呼叫快取為來源自理之輔助資料(底層之單位檔不供輔助資料,rulebook_users〈日報型〉),保留.底層依賴為 `^1.0.28`(TX-API-3 之 `opt.fdData` 最末段與孤立代理碼元之拒絕、TX-API-4 之 `rootName` 以 1.0.28 為前提;`isOpen` 之第三參數、`env.shared`、`env.fetch` 之 `label`、`failed` 之 `request`、同一注入時鐘跨呼叫共用冷卻自 1.0.2 起;TX-API-2 之再起動、`unrepaired`,TX-API-3 之 `opt.fdData`、`opt.onTrace` 兩項以 1.0.26 為前提).底層改版時,逐項核對其 `rulebook_users`〈晚於 … 之影響〉之「日報型」一欄.

## 規則

### TX-LOOKUP-1 以外部值查對照表

- 以外來之值(來源之欄值、表頭檔之值、使用端之參數)查對照表者,用 `Map`,或先驗自有屬性(`hasOwnProperty`);不得直接以該值取物件之屬性(值為 `constructor`、`__proto__` 等時會查到原型上之函數或物件).鍵為程式常數者(報表名、資料集名、已檢測之來源代號)不在此限.
- 站點全集:以外部值查表 5 處——交易時段 `SESSIONS`(`futures.mjs`,`Map`)、記號之類別 `MARKER_STAT`(`twse/adapters.mjs`,`Map`)、資料集名 `DATASETS`(`src/datasets.mjs`,先驗自有屬性)、期貨代號之首日 `FUTURES_FIRST`(`taifex/adapters.mjs`,先驗自有屬性)、三大法人代號之商品名 `PRODUCTS`(`institutional.mjs`,先驗自有屬性);身份別用 `Set`.
- 盤點:`git grep -n -e "DATASETS\[" -e "FUTURES_FIRST\[" -e "PRODUCTS\[" -e "REPORTS\[" -e "PARSERS\[" -e "PATHS\[" -e "ADAPTERS\[" -- src` 得 9 列(`REPORTS`、`PARSERS`、`PATHS`、`ADAPTERS` 之鍵為程式常數);新增物件型對照表時併入此清單.
- 測試:T14(時段)、H3(記號)、E3(資料集).

### TX-DEP-1 骨架移出(2026-12-03)

- 第一輪之 `src/core/`(TX-CORE-1~10)已移至 w-dwdata-source 並一般化(設計報告 X1~X20);本套件不再含請求、單位迴圈、單位檔、同步之實作.原規則之去向:TX-CORE-1(HTTP 分類)→SRC-REQ-2、SRC-REQ-6;TX-CORE-2(節制)→SRC-REQ-4;TX-CORE-3(重試)→SRC-REQ-3;TX-CORE-4(迴圈只經鉤子)→SRC-UNIT-1~3、SRC-ADP-1;TX-CORE-5(失敗政策)→SRC-UNIT-4~5;TX-CORE-6(不覆蓋較少)→SRC-UNIT-6(改為依鍵);TX-CORE-7(單位檔)→SRC-STORE-1~2;TX-CORE-8(同步)→SRC-SYNC-1;TX-CORE-9(選項)→SRC-OPT-*(本套件之接線見 TX-API-3);TX-CORE-10(互斥)→SRC-UNIT-1.
- 底層之缺陷或不足不在本套件繞過,依全域設定經 Gitea 提出(回饋見 `sgud/feedback/feedback.md`).

### TX-API-1 介面與跨套件契約

- 預設匯出 `WDwdataTwexch()` 回傳之鍵恰為 `downloadData`、`saveData`、`syncData`、`readData`、`aggregateFutures`(E1;後者為期交所之純函數,2026-12-03 第 2 輪之 b 加入);資料集之指定為字串或 `{ dataset, code }`(不需代號者多帶即拒;期交所之資料集須帶代號,漏給即拒;E3);`readData` 回 `{ rows, missingDays }`,依代號之資料集之 `symbol` 須不給(F11、E3).JSDoc 之 `@returns` 與 README 所載之回傳形狀須與實際之鍵相同(E12 自動比對:入口之五鍵、控制物件、`readData`、`aggregateFutures` 之列、`saveData` 之結果與其 `failed`、`missing`、`shrunk` 之列).
- **跨套件契約**:各列之 `time` 為 `'YYYY-MM-DDT00:00:00'`(台北日期),與 w-dwdata-twstock 日線之 `time` 同格式,供使用端對齊(A1、A8).
- `saveData` 回底層之結果物件;`status` 為 `'failed'`、`'anomaly'`、`'saved'`、`'upToDate'`(A4、A6、A12、A13).`failed` 每筆為 `{ source, report, unit, kind, httpStatus, attempts, request }`;`request` 為該失敗所屬請求之本次呼叫序號,一請求供多報表者同號、停抓而未送出者亦有號,非請求本身結果(`unrepaired`、`saveError` 等)為 null(F6、A6、A11、A19、A20).

### TX-API-2 接線至底層

- `saveData`/`syncData` → `runSave(groups, { root, endpoints, from, to, refetch…, run, timers })`,同報表之資料集合為一組(A10、A12);`downloadData` → `runDownload`;`readData` → `runRead`(結果之 `missing` 改名 `missingDays`、代號分組);`syncData` → `createSync`(`label` 為套件代號,不放資料名稱;觀察回調交 createSync).
- 執行參數之預設(來源所給):`timeRequestGap` 3000、`timeRequest` 30000、`timeGrace` 86400000、`userAgent` `'Mozilla/5.0'`、`timeSyncInterval` 21600000(E5、A15、A14).
- 時鐘:`saveData`、`downloadData` 於每次呼叫時取 `runtime.timers`(undefined 為底層之真時鐘)交底層;`syncData` 於建立時取一次,排程與各輪共用(A14;變異 W23、W30、W32 證其接線).注入之時鐘物件原樣交底層,同一物件於多次呼叫共用節制與停抓冷卻(與真時鐘同;A6 以假時鐘驗:停抓後之下一次呼叫不送出,期滿照常);測試各段需獨立者以 `resetGates()` 或換新時鐘.
- 底層提供之行為(本套件之測試驗其接線):失敗續抓、停抓限同鍵(主機)與其冷卻、疑似封鎖頁停抓、不跟隨轉址、壞檔與端點不同重抓、不合格之已存檔而來源無資料可寫者保留並記 `unrepaired`,不論其本體可否解析、不記 `shrunk`(A21、A24、F16;三大法人窗外而只缺表頭之月仍為 `unavailable`,F15)、只有本體之單位 `readData` reject(A9、F4)、依鍵提交、寫前驗、新舊相同不寫、同報表互斥、同步之 stop(A3~A21)、同步之再起動(`stop()` 後舊輪未結束時再 `run()`,舊輪結束後立即開新輪,不並行;`syncDone` 之回調內 `run()` 立即開新輪;A23)、先前之停抓尚在冷卻而未送出者同一次執行、同一主機至多印一列(`failed` 仍逐單位;A25)、`first` 與 `last` 只計寫入資料之單位、讀取只檢核範圍內之單位(A26).上述只驗接線,不在本套件重寫.

### TX-API-3 選項(dspec〈輸入參數之檢測機制〉,經底層之讀取函數)

- 次序:`readerOf` → `rejectOpt`(V4)→ `rejectProxy`(會連網之入口;`opt.proxy` 給了即拒)→ `checkName` → 資料集 → `readEndpoints` → `readFdWrite`(寫入目標)→ `readDayRange` → `readRefetch` → `readRun`;`readData` 用 `readFdRead`(只供讀取,K3)且不拒 proxy(不連網).
- **嚴格鍵只於讀取它之函數檢測**(刻意;E10):`proxy`、`endpoint` 為 `downloadData`、`saveData`、`syncData`;`dayStart`、`dayEnd` 為 `saveData`、`syncData`、`readData`;`refetchRecent`、`refetchDays`、`recheckMissing` 為 `saveData`、`syncData`;`opt` 本身為四個函數;`fdData` 於 `saveData`、`syncData` 為嚴格鍵,於 `readData` 無效時改用預設(`debug` 為 true 時警告).不讀之鍵給了亦不拒;README〈Strict options〉之表與此相同.
- `opt.fdData`(寫入目標)另拒純空白、含純空白路徑段、含孤立代理碼元者;Windows 上另拒保留名、以點或空白結尾之段、含控制字元或 `<>:"|?*` 之段(最末段亦然);皆先於建夾與連網,訊息指 `opt.fdData`,`syncData` 於建立時拋(E9;底層之檢查,不重寫).
- 收陣列之參數(資料集、`symbol`)以 wsemi `getOptReader` 之 `strictArr`(`min: 1`)讀取,不自寫判陣列、複製、空陣列之判斷:每個元素只讀一次(檢測之值即使用之值),讀取拋錯、已撤銷之 Proxy、空陣列皆為整個參數之固定訊息.單一字串(資料集另含一般物件)先分流,訊息不提陣列;無原型之陣列亦為 `isPlainObj`,分流須另驗 `Array.isArray`.資料集之元素於取得副本後逐一以 `parseTarget` 檢測(代號之訊息須指到 `dataset[i].code`)(E3、E11、E16).`opt.onTrace` 給了而不是函數者視為未給,`debug` 為 true 時警告(E8).
- 代號與 `symbol` 之格式以 `^…$` 比對全字串,帶結尾換行者拒絕(E7);收陣列之公開參數(資料集、`symbol`、`refetchDays`、`aggregateFutures` 之 `rows`)遇陣列之空洞皆以固定訊息拒絕(E11、G7).
- 檢測先於連網、建夾、寫檔(V17);訊息不帶輸入值(V19、V20);陣列元素帶索引(`symbol[i]`、`opt.refetchDays[i]`).
- 測試:`test/api-entrances.test.mjs` E1~E11、E15、E16.

### TX-API-4 存放與讀取之資料夾

- `<fdData>/<name>` 之絕對路徑只由 `src/rootOf.mjs` 之 `rootOf` 組(wsemi `fsGetAbsPath` 加 `joinIn`),於各入口之同步段呼叫並存為快照:相對路徑(含預設 `./data`)依呼叫當時之工作目錄定案,使用端其後改變工作目錄,後續之寫讀與 `syncData` 之其後各輪位置不變(E13).
- Windows 以外之 `opt.fdData` 含 `..` 者以其原寫法接上名稱,不以 `path.resolve`、`path.join` 組(`..` 之前為目錄連結者,系統由連結所指處往上)(R1、R2).底層於其下組路徑仍用 `path.join`,見回饋 #18.
- 交給底層之根目錄一律給 `rootName: 'opt.fdData'`(`runSave` 與 `runRead`);底層之訊息即指使用端之參數(工作目錄本身含純空白之資料夾時可見;E14).
- 盤點:`git grep -n -e "path\.resolve" -e "path\.join" -e "fsGetAbsPath" -- src`,程式站點只有 `src/rootOf.mjs` 與 `src/sources/twse/calendar.mjs`(快取檔,根為底層所給).
- 測試:`test/unit-rootOf.test.mjs` R1~R3;`test/api-entrances.test.mjs` E13、E14.

### TX-DAY-1 日期與曆法運算用 wsemi(2026-12-03;使用者裁示第 846 項;跨套件規格〈自有套件之共用依賴宣告〉二)

- 曆法運算一律用 wsemi,不自寫(不以 `Date`/`Date.UTC` 組日期):月份序列 `getTimeBetween(月, 月, 'months')`、月末日 `getMonthLastDay`、加減年 `addYear`(2 月 29 日落在非閏年取 2 月 28 日)、日期是否存在 `isday`.相依 `wsemi ^1.9.97`(起 `getTimeBetween` 起訖相同回 `[tstart]`).不直接 `import dayjs`、`package.json` 不宣告 dayjs.
- `src/days.mjs` 只留字串運算(`monthOf`、`maxDay`、`minDay`;字串之大小順序即時間順序).
- wsemi 之函數遇無效輸入之回傳:`addYear`、`getMonthLastDay` 回 `''`(年份超出 0000~9999 亦同)、`getTimeBetween` 回 `[]`、`isday` 回 `false`(`dayOfSlash` 回 null).本套件之呼叫端,日期選項經 `isday`、單位鍵經 `isUnitKey` 檢測;今日來自來源時鐘(不另驗),故不另加守衛.`getTimeBetween` 以月比較,**起晚於迄之守衛(`from > to`)須留在呼叫端**(同月內起晚於迄時它仍回該月).
- 已知不處理(只能由注入之時鐘達成,正式時鐘不可達):今日早於 0003 年時三大法人之窗起日 `addYear` 回 `''`,即視同無下界(未給起日者仍不列單位;明給之月請求範圍限該月);年份超過 9999 之時鐘字串(`+010000-01`).
- 刻意不改:`reports.mjs` 之民國年加 1911(wsemi 無對應);時刻之解析與時鐘(`Date.parse(fetchedAt)`、`fixedOffsetClock`)非曆法運算;`test/tools/fakeTaifex.mjs` 之曆法保持獨立實作(假來源為測試之獨立參考,用同一套函數會使窗之起日等判準失去鑑別力).
- 站點全集:`src/sources/taifex/adapters.mjs`(`windowStartOf`、`isOpenUnit`、`parseOf`、`listUnits`、`obtain`)、`src/sources/twse/adapters.mjs`(`listUnits`)、`src/sources/twse/calendar.mjs`(整月已過)、`src/sources/taifex/csv.mjs`(`dayOfSlash`)、`test/tools/liveNetwork.mjs`.盤點:Grep `src` 之 `Date\.UTC|getUTC|setUTC|new Date\(` 應為 0 筆,Grep `src` 與 `test` 之 `from 'dayjs` 應為 0 筆.
- 測試:T10、T11、K7~K9、H5、H7.

### TX-SRC-TWSE-1 報表與欄位對應

- 報表:T86(`selectType=ALLBUT0999`)、BFI82U、MI_MARGN(`selectType=ALL`)、FMTQIK;欄名、列名依名稱對應(MI_MARGN 個股表依位置並驗欄名與分組);**定義不同之欄分鍵**:T86 之「外資…」→`foreign*`、「外陸資…(不含外資自營商)」→`foreignMainlandExDealer*`、「外資自營商…」→`foreignDealer*`;BFI82U 之「外資」→`foreign`、「外資及陸資」→`foreignMainland`、「外資及陸資(不含外資自營商)」→`foreignMainlandExDealer`、「外資自營商」→`foreignDealer`.
- 最早日(`REPORTS.<報表>.dayFirst`,`saveData` 之 `opt.dayStart` 預設):T86 2012-05-02、BFI82U 2004-04-07、MI_MARGN 2001-01-02(實測;同 README 之資料集表).資料集登錄於兩處(`src/datasets.mjs` 之來源與鉤子、`reports.mjs` 之 `DATASETS` 之報表與範圍),兩者須一致(H6).
- 站點:`src/sources/twse/reports.mjs`.測試:`test/unit-twseReports.test.mjs` U2、U5、U6、U11、U13;`unit-twseAdapters` H6.

### TX-SRC-TWSE-2 格式未知即失敗(原則 3)

- 欄名(不論次序)須恰為已知各期之完整欄組之一:T86 三組(12、16、19 欄);BFI82U 列組四組(實測 2004-04-07、2010-06-01、2017-12-15、2017-12-18/2026-11-27);MI_MARGN 欄、分組、統計列恰為已知者;回應之 `date` 須存在且等於請求日(FMTQIK 為該月首日);數值合於格式而超出安全整數判格式未知;表須為一般物件.
- **數值欄全部無法辨認者判格式未知**(代碼 `number`;不重試):某數值欄於該日有內容之格全部不合數值格式(來源改了寫法,如帶小數、改為 JSON 數值)者整日失敗,不以全為 null 之列存檔.無資料之格(空白、只含半形減號、JSON 之 null)不算有內容,全欄皆無資料者照收.以來源表之欄為單位(MI_MARGN 之兩表分開計),不受 codes 影響;轉換與計數只由 `reports.mjs` 之 `createCells` 做.
- **部分無法辨認者**該格為 null、整日照收;`opt.debug` 為 true 時經選項警告之同一出口(`opt.funLog` 或 `console.warn`)提示,每次呼叫(`syncData` 為每個任務)每個報表至多一次,訊息只含報表名與第一個遇到之單位之格數比例,不含內容(`createNote`;取得與讀取之正文皆經 `checkStored`,故只掛於該處).
- 測試:U1、U3、U4、U5、U7、U10、U13、U14;H8;A27;E15.

### TX-SRC-TWSE-3 MI_MARGN 依資料集判斷有無資料

- 個股表無列而統計表有列者存檔;`marginMarket` 照取,`marginStock` 於該日記入 missing 與 `missingDays`;`recheckMissing` 重驗.
- 測試:U7、H4、A10.

### TX-SRC-TWSE-4 交易日曆(來源自理之輔助資料)

- 每月一個 FMTQIK 請求(經 `env.fetch`,受底層之節制、重試與停抓;請求標籤 `label` 為月份,紀錄印 `req[YYYY-MM]`);**同一次呼叫、同一台北日內各報表共用同一月之結果**(`env.shared`,鍵 `FMTQIK:<YYYY-MM>:<今日>`;含失敗者,各報表各記一筆 `failed`、同一 `request`;不跨呼叫留存;呼叫中途跨日者其後之報表重讀——各報表依列單位當時之今日判寬限,沿用舊日曆會漏列剛過寬限之日,A22);整月已過(月末早於台北之今日;今日為月末不算)且有交易日者,回應原樣原子寫入 `<root>/twse/FMTQIK/<YYYY>/<YYYY-MM>.json`(跨呼叫之快取,來源自理);讀快取時重驗 stat、date 與各日,不合即重取;已過完之月回無資料或 0 個交易日為失敗(不當作無交易日;kind 冠 `calendar-`,記於所列之報表、單位為 `YYYY-MM`、帶該請求之 `request`;請求本身之失敗亦同,如 `calendar-httpError`),當月回無資料為無交易日;`opt.refetchDays` 所在之月不讀快取;快取寫入失敗只印報表、月份與錯誤碼(不含路徑),不影響本次.
- `failed[].unit` 之月份不可省:無資料與 0 個交易日之失敗沒有請求失敗之紀錄行,結果物件之 `unit` 是唯一指出月份之處(`label` 只進紀錄).
- 站點:`src/sources/twse/calendar.mjs`.測試:U8、H5(列單位逐月取日曆)、H7(整月已過之界)、A1、A3、A4、A11、A19、A20、A22.

### TX-SRC-TWSE-5 空回應之類別與寬限

- `很抱歉…`(交易日已過寬限)→`unconfirmed`;`查詢日期小於…`→`notListed`;`查詢日期大於…`→`outOfWindow`;其他 stat→`badRequest`;非含字串 stat 之 JSON→`invalidResponse`(重試;用盡即停抓).記號之本體為回應原樣,`checkStored` 驗其 stat 與類別相符;證交所不產生 `closed`.公布寬限 `opt.timeGrace` 預設 24 小時(自該日台北 00:00 起算,`fixedOffsetClock(480)`).
- 測試:U9、U12、H3、A7.

### TX-SRC-TWSE-6 鉤子(w-dwdata-source 之契約)

- 三報表各一 `defineAdapter`:`source` `'twse'`、`dir` `[報表]`、`bucketOf` 年、`clock` 台北、`fmt` `'json'`(本體為回應原樣)、`commit` `'replace'`;`keysOf` 為解析結果之 `keys`(T86 代號;BFI82U 列之鍵之前綴;MI_MARGN `sum:<前綴>` 與 `stk:<代號>`;底層之單位迴圈與契約檢查以 `checkStored` 之 codes 為 null 之 parsed 呼叫);`isUnitKey` 為真實日期;`isOpen` 恆 false(已過寬限即完成;事後更正以 refetch);`obtain` 每單位一請求、空回應連同原樣本體回傳;`rowsOf` 依範圍裁切.
- 測試:`test/unit-twseAdapters.test.mjs` H1(w-dwdata-source 之 `checkAdapterContract`,含負對照;keysOf 以 codes 為 null 之 parsed 驗、非空本體不得空鍵、穩定不重複)~H5(H2 三報表之鍵之組成);A13(依鍵:少代號、等量換代號皆不覆蓋).

### TX-SRC-TAIFEX-1 資料集、代號與列之形狀(Gitea #269 併入;原型之解析移入並收嚴)

- `futures`(期貨每日交易行情,`futDataDown`,`down_type=1`、`commodity_id`)與 `instFutures`(三大法人-區分各期貨契約,`futContractsDateDown`,`commodityId`,`ALL` 送空字串);皆 POST 表單、起迄日 `YYYY/MM/DD`.
- 代號:期貨行情為字母開頭之 1~6 位英數(轉大寫;不收 `ALL`);三大法人為 1~8 位英數或 `ALL`;無效即拒(訊息不帶輸入值).
- 列:`futures` 19 欄依名稱取值(`time`、`code`、`month` 去補空白、`session` 為 `regular`/`after`、`-` 為 null、`changePct` 為百分比之數值、`halted` 原文;數值之負零為 0);`instFutures` 15 欄(`product`、`investor` 原文,其餘整數).各列依日期遞增(同日維持來源之次序;來源先列單一月份再列價差).身分相同而內容不同之列(來源實有)皆保留.
- 站點:`src/sources/taifex/futures.mjs`、`institutional.mjs`、`adapters.mjs`(代號之檢測)、`src/datasets.mjs`.測試:`unit-taifexParse` T1~T3、T6~T7、T15、T16;`unit-taifexAdapters` K6;`api-taifex` F1、F2、F18.

### TX-SRC-TAIFEX-2 格式未知即失敗(原則 3;tx820 G8、G10、G15)

- 表頭須恰為已知之欄組(依序;期貨行情 19 欄、三大法人 15 欄);資料列之欄數須恰為應有(期貨行情尾端多一個空欄);逐列嚴格檢核:日期為存在之曆日且在請求之範圍內、契約相符、月份格式、時段、成交量為非負之安全整數、數值為十進位且在安全範圍內、身份別為三者之一;三大法人非 `ALL` 者只能有一種商品,已實測之代號(TXF、MXF)須恰為其名稱.
- **本體須收完**:有表頭以外之內容而不以換行結尾者為 `truncated`(來源每列皆以換行結尾;斷在末欄之數字中間者欄數仍足而值已錯,只驗欄數擋不住),於兩資料集共用之 `readTable` 先於逐列判定;只有表頭者(空月)不判.三大法人另須每日每商品之三種身份別齊全,少者亦為 `truncated`(斷點恰在換行之後者由此判出);商品不符先判(`product`,不重試).期貨行情每日之列數不固定,少最後整列者無從判斷;三大法人恰斷於某日或某商品之第三個身份別之後者亦同(已知限制).
- `checkStored`:`data` 之本體各列之日期須在該月內且不晚於表頭之取得之日(台北);記號(`unconfirmed`)之本體須為僅表頭之 CSV 或 `查無資料` 之提示頁;期交所不產生 `notListed`、`closed`.
- 站點:`src/sources/taifex/csv.mjs`、`futures.mjs`、`institutional.mjs`、`adapters.mjs`.測試:T4、T5、T8、T12~T14;K4、K5;F9、F17.

### TX-SRC-TAIFEX-3 回應之分類

- 合格之 CSV 依列數為 `ok` 或 `empty`;提示頁 `查無資料` 為 `empty`;`日期時間錯誤` 於期貨行情為 `badRequest`、於三大法人交 obtain(窗之邊界為 `outOfWindow`,其餘為 `badRequest`);他種提示頁為 `badRequest`;非 CSV 亦非提示頁(空本體、他種 HTML;疑似封鎖頁)為 `invalidResponse`(重試;用盡即停抓期交所之主機,本次其後之月為 notRequested);截斷(`truncated`:不以換行結尾、某列之欄數少於應有、三大法人之身份別不全)為 `unknownFormat` 而重試(用盡只該月失敗、不停抓——獨立複審指出若歸 invalidResponse,單月之壞回應會擋住其後各月);表頭不明或列不合格為 `unknownFormat`(不重試);HTTP 520 經 `classifyStatus` 為不重試之 `badRequest`.
- 站點:`src/sources/taifex/adapters.mjs`(`classifyBody`、`classifyStatus`).測試:T9、T12;F6、F10、F13、F17.

### TX-SRC-TAIFEX-4 單位、開放與空回應(tx820 G1~G3、G7、G12、G13;§4 第 3、5、6、7 點)

- 單位為「資料集 × 代號 × 月」(`dir` `[資料集, 代號]`、鍵 `YYYY-MM`、分桶為年);每單位一請求,範圍為該月之首日(或代號之首日、三大法人之窗之起日)至末日或台北之今日之較早者;**不送出起日晚於迄日或在未來之請求**(來源約 40 秒後回 HTTP 520;送出前驗,不合記 `invalid`).
- 期貨行情之最早日:TX 1998-07-21、MTX 2001-04-09(實測),其他代號 1998-07-21;三大法人之窗為台北之今日前推 3 年(每次 obtain 依當下之今日重算,G12),整月在窗外者不送出、記入 `unavailable`.
- 開放中(`isOpen(unit, env, stored)`):已存本體之取得日(台北)不晚於該月末日者開放(`stored.fetchedAt` 無效或未存者亦開放),下次呼叫重取並依鍵提交——不論其間隔了多少月;月後重取而本體位元組相同者底層只更新表頭(事件 `refreshed`,計入 `nUnchanged`),其後略過;新回應未涵蓋舊鍵者(`shrunk`)取得時刻不前進,開放中之月維持開放、每次呼叫重取(以 refetch 重取之已結束月不受此限);月結束後取得者完成(事後更正以 refetch);月後寫入之無資料記號亦完成、不自動重驗(`recheckMissing`;原「前一月」整月自動重取已不存在,F14 第 4 段).前提:來源於資料當日公布(台北次月首日起取得之月視為完整).
- 空回應:當月為 `transient`(不寫);已結束之月為 `unconfirmed` 記號(記入 missing;recheckMissing 重驗;G2);代號打錯者各已結束之月皆成記號(G7:可見而不靜默).
- 由底層提供而於期交所資料集證明:刪除或損壞之中間月補抓(G1,F4)、某月失敗續抓他月(G3,F6)、少列不覆蓋(依鍵;G13,F7)、`refetchDays` 之月與 `refetchRecent` 之最近 N 月重取(§4 第 7 點,F12).
- 站點:`src/sources/taifex/adapters.mjs`、`src/days.mjs`.測試:K2~K4(K3 開放之邊界:月末台北 23:59:59.999 與次月 00:00)、K7~K9(月份序列、請求範圍、可查窗與月末;TX-DAY-1);F3~F9、F12、F14(其後整月未存仍補重取;位元組相同只更新表頭;少列者維持開放;月後首取之記號不自動重驗)、F15(離窗月之壞檔與窗切入之月中存檔).

### TX-SRC-TAIFEX-5 鉤子(w-dwdata-source 之契約)

- 每「資料集 × 代號」一個 `defineAdapter`(依代號建一次並共用,使同報表之資料集合為一組):`source` `'taifex'`、`clock` 台北、`fmt` `'raw'`(本體為回應原樣:Big5 之 CSV 或提示頁)、`commit` `'replace'`、`keysOf` 為各列之身分鍵(期貨行情 `日期|月份|時段`、三大法人 `日期|商品|身份別`,重複者加 `#k`),與 codes 無關;`classifyStatus` 處理 520;節制鍵為主機(與證交所各自停抓,F10);`isUnitKey` 用 wsemi `ismonth`.
- 測試:K1(`checkAdapterContract` 含負對照)、K2、K5;F10.

### TX-SRC-TAIFEX-6 主力月份連續日線(`aggregateFutures`;tx820 G4、G16;§4 第 4 點)

- 只取一般時段之單一月份;每日之開高低收取成交量最大之月份(開高低收皆須大於 0;量之 null 以 0 計,平手取到期較早之月份,再平手取開高低收較小者——與列序無關;實查之來源同日依月份遞增,故與使用端既有之彙整一致);量與未沖銷量為各單一月份之合計(null 以 0 計;同日同月份之重複列照計,同使用端既有之彙整;實查之重複列只見於價差,不計入);合計不大於 0 之日略過;無 `opt.session`(盤後之未沖銷量來源恆為 `-`,G4);輸入不合即拋(訊息不帶輸入值);陣列之空洞不是列,同以 `invalid rows: must be an array of rows of the futures dataset` 拒絕(檢查須用會走訪空洞者如 `findIndex`;`every`、`some` 略過空洞).
- 站點:`src/sources/taifex/aggregate.mjs`.測試:`unit-taifexAggregate` G1~G8;`api-taifex` F11.

### TX-PKG-1 標準檔

- `package.json`(dependencies 為 wsemi 與 w-dwdata-source)、`toolg/`(`gDistRollup.mjs` 之 externals 含 `crypto`)、`.gitignore`(含 `CLAUDE*.md`,不含 `!CLAUDE.md`)、`.jsdoc`、`script.txt` 依主控之〈自有套件之發布與建置腳本〉;`script.txt` 為使用者維護之列序,agent 不改.

## 已知限制

見 README〈Known limitations〉:頻率上限與封鎖之回應未實測;欄組只知實測之日(他期之組合為格式未知,記入 failed);換 `opt.endpoint` 即全部重抓(表頭記端點);已快取之月之交易日曆不重驗(除非 `refetchDays` 指到該月);跨行程之寫者須唯一;`stop` 不中止進行中之請求.期交所:表單非正式介面,`down_type` 之他值、他種報表與期貨行情之 `all` 不收;三大法人只供 3 年,離窗前未存之月無法再取(月中取得而至窗切入該月才再存者,較短之回應缺離窗之日而 `shrunk`,無法補齊,至整月離窗;明確以 `dayStart` 涵蓋之離窗月列入 `unavailable`,壞檔列 `unrepaired`);代號打錯者每個已結束之月寫一個記號(請先以 `downloadData` 確認代號).

## 破壞性變更紀錄

- 2027-01-02(1.0.23 發布後;底層 1.0.28):期交所之本體不以換行結尾、三大法人缺身份別者由合格改為 `truncated`(重試,用盡為 `unknownFormat`),已存如此之月 `readData` 拒絕、`saveData` 重抓;證交所某數值欄全部無法辨認者由全為 null 照收改為 `unknownFormat`;`opt.debug` 時對部分無法辨認者提示;交易時段為物件原型上之屬性名者由收改拒;`-0` 改為 0;`opt.fdData` 最末段之無效字元與孤立代理碼元於入口以 `opt.fdData` 之名稱拒絕(`syncData` 於建立時拋);工作目錄含純空白之資料夾時之訊息改指 `opt.fdData`;資料集與 `symbol` 不是單一指定亦不是可讀之陣列者,訊息改為含 `, or a non-empty array of them` 之一句.使用端之作法見 README〈Breaking changes〉.
- 2026-12-30(1.0.22 發布後;tx1794,底層 1.0.26):壞檔而本體仍可解析、來源無資料者由 `shrunk`(`anomaly`)改記 `failed` 之 `unrepaired`;`syncData` 之 `stop()` 後再 `run()`、`syncDone` 回調內 `run()` 立即開新輪(原為 `syncSkip` 後等同步間隔);`gate`、`attempt` 回調內 `stop()` 者該次不送出;`opt.fdData` 之純空白段與 Windows 之無效名稱於連網前拒絕(原於下載後 `saveError`),讀取之警告文字改變;只含全形空白之 `name` 拒絕,空白者之訊息改變;`opt.onTrace` 不是函數者於 `debug` 時警告;`aggregateFutures` 遇空洞改為固定訊息.使用端之作法見 README〈Breaking changes〉.
- 2026-12-03(1.0.3 發布後;日期運算改用 wsemi,第 846 項):公開介面與正常輸入之行為不變(改前 dist 與改後 dist 之請求序列、結果與讀回之列相同);差異只在本套件正常運作寫不出之邊界——年份 0000~0099 之月末依該年之曆(原對映為 19xx):本套件不寫出此類月檔(期貨行情夾至首日、三大法人窗外不送出),手工放入者其跨月之列由「收」改為「檔案不合格」(`readData` reject);迄月 9999-12 之月份序列不再多列(原多列約 108 萬個月);內部檔 `src/days.mjs` 刪除 `monthsOf`、`lastDayOf`、`addDays`、`addMonths`、`addYears`,`src/sources/twse/calendar.mjs` 不再轉出前二者.
- 2026-12-03(1.0.1 發布後;改用 w-dwdata-source 1.0.2):`failed` 每筆多 `request`;期交所之月改依取得時刻判開放(原「當月與前一月」皆重取;前一月之無資料記號不再自動重驗);同一次呼叫(同一台北日)之各報表共用交易日曆(含失敗),紀錄多 `req[YYYY-MM]`;`readData` 遇只有本體之單位 reject(原靜默略過);壞檔而來源無資料可寫記 `unrepaired` 並保留(原以無資料記號覆寫);`opt.timeGrace` 收任意非負安全整數;`onTrace` 之 `unit` 多狀態 `refreshed`、單位迴圈之 `halt` 另帶 `req`、`request`.
- 2026-12-03(未發布前;第 2 輪之 b):加期交所之 `futures`、`instFutures`、`opt.endpoint.taifex`、入口之 `aggregateFutures`;資料集之錯誤訊息列出新資料集;`opt.endpoint` 之錯誤訊息之鍵為 `'twse', 'taifex'`.
- 2026-12-03(未發布前;改接 w-dwdata-source):`opt.timeInterval` → `opt.timeRequestGap`;`opt.proxy` 給了即拒;表頭 v1 → v2(`origin` → `endpoint`,加 `fmt`、`sha256`;舊檔一律重抓);`shrunk` 改 `{ nOld, nNew, nLost }`;`status` 加 `'anomaly'`;結果加 `added`、`changed`、`notInResponse`、`nUnchanged`、`haltedKeys`、`stopped`;交易日曆之失敗記於所列之報表(kind 冠 `calendar-`);交易日曆之快取改為 `<YYYY-MM>.json`;`readData` 之壞檔訊息改為底層之固定訊息.

## 測試清單(測試檔 → 案)

| 檔 | 案 | 規則 |
|---|---|---|
| `test/unit-twseReports.test.mjs` | U1~U14 | TX-SRC-TWSE-1~3、5 |
| `test/unit-twseAdapters.test.mjs` | H1~H8 | TX-API-1;TX-DAY-1;TX-LOOKUP-1;TX-SRC-TWSE-1~6 |
| `test/api-twse.test.mjs` | A1~A27 | TX-API-1~2;TX-SRC-TWSE-2~5 |
| `test/api-entrances.test.mjs` | E1~E16 | TX-API-1、TX-API-3、TX-API-4;TX-SRC-TWSE-2 |
| `test/unit-rootOf.test.mjs` | R1~R3 | TX-API-4 |
| `test/unit-taifexParse.test.mjs` | T1~T16 | TX-DAY-1;TX-LOOKUP-1;TX-SRC-TAIFEX-1~4 |
| `test/unit-taifexAggregate.test.mjs` | G1~G8 | TX-SRC-TAIFEX-6 |
| `test/unit-taifexAdapters.test.mjs` | K1~K9 | TX-DAY-1;TX-SRC-TAIFEX-1、2、4、5 |
| `test/api-taifex.test.mjs` | F1~F18 | TX-API-1、2;TX-SRC-TAIFEX-1~6 |

合計 119 案(證交所與介面 68、期交所 51).期交所之夾具為實查之回應(`test/fixtures/taifex-*.csv`,以 UTF-8 存、測試時以 `test/tools/big5.mjs` 還原為 Big5);假期交所 `test/tools/fakeTaifex.mjs` 對起日晚於迄日或在未來之請求記入 violations,`api-taifex` 結束時斷言為空.骨架類之測試(第一輪之 `unit-core` K1~K7、`api-core` B1~B7)已由 w-dwdata-source 自帶之測試涵蓋(對照見 `sgud/state/state.md`).
