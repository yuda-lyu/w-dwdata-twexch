import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import addYear from 'wsemi/src/addYear.mjs'
import addMonth from 'wsemi/src/addMonth.mjs'
import getMonthLastDay from 'wsemi/src/getMonthLastDay.mjs'
import WDwdataTwexch from '../../src/WDwdataTwexch.mjs'
import { decodeBody, parseResponse } from '../../src/sources/twse/reports.mjs'
import { CLOCK } from '../../src/sources/taifex/adapters.mjs'
import { monthOf } from '../../src/days.mjs'


//liveNetwork, 連網核對(手動; 不入npm test): 對證交所與期交所實際請求, 核對欄組與鍵之對應、恆等式、存讀往返、原樣保存、期交所之最早日、可查窗與主力月份日線
//用法: node test/tools/liveNetwork.mjs --out <輸出資料夾, 如 ./tmp/<案名>/live> [--part twse|taifex](預設兩者依序)
//請求數上限: 證交所10、期交所15(各以opt.onTrace之attempt事件計數, 超過即中止); 同主機間隔3500毫秒; 不重試; 期交所只送起日不晚於迄日且不在未來之請求(否則來源約40秒後回HTTP 520); 輸出資料夾於開始時清空, 結束後保留供檢視(由呼叫者清理)


let LIMITS = { twse: 10, taifex: 15 }
let GAP = 3500

let args = process.argv.slice(2)
let iOut = args.indexOf('--out')
let iPart = args.indexOf('--part')
let part = iPart >= 0 ? args[iPart + 1] : 'all'
if (iOut < 0 || !args[iOut + 1] || !['twse', 'taifex', 'all'].includes(part)) {
    console.log('usage: node test/tools/liveNetwork.mjs --out <folder> [--part twse|taifex]')
    process.exit(2)
}
let fdOut = path.resolve(args[iOut + 1])
fs.rmSync(fdOut, { recursive: true, force: true })
fs.mkdirSync(fdOut, { recursive: true })

let cur = null
let times = { twse: [], taifex: [] }
let onTrace = (e) => {
    if (e.type === 'attempt') {
        times[cur].push(Date.now())
        if (times[cur].length > LIMITS[cur]) {
            console.log(`ABORT: more than ${LIMITS[cur]} requests to ${cur}`)
            process.exit(3)
        }
    }
}
let opt = (x = {}) => ({ timeRequestGap: GAP, retryTimes: 0, fdData: fdOut, onTrace, ...x })
let wd = WDwdataTwexch()
let results = []
let check = (id, ok, info = '') => {
    results.push({ id, ok })
    console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${info}`)
}
let sum = (arr) => arr.reduce((a, b) => a + (b === null ? 0 : b), 0)

//parseStored, 直接解析證交所已存之本體(取全部之列; 不連網)
let parseStored = (name, rep, day) => {
    let raw = zlib.gunzipSync(fs.readFileSync(path.join(fdOut, name, 'twse', rep, day.slice(0, 4), `${day}.body.gz`)))
    return parseResponse(rep, decodeBody(raw), day)
}

//checkGaps, 某來源之請求數與間隔
let checkGaps = (src) => {
    let ts = times[src]
    let gaps = ts.slice(1).map((t, i) => t - ts[i])
    check(`REQ-${src}`, ts.length <= LIMITS[src] && gaps.every((g) => g >= 3000), `requests[${ts.length}] minGap[${gaps.length > 0 ? Math.min(...gaps) : '-'}]`)
}


//證交所(10個請求): 2026-11-27之三報表、存讀往返、T86第1期(最早日)、MI_MARGN最早日
let twse = async () => {
    cur = 'twse'

    //N1 T86 2026-11-27(第3期, 19欄): 列數、2330之三大法人買賣超、恆等式 totalNet = 外陸資(不含外資自營商) + 外資自營商 + 投信 + 自營商(2個請求)
    let r1 = await wd.downloadData('instStock', '2026-11-27', '2026-11-27', opt())
    check('N1-rows', Array.isArray(r1) && r1.length === 1359, `rows[${r1 && r1.length}]`)
    let t2330 = (r1 || []).find((r) => r.code === '2330')
    check('N1-2330', !!t2330 && t2330.totalNet === -7206085 && t2330.foreignMainlandExDealerNet === -8710559 && t2330.trustNet === 912051 && t2330.dealerNet === 592423 && t2330.foreignBuy === null)
    check('N1-identity', (r1 || []).every((r) => r.totalNet === r.foreignMainlandExDealerNet + r.foreignDealerNet + r.trustNet + r.dealerNet))

    //N2 saveData四資料集於2026-11-27(4個請求): 原樣保存(解壓後之大小即回應)、gzip比例; BFI82U合計; MI_MARGN全市場之融資餘額等於各檔之和
    let s2 = await wd.saveData('live', ['instStock', 'instMarket', 'marginStock', 'marginMarket'], opt({ dayStart: '2026-11-27', dayEnd: '2026-11-27' }))
    check('N2-status', s2.status === 'saved' && s2.nSaved === 3 && s2.failed.length === 0, JSON.stringify({ status: s2.status, nSaved: s2.nSaved, failed: s2.failed, missing: s2.missing }))
    for (let rep of ['T86', 'BFI82U', 'MI_MARGN']) {
        let fp = path.join(fdOut, 'live', 'twse', rep, '2026', '2026-11-27')
        let gz = fs.readFileSync(`${fp}.body.gz`)
        let raw = zlib.gunzipSync(gz)
        let head = JSON.parse(fs.readFileSync(`${fp}.head.json`, 'utf8'))
        check(`N2-size-${rep}`, head.size === raw.length && head.v === 2, `raw[${raw.length}] gz[${gz.length}] ratio[${(gz.length / raw.length).toFixed(3)}]`)
    }
    let m = await wd.readData('live', 'instMarket', null, { fdData: fdOut })
    check('N2-BFI82U', m.rows.length === 1 && m.rows[0].totalNet === -21302528583, `totalNet[${m.rows[0] && m.rows[0].totalNet}]`)
    let mm = await wd.readData('live', 'marginMarket', null, { fdData: fdOut })
    let ms = await wd.readData('live', 'marginStock', ['2330'], { fdData: fdOut })
    check('N2-MI_MARGN', mm.rows.length === 1 && mm.rows[0].marginBalance === 8724920 && ms.rows['2330'].length === 1, `marginBalance[${mm.rows[0] && mm.rows[0].marginBalance}]`)
    let all = parseStored('live', 'MI_MARGN', '2026-11-27').sets.marginStock
    check('N2-MI_MARGN-sum', sum(all.map((r) => r.marginBalance)) === mm.rows[0].marginBalance && all.length === 1312, `rows[${all.length}]`)

    //N3 存讀往返: readData之2330與downloadData者逐欄相同(不連網)
    let rd = await wd.readData('live', 'instStock', '2330', { fdData: fdOut })
    check('N3-roundtrip', JSON.stringify(rd.rows) === JSON.stringify([t2330]))

    //N4 T86 2012-05-02(第1期, 12欄, 最早日; 2個請求): 803列、外資之鍵有值、外陸資之鍵為null
    let r4 = await wd.downloadData('instStock', '2012-05-02', '2012-05-02', opt())
    check('N4-era1', Array.isArray(r4) && r4.length === 803 && r4.every((r) => r.foreignBuy !== null && r.foreignMainlandExDealerBuy === null && r.dealerBuy !== null), `rows[${r4 && r4.length}]`)

    //N5 MI_MARGN 2001-01-02(最早日; 2個請求): 個股510檔
    let s5 = await wd.saveData('live5', 'marginStock', opt({ dayStart: '2001-01-02', dayEnd: '2001-01-02' }))
    let p5 = s5.nSaved === 1 ? parseStored('live5', 'MI_MARGN', '2001-01-02') : null
    check('N5-MI_MARGN', s5.failed.length === 0 && p5 !== null && p5.counts.marginStock === 510, JSON.stringify({ failed: s5.failed, rows: p5 && p5.counts }))
    checkGaps('twse')
}


//期交所(約10個請求): 期貨行情(TX上月、存檔與重取、MTX與TX之首月)、三大法人(TXF上月、可查窗之首月、ALL)
let taifex = async () => {
    cur = 'taifex'
    let today = CLOCK.dayOf(Date.now())
    let pm = addMonth(monthOf(today), -1)
    let pmStart = `${pm}-01`
    let pmEnd = getMonthLastDay(pm)
    let TX = { dataset: 'futures', code: 'TX' }

    //L1 TX上月(1個請求): 各列之形狀、時段、盤後之未沖銷契約數為null、同日之單一月份依月份遞增(主力月份之平手規則與使用端既有之彙整一致之前提)、主力月份日線之日數
    let r1 = await wd.downloadData(TX, pmStart, pmEnd, opt())
    let ok1 = Array.isArray(r1) && r1.length > 0
    check('L1-rows', ok1 && r1.every((r) => r.code === 'TX' && r.time >= `${pmStart}T00:00:00` && r.time <= `${pmEnd}T00:00:00` && (r.session === 'regular' || r.session === 'after')), `rows[${ok1 ? r1.length : r1}]`)
    check('L1-after', ok1 && r1.filter((r) => r.session === 'after').every((r) => r.openInterest === null && r.settle === null) && r1.some((r) => r.month.includes('/')) && r1.every((r) => r.halted === ''))
    let days = ok1 ? [...new Set(r1.map((r) => r.time))] : []
    let asc = ok1 && days.every((t) => {
        let ms = r1.filter((r) => r.time === t && r.session === 'regular' && /^\d{6}$/.test(r.month)).map((r) => r.month)
        return JSON.stringify(ms) === JSON.stringify([...ms].sort())
    })
    check('L1-month-order', asc, `days[${days.length}]`)
    let bars = ok1 ? wd.aggregateFutures(r1) : []
    check('L1-aggregate', bars.length === days.length && bars.every((b) => b.volume > 0 && b.openInterest > 0 && b.open > 0), `bars[${bars.length}] first[${JSON.stringify(bars[0])}]`)

    //L2 saveData TX自上月起(2個請求): 原樣保存(Big5)、readData之上月與downloadData逐列相同
    let s2 = await wd.saveData('liveF', TX, opt({ dayStart: pmStart }))
    check('L2-status', s2.failed.length === 0 && s2.nSaved >= 1, JSON.stringify({ status: s2.status, nSaved: s2.nSaved, nPending: s2.nPending, failed: s2.failed }))
    let fp = path.join(fdOut, 'liveF', 'taifex', 'futures', 'TX', pm.slice(0, 4), `${pm}`)
    let raw = zlib.gunzipSync(fs.readFileSync(`${fp}.body.gz`))
    let head = JSON.parse(fs.readFileSync(`${fp}.head.json`, 'utf8'))
    check('L2-raw', head.size === raw.length && head.state === 'data' && raw.subarray(0, 4).toString('hex') === 'a5e6a9f6', `raw[${raw.length}] head[${head.unit} ${head.fmt}]`)
    let rd = await wd.readData('liveF', TX, null, { fdData: fdOut, dayStart: pmStart, dayEnd: pmEnd })
    check('L2-roundtrip', JSON.stringify(rd.rows) === JSON.stringify(r1) && rd.missingDays.length === 0, `rows[${rd.rows.length}]`)

    //L3 再存一次(1個請求): 上月於結束後取得故略過, 只重取當月(開放中), 無縮減
    let n3 = times.taifex.length
    let s3 = await wd.saveData('liveF', TX, opt({ dayStart: pmStart }))
    check('L3-again', s3.failed.length === 0 && s3.shrunk.length === 0 && s3.nSkipped === 1 && times.taifex.length - n3 === 1, JSON.stringify({ requests: times.taifex.length - n3, status: s3.status, nSkipped: s3.nSkipped, nUnchanged: s3.nUnchanged, nSaved: s3.nSaved }))

    //L4 MTX之首月(1個請求): 自首日2001-04-09起, 首列為該日
    let r4 = await wd.downloadData({ dataset: 'futures', code: 'MTX' }, '2001-03-01', '2001-04-30', opt())
    check('L4-MTX-first', Array.isArray(r4) && r4.length > 0 && r4[0].time === '2001-04-09T00:00:00', `rows[${r4 && r4.length}] first[${r4 && r4[0] && r4[0].time}]`)

    //L5 TX之首月(1個請求): 1998-07-21起共45列
    let r5 = await wd.downloadData(TX, '1998-07-01', '1998-07-31', opt())
    check('L5-TX-first', Array.isArray(r5) && r5.length === 45 && r5[0].time === '1998-07-21T00:00:00', `rows[${r5 && r5.length}] first[${r5 && r5[0] && r5[0].time}]`)

    //L6 三大法人TXF上月(1個請求): 每日3列(自營商、投信、外資及陸資)、商品為臺股期貨、口數之淨額為多減空
    let r6 = await wd.downloadData({ dataset: 'instFutures', code: 'TXF' }, pmStart, pmEnd, opt())
    let ok6 = Array.isArray(r6) && r6.length > 0
    check('L6-TXF', ok6 && r6.length === days.length * 3 && r6.every((r) => r.product === '臺股期貨' && r.tradeNet === r.tradeLong - r.tradeShort && r.oiNet === r.oiLong - r.oiShort), `rows[${ok6 ? r6.length : r6}] days[${days.length}]`)

    //L7 可查窗之首月(1個請求): 窗前之月不送出(unavailable), 窗之首月自窗之起日請求而得資料
    let w = addYear(today, -3)
    let s7 = await wd.saveData('liveI', { dataset: 'instFutures', code: 'TXF' }, opt({ dayStart: `${addMonth(monthOf(w), -1)}-01`, dayEnd: `${monthOf(w)}-28` }))
    check('L7-window', s7.failed.length === 0 && s7.unavailable.length === 1 && s7.unavailable[0].unit === addMonth(monthOf(w), -1) && (s7.nSaved === 1 || s7.nMarked === 1), JSON.stringify({ window: w, unavailable: s7.unavailable, nSaved: s7.nSaved, nMarked: s7.nMarked, failed: s7.failed }))

    //L8 三大法人ALL上月(1個請求): 多種商品
    let r8 = await wd.downloadData({ dataset: 'instFutures', code: 'ALL' }, pmEnd.slice(0, 8) + '01', pmEnd, opt())
    let np = Array.isArray(r8) ? new Set(r8.map((r) => r.product)).size : 0
    check('L8-ALL', np >= 20, `products[${np}] rows[${Array.isArray(r8) ? r8.length : r8}]`)
    checkGaps('taifex')
}


let main = async () => {
    if (part !== 'taifex') {
        await twse()
    }
    if (part !== 'twse') {
        await taifex()
    }
    let nFail = results.filter((r) => !r.ok).length
    console.log(`DONE pass[${results.length - nFail}] fail[${nFail}] requests[twse ${times.twse.length}, taifex ${times.taifex.length}]`)
    process.exitCode = nFail === 0 ? 0 : 1
}

main().catch((err) => {
    console.log('ERROR', err && err.message)
    process.exitCode = 1
})
