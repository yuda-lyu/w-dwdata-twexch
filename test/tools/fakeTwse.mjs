import http from 'http'
import { STAT_NODATA, t86Body, bfiBody, margnBody, fmtqikBody } from './fixtureTwse.mjs'


//fakeTwse, 本機假證交所(埠由作業系統配發; listen(0)): 依網址之報表與日期回應合成之報表; cal為交易日曆 { 'YYYY-MM': [交易日] }; override(report, key)可改寫某單位之回應({ status, headers, body }; body為字串時原樣送出; { destroy: true }為中斷連線; hold為Promise時扣住回應至其resolve); reqs記各請求之網址路徑, sent記各請求所送之本體(位元組)


let REPORT_OF_PATH = { 'fund/T86': 'T86', 'fund/BFI82U': 'BFI82U', 'marginTrading/MI_MARGN': 'MI_MARGN', 'afterTrading/FMTQIK': 'FMTQIK' }


//parseReq, 請求之網址 → { report, key(日報為'YYYY-MM-DD', FMTQIK為'YYYY-MM') }
let parseReq = (url) => {
    let u = new URL(url, 'http://127.0.0.1')
    let p = u.pathname.replace(/^\/rwd\/zh\//, '')
    let ymd = u.searchParams.get('date') || u.searchParams.get('dayDate') || ''
    let day = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`
    let report = REPORT_OF_PATH[p]
    return { report, key: report === 'FMTQIK' ? day.slice(0, 7) : day }
}


//reqKey, 請求之網址路徑簡寫為'報表 鍵'
let reqKey = (url) => {
    let r = parseReq(url)
    return `${r.report} ${r.key}`
}


let createTwseServer = async (cal) => {
    let st = { override: null, reqs: [], sent: new Map() }
    let route = (url) => {
        let { report, key } = parseReq(url)
        if (report === undefined) {
            return { status: 404, body: '' }
        }
        let o = st.override ? st.override(report, key) : undefined
        if (o !== undefined) {
            return o
        }
        if (report === 'FMTQIK') {
            return cal[key] ? { body: fmtqikBody(key, cal[key]) } : { body: { stat: STAT_NODATA } }
        }
        if (!(cal[key.slice(0, 7)] || []).includes(key)) {
            return { body: { stat: STAT_NODATA } }
        }
        return { body: report === 'T86' ? t86Body(key) : report === 'BFI82U' ? bfiBody(key) : margnBody(key) }
    }
    let server = http.createServer(async (rq, res) => {
        st.reqs.push(rq.url)
        let r = route(rq.url)
        if (r.hold) {
            await r.hold //扣住回應至放行(測試須於finally放行)
        }
        if (r.destroy) {
            rq.socket.destroy() //模擬連線中斷(用戶端為network)
            return
        }
        let buf = Buffer.from(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), 'utf8')
        st.sent.set(reqKey(rq.url), buf)
        res.writeHead(r.status || 200, { 'Content-Type': 'application/json;charset=UTF-8', ...(r.headers || {}) })
        res.end(buf)
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    let port = server.address().port
    return {
        port,
        base: `http://127.0.0.1:${port}/rwd/zh/`,
        reqs: () => st.reqs.map(reqKey),
        sent: (k) => st.sent.get(k),
        override: (f) => {
            st.override = f
        },
        reset: () => {
            st.override = null
            st.reqs = []
            st.sent = new Map()
        },
        close: async () => {
            server.closeAllConnections()
            await new Promise((resolve) => server.close(resolve))
        },
    }
}


export { parseReq, reqKey, createTwseServer }
