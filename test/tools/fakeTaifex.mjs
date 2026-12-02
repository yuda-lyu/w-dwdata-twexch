import http from 'http'
import toBig5 from './big5.mjs'


//fakeTaifex, 本機之假期交所(埠由作業系統配發; 只供本測試程序自連): 依POST之表單合成期貨行情與三大法人之回應(Big5之CSV、CRLF; 無資料與錯誤為UTF-8之提示頁), 行為依實測(2026-12-02):
//- 期貨行情(futDataDown): 區間超過1個月 → 提示頁'日期時間錯誤'; 無交易日 → 僅表頭之CSV
//- 三大法人(futContractsDateDown): 起日早於可查窗(今日前推3年) → 提示頁'日期時間錯誤 DateTime error'; 無資料 → 提示頁'查無資料'; commodityId空字串為全部商品
//- 起日晚於迄日或迄日晚於今日 → HTTP 520(實際來源約40秒後才回; 此處立即回, 並記入violations, 測試斷言其為空)
//合成之值逐日、逐月份、逐時段相異(依日期與月份之序號產生)


let HEAD_FUT = '交易日期,契約,到期月份(週別),開盤價,最高價,最低價,收盤價,漲跌價,漲跌%,成交量,結算價,未沖銷契約數,最後最佳買價,最後最佳賣價,歷史最高價,歷史最低價,是否因訊息面暫停交易,交易時段,價差對單式委託成交量'
let HEAD_INST = '日期,商品名稱,身份別,多方交易口數,多方交易契約金額(千元),空方交易口數,空方交易契約金額(千元),多空交易口數淨額,多空交易契約金額淨額(千元),多方未平倉口數,多方未平倉契約金額(千元),空方未平倉口數,空方未平倉契約金額(千元),多空未平倉口數淨額,多空未平倉契約金額淨額(千元)'
let PRODUCT_NAMES = { TXF: '臺股期貨', MXF: '小型臺指期貨' }
let INVESTORS = ['自營商', '投信', '外資及陸資']


//alertPage, 提示頁(UTF-8之HTML)
let alertPage = (msg) => Buffer.from(`<html><head><meta charset="utf-8"></head><body><script>alert("${msg}");history.back();</script></body></html>`, 'utf8')

//dayNo, 日期之序號(自1998-01-01起之日數; 供合成逐日相異之值)
let dayNo = (d) => Math.round((Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) - Date.UTC(1998, 0, 1)) / 86400000)

//nextMonth, 'YYYYMM'之次月
let nextMonth = (m) => {
    let y = Number(m.slice(0, 4))
    let mm = Number(m.slice(4, 6)) + 1
    return mm > 12 ? `${y + 1}01` : `${y}${String(mm).padStart(2, '0')}`
}


/**
 * 合成某代號某日之期貨行情之各列(依來源之次序：各單一月份之一般、盤後，再價差)：近月(該日之月)與次月之單一月份各一般與盤後兩列，以及近月/次月之價差一般一列。近月之成交量大於次月(主力為近月)；盤後之結算價與未沖銷契約數為null。
 *
 * @param {String} code - 契約代號
 * @param {String} d - 日期'YYYY-MM-DD'
 * @returns {Array} 回傳各列(本套件回傳之形狀)
 */
let futRows = (code, d) => {
    let n = dayNo(d)
    let m0 = d.slice(0, 4) + d.slice(5, 7)
    let m1 = nextMonth(m0)
    let time = `${d}T00:00:00`
    let one = (month, session, k) => {
        let base = 20000 + n * 3 + k * 50 + (session === 'after' ? 7 : 0)
        return {
            time,
            code,
            month,
            session,
            open: base + 1,
            high: base + 9,
            low: base - 9,
            close: base + 4,
            change: k === 0 ? 12 : -3,
            changePct: k === 0 ? 0.06 : -0.02,
            volume: (k === 0 ? 30000 : 900) + n % 97 + (session === 'after' ? 11 : 0),
            settle: session === 'after' ? null : base + 3,
            openInterest: session === 'after' ? null : (k === 0 ? 80000 : 2000) + n % 89,
            lastBid: base + 2,
            lastAsk: base + 5,
            historyHigh: 30000 + k,
            historyLow: 10000 + k,
            halted: '',
            spreadVolume: null,
        }
    }
    let sp = { ...one(`${m0}/${m1}`, 'regular', 2), open: 40 + n % 7, high: 45 + n % 7, low: 30 + n % 7, close: 41 + n % 7, change: null, changePct: null, volume: 5 + n % 3, settle: null, openInterest: null, spreadVolume: 300 + n % 11 }
    return [one(m0, 'regular', 0), one(m0, 'after', 0), one(m1, 'regular', 1), one(m1, 'after', 1), sp]
}


//cell, 一欄之文字(null為'-')
let cell = (v) => (v === null ? '-' : String(v))

//futLine, 一列轉為來源之CSV之一行(單一月份之月份欄補兩個空白; 資料列尾端多一個逗號)
let futLine = (r) => {
    let month = r.month.includes('/') ? `${r.month}    ` : `${r.month}  `
    let pct = r.changePct === null ? '-' : `${r.changePct}%`
    return [r.time.slice(0, 10).replace(/-/g, '/'), r.code, month, cell(r.open), cell(r.high), cell(r.low), cell(r.close), cell(r.change), pct, String(r.volume), cell(r.settle), cell(r.openInterest), cell(r.lastBid), cell(r.lastAsk), cell(r.historyHigh), cell(r.historyLow), r.halted, r.session === 'regular' ? '一般' : '盤後', r.spreadVolume === null ? '' : String(r.spreadVolume), ''].join(',')
}

//futCsv, 各列之回應本體(Big5、CRLF)
let futCsv = (rows) => toBig5([HEAD_FUT, ...rows.map(futLine)].join('\n') + '\n')


/**
 * 合成某商品某日之三大法人之各列(每商品3列：自營商、投信、外資及陸資；口數之淨額為多減空)。
 *
 * @param {String} product - 商品名稱
 * @param {String} d - 日期
 * @param {Number} k - 商品之序(使各商品之值相異)
 * @returns {Array} 回傳各列(本套件回傳之形狀)
 */
let instRows = (product, d, k = 0) => {
    let n = dayNo(d)
    return INVESTORS.map((investor, i) => {
        let tl = 1000 + n % 500 + i * 100 + k * 7
        let ts = 900 + n % 300 + i * 50 + k * 3
        let ol = 5000 + n % 700 + i * 10 + k
        let os = 4000 + n % 600 + i * 20 + k
        return {
            time: `${d}T00:00:00`,
            product,
            investor,
            tradeLong: tl,
            tradeLongAmount: tl * 9000,
            tradeShort: ts,
            tradeShortAmount: ts * 9000,
            tradeNet: tl - ts,
            tradeNetAmount: (tl - ts) * 9000 + 1,
            oiLong: ol,
            oiLongAmount: ol * 9000,
            oiShort: os,
            oiShortAmount: os * 9000,
            oiNet: ol - os,
            oiNetAmount: (ol - os) * 9000 - 1,
        }
    })
}

let INST_KEYS = ['tradeLong', 'tradeLongAmount', 'tradeShort', 'tradeShortAmount', 'tradeNet', 'tradeNetAmount', 'oiLong', 'oiLongAmount', 'oiShort', 'oiShortAmount', 'oiNet', 'oiNetAmount']
let instLine = (r) => [r.time.slice(0, 10).replace(/-/g, '/'), r.product, r.investor, ...INST_KEYS.map((k) => String(r[k]))].join(',')
let instCsv = (rows) => toBig5([HEAD_INST, ...rows.map(instLine)].join('\n') + '\n')

//productsOf, 三大法人之請求之商品(commodityId空字串為全部商品; 未知之代號以其代號為名)
let productsOf = (id) => (id === '' ? Object.values(PRODUCT_NAMES) : [PRODUCT_NAMES[id] || `商品${id}`])


//addYears, 日期加年數(2月29日落在非閏年取2月28日)
let addYears = (d, n) => {
    let y = Number(d.slice(0, 4)) + n
    let m = Number(d.slice(5, 7))
    let last = new Date(Date.UTC(y, m, 0)).getUTCDate()
    return `${y}-${d.slice(5, 7)}-${String(Math.min(Number(d.slice(8, 10)), last)).padStart(2, '0')}`
}

//slashDay, 'YYYY/MM/DD' → 'YYYY-MM-DD'(不合回null)
let slashDay = (v) => (typeof v === 'string' && /^\d{4}\/\d{2}\/\d{2}$/.test(v) ? v.replace(/\//g, '-') : null)

//overMonth, 迄日晚於起日加1個月
let overMonth = (ts, te) => {
    let y = Number(ts.slice(0, 4))
    let m = Number(ts.slice(5, 7)) + 1
    let last = new Date(Date.UTC(y, m, 0)).getUTCDate()
    let lim = new Date(Date.UTC(y, m - 1, Math.min(Number(ts.slice(8, 10)), last))).toISOString().slice(0, 10)
    return te > lim
}


/**
 * 建立假期交所。
 *
 * @param {Object} o - { days: { 代號或商品代號: ['YYYY-MM-DD', ...] }(各代號有資料之日；三大法人以商品代號為鍵), today: () => 台北之今日 }
 * @returns {Promise} resolve回傳 { base(端點之前綴，以'/'結尾), reqs(), violations(), override(fn), reset(), close() }
 */
let createTaifexServer = async (o) => {
    let st = { reqs: [], violations: [], override: null }
    //isViolation, 起日晚於迄日或迄日晚於今日(來源回HTTP 520之請求); 不論是否被override覆寫皆記入violations
    let isViolation = (path, form) => {
        let ts = slashDay(form.queryStartDate)
        let te = slashDay(form.queryEndDate)
        if (ts !== null && te !== null && (ts > te || te > o.today())) {
            st.violations.push(`${path} ${ts} ${te}`)
            return true
        }
        return false
    }
    let route = (path, form, vio) => {
        let ts = slashDay(form.queryStartDate)
        let te = slashDay(form.queryEndDate)
        let today = o.today()
        if (ts === null || te === null) {
            return { body: alertPage('日期時間錯誤') }
        }
        if (vio) {
            return { status: 520, body: '' }
        }
        if (path.endsWith('/futDataDown')) {
            if (overMonth(ts, te)) {
                return { body: alertPage('日期時間錯誤') }
            }
            let code = form.commodity_id
            let days = (o.days[code] || []).filter((d) => d >= ts && d <= te)
            let rows = days.flatMap((d) => futRows(code, d))
            //來源之次序: 先各日之單一月份, 後各日之價差(日期不遞增)
            let single = rows.filter((r) => !r.month.includes('/'))
            let spread = rows.filter((r) => r.month.includes('/'))
            return { body: futCsv([...single, ...spread]) }
        }
        if (path.endsWith('/futContractsDateDown')) {
            if (ts < addYears(today, -3)) {
                return { body: alertPage('日期時間錯誤 DateTime error') }
            }
            let id = form.commodityId
            let products = productsOf(id)
            let rows = []
            let days = (o.days[id === '' ? 'ALL' : id] || []).filter((d) => d >= ts && d <= te)
            for (let d of days) {
                products.forEach((p, k) => {
                    rows.push(...instRows(p, d, k))
                })
            }
            return rows.length === 0 ? { body: alertPage('查無資料') } : { body: instCsv(rows) }
        }
        return { status: 404, body: '' }
    }
    let server = http.createServer((rq, res) => {
        let chunks = []
        rq.on('data', (c) => chunks.push(c))
        rq.on('end', async () => {
            let text = Buffer.concat(chunks).toString('utf8')
            let form = Object.fromEntries(new URLSearchParams(text))
            let path = rq.url.split('?')[0]
            let rec = { method: rq.method, path: path.replace(/^.*\//, ''), form, ua: rq.headers['user-agent'] || null, contentType: rq.headers['content-type'] || null }
            st.reqs.push(rec)
            let vio = isViolation(path, form)
            let r = st.override ? st.override(rec) : undefined
            if (r === undefined) {
                r = route(path, form, vio)
            }
            if (r.hold) {
                await r.hold
            }
            if (r.destroy) {
                rq.socket.destroy()
                return
            }
            let buf = Buffer.isBuffer(r.body) ? r.body : Buffer.from(r.body || '', 'utf8')
            res.writeHead(r.status || 200, { 'Content-Type': 'text/html;charset=MS950', ...(r.headers || {}) })
            res.end(buf)
        })
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    let port = server.address().port
    return {
        port,
        base: `http://127.0.0.1:${port}/cht/3/`,
        reqs: () => st.reqs,
        violations: () => st.violations,
        override: (f) => {
            st.override = f
        },
        reset: () => {
            st.reqs = []
            st.override = null
        },
        close: async () => {
            server.closeAllConnections()
            await new Promise((resolve) => server.close(resolve))
        },
    }
}


export { HEAD_FUT, HEAD_INST, PRODUCT_NAMES, alertPage, futRows, futLine, futCsv, instRows, instLine, instCsv, createTaifexServer }
