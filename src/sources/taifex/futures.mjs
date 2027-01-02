import { readTable, BAD, numOrNull, intOrNull, pctOrNull, dayOfSlash, keysOfIds } from './csv.mjs'


//futures, 期交所「期貨每日交易行情」之欄位與解析(內部使用; 移入自Gitea #269之原型src/parseFutures.mjs並收嚴; 本套件對此資料之單一擁有者)


//NAMES, 來源之表頭(2026-12-02實測, 共19欄; 資料列尾端多一個逗號而為20欄)
let NAMES = ['交易日期', '契約', '到期月份(週別)', '開盤價', '最高價', '最低價', '收盤價', '漲跌價', '漲跌%', '成交量', '結算價', '未沖銷契約數', '最後最佳買價', '最後最佳賣價', '歷史最高價', '歷史最低價', '是否因訊息面暫停交易', '交易時段', '價差對單式委託成交量']

//I, 各欄於來源之欄序
let I = Object.fromEntries(NAMES.map((n, i) => [n, i]))

//FIELDS, 回傳之欄位(依序)
let FIELDS = ['time', 'code', 'month', 'session', 'open', 'high', 'low', 'close', 'change', 'changePct', 'volume', 'settle', 'openInterest', 'lastBid', 'lastAsk', 'historyHigh', 'historyLow', 'halted', 'spreadVolume']

//SESSIONS, 交易時段: 來源之'一般'(日盤)與'盤後'(夜盤); 以來源之值查表, 故用Map(物件會查到原型上之同名屬性, 如'constructor')
let SESSIONS = new Map([['一般', 'regular'], ['盤後', 'after']])

//reMonth, 到期月份(週別): 月份'202607'、週別'202607W1'、價差'202607/202608'、'202607W1/202607W2'(來源之欄尾有補空白, 已去除)
let reMonth = /^\d{6}(W\d{1,2})?(\/\d{6}(W\d{1,2})?)?$/

//NUMS, 數值欄(來源之'-'為null): [欄位, 來源之欄名, 轉換]
let NUMS = [
    ['open', '開盤價', numOrNull],
    ['high', '最高價', numOrNull],
    ['low', '最低價', numOrNull],
    ['close', '收盤價', numOrNull],
    ['change', '漲跌價', numOrNull],
    ['changePct', '漲跌%', pctOrNull],
    ['settle', '結算價', numOrNull],
    ['openInterest', '未沖銷契約數', intOrNull],
    ['lastBid', '最後最佳買價', numOrNull],
    ['lastAsk', '最後最佳賣價', numOrNull],
    ['historyHigh', '歷史最高價', numOrNull],
    ['historyLow', '歷史最低價', numOrNull],
    ['spreadVolume', '價差對單式委託成交量', intOrNull],
]


/**
 * 解析期貨行情之CSV回應(內部使用)。逐列嚴格檢核，任一列不合格即整份不合格(不回傳部分)：日期為存在之曆日且在from至to之內、契約等於code、到期月份符合格式、時段為一般或盤後、成交量為非負之安全整數、其餘數值欄為十進位數字(安全範圍內)或'-'；表頭須恰為已知之19欄、資料列恰多一個空欄。
 * 各列為 { time, code, month, session, open, high, low, close, change, changePct, volume, settle, openInterest, lastBid, lastAsk, historyHigh, historyLow, halted, spreadVolume }：time為'YYYY-MM-DDT00:00:00'(台北之日期)；month去除補空白；session為'regular'(一般)或'after'(盤後)；changePct為百分比之數值('0.97%'為0.97)；halted為來源之原文(實測恆為空字串)。依日期遞增(同日維持來源之次序；來源先列各月份之單一契約、後列價差，日期並不遞增)。
 *
 * @function parseFutures
 * @param {Buffer} buf - 回應本體(Big5)
 * @param {Object} p - { code(契約代號), from, to('YYYY-MM-DD'), convert(是否產生各列；false時只驗) }
 * @returns {Object} 回傳 { ok, why, n(資料列數), keys(各列之身分鍵：'日期|月份|時段'，重複者加'#k'), rows(convert為false時為null) }
 */
let parseFutures = (buf, p) => {
    let t = readTable(buf, NAMES, true)
    if (!t.ok) {
        return { ok: false, why: t.why, n: 0, keys: null, rows: null }
    }
    let fail = (why) => ({ ok: false, why, n: 0, keys: null, rows: null })
    let ids = []
    let rows = []
    for (let c of t.rows) {
        let date = dayOfSlash(c[I['交易日期']])
        if (date === null || date < p.from || date > p.to) {
            return fail('date')
        }
        if (c[I['契約']].trim() !== p.code) {
            return fail('code')
        }
        let month = c[I['到期月份(週別)']].trim()
        if (!reMonth.test(month)) {
            return fail('month')
        }
        let session = SESSIONS.get(c[I['交易時段']].trim())
        if (session === undefined) {
            return fail('session')
        }
        let vs = c[I['成交量']].trim()
        let volume = /^\d+$/.test(vs) ? Number(vs) : BAD
        if (volume === BAD || !Number.isSafeInteger(volume)) {
            return fail('volume')
        }
        let r = { time: `${date}T00:00:00`, code: p.code, month, session }
        for (let [k, name, f] of NUMS) {
            let v = f(c[I[name]])
            if (v === BAD) {
                return fail('number')
            }
            r[k] = v
        }
        r.volume = volume
        r.halted = c[I['是否因訊息面暫停交易']].trim()
        ids.push(`${date}|${month}|${session}`)
        if (p.convert) {
            rows.push(Object.fromEntries(FIELDS.map((k) => [k, r[k]])))
        }
    }
    let out = p.convert ? [...rows].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0)) : null
    return { ok: true, why: '', n: t.rows.length, keys: keysOfIds(ids), rows: out }
}


export { NAMES as FUTURES_NAMES, FIELDS as FUTURES_FIELDS, parseFutures }
