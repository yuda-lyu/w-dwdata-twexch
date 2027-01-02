import addYear from 'wsemi/src/addYear.mjs'
import getMonthLastDay from 'wsemi/src/getMonthLastDay.mjs'
import getTimeBetween from 'wsemi/src/getTimeBetween.mjs'
import ismonth from 'wsemi/src/ismonth.mjs'
import { defineAdapter, fixedOffsetClock } from 'w-dwdata-source/src/WDwdataSource.mjs'
import { monthOf, maxDay, minDay } from '../../days.mjs'
import { readAlert, toSlash } from './csv.mjs'
import { parseFutures } from './futures.mjs'
import { parseInstitutional } from './institutional.mjs'


//adapters, 期交所之鉤子(w-dwdata-source之defineAdapter; 契約見該套件sgud/rule/rulebook_contract.md): 單位為「資料集 × 代號 × 月」(每月一檔, 依年分桶), 本體為回應之原樣(Big5之CSV或提示頁; fmt為'raw'), 依鍵提交為'replace'(鍵為各列之身分; 新鍵集須涵蓋舊鍵集才寫, 來源回較少之列時不覆蓋, G13)
//請求: POST表單, 每單位一請求, 範圍為該月(夾在最早日或可查窗之起日與台北之今日之間); 起日晚於迄日或起日在未來時來源約40秒後回HTTP 520, 故送出前即驗範圍(不合者不送出, 記為invalid), 520亦歸不重試之badRequest
//開放中之單位: 已存之本體取得於該月結束之前者(isOpen依已存狀態之取得時刻; 月中取得之月於月後重取並依鍵提交; 該月結束後取得者即完成); 空回應: 當月為transient(不寫), 已過之月為unconfirmed(記號, 記入missing, recheckMissing重驗; G2), 三大法人超出可查窗為outOfWindow(不送出, 記入unavailable)


let SOURCE = 'taifex'


//ENDPOINT, 期交所之下載端點之共同前綴(opt.endpoint之taifex)
let ENDPOINT = 'https://www.taifex.com.tw/cht/3/'


//CLOCK, 台北之時鐘(UTC+8, 無日光節約)
let CLOCK = fixedOffsetClock(480)


//FUTURES_FIRST, 期貨行情各代號之首個交易日(2026-12-02實測: TX之首日1998-07-21, MTX之首日2001-04-09; 更早之月份來源回僅表頭之CSV); 未列之代號自FUTURES_EARLIEST起
let FUTURES_FIRST = { TX: '1998-07-21', MTX: '2001-04-09' }
let FUTURES_EARLIEST = '1998-07-21'


//INST_WINDOW_YEARS, 三大法人之可查範圍: 來源只供台北之今日前推3年(2026-12-02實測: 起日2023-12-01被拒'日期時間錯誤 DateTime error'、2023-12-02可; 滾動窗), 更早之月份無法再取得, 故須持續存檔
let INST_WINDOW_YEARS = 3


//PATHS, 各資料集之端點路徑
let PATHS = { futures: 'futDataDown', instFutures: 'futContractsDateDown' }


//firstOfFutures, 期貨行情某代號之最早日
let firstOfFutures = (code) => (Object.prototype.hasOwnProperty.call(FUTURES_FIRST, code) ? FUTURES_FIRST[code] : FUTURES_EARLIEST)

//windowStartOf, 三大法人於某日(台北之今日)之可查範圍之起日
let windowStartOf = (today) => addYear(today, -INST_WINDOW_YEARS)


/**
 * 回應本體之分類(內部使用；交w-dwdata-source之env.fetch)：CSV而合格者依列數為'ok'或'empty'(僅表頭)；提示頁'查無資料'為'empty'，'日期時間錯誤'為'empty'(交由obtain依可查窗判斷)或'badRequest'(dateIsEmpty為false者)，其餘之提示頁為'badRequest'；非CSV亦非提示頁(空本體、他種HTML；疑似封鎖頁)為'invalidResponse'(重試；用盡即停抓該主機)；截斷(不以換行結尾、某列之欄數少於應有、三大法人某日某商品之身份別不全)為'unknownFormat'而重試(用盡只該月失敗、不停抓，以免單月之壞回應擋住其後各月)；表頭不是已知之欄組或列不合格為'unknownFormat'(不重試)。
 *
 * @function classifyBody
 * @param {Buffer} body - 回應本體
 * @param {Function} parse - (body) => parseFutures或parseInstitutional之回傳(只驗)
 * @param {Boolean} dateIsEmpty - '日期時間錯誤'是否歸'empty'
 * @returns {Object} 回傳 { kind, retry, code, result }
 */
let classifyBody = (body, parse, dateIsEmpty) => {
    let p = parse(body)
    if (p.ok) {
        return p.n > 0 ? { kind: 'ok', retry: false, code: null, result: p } : { kind: 'empty', retry: false, code: null, result: { empty: 'noData' } }
    }
    if (p.why === 'notCsv') {
        let msg = readAlert(body)
        if (msg === null) {
            return { kind: 'invalidResponse', retry: true, code: 'notCsv', result: null }
        }
        if (msg.includes('查無資料')) {
            return { kind: 'empty', retry: false, code: null, result: { empty: 'noData' } }
        }
        if (msg.includes('日期時間錯誤')) {
            return dateIsEmpty ? { kind: 'empty', retry: false, code: null, result: { empty: 'dateError' } } : { kind: 'badRequest', retry: false, code: 'dateError', result: null }
        }
        return { kind: 'badRequest', retry: false, code: 'alert', result: null }
    }
    if (p.why === 'truncated') {
        return { kind: 'unknownFormat', retry: true, code: 'truncated', result: null }
    }
    return { kind: 'unknownFormat', retry: false, code: p.why, result: null }
}


//classifyStatus, HTTP 520(來源對起日晚於迄日或起日在未來之回應)不重試
let classifyStatus = (status) => (status === 520 ? { kind: 'badRequest', retry: false, code: 'HTTP520' } : null)


//isMarkerBody, 無資料記號之本體: 僅表頭之CSV或'查無資料'之提示頁
let isMarkerBody = (body, parse) => {
    let p = parse(body)
    if (p.ok) {
        return p.n === 0
    }
    if (p.why !== 'notCsv') {
        return false
    }
    let msg = readAlert(body)
    return msg !== null && msg.includes('查無資料')
}


//fetchedDayOf, 表頭或已存狀態之取得時刻之台北日期(無效者null)
let fetchedDayOf = (head) => {
    let t = head && typeof head.fetchedAt === 'string' ? Date.parse(head.fetchedAt) : NaN
    return Number.isFinite(t) ? CLOCK.dayOf(t) : null
}


//isOpenUnit, 開放中之月(底層之isOpen): 已存之本體之取得日(台北)不晚於該月末日者, 該月其後之列可能未含, 故重取; 取得時刻不明者(未存、壞檔)亦開放
let isOpenUnit = (unit, env, stored) => {
    let day = fetchedDayOf(stored)
    return day === null || day <= getMonthLastDay(unit.key)
}


/**
 * 建立某資料集某代號之鉤子(內部使用)。
 *
 * @function makeAdapter
 * @param {String} dataset - 'futures'或'instFutures'
 * @param {String} code - 已檢測之代號(大寫)
 * @returns {Object} 回傳defineAdapter之回傳
 */
let makeAdapter = (dataset, code) => {
    let isFut = dataset === 'futures'
    let parse = isFut ? parseFutures : parseInstitutional

    //firstOf, 某次之最早可請求之日(期貨行情為代號之首日; 三大法人為可查窗之起日)
    let firstOf = (today) => (isFut ? firstOfFutures(code) : windowStartOf(today))

    //parseOf, 某單位之解析(範圍: 該月之首日至末日, 不晚於upTo)
    let parseOf = (body, key, upTo, convert) => {
        let to = upTo === null ? getMonthLastDay(key) : minDay(getMonthLastDay(key), upTo)
        return parse(body, { code, from: `${key}-01`, to, convert })
    }

    //listUnits: 範圍夾在[最早日, 今日]內之各月(三大法人之起日預設為可查窗之起日; 給了更早之起日者, 窗外之月由obtain記為outOfWindow而不送出)
    let listUnits = async (env) => {
        let first = isFut ? firstOfFutures(code) : null
        let from = env.from !== null ? env.from : firstOf(env.today)
        if (first !== null) {
            from = maxDay(from, first)
        }
        let to = env.to !== null && env.to < env.today ? env.to : env.today
        let units = from > to ? [] : getTimeBetween(monthOf(from), monthOf(to), 'months').map((key) => ({ key }))
        return { units, failed: [], pending: 0 }
    }

    //obtain: 每單位一請求(範圍為該月夾在最早日與今日之間; 送出前驗範圍, 不送出起日晚於迄日或在未來之請求)
    let obtain = async (unit, env) => {
        let key = unit.key
        let first = firstOf(env.today)
        if (getMonthLastDay(key) < first) {
            return isFut ? { kind: 'invalid' } : { kind: 'empty', result: { empty: 'window' } }
        }
        let ts = maxDay(`${key}-01`, first)
        let te = minDay(getMonthLastDay(key), env.today)
        if (ts > te) {
            return { kind: 'invalid' } //不送出(來源對起日晚於迄日或在未來者回HTTP 520)
        }
        let form = isFut ? { down_type: '1', commodity_id: code, queryStartDate: toSlash(ts), queryEndDate: toSlash(te) } : { queryStartDate: toSlash(ts), queryEndDate: toSlash(te), commodityId: code === 'ALL' ? '' : code }
        let req = { method: 'POST', url: `${env.endpoint}${PATHS[dataset]}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() }
        let r = await env.fetch(req, (body) => classifyBody(body, (b) => parse(b, { code, from: ts, to: te, convert: false }), !isFut))
        if (r.kind === 'ok') {
            return { kind: 'ok', body: r.body }
        }
        if (r.kind === 'empty') {
            if (r.result.empty === 'dateError') {
                //三大法人: 起日恰為可查窗之起日者(窗之邊界於來源與本機之日界有差)為窗外; 其餘為請求不合(不應發生)
                return ts === first ? { kind: 'empty', result: { empty: 'window' } } : { ...r, kind: 'badRequest', code: 'dateError' }
            }
            return { kind: 'empty', result: { empty: key === monthOf(env.today) ? 'transient' : 'noData' }, body: r.body }
        }
        return r
    }

    //checkStored: state為'data'者須為合格之CSV(表頭為已知之完整欄組、各列之日期在該月內且不晚於取得之日、代號或商品相符)且至少一列; 記號('unconfirmed')者須為僅表頭之CSV或'查無資料'之提示頁
    let checkStored = (body, head, unit, codes) => {
        if (head.state === 'data') {
            let p = parseOf(body, unit.key, fetchedDayOf(head), codes === null)
            return p.ok && p.n > 0 ? { ok: true, parsed: p } : { ok: false, parsed: null }
        }
        if (head.state === 'unconfirmed') {
            return { ok: isMarkerBody(body, (b) => parseOf(b, unit.key, null, false)), parsed: null }
        }
        return { ok: false, parsed: null }
    }

    //rowsOf: 依範圍裁切(各列之time為台北之日期)
    let rowsOf = (parsed, ds, range) => {
        let from = range && range.from ? range.from : null
        let to = range && range.to ? range.to : null
        return parsed.rows.filter((r) => {
            let d = r.time.slice(0, 10)
            return (from === null || d >= from) && (to === null || d <= to)
        })
    }

    return defineAdapter({
        source: SOURCE,
        dir: [dataset, code],
        bucketOf: (key) => key.slice(0, 4),
        datasets: [dataset],
        clock: CLOCK,
        fmt: 'raw',
        commit: 'replace',
        keysOf: (parsed) => parsed.keys,
        listUnits,
        unitKeyOfDay: (day) => monthOf(day),
        isUnitKey: (key) => ismonth(key),
        isOpen: isOpenUnit,
        obtain,
        classifyEmpty: (unit, er) => {
            if (er.empty === 'transient') {
                return 'transient'
            }
            if (er.empty === 'window') {
                return 'outOfWindow'
            }
            return 'unconfirmed'
        },
        checkStored,
        isMissing: (parsed) => parsed.n === 0,
        rowsOf,
        classifyStatus,
    })
}


//ADAPTERS, 已建立之鉤子(資料集與代號 → 鉤子; 同代號共用同一物件, 使同報表之資料集合為一組)
let ADAPTERS = new Map()

/**
 * 取得某資料集某代號之鉤子(內部使用；代號須已檢測)。
 *
 * @function adapterOf
 * @param {String} dataset - 'futures'或'instFutures'
 * @param {String} code - 代號
 * @returns {Object} 回傳鉤子
 */
let adapterOf = (dataset, code) => {
    let k = `${dataset}/${code}`
    let a = ADAPTERS.get(k)
    if (a === undefined) {
        a = makeAdapter(dataset, code)
        ADAPTERS.set(k, a)
    }
    return a
}


//checkFuturesCode, 期貨行情之代號: 字母開頭、1~6位英數字(大小寫皆可, 轉大寫); 不收'ALL'(來源之'all'為全部商品, 單日逾2,000列); 不合回null
let checkFuturesCode = (v) => {
    let c = typeof v === 'string' ? v.toUpperCase() : ''
    return /^[A-Z][A-Z0-9]{0,5}$/.test(c) && c !== 'ALL' ? c : null
}

//checkInstCode, 三大法人之商品代號: 1~8位英數字(大小寫皆可, 轉大寫), 'ALL'為全部商品(來源之commodityId為空字串); 不合回null
let checkInstCode = (v) => {
    let c = typeof v === 'string' ? v.toUpperCase() : ''
    return /^[A-Z0-9]{1,8}$/.test(c) ? c : null
}


export { SOURCE, ENDPOINT, CLOCK, FUTURES_FIRST, FUTURES_EARLIEST, INST_WINDOW_YEARS, classifyBody, classifyStatus, makeAdapter, adapterOf, checkFuturesCode, checkInstCode }
