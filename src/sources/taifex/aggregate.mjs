//aggregate, 期貨行情之主力月份連續日線(純函數; 移入自Gitea #269之原型src/aggregateFutures.mjs: 語意同使用端既有之彙整, 只取一般時段; 平手規則改為與列序無關, 移除opt.session)


//reSingleMonth, 單一月份之到期月份(排除週別'202607W1'與價差'202607/202608')
let reSingleMonth = /^\d{6}$/

//isPos, 大於0之有限數值
let isPos = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0

//isRow, 期貨行情之一列(downloadData或readData之futures之列)
let isRow = (r) => r !== null && typeof r === 'object' && typeof r.time === 'string' && typeof r.code === 'string' && typeof r.month === 'string' && typeof r.session === 'string'


//volOf, 一列之成交量(null等不大於0者皆以0計; 與合計之計法一致, 使null與0之先後不隨列序改變)
let volOf = (r) => (isPos(r.volume) ? r.volume : 0)


//better, a是否優於b為主力月份: 成交量大者; 相同者取到期較早之月份; 再相同(來源之同月重複列)者依開高低收之數值較小者(與列序無關)
let better = (a, b) => {
    let va = volOf(a)
    let vb = volOf(b)
    if (va !== vb) {
        return va > vb
    }
    if (a.month !== b.month) {
        return a.month < b.month
    }
    for (let k of ['open', 'high', 'low', 'close']) {
        if (a[k] !== b[k]) {
            return a[k] < b[k]
        }
    }
    return false
}


/**
 * 將期貨行情之各列彙整為主力月份之連續日線。
 * 取一般時段(session為'regular')、單一月份之列(排除週別與價差)，每日：開高低收取「主力月份」之值——成交量最大之月份(開高低收皆須大於0者才有資格；成交量之null以0計，相同者取到期較早之月份)，month為該月份；volume為該日全部單一月份之成交量合計，openInterest為全部單一月份之未沖銷契約數合計(null以0計)；成交量合計或未沖銷契約數合計不大於0之日略過。依日期遞增；結果與輸入之列序無關。注意「主力月份」為成交量最大之月份，不是到期最近之月份。
 *
 * @function aggregateFutures
 * @param {Array} rows - downloadData或readData之期貨行情('futures')之各列(須皆為同一代號；空陣列回傳空陣列)
 * @returns {Array} 回傳日線之陣列，每筆為 { time, open, high, low, close, volume, openInterest, month }；rows不是各列之陣列、含不是各列之項目(陣列之空洞亦是)或含多個代號時拋錯(訊息不帶輸入值)
 * @example
 *
 * import WDwdataTwexch from 'w-dwdata-twexch'
 *
 * let wd = WDwdataTwexch()
 * let rows = await wd.downloadData({ dataset: 'futures', code: 'TX' }, '2026-07-01', '2026-07-03')
 * let bars = wd.aggregateFutures(rows)
 * console.log(bars[0])
 * // => { time: '2026-07-01T00:00:00', open: 47516, high: 47695, low: 46895, close: 47231, volume: 58925, openInterest: 109005, month: '202607' }
 *
 */
let aggregateFutures = (rows) => {
    let ok = false
    try {
        ok = Array.isArray(rows) && rows.findIndex((r) => !isRow(r)) === -1 //findIndex走訪空洞(every略過之), 空洞不是列
    }
    catch (err) {
        ok = false
    }
    if (!ok) {
        throw new Error('invalid rows: must be an array of rows of the futures dataset')
    }
    if (new Set(rows.map((r) => r.code)).size > 1) {
        throw new Error('invalid rows: must be of one code')
    }
    let byDay = new Map()
    for (let r of rows) {
        if (r.session !== 'regular' || !reSingleMonth.test(r.month)) {
            continue
        }
        let d = r.time.slice(0, 10)
        if (!byDay.has(d)) {
            byDay.set(d, [])
        }
        byDay.get(d).push(r)
    }
    let out = []
    for (let d of [...byDay.keys()].sort()) {
        let rs = byDay.get(d)
        let best = null
        for (let r of rs) {
            if ([r.open, r.high, r.low, r.close].every(isPos) && (best === null || better(r, best))) {
                best = r
            }
        }
        if (best === null) {
            continue
        }
        let volume = rs.reduce((s, r) => s + volOf(r), 0)
        let openInterest = rs.reduce((s, r) => s + (Number.isFinite(r.openInterest) ? r.openInterest : 0), 0)
        if (!(volume > 0) || !(openInterest > 0)) {
            continue
        }
        out.push({ time: `${d}T00:00:00`, open: best.open, high: best.high, low: best.low, close: best.close, volume, openInterest, month: best.month })
    }
    return out
}


export default aggregateFutures
