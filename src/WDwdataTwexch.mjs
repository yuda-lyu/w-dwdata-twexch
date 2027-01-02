import getOptReader from 'wsemi/src/getOptReader.mjs'
import {
    runSave, runDownload, runRead, createSync,
    readerOf, rejectOpt, rejectProxy, readRun, readEndpoints, readFdWrite, readFdRead, readDayRange, readRefetch, checkName, checkTimes,
    RUN_KEYS, SAVE_KEYS
} from 'w-dwdata-source/src/WDwdataSource.mjs'
import runtime from './runtime.mjs'
import { SOURCES, parseTargets } from './datasets.mjs'
import rootOf from './rootOf.mjs'
import aggregateFutures from './sources/taifex/aggregate.mjs'


//WDwdataTwexch, 臺灣各交易所公開日報(籌碼、期貨)之下載、落檔與續抓(入口): 證交所之instStock、instMarket、marginStock、marginMarket, 期交所之futures(期貨每日交易行情)、instFutures(三大法人-區分各期貨契約); 請求、單位迴圈與存檔、同步、選項之讀取由家族共用底層w-dwdata-source提供, 各來源之鉤子在src/sources/<來源>/


let PKG = 'w-dwdata-twexch'


//LABEL, 同步之紀錄之固定詞彙(代號; 不放資料名稱, dspec V20⑦)
let LABEL = 'w-dwdata-twexch'


let ENDPOINT_DEFAULTS = Object.fromEntries(Object.entries(SOURCES).map(([k, v]) => [k, v.endpoint]))


//RUN_DEFAULTS, 執行參數之預設(來源所給; 其餘由底層定): 同主機任兩次請求之送出相隔3000毫秒(證交所對過密之請求會暫時封鎖)、單一請求逾時30秒、公布寬限24小時(某日自台北00:00起算, 即次日起; 融資融券於當日17:14仍未公布, 2026-12-02實測)
let RUN_DEFAULTS = { timeRequestGap: 3000, timeRequest: 30000, timeGrace: 24 * 3600 * 1000, userAgent: 'Mozilla/5.0' }
let SYNC_DEFAULTS = { ...RUN_DEFAULTS, timeSyncInterval: 6 * 3600 * 1000 }


//各入口所讀之opt之鍵(快照之範圍)
let DOWNLOAD_KEYS = ['proxy', 'endpoint', ...RUN_KEYS]
let SAVE_ALL_KEYS = [...SAVE_KEYS, ...RUN_KEYS]
let READ_KEYS = ['fdData', 'dayStart', 'dayEnd', 'debug', 'funLog']


//RE_SYMBOL, 個股之代號: 4~6位數字接可選之1個字母, 可帶'.TW'(大小寫皆可; 只收ASCII, 先驗格式再轉大寫)
let RE_SYMBOL = /^([0-9]{4,6}[A-Za-z]?)(\.[Tt][Ww])?$/
let DESC_SYMBOL = 'a TWSE-listed code like \'2330\', \'2330.TW\' or \'00878\''


/**
 * 數值儲存格無法辨認之提示(內部使用)：opt.debug為true時，來源之報表有部分數值儲存格不合數值格式(各列照收而該格為null；全欄皆不合者判格式未知，不經此)者，以選項之警告之同一出口(opt.funLog或console.warn)提示，每個報表至多一次(syncData之各輪合計)；訊息只含報表名與格數之比例，不含內容。
 *
 * @function createNote
 * @param {String} fn - 入口之函數名
 * @param {Function} rd - readerOf之回傳
 * @returns {Function|null} 回傳(report, nInvalid, nCell)之函數，opt.debug不為true者為null
 */
let createNote = (fn, rd) => {
    if (!rd.debug) {
        return null
    }
    let done = new Set()
    return (report, nInvalid, nCell) => {
        if (done.has(report)) {
            return
        }
        done.add(report)
        let w = getOptReader(`${PKG} ${fn}`, { debug: true, funLog: rd.funLog }, { names: { [report]: `twse report[${report}]` }, warned: new Set() })
        w.warn(report, `integers in all number cells (${nInvalid} of ${nCell} cells are not)`, 'null')
    }
}


/**
 * 依資料集分組為報表(內部使用)：同一報表(同來源、同代號)之資料集合為一組，依首次出現之次序。
 *
 * @function groupByReport
 * @param {Array} targets - parseTargets之回傳
 * @param {Function|null} note - createNote之回傳
 * @returns {Array} 回傳 [{ adapter, datasets }]
 */
let groupByReport = (targets, note) => {
    let m = new Map()
    for (let t of targets) {
        let a = t.def.adapterOf(t.code)
        let g = m.get(a)
        if (g === undefined) {
            g = { adapter: note === null ? a : t.def.adapterOf(t.code, note), datasets: [] }
            m.set(a, g)
        }
        g.datasets.push(t.name)
    }
    return [...m.values()]
}


/**
 * saveData與syncData之檢測與快照(內部使用；無效即拋)：opt本身 → opt.proxy → name → dataset → endpoint、fdData、dayStart與dayEnd、refetchDays、refetchRecent、recheckMissing → 執行參數(syncData另有timeSyncInterval)。
 *
 * @function readSave
 * @param {String} fn - 'saveData'或'syncData'
 * @param {*} name - 資料夾名
 * @param {*} dataset - 資料集之指定或其陣列
 * @param {*} opt - 呼叫端之opt
 * @returns {Object} 回傳凍結之設定
 */
let readSave = (fn, name, dataset, opt) => {
    let rd = readerOf(PKG, fn, opt, SAVE_ALL_KEYS)
    rejectOpt(rd)
    rejectProxy(rd)
    checkName(name)
    let targets = parseTargets(dataset, true)
    let endpoints = readEndpoints(rd, ENDPOINT_DEFAULTS)
    let fdData = readFdWrite(rd)
    let { dayStart, dayEnd } = readDayRange(rd)
    let rf = readRefetch(rd)
    let run = readRun(rd, fn === 'syncData' ? SYNC_DEFAULTS : RUN_DEFAULTS)
    return Object.freeze({ targets, endpoints, root: rootOf(fdData, name), dayStart, dayEnd, ...rf, run, note: createNote(fn, rd) })
}


/**
 * 依設定補抓並存檔一次(內部使用，供saveData與syncData之各輪)：各報表依序經底層之runSave。
 *
 * @async
 * @function saveWithSettings
 * @param {Object} s - readSave之回傳
 * @param {Object} [signal=null] - createSync之各輪所給之 { stopped(), onStop(cb), onTrace }
 * @param {Object} [timers=runtime.timers] - 時鐘(syncData於建立時取一次，各輪與排程同一個)
 * @returns {Promise} resolve回傳底層之結果物件(見saveData)
 */
let saveWithSettings = (s, signal = null, timers = runtime.timers) => {
    return runSave(groupByReport(s.targets, s.note), {
        root: s.root,
        rootName: 'opt.fdData',
        endpoints: s.endpoints,
        from: s.dayStart,
        to: s.dayEnd,
        refetchDays: s.refetchDays,
        refetchRecent: s.refetchRecent,
        recheckMissing: s.recheckMissing,
        run: s.run,
        timers,
    }, signal)
}


/**
 * 檢測readData之代號(內部使用)：個股之資料集須為代號字串或非空之代號陣列(各為4~6位數字接可選之1個字母，可帶'.TW'，轉大寫且去後綴；陣列之每個元素只讀一次，去重複保留首次之次序，元素之訊息帶索引)；全市場之資料集與依代號之資料集(期交所；代號在資料集之指定內)須為undefined或null。不合即拋(不帶輸入值)。
 *
 * @function checkSymbol
 * @param {String} scope - 'stock'、'market'或'code'
 * @param {*} symbol - 代號、代號陣列或null
 * @returns {Object} 回傳 { codes, many }
 */
let checkSymbol = (scope, symbol) => {
    if (scope === 'market' || scope === 'code') {
        if (symbol !== undefined && symbol !== null) {
            throw new Error(scope === 'market' ? 'invalid symbol: must be null or undefined for a market-wide dataset' : 'invalid symbol: must be null or undefined for a dataset given with a code (give the code in { dataset, code })')
        }
        return { codes: null, many: false }
    }
    let isSymbol = (s) => typeof s === 'string' && RE_SYMBOL.test(s)
    let codeOf = (s) => RE_SYMBOL.exec(s)[1].toUpperCase()
    if (typeof symbol === 'string') {
        if (!isSymbol(symbol)) {
            throw new Error(`invalid symbol: must be ${DESC_SYMBOL}`)
        }
        return { codes: [codeOf(symbol)], many: false }
    }
    let rd = getOptReader(PKG, { symbol }, { names: { symbol: 'symbol' } })
    let arr = rd.strictArr('symbol', rd.REQUIRED, { check: isSymbol, desc: DESC_SYMBOL, min: 1 }, `${DESC_SYMBOL}, or a non-empty array of them`)
    return { codes: [...new Set(arr.map(codeOf))], many: true }
}


/**
 * 建立臺灣各交易所公開日報之下載、存檔(續抓)、同步與讀取之函數。
 *
 * @returns {Object} 回傳物件 { downloadData, saveData, syncData, readData, aggregateFutures }
 * @example
 *
 * import WDwdataTwexch from 'w-dwdata-twexch'
 *
 * let wd = WDwdataTwexch()
 * let res = await wd.saveData('twse', ['instStock', 'marginMarket'], { dayStart: '2026-11-02' })
 * console.log(res.status, res.nSaved, res.failed)
 * let r = await wd.readData('twse', 'instStock', '2330', { dayStart: '2026-11-02' })
 * console.log(r.rows[0], r.missingDays)
 *
 */
let WDwdataTwexch = () => {

    /**
     * 下載指定資料集於期間(含兩端，台北之日期)內各交易日之資料(不存檔)。證交所之資料集：公開報表(只含上市；網頁資料介面，無服務保證)，只送出日期，不需金鑰；交易日取自證交所之每月市場成交資訊(每月一個請求)，再逐交易日請求一次報表(長歷史請用saveData)；只請求已過公布寬限之日(opt.timeGrace，預設次日起)。期交所之資料集({ dataset: 'futures'或'instFutures', code })：每月一個POST請求(範圍為該月夾在代號之首日或三大法人之可查窗(今日前推3年)與今日之間；不送出起日晚於迄日或在未來之請求)，回應為Big5之CSV，含今日已公布之列(不用opt.timeGrace)；三大法人在可查窗外之月不請求、無列。
     * 回傳：成功時為各列之陣列(依日期遞增；個股之資料集每日每檔一列，全市場之資料集每日一列；各列之time為'YYYY-MM-DDT00:00:00')；任一單位失敗(重試後仍失敗、回應格式未知、被來源拒絕、交易日曆失敗)時為undefined；經請求而失敗者以console.log印出報表、單位與分類(交易日曆之請求之單位印為list，另以req[YYYY-MM]標示月份)，先前之執行所設之停抓(限流、封鎖等)尚在冷卻而本次未送出者，同一次執行、同一主機至多印一列(kind[notRequested]、attempts[0])；其他未經請求之失敗(如已過完之月之交易日曆無資料或無交易日)不印出；必須參數或嚴格鍵無效時reject(先於任何連網，訊息不帶輸入值)。來源回無資料之日不產生列。
     *
     * @async
     * @function downloadData
     * @param {String|Object} dataset - 資料集：證交所之'instStock'(三大法人買賣超，個股，股)、'instMarket'(三大法人買賣金額，全市場，元)、'marginStock'(融資融券，個股，交易單位)、'marginMarket'(信用交易統計，全市場，交易單位與仟元)，或物件 { dataset }；期交所須帶代號：{ dataset: 'futures', code: 'TX' }(期貨每日交易行情；代號為字母開頭之1~6位英數，不收'ALL')、{ dataset: 'instFutures', code: 'TXF' }(三大法人-區分各期貨契約；代號為1~8位英數或'ALL')；欄位見README
     * @param {String} timeStart - 起日(含)'YYYY-MM-DD'；早於該資料集(或代號)之最早日者自最早日起
     * @param {String} timeEnd - 迄日(含)'YYYY-MM-DD'，不得早於timeStart；晚於台北之今日者至今日止
     * @param {Object} [opt={}] - 可選參數，須為一般物件(undefined與null視為未給；非一般物件即拒)
     * @param {Object} [opt.endpoint] - 各來源之網址 { twse: 'https://www.twse.com.tw/rwd/zh/', taifex: 'https://www.taifex.com.tw/cht/3/' }(供測試或鏡像；可只給其一)；給了而無效即拒
     * @param {*} [opt.proxy] - 不支援，給了即拒(家族之一致處置)
     * @param {Integer} [opt.timeRequestGap=3000] - 對同一主機任兩次請求之送出之最短間隔毫秒數(同一行程內；以主機為鍵)，無效改用預設
     * @param {Integer} [opt.retryTimes=3] - 重試次數，無效改用預設；opt.timeRetry(1000)、opt.timeRetryMax(60000)、opt.timeRequest(30000)同
     * @param {Integer} [opt.timeGrace=86400000] - 證交所：某日之資料自該日台北00:00起算經過此毫秒數才請求(預設24小時)，無效改用預設；期交所不用
     * @param {String} [opt.userAgent='Mozilla/5.0'] - User-Agent，無效改用預設
     * @param {Boolean} [opt.useShowLog=false] - 是否印出進度，無效改用預設
     * @param {Function} [opt.onTrace=null] - 觀察回調(凍結之事件物件；事件見w-dwdata-source)
     * @param {Boolean} [opt.debug=false] - 為true時，執行參數無效而改用預設者，以及證交所之報表有部分數值儲存格無法辨認者(該格為null；每次呼叫每個報表至多提示一次，只含報表名與格數)，經opt.funLog或console.warn警告
     * @param {Function} [opt.funLog=null] - 警告之輸出函數(訊息、{ fn, reason, key })，未給或非函數者用console.warn
     * @returns {Promise} 回傳Promise，resolve回傳各列之陣列或undefined
     */
    let downloadData = async (dataset, timeStart, timeEnd, opt) => {
        let rd = readerOf(PKG, 'downloadData', opt, DOWNLOAD_KEYS)
        rejectOpt(rd)
        rejectProxy(rd)
        let t = parseTargets(dataset, false)[0]
        checkTimes(timeStart, timeEnd)
        let endpoints = readEndpoints(rd, ENDPOINT_DEFAULTS)
        let run = readRun(rd, RUN_DEFAULTS)
        let adapter = t.def.adapterOf(t.code, createNote('downloadData', rd))
        let d = await runDownload(adapter, { endpoint: endpoints[adapter.source], from: timeStart, to: timeEnd, dataset: t.name, run, timers: runtime.timers })
        return d.ok ? d.rows : undefined
    }

    /**
     * 補抓指定資料集所用之報表自起日至今(或opt.dayEnd)之各交易日並逐日存檔(經w-dwdata-source之runSave)：<opt.fdData>/<name>/twse/<報表>/<YYYY>/<YYYY-MM-DD>.body.gz(來源回應之原樣位元組以gzip壓縮)與同名之.head.json(表頭：來源、報表、日期、狀態、本體之編碼、端點、取得時刻、本體之位元組數與SHA-256)；交易日曆(已過完之月)以回應之原樣快取於<…>/twse/FMTQIK/<YYYY>/<YYYY-MM>.json，同一次呼叫、同一台北日之各報表共用同一月之交易日曆(只請求一次)。marginStock與marginMarket共用MI_MARGN之檔(以陣列同時給定時只請求一次)。
     * 期交所之資料集每代號每月一檔：<opt.fdData>/<name>/taifex/<futures或instFutures>/<代號>/<YYYY>/<YYYY-MM>.body.gz(回應原樣：Big5之CSV，或無資料記號之提示頁)與.head.json；取得於該月結束(台北)之前之月(開放中)下次重取並依鍵提交(月後重取而位元組相同只更新表頭)，存有月結束後取得之檔後即略過；重取少列者不覆蓋(shrunk)，開放中之月維持開放(每次呼叫重取至來源涵蓋或刪除該月之兩檔)，以refetch重取之已結束月不受此限；寫於月後之無資料記號不自動重驗(recheckMissing)；已結束之月之空回應寫無資料記號(state為'unconfirmed'，記入missing)，當月者不寫(計入nPending)；三大法人在可查窗(今日前推3年)外之月不請求、記入unavailable；不送出起日晚於迄日或在未來之請求(來源回HTTP 520)。
     * 已存且正文合格(表頭之雜湊、端點與正文之格式、日期、欄組皆驗)之日不重抓；壞檔、寫到一半之檔、端點不同之檔重抓。已存之檔不合格而來源本次無資料可寫者，不論其本體可否解析，保留原檔、記入failed(kind為'unrepaired')。單日失敗(含格式未知)記入failed、續抓他日，下次呼叫自然補抓；限流或封鎖(含疑似封鎖頁)與連續opt.netFailTimes次連線失敗只停同一主機之後續請求(記為notRequested)。
     * 只請求已過公布寬限之日(opt.timeGrace)；交易日而已過寬限仍無資料者寫無資料記號(state為'unconfirmed')、記入missing，之後不自動重抓(opt.recheckMissing為true時重驗)。依鍵提交:新回應之代號(或列名)未涵蓋既有檔之代號者不覆蓋、記入shrunk;新舊本體相同者不寫(nUnchanged)。
     * 必須參數或嚴格鍵無效即reject(先於任何連網、建夾、寫檔，訊息不帶輸入值)；寫檔失敗記入failed(kind為'saveError'，console只印報表、日期與錯誤碼)。
     *
     * @async
     * @function saveData
     * @param {String} name - 資料名稱分類(資料夾名；單一段之合法檔名)
     * @param {String|Object|Array} dataset - 資料集之指定(同downloadData)或其非空陣列
     * @param {Object} [opt={}] - 可選參數，須為一般物件(undefined與null視為未給；非一般物件即拒)
     * @param {String} [opt.fdData='./data'] - 儲存之根資料夾(寫入目標)；相對路徑依呼叫當時之工作目錄定案；給了而無效即拒(空字串、純空白、含純空白之路徑段、含NUL或孤立之代理碼元；於Windows另含保留名如con、nul，以點或空白結尾之段，以及含控制字元或<>:"|?*之段)
     * @param {String} [opt.dayStart] - 起日'YYYY-MM-DD'，預設為報表之最早日(T86為2012-05-02、BFI82U為2004-04-07、MI_MARGN為2001-01-02)；給了而無效即拒
     * @param {String} [opt.dayEnd] - 迄日'YYYY-MM-DD'(不得早於opt.dayStart)，預設為今日；給了而無效即拒
     * @param {Array} [opt.refetchDays=[]] - 不論已存與否皆重新請求之日(重驗來源之事後更正；其月之交易日曆亦重取)；給了而無效即拒
     * @param {Integer} [opt.refetchRecent=0] - 不論已存與否皆重新請求範圍內最近之此數個交易日；給了而無效即拒
     * @param {Boolean} [opt.recheckMissing=false] - 是否重驗無資料記號之日(及其資料集無列之日)；給了而無效即拒
     * @param {Integer} [opt.netFailTimes=3] - 同一主機連續此數次連線層失敗即停其後續請求(0不停)，無效改用預設
     * 其餘選項(opt.endpoint、opt.proxy與執行參數)同downloadData；opt.onTrace另有'unit'(source、report、unit、state、kind)與'halt'事件。
     * @returns {Promise} 回傳Promise，resolve回傳w-dwdata-source之結果物件 { status, stopped, kind, httpStatus, attempts, halted, haltedKeys, haltedSources, datasets, fd, nSaved, nMarked, nSkipped, nUnchanged, nPending, first, last, added, changed, failed, missing, shrunk, notInResponse, unavailable }：status為'failed'(有失敗之單位)、'anomaly'(無失敗而有shrunk)、'saved'(本次有寫檔)或'upToDate'；fd為<fdData>/<name>之絕對路徑與haltedKeys(主機)為結構欄位，勿整份印入紀錄；first與last為本次寫入資料之單位(計入nSaved者)中最早與最晚者，沒有者為null(只寫無資料記號者不計，其數見nMarked)；failed為 [{ source, report, unit, kind, httpStatus, attempts, request }](request為該失敗所屬請求之呼叫序號，一個請求供多個報表或單位者同號，停抓而未送出者亦有序號，非請求本身結果之失敗如unrepaired、saveError為null；交易日曆之月之失敗之unit為'YYYY-MM'，kind冠'calendar-')；missing為 [{ dataset, unit }]；shrunk為 [{ source, report, unit, nOld, nNew, nLost }](鍵數)；unavailable為超出可查窗之單位
     */
    let saveData = async (name, dataset, opt) => {
        let s = readSave('saveData', name, dataset, opt)
        return saveWithSettings(s)
    }

    /**
     * 建立一個定時同步之任務，定期補抓(同saveData；經w-dwdata-source之createSync)。參數於建立時即檢測(同saveData，無效同步拋錯)並存為快照，其後每輪以同一快照執行。某輪尚未結束時到點之下一輪略過；每輪之失敗只印出(不含資料名稱)，下一輪再試；stop後不再執行，進行中之輪於下一個單位前停止送出請求(重試等待中亦停)，stop後不再呼叫觀察回調。stop後再run即開新輪(不接續被停止之輪)：前一輪尚未結束者，於其結束後立即開始，不並行；於'syncDone'之觀察回調內run者亦立即開新輪。
     *
     * @function syncData
     * @param {String} name - 資料名稱分類，同saveData
     * @param {String|Object|Array} dataset - 資料集之指定或其陣列，同saveData
     * @param {Object} [opt={}] - 可選參數，同saveData，另有
     * @param {Integer} [opt.timeSyncInterval=21600000] - 同步間隔毫秒數(正整數，上限2147483647)，預設6小時，無效改用預設
     * @param {Function} [opt.onTrace=null] - 觀察回調，另有'syncRun'(n)、'syncDone'(n、status、kind)、'syncSkip'(n)
     * @returns {Object} 返回一個控制物件 { run, stop }
     */
    let syncData = (name, dataset, opt) => {
        let s = readSave('syncData', name, dataset, opt)
        let timers = runtime.timers
        return createSync((signal) => saveWithSettings(s, signal, timers), { timeSyncInterval: s.run.timeSyncInterval, label: LABEL, timers, onTrace: s.run.onTrace })
    }

    /**
     * 讀取saveData已存之資料(不連網；非同步逐檔讀取；經w-dwdata-source之runRead)：個股之資料集回傳指定代號之各日之列(依日期遞增；某日該代號不在來源之表內者無該日之列)，全市場之資料集回傳各日之列。各列之time為'YYYY-MM-DDT00:00:00'(台北之日期；與w-dwdata-twstock日線之time同格式，可依time對齊)。
     * missingDays為範圍內已存為無資料記號之日，以及已存而該資料集無列之日(未存之日不列；補抓見saveData)。尚未存檔(資料夾不存在)者回傳空結果；只讀取並檢核範圍內之單位(範圍外之檔不讀不驗)，讀到不合之檔(非saveData所寫、損壞、只有本體而缺表頭、或格式未知)即reject 'invalid data file: ...'(訊息含報表與日期；以saveData重抓即修復，來源無資料可寫時saveData記unrepaired，確認可棄後刪該單位之兩檔)。
     *
     * @async
     * @function readData
     * @param {String} name - 資料名稱分類，同saveData
     * @param {String|Object} dataset - 資料集之指定，同downloadData
     * @param {String|Array|null} symbol - 個股之資料集為代號(如'2330'、'2330.TW'、'00878')或代號陣列(回傳之rows為 { 代號: 各列之陣列 }，代號為去後綴之大寫)；全市場之資料集為null或undefined
     * @param {Object} [opt={}] - 可選參數，須為一般物件(undefined與null視為未給；非一般物件即拒)；只讀下列各鍵與opt.debug、opt.funLog(同downloadData)，不連網故不讀opt.proxy、opt.endpoint
     * @param {String} [opt.fdData='./data'] - 儲存之根資料夾(只供讀取)；相對路徑依呼叫當時之工作目錄定案；給了而無效(空字串、純空白、含純空白之路徑段、含NUL)改用預設(opt.debug時警告)
     * @param {String} [opt.dayStart] - 只讀此日(含)以後，'YYYY-MM-DD'；給了而無效即拒
     * @param {String} [opt.dayEnd] - 只讀此日(含)以前，'YYYY-MM-DD'，不得早於opt.dayStart；給了而無效即拒
     * @returns {Promise} 回傳Promise，resolve回傳 { rows, missingDays }
     */
    let readData = async (name, dataset, symbol, opt) => {
        let rd = readerOf(PKG, 'readData', opt, READ_KEYS)
        rejectOpt(rd)
        checkName(name)
        let t = parseTargets(dataset, false)[0]
        let { codes, many } = checkSymbol(t.def.scope, symbol)
        let { dayStart, dayEnd } = readDayRange(rd)
        let fdData = readFdRead(rd)
        let adapter = t.def.adapterOf(t.code, createNote('readData', rd))
        let r = await runRead(adapter, { root: rootOf(fdData, name), rootName: 'opt.fdData', from: dayStart, to: dayEnd, dataset: t.name, codes: codes === null ? null : new Set(codes) })
        if (codes === null) {
            return { rows: r.rows, missingDays: r.missing }
        }
        let map = new Map(codes.map((c) => [c, []]))
        for (let row of r.rows) {
            map.get(row.code).push(row)
        }
        return { rows: many ? Object.fromEntries(map) : map.get(codes[0]), missingDays: r.missing }
    }

    return {
        downloadData,
        saveData,
        syncData,
        readData,
        aggregateFutures,
    }
}


export default WDwdataTwexch
