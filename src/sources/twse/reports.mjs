import isday from 'wsemi/src/isday.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'


//reports, 證交所公開報表之定義與解析(來源轉接層; 純函數, 不連網、不寫檔): 端點、各報表之路徑與最早日、stat之分類、欄名與列名之對應、各期之完整欄組、數值之解析
//資料口徑(原則3: 遇歧義收嚴、不靜默擇一): 定義不同之欄分鍵(外資、外資及陸資、外陸資(不含外資自營商)各為一組鍵, 不併為同一鍵); 欄名須恰為已知各期之完整欄組之一; 回應之date須存在且與請求相符; 數值超出安全整數、某數值欄之值全部無法辨認者判格式未知


//ENDPOINT, 證交所公開報表之網址(含到rwd/zh/; 非官方API之網頁資料介面, 無服務保證)
let ENDPOINT = 'https://www.twse.com.tw/rwd/zh/'


//REPORTS, 各報表: path為端點之後之路徑, query(ymd)為查詢字串(ymd為'YYYYMMDD'), dayFirst為最早可取之日(2026-12-02實測: 更早者來源回'查詢日期小於…'或無資料)
//T86為三大法人買賣超日報(個股; selectType=ALLBUT0999為全部而不含權證、牛熊證), BFI82U為三大法人買賣金額統計表(全市場), MI_MARGN為融資融券彙總(個股與全市場之信用交易統計; selectType=ALL), FMTQIK為每月市場成交資訊(交易日曆, 每次一個月)
let REPORTS = {
    T86: { path: 'fund/T86', dayFirst: '2012-05-02', query: (ymd) => `date=${ymd}&selectType=ALLBUT0999&response=json` },
    BFI82U: { path: 'fund/BFI82U', dayFirst: '2004-04-07', query: (ymd) => `type=day&dayDate=${ymd}&response=json` },
    MI_MARGN: { path: 'marginTrading/MI_MARGN', dayFirst: '2001-01-02', query: (ymd) => `date=${ymd}&selectType=ALL&response=json` },
    FMTQIK: { path: 'afterTrading/FMTQIK', dayFirst: null, query: (ymd) => `date=${ymd}&response=json` },
}


//T86_FIELDS, 三大法人買賣超日報之欄名 → 鍵(單位: 股); 定義不同之欄分鍵: '外資…'(2012-05-02 ~ 2017-12-15)為foreign*, '外陸資…(不含外資自營商)'(2017-12-18起)為foreignMainlandExDealer*, '外資自營商…'為foreignDealer*
let T86_FIELDS = new Map([
    ['證券代號', 'code'],
    ['證券名稱', 'name'],
    ['外資買進股數', 'foreignBuy'],
    ['外資賣出股數', 'foreignSell'],
    ['外資買賣超股數', 'foreignNet'],
    ['外陸資買進股數(不含外資自營商)', 'foreignMainlandExDealerBuy'],
    ['外陸資賣出股數(不含外資自營商)', 'foreignMainlandExDealerSell'],
    ['外陸資買賣超股數(不含外資自營商)', 'foreignMainlandExDealerNet'],
    ['外資自營商買進股數', 'foreignDealerBuy'],
    ['外資自營商賣出股數', 'foreignDealerSell'],
    ['外資自營商買賣超股數', 'foreignDealerNet'],
    ['投信買進股數', 'trustBuy'],
    ['投信賣出股數', 'trustSell'],
    ['投信買賣超股數', 'trustNet'],
    ['自營商買進股數', 'dealerBuy'],
    ['自營商賣出股數', 'dealerSell'],
    ['自營商買賣超股數', 'dealerNet'],
    ['自營商買進股數(自行買賣)', 'dealerSelfBuy'],
    ['自營商賣出股數(自行買賣)', 'dealerSelfSell'],
    ['自營商買賣超股數(自行買賣)', 'dealerSelfNet'],
    ['自營商買進股數(避險)', 'dealerHedgeBuy'],
    ['自營商賣出股數(避險)', 'dealerHedgeSell'],
    ['自營商買賣超股數(避險)', 'dealerHedgeNet'],
    ['三大法人買賣超股數', 'totalNet'],
])


//T86_SETS, T86之各期之完整欄組(2026-12-02實測; 2012-05-02起12欄、2014-12-01起16欄、2017-12-18起19欄): 回應之欄名(不論次序)須恰為其一
let T86_SETS = [
    ['證券代號', '證券名稱', '外資買進股數', '外資賣出股數', '外資買賣超股數', '投信買進股數', '投信賣出股數', '投信買賣超股數', '自營商買賣超股數', '自營商買進股數', '自營商賣出股數', '三大法人買賣超股數'],
    ['證券代號', '證券名稱', '外資買進股數', '外資賣出股數', '外資買賣超股數', '投信買進股數', '投信賣出股數', '投信買賣超股數', '自營商買賣超股數', '自營商買進股數(自行買賣)', '自營商賣出股數(自行買賣)', '自營商買賣超股數(自行買賣)', '自營商買進股數(避險)', '自營商賣出股數(避險)', '自營商買賣超股數(避險)', '三大法人買賣超股數'],
    ['證券代號', '證券名稱', '外陸資買進股數(不含外資自營商)', '外陸資賣出股數(不含外資自營商)', '外陸資買賣超股數(不含外資自營商)', '外資自營商買進股數', '外資自營商賣出股數', '外資自營商買賣超股數', '投信買進股數', '投信賣出股數', '投信買賣超股數', '自營商買賣超股數', '自營商買進股數(自行買賣)', '自營商賣出股數(自行買賣)', '自營商買賣超股數(自行買賣)', '自營商買進股數(避險)', '自營商賣出股數(避險)', '自營商買賣超股數(避險)', '三大法人買賣超股數'],
]


//INST_STOCK_KEYS, instStock之各列之數值鍵(該期無之欄為null)
let INST_STOCK_KEYS = [
    'foreignBuy', 'foreignSell', 'foreignNet',
    'foreignMainlandExDealerBuy', 'foreignMainlandExDealerSell', 'foreignMainlandExDealerNet',
    'foreignDealerBuy', 'foreignDealerSell', 'foreignDealerNet',
    'trustBuy', 'trustSell', 'trustNet',
    'dealerBuy', 'dealerSell', 'dealerNet',
    'dealerSelfBuy', 'dealerSelfSell', 'dealerSelfNet',
    'dealerHedgeBuy', 'dealerHedgeSell', 'dealerHedgeNet',
    'totalNet',
]


//BFI82U_FIELDS與BFI82U_ROWS, 三大法人買賣金額統計表之欄與列名 → 鍵之前綴(單位: 元); 定義不同之列分鍵: '外資'為foreign, '外資及陸資'為foreignMainland, '外資及陸資(不含外資自營商)'為foreignMainlandExDealer, '外資自營商'為foreignDealer
let BFI82U_FIELDS = ['單位名稱', '買進金額', '賣出金額', '買賣差額']
let BFI82U_ROWS = new Map([
    ['自營商', 'dealer'],
    ['自營商(自行買賣)', 'dealerSelf'],
    ['自營商(避險)', 'dealerHedge'],
    ['投信', 'trust'],
    ['外資', 'foreign'],
    ['外資及陸資', 'foreignMainland'],
    ['外資及陸資(不含外資自營商)', 'foreignMainlandExDealer'],
    ['外資自營商', 'foreignDealer'],
    ['合計', 'total'],
])


//BFI82U_SETS, BFI82U之各期之完整列組(2026-12-02實測之5日: 2004-04-07為第1組、2010-06-01為第2組、2017-12-15為第3組、2017-12-18與2026-11-27為第4組; 各組之起訖日未逐日核對): 回應之列名(不論次序)須恰為其一, 否則格式未知(該日失敗, 不猜)
let BFI82U_SETS = [
    ['自營商', '投信', '外資', '合計'],
    ['自營商', '投信', '外資及陸資', '合計'],
    ['自營商(自行買賣)', '自營商(避險)', '投信', '外資及陸資', '合計'],
    ['自營商(自行買賣)', '自營商(避險)', '投信', '外資及陸資(不含外資自營商)', '外資自營商', '合計'],
]
let INST_MARKET_KEYS = ['dealer', 'dealerSelf', 'dealerHedge', 'trust', 'foreign', 'foreignMainland', 'foreignMainlandExDealer', 'foreignDealer', 'total'].flatMap((p) => [`${p}Buy`, `${p}Sell`, `${p}Net`])


//MI_MARGN之兩表: 信用交易統計(全市場; 融資與融券單位為交易單位, 融資金額單位為仟元)與融資融券彙總(個股; 單位為交易單位); 個股表之欄名重複(融資與融券各有買進、賣出等), 以位置對應並驗其欄名與分組
let MARGN_SUM_FIELDS = ['項目', '買進', '賣出', '現金(券)償還', '前日餘額', '今日餘額']
let MARGN_SUM_ROWS = new Map([
    ['融資(交易單位)', 'margin'],
    ['融券(交易單位)', 'short'],
    ['融資金額(仟元)', 'marginAmount'],
])
let MARGIN_MARKET_KEYS = ['margin', 'short', 'marginAmount'].flatMap((p) => ['Buy', 'Sell', 'Redeem', 'Prev', 'Balance'].map((s) => `${p}${s}`))
let MARGN_STOCK_FIELDS = ['代號', '名稱', '買進', '賣出', '現金償還', '前日餘額', '今日餘額', '次一營業日限額', '買進', '賣出', '現券償還', '前日餘額', '今日餘額', '次一營業日限額', '資券互抵', '註記']
let MARGN_STOCK_GROUPS = [['股票', 2], ['融資', 6], ['融券', 6], ['', 1], ['', 1]]
let MARGIN_STOCK_KEYS = [
    'marginBuy', 'marginSell', 'marginRedeem', 'marginPrev', 'marginBalance', 'marginLimit',
    'shortBuy', 'shortSell', 'shortRedeem', 'shortPrev', 'shortBalance', 'shortLimit',
    'offset',
]


//DATASETS, 對外之資料集: report為所用之報表, scope為'stock'(每日每檔一列)或'market'(每日一列)
let DATASETS = {
    instStock: { report: 'T86', scope: 'stock' },
    instMarket: { report: 'BFI82U', scope: 'market' },
    marginStock: { report: 'MI_MARGN', scope: 'stock' },
    marginMarket: { report: 'MI_MARGN', scope: 'market' },
}


//RE_NUM, 數值之格式: 可帶負號之整數, 千分位逗號(每3位)或不帶逗號
let RE_NUM = /^-?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)$/


//RE_ROC_DAY, 交易日曆之民國日期(如'115/11/02')
let RE_ROC_DAY = /^([0-9]{2,3})\/([0-9]{2})\/([0-9]{2})$/


//UNSAFE, toNum之回傳: 合於數值格式而超出安全整數(格式未知)
let UNSAFE = Symbol('unsafe')


/**
 * 來源之數值字串轉為數值(內部使用)：去首尾空白後須為可帶負號之整數(千分位逗號或不帶逗號)，否則為null(來源之空白、'--'等)；合於格式而超出安全整數者回傳UNSAFE(呼叫端判格式未知)。
 *
 * @function toNum
 * @param {*} v - 來源之儲存格
 * @returns {Number|null|Symbol} 回傳數值、null或UNSAFE
 */
let toNum = (v) => {
    if (typeof v !== 'string') {
        return null
    }
    let s = v.trim()
    if (!RE_NUM.test(s)) {
        return null
    }
    let n = Number(s.replace(/,/g, ''))
    if (!Number.isSafeInteger(n)) {
        return UNSAFE
    }
    return n === 0 ? 0 : n
}


//RE_NO_DATA, 來源表示無資料之儲存格(去首尾空白後): 空字串或只含半形減號(如'--')
let RE_NO_DATA = /^-*$/


//isNoData, 儲存格是否為無資料(JSON之null、空白或無資料之符號), 有別於無法辨認之內容
let isNoData = (v) => {
    return v === null || (typeof v === 'string' && RE_NO_DATA.test(v.trim()))
}


/**
 * 一份報表之數值儲存格之轉換與計數(內部使用)：read(col, v)將數值欄col之一格轉為數值(同toNum)並依欄計數，無資料之格(isNoData)不計；stat()彙總為 { broken, nInvalid, nCell }：
 * broken為有欄其有內容之格全部無法辨認(來源改了數值之寫法，呼叫端判格式未知；值全為null而照存會使資料靜默缺漏)，nInvalid為無法辨認之格數，nCell為有內容之格數。
 *
 * @function createCells
 * @returns {Object} 回傳 { read, stat }
 */
let createCells = () => {
    let cols = new Map()
    let read = (col, v) => {
        let n = toNum(v)
        if (n === null && isNoData(v)) {
            return null
        }
        let c = cols.get(col)
        if (c === undefined) {
            c = { nInvalid: 0, nCell: 0 }
            cols.set(col, c)
        }
        c.nCell++
        if (n === null) {
            c.nInvalid++
        }
        return n
    }
    let stat = () => {
        let r = { broken: false, nInvalid: 0, nCell: 0 }
        for (let c of cols.values()) {
            r.broken = r.broken || c.nInvalid === c.nCell
            r.nInvalid += c.nInvalid
            r.nCell += c.nCell
        }
        return r
    }
    return { read, stat }
}


//toText, 來源之文字儲存格: 字串去首尾空白, 非字串為null
let toText = (v) => {
    return typeof v === 'string' ? v.trim() : null
}


//isStrArr, 字串陣列
let isStrArr = (a) => {
    return Array.isArray(a) && a.every((v) => typeof v === 'string')
}


//sameArr, 兩字串陣列逐項相同
let sameArr = (a, b) => {
    return isStrArr(a) && a.length === b.length && a.every((v, i) => v === b[i])
}


//sameSet, 字串陣列a與b為相同之集合(a不重複)
let sameSet = (a, b) => {
    return isStrArr(a) && a.length === b.length && new Set(a).size === a.length && b.every((v) => a.includes(v))
}


//fail, 解析失敗(why為固定之代碼, 不帶來源之值)
let fail = (why) => {
    return { ok: false, why, sets: null, counts: null, keys: null }
}


//nulls, 各鍵皆為null之物件
let nulls = (keys) => {
    let o = {}
    for (let k of keys) {
        o[k] = null
    }
    return o
}


/**
 * 解析三大法人買賣超日報(T86；內部使用)：欄名(不論次序)須恰為T86_SETS之一；各列之長度同欄數，代號(去首尾空白)非空且不重複；數值合於格式而超出安全整數者失敗('unsafeInt')，某數值欄有內容之格全部不合數值格式者失敗('number')。
 * 回傳之各列為 { time, code, name, ...INST_STOCK_KEYS }，該期無之欄為null，儲存格不合數值格式者為null(無資料者除外，計入nInvalid)。codes為Set時只轉換代號在其中之列(其餘列仍驗結構)；counts.instStock為全部之列數。
 *
 * @function parseT86
 * @param {Object} raw - 來源回應 { fields, data }
 * @param {String} day - 日期'YYYY-MM-DD'
 * @param {Set|null} [codes=null] - 只轉換之代號
 * @returns {Object} 回傳 { ok, why, sets: { instStock }, counts: { instStock }, keys(全部列之代號，依來源之列序；不受codes影響，供依鍵提交), nInvalid(無法辨認之數值格數), nCell(有內容之數值格數) }
 */
let parseT86 = (raw, day, codes = null) => {
    let fields = raw.fields
    if (!isStrArr(fields) || !Array.isArray(raw.data)) {
        return fail('fields')
    }
    if (!T86_SETS.some((set) => sameSet(fields, set))) {
        return fail('unknownField')
    }
    let idx = {}
    fields.forEach((f, i) => {
        idx[T86_FIELDS.get(f)] = i
    })
    let time = `${day}T00:00:00`
    let seen = new Set()
    let rows = []
    let cells = createCells()
    for (let r of raw.data) {
        if (!Array.isArray(r) || r.length !== fields.length) {
            return fail('rowShape')
        }
        let code = toText(r[idx.code])
        if (code === null || code === '') {
            return fail('code')
        }
        if (seen.has(code)) {
            return fail('duplicateCode')
        }
        seen.add(code)
        let use = codes === null || codes.has(code)
        let o = use ? { time, code, name: toText(r[idx.name]) } : null
        for (let k of INST_STOCK_KEYS) {
            if (!(k in idx)) {
                if (use) {
                    o[k] = null
                }
                continue
            }
            let v = cells.read(k, r[idx[k]])
            if (v === UNSAFE) {
                return fail('unsafeInt')
            }
            if (use) {
                o[k] = v
            }
        }
        if (use) {
            rows.push(o)
        }
    }
    let { broken, nInvalid, nCell } = cells.stat()
    if (broken) {
        return fail('number')
    }
    return { ok: true, why: '', sets: { instStock: rows }, counts: { instStock: raw.data.length }, keys: [...seen], nInvalid, nCell }
}


/**
 * 解析三大法人買賣金額統計表(BFI82U；內部使用)：欄須恰為BFI82U_FIELDS；列名(不論次序)須恰為BFI82U_SETS之一。
 * 回傳一列 { time, ...INST_MARKET_KEYS }(單位：元)，該期無之列為null，儲存格不合數值格式者為null(無資料者除外，計入nInvalid)；超出安全整數者、某數值欄有內容之格全部不合數值格式者失敗。
 *
 * @function parseBFI82U
 * @param {Object} raw - 來源回應 { fields, data }
 * @param {String} day - 日期'YYYY-MM-DD'
 * @returns {Object} 回傳 { ok, why, sets: { instMarket }, counts: { instMarket }, keys(各列之鍵之前綴，如'dealer'、'total'), nInvalid, nCell }
 */
let parseBFI82U = (raw, day) => {
    if (!sameArr(raw.fields, BFI82U_FIELDS) || !Array.isArray(raw.data)) {
        return fail('unknownField')
    }
    for (let r of raw.data) {
        if (!Array.isArray(r) || r.length !== BFI82U_FIELDS.length) {
            return fail('rowShape')
        }
    }
    let names = raw.data.map((r) => toText(r[0]))
    if (!BFI82U_SETS.some((set) => sameSet(names, set))) {
        return fail('unknownRow')
    }
    let o = { time: `${day}T00:00:00`, ...nulls(INST_MARKET_KEYS) }
    let cells = createCells()
    let keys = []
    for (let r of raw.data) {
        let p = BFI82U_ROWS.get(toText(r[0]))
        keys.push(p)
        let vs = [1, 2, 3].map((i) => cells.read(i, r[i]))
        if (vs.includes(UNSAFE)) {
            return fail('unsafeInt')
        }
        o[`${p}Buy`] = vs[0]
        o[`${p}Sell`] = vs[1]
        o[`${p}Net`] = vs[2]
    }
    let { broken, nInvalid, nCell } = cells.stat()
    if (broken) {
        return fail('number')
    }
    return { ok: true, why: '', sets: { instMarket: [o] }, counts: { instMarket: 1 }, keys, nInvalid, nCell }
}


//findTable, 依標題之關鍵字取MI_MARGN之表(恰一個, 否則null)
let findTable = (tables, word) => {
    let ts = tables.filter((t) => typeof t.title === 'string' && t.title.includes(word))
    return ts.length === 1 ? ts[0] : null
}


//sameGroups, MI_MARGN個股表之分組(股票2欄、融資6欄、融券6欄、資券互抵、註記)
let sameGroups = (g) => {
    return Array.isArray(g) && g.length === MARGN_STOCK_GROUPS.length && g.every((v, i) => isPlainObj(v) && v.title === MARGN_STOCK_GROUPS[i][0] && v.span === MARGN_STOCK_GROUPS[i][1])
}


/**
 * 解析融資融券彙總(MI_MARGN；內部使用)：tables須為陣列且每個表皆為一般物件；須恰有一個標題含'信用交易統計'之表與一個標題含'融資融券彙總'之表。
 * 信用交易統計：欄須恰為MARGN_SUM_FIELDS，列名須恰為融資(交易單位)、融券(交易單位)、融資金額(仟元)各一，回傳一列 { time, ...MARGIN_MARKET_KEYS }。
 * 融資融券彙總：欄須恰為MARGN_STOCK_FIELDS且分組須恰為股票2、融資6、融券6、資券互抵1、註記1，各列之代號非空且不重複，回傳之各列為 { time, code, name, ...MARGIN_STOCK_KEYS, note }；個股表無列者仍成功(counts.marginStock為0，該資料集於該日無列)。codes為Set時只轉換代號在其中之列。
 * 儲存格不合數值格式者為null(無資料者除外，計入nInvalid)；超出安全整數者、任一表之某數值欄有內容之格全部不合數值格式者失敗。
 *
 * @function parseMI_MARGN
 * @param {Object} raw - 來源回應 { tables }
 * @param {String} day - 日期'YYYY-MM-DD'
 * @param {Set|null} [codes=null] - 只轉換之代號
 * @returns {Object} 回傳 { ok, why, sets: { marginStock, marginMarket }, counts, keys('sum:<前綴>'與'stk:<代號>'；不受codes影響), nInvalid, nCell }
 */
let parseMI_MARGN = (raw, day, codes = null) => {
    if (!Array.isArray(raw.tables) || !raw.tables.every((t) => isPlainObj(t))) {
        return fail('tables')
    }
    let tSum = findTable(raw.tables, '信用交易統計')
    let tStk = findTable(raw.tables, '融資融券彙總')
    if (tSum === null || tStk === null) {
        return fail('missingTable')
    }
    let time = `${day}T00:00:00`
    let cells = createCells()

    //信用交易統計
    if (!sameArr(tSum.fields, MARGN_SUM_FIELDS) || !Array.isArray(tSum.data)) {
        return fail('unknownField')
    }
    let m = { time, ...nulls(MARGIN_MARKET_KEYS) }
    let seen = new Set()
    for (let r of tSum.data) {
        if (!Array.isArray(r) || r.length !== MARGN_SUM_FIELDS.length) {
            return fail('rowShape')
        }
        let p = MARGN_SUM_ROWS.get(toText(r[0]))
        if (p === undefined) {
            return fail('unknownRow')
        }
        if (seen.has(p)) {
            return fail('duplicateRow')
        }
        seen.add(p)
        let ks = ['Buy', 'Sell', 'Redeem', 'Prev', 'Balance']
        for (let i = 0; i < ks.length; i++) {
            let v = cells.read(`sum:${i}`, r[i + 1])
            if (v === UNSAFE) {
                return fail('unsafeInt')
            }
            m[`${p}${ks[i]}`] = v
        }
    }
    if (seen.size !== MARGN_SUM_ROWS.size) {
        return fail('missingRow')
    }

    //融資融券彙總
    if (!sameArr(tStk.fields, MARGN_STOCK_FIELDS) || !sameGroups(tStk.groups) || !Array.isArray(tStk.data)) {
        return fail('unknownField')
    }
    let codesSeen = new Set()
    let rows = []
    for (let r of tStk.data) {
        if (!Array.isArray(r) || r.length !== MARGN_STOCK_FIELDS.length) {
            return fail('rowShape')
        }
        let code = toText(r[0])
        if (code === null || code === '') {
            return fail('code')
        }
        if (codesSeen.has(code)) {
            return fail('duplicateCode')
        }
        codesSeen.add(code)
        let use = codes === null || codes.has(code)
        let o = use ? { time, code, name: toText(r[1]) } : null
        for (let i = 0; i < MARGIN_STOCK_KEYS.length; i++) {
            let v = cells.read(`stk:${i}`, r[i + 2])
            if (v === UNSAFE) {
                return fail('unsafeInt')
            }
            if (use) {
                o[MARGIN_STOCK_KEYS[i]] = v
            }
        }
        if (use) {
            o.note = toText(r[15])
            rows.push(o)
        }
    }
    let { broken, nInvalid, nCell } = cells.stat()
    if (broken) {
        return fail('number')
    }
    let keys = [...[...seen].map((p) => `sum:${p}`), ...[...codesSeen].map((c) => `stk:${c}`)]
    return { ok: true, why: '', sets: { marginStock: rows, marginMarket: [m] }, counts: { marginStock: tStk.data.length, marginMarket: 1 }, keys, nInvalid, nCell }
}


/**
 * 解析每月市場成交資訊(FMTQIK；內部使用)為該月之交易日：首欄須為'日期'，各列之日期為民國'YYY/MM/DD'，轉為西元後須為有效日期、屬於所請求之月且嚴格遞增。
 *
 * @function parseFMTQIK
 * @param {Object} raw - 來源回應 { fields, data }
 * @param {String} ym - 月份'YYYY-MM'
 * @returns {Object} 回傳 { ok, why, days }
 */
let parseFMTQIK = (raw, ym) => {
    if (!isStrArr(raw.fields) || raw.fields[0] !== '日期' || !Array.isArray(raw.data)) {
        return { ok: false, why: 'unknownField', days: null }
    }
    let days = []
    for (let r of raw.data) {
        let m = Array.isArray(r) && typeof r[0] === 'string' ? RE_ROC_DAY.exec(r[0].trim()) : null
        if (m === null) {
            return { ok: false, why: 'day', days: null }
        }
        let d = `${String(Number(m[1]) + 1911).padStart(4, '0')}-${m[2]}-${m[3]}`
        if (!isday(d) || d.slice(0, 7) !== ym || (days.length > 0 && d <= days[days.length - 1])) {
            return { ok: false, why: 'day', days: null }
        }
        days.push(d)
    }
    return { ok: true, why: '', days }
}


//PARSERS, 各報表(日報)之解析
let PARSERS = {
    T86: parseT86,
    BFI82U: parseBFI82U,
    MI_MARGN: parseMI_MARGN,
}


/**
 * 證交所回應之stat分類(內部使用)：'OK'為'ok'；以'很抱歉'起首(無符合條件之資料，如非交易日、尚未公布)為'noData'、'查詢日期小於'(早於最早日)為'before'、'查詢日期大於'(晚於可查詢之最大日)為'after'；其餘為'badRequest'。
 *
 * @function classifyStat
 * @param {String} stat - 回應之stat
 * @returns {String} 回傳'ok'、'noData'、'before'、'after'或'badRequest'
 */
let classifyStat = (stat) => {
    if (stat === 'OK') {
        return 'ok'
    }
    if (stat.startsWith('很抱歉')) {
        return 'noData'
    }
    if (stat.startsWith('查詢日期小於')) {
        return 'before'
    }
    if (stat.startsWith('查詢日期大於')) {
        return 'after'
    }
    return 'badRequest'
}


/**
 * 解碼回應之本體(內部使用)：UTF-8之JSON且為含字串stat之一般物件，否則null。
 *
 * @function decodeBody
 * @param {Buffer} body - 原樣之位元組
 * @returns {Object|null} 回傳物件或null
 */
let decodeBody = (body) => {
    let data = null
    try {
        data = JSON.parse(Buffer.isBuffer(body) ? body.toString('utf8') : '')
    }
    catch (err) {
        return null
    }
    if (!isPlainObj(data) || typeof data.stat !== 'string') {
        return null
    }
    return data
}


/**
 * 驗並解析stat為'OK'之回應(內部使用)：回應之date須存在且為所請求之'YYYYMMDD'(FMTQIK為該月之首日)，否則為'dateMismatch'；再依報表解析。
 *
 * @function parseResponse
 * @param {String} report - 報表
 * @param {Object} data - 來源回應(已解碼)
 * @param {String} key - 日期'YYYY-MM-DD'(FMTQIK為月份'YYYY-MM')
 * @param {Set|null} [codes=null] - 只轉換之代號
 * @returns {Object} 回傳該報表之解析之回傳(日期不符者只有ok與why)，FMTQIK為 { ok, why, days }
 */
let parseResponse = (report, data, key, codes = null) => {
    let day = report === 'FMTQIK' ? `${key}-01` : key
    if (data.date !== day.replace(/-/g, '')) {
        return { ok: false, why: 'dateMismatch' }
    }
    if (report === 'FMTQIK') {
        return parseFMTQIK(data, key)
    }
    return PARSERS[report](data, day, codes)
}


/**
 * 分類一個證交所回應之本體(內部使用；供骨架之classifyBody)：非含字串stat之JSON為'invalidResponse'(重試)；stat為'OK'而解析成功為'ok'，解析失敗為'unknownFormat'(code為失敗之代碼)；stat為無資料之訊息為'empty'(result為 { empty: 'noData'、'before'或'after', code: stat })；其他stat為'badRequest'(code為stat)。
 *
 * @function classifyTwseBody
 * @param {String} report - 報表
 * @param {Buffer} body - 原樣之位元組
 * @param {String} key - 單位鍵
 * @returns {Object} 回傳 { kind, code, retry, result }
 */
let classifyTwseBody = (report, body, key) => {
    let data = decodeBody(body)
    if (data === null) {
        return { kind: 'invalidResponse', code: null, retry: true, result: null }
    }
    let ks = classifyStat(data.stat)
    if (ks === 'badRequest') {
        return { kind: 'badRequest', code: data.stat, retry: false, result: null }
    }
    if (ks !== 'ok') {
        return { kind: 'empty', code: data.stat, retry: false, result: { empty: ks, code: data.stat } }
    }
    let p = parseResponse(report, data, key)
    if (!p.ok) {
        return { kind: 'unknownFormat', code: p.why, retry: false, result: null }
    }
    return { kind: 'ok', code: null, retry: false, result: p }
}


/**
 * 組成請求之網址(內部使用)。
 *
 * @function urlOf
 * @param {String} endpoint - 證交所之網址(以'/'結尾)
 * @param {String} report - 報表
 * @param {String} ymd - 日期'YYYYMMDD'
 * @returns {String} 回傳網址
 */
let urlOf = (endpoint, report, ymd) => {
    let r = REPORTS[report]
    return `${endpoint}${r.path}?${r.query(ymd)}`
}


export {
    ENDPOINT, REPORTS, DATASETS,
    T86_FIELDS, T86_SETS, INST_STOCK_KEYS, BFI82U_FIELDS, BFI82U_ROWS, BFI82U_SETS, INST_MARKET_KEYS,
    MARGN_SUM_FIELDS, MARGN_SUM_ROWS, MARGIN_MARKET_KEYS, MARGN_STOCK_FIELDS, MARGN_STOCK_GROUPS, MARGIN_STOCK_KEYS,
    UNSAFE, toNum, parseT86, parseBFI82U, parseMI_MARGN, parseFMTQIK, PARSERS, classifyStat, decodeBody, parseResponse, classifyTwseBody, urlOf
}
