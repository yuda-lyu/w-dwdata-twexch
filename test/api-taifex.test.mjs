import assert from 'assert'
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import { createFakeTimers, traceAdvance } from 'w-dwdata-source/test/tools/fakeTimers.mjs'
import { resetGates } from 'w-dwdata-source/test/tools/resetGates.mjs'
import * as netGuard from 'w-dwdata-source/test/tools/netGuard.mjs'
import runtime from '../src/runtime.mjs'
import WDwdataTwexch from '../src/WDwdataTwexch.mjs'
import { CLOCK } from '../src/sources/taifex/adapters.mjs'
import { HEAD_FUT, alertPage, futRows, futCsv, instRows, instCsv, createTaifexServer } from './tools/fakeTaifex.mjs'
import { createTwseServer } from './tools/fakeTwse.mjs'
import toBig5 from './tools/big5.mjs'


//規格: sgud/rule/rulebook.md 之 TX-SRC-TAIFEX-1~5(期交所之期貨行情與三大法人: 單位為代號 × 月、原樣存檔、開放中之單位、空回應之類別、可查窗、520、失敗政策)與tx820之G1~G3、G13於期交所資料集之證明(底層w-dwdata-source之逐單位核對、失敗續抓、依鍵提交; 本檔驗其接線)
//經真實之底層與本機假期交所(listen(0); POST表單、Big5之CSV、提示頁); 對外之連線一律擋下(netGuard); 時鐘以w-dwdata-source之假時鐘注入, 等待以觀察事件推進; 假期交所對起日晚於迄日或在未來之請求記入violations(來源回HTTP 520), 本檔結束時斷言為空(不送出此類請求)

let fdRoot = path.resolve('./test/_tmp/api-taifex')

//NOW, 台北2026-11-28(週六)10:00: 當月為2026-11、前一月為2026-10(開放中), 2026-09以前已結束
let NOW = Date.parse('2026-11-28T02:00:00Z')

//DAYS, 合成之各代號有資料之日(期貨行情以契約代號、三大法人以商品代號為鍵; ALL為全部商品)
let TXD = ['2023-11-28', '2023-11-29', '2023-12-04', '2026-08-03', '2026-08-31', '2026-09-01', '2026-09-30', '2026-10-29', '2026-10-30', '2026-11-02', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-30', '2026-12-01']
let DAYS = { TX: TXD, MTX: ['2001-04-09', '2001-04-10'], TXF: TXD, ALL: TXD.slice(0, 4) }

let inRange = (from, to) => (d) => d >= from && d <= to
let futOf = (code, from, to) => DAYS[code].filter(inRange(from, to)).flatMap((d) => futRows(code, d))
let instOf = (from, to) => DAYS.TXF.filter(inRange(from, to)).flatMap((d) => instRows('臺股期貨', d, 0))


let rejected = async (p) => {
    try {
        await p
    }
    catch (err) {
        return err
    }
    assert.fail('Missing expected rejection')
}


describe('api-taifex', function() {
    let server = null
    let clock = null
    let events = []
    let logs = []
    let logReal = null
    let wd = WDwdataTwexch()

    //setNow, 換一個假時鐘(牆鐘起點為t)
    let setNow = (t) => {
        clock = createFakeTimers({ now: t })
        runtime.timers = clock
        events = []
    }

    //mk, 本機假期交所、不節制、不重試、存檔至暫存夾
    let mk = (x = {}) => ({ endpoint: { taifex: server.base }, timeRequestGap: 0, retryTimes: 0, fdData: fdRoot, onTrace: traceAdvance(clock, events), ...x })
    let TX = { dataset: 'futures', code: 'TX' }
    let TXF = { dataset: 'instFutures', code: 'TXF' }

    //fpOf, 單位檔之路徑; reqsOf, 請求之摘要(端點、代號、起迄)
    let fpOf = (name, ds, code, ym, ext) => path.join(fdRoot, name, 'taifex', ds, code, ym.slice(0, 4), `${ym}.${ext}`)
    let reqsOf = () => server.reqs().map((r) => `${r.path === 'futDataDown' ? r.form.commodity_id : r.form.commodityId || 'ALL'} ${r.form.queryStartDate}-${r.form.queryEndDate}`)
    let monthOfReq = (r) => r.form.queryStartDate.slice(0, 7).replace('/', '-')

    before(async function() {
        netGuard.install()
        server = await createTaifexServer({ days: DAYS, today: () => CLOCK.dayOf(clock.now()) })
        fs.rmSync(fdRoot, { recursive: true, force: true })
        logReal = console.log
        console.log = (...a) => {
            logs.push(a.join(' '))
        }
    })

    beforeEach(function() {
        server.reset()
        logs = []
        resetGates()
        setNow(NOW)
    })

    after(async function() {
        console.log = logReal
        runtime.timers = undefined
        let vio = server.violations()
        await server.close()
        fs.rmSync(fdRoot, { recursive: true, force: true })
        assert.deepStrictEqual(netGuard.uninstall(), [], '本檔不得連出本機')
        assert.deepStrictEqual(vio, [], '不送出起日晚於迄日或在未來之請求(來源回HTTP 520)')
    })

    it('F1 downloadData(futures): 依月請求(POST表單: down_type、commodity_id、起迄日YYYY/MM/DD; 迄日夾到台北之今日), 各列依日期遞增且time為YYYY-MM-DDT00:00:00; 代號不分大小寫; 起日早於代號之首日者自首日起', async function() {
        //TX-SRC-TAIFEX-1、TX-SRC-TAIFEX-4
        let rows = await wd.downloadData(TX, '2026-10-15', '2026-12-31', mk())
        assert.deepStrictEqual(rows, futOf('TX', '2026-10-15', '2026-11-28'))
        assert.deepStrictEqual(reqsOf(), ['TX 2026/10/01-2026/10/31', 'TX 2026/11/01-2026/11/28'], '月份為單位; 迄日不晚於今日')
        let r0 = server.reqs()[0]
        assert.deepStrictEqual([r0.method, r0.path, r0.form.down_type, r0.contentType], ['POST', 'futDataDown', '1', 'application/x-www-form-urlencoded'])
        assert.strictEqual(rows[0].time, '2026-10-29T00:00:00')
        server.reset()
        assert.deepStrictEqual(await wd.downloadData({ dataset: 'futures', code: 'tx' }, '2026-10-15', '2026-12-31', mk()), rows)
        server.reset()
        let m = await wd.downloadData({ dataset: 'futures', code: 'MTX' }, '2001-01-01', '2001-04-30', mk())
        assert.deepStrictEqual([m.length, reqsOf()], [10, ['MTX 2001/04/09-2001/04/30']], 'MTX自首日(2001-04-09)起')
    })

    it('F2 downloadData(instFutures): 依月請求(commodityId; ALL為空字串), 各列依日期遞增; 可查窗(今日前推3年)之外之月不送出, 窗之首月自窗之起日起', async function() {
        //TX-SRC-TAIFEX-1、TX-SRC-TAIFEX-4
        let rows = await wd.downloadData(TXF, '2023-01-01', '2023-12-31', mk())
        assert.deepStrictEqual(rows, instOf('2023-11-28', '2023-12-31'))
        assert.deepStrictEqual(reqsOf(), ['TXF 2023/11/28-2023/11/30', 'TXF 2023/12/01-2023/12/31'], '2023-01~10在窗外不送出; 2023-11自窗之起日(2023-11-28)起')
        server.reset()
        let all = await wd.downloadData({ dataset: 'instFutures', code: 'ALL' }, '2023-12-01', '2023-12-31', mk())
        assert.deepStrictEqual(all, [...instRows('臺股期貨', '2023-12-04', 0), ...instRows('小型臺指期貨', '2023-12-04', 1)])
        assert.deepStrictEqual(server.reqs()[0].form, { queryStartDate: '2023/12/01', queryEndDate: '2023/12/31', commodityId: '' })
    })

    it('F3 saveData(futures): 每月存<fdData>/<name>/taifex/futures/<代號>/<YYYY>/<YYYY-MM>.body.gz(回應之原樣)與.head.json(v2); 再存一次: 已結束之月不請求, 當月與前一月重取(內容相同不寫); readData與downloadData逐列相同', async function() {
        //TX-SRC-TAIFEX-4、TX-API-2
        let r1 = await wd.saveData('f3', TX, mk({ dayStart: '2026-08-01' }))
        assert.deepStrictEqual([r1.status, r1.nSaved, r1.failed], ['saved', 4, []])
        let raw = server.reqs().map((r) => futCsv(futOf('TX', r.form.queryStartDate.replace(/\//g, '-'), r.form.queryEndDate.replace(/\//g, '-')).sort((a, b) => (a.month.includes('/') - b.month.includes('/')) || (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))))
        assert.deepStrictEqual(zlib.gunzipSync(fs.readFileSync(fpOf('f3', 'futures', 'TX', '2026-09', 'body.gz'))), raw[1], '本體為回應之原樣(Big5)')
        let h = JSON.parse(fs.readFileSync(fpOf('f3', 'futures', 'TX', '2026-09', 'head.json'), 'utf8'))
        assert.deepStrictEqual([h.v, h.source, h.report, h.unit, h.state, h.fmt, h.endpoint, h.fetchedAt], [2, 'taifex', 'futures/TX', '2026-09', 'data', 'raw', server.base, new Date(NOW).toISOString()])
        server.reset()
        let r2 = await wd.saveData('f3', TX, mk({ dayStart: '2026-08-01' }))
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2026-10', '2026-11'], '已結束之月(08、09)不請求; 前一月與當月重取')
        assert.deepStrictEqual([r2.status, r2.nSkipped, r2.nUnchanged, r2.nSaved], ['upToDate', 2, 2, 0])
        let rd = await wd.readData('f3', TX, null, mk({ dayStart: '2026-08-15' }))
        server.reset()
        assert.deepStrictEqual(rd, { rows: await wd.downloadData(TX, '2026-08-15', '2026-11-28', mk()), missingDays: [] })
        assert.strictEqual(rd.rows.length, futOf('TX', '2026-08-15', '2026-11-28').length)
    })

    it('F4 G1於期交所: 刪除中間之月(兩檔皆刪、或只刪表頭)與壞檔(本體被改)下次即補抓, 只請求該月與開放中之月; readData不靜默缺月', async function() {
        //TX-SRC-TAIFEX-4(tx820 G1: 原型之續抓只自最新月之末日起, 中間之月不補回)
        await wd.saveData('f4', TX, mk({ dayStart: '2026-08-01' }))
        fs.rmSync(fpOf('f4', 'futures', 'TX', '2026-09', 'body.gz'))
        fs.rmSync(fpOf('f4', 'futures', 'TX', '2026-09', 'head.json'))
        fs.rmSync(fpOf('f4', 'futures', 'TX', '2026-08', 'head.json'))
        server.reset()
        let r = await wd.saveData('f4', TX, mk({ dayStart: '2026-08-01' }))
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2026-08', '2026-09', '2026-10', '2026-11'])
        assert.deepStrictEqual([r.nSaved, r.nUnchanged], [2, 2])
        fs.writeFileSync(fpOf('f4', 'futures', 'TX', '2026-08', 'body.gz'), zlib.gzipSync(futCsv(futOf('TX', '2026-08-01', '2026-08-03'))))
        server.reset()
        await wd.saveData('f4', TX, mk({ dayStart: '2026-08-01' }))
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2026-08', '2026-10', '2026-11'], '雜湊不符之月重取')
        let rd = await wd.readData('f4', TX, null, mk())
        assert.deepStrictEqual(rd.rows, futOf('TX', '2026-08-01', '2026-11-28'))
    })

    it('F5 G2於期交所: 已結束之月回僅表頭之CSV(或查無資料)寫unconfirmed記號(原樣)、記入missing, 下次不自動重抓, recheckMissing重驗; 當月之空回應為transient(不寫、計nPending)', async function() {
        //TX-SRC-TAIFEX-4(tx820 G2: 原型判為成功、不建檔而永不再抓)
        server.override((r) => (r.path === 'futDataDown' && monthOfReq(r) === '2026-08' ? { body: toBig5(`${HEAD_FUT}\n`) } : r.path === 'futDataDown' && monthOfReq(r) === '2026-11' ? { body: alertPage('查無資料') } : undefined))
        let r1 = await wd.saveData('f5', TX, mk({ dayStart: '2026-08-01' }))
        assert.deepStrictEqual([r1.status, r1.nSaved, r1.nMarked, r1.nPending, r1.missing], ['saved', 2, 1, 1, [{ dataset: 'futures', unit: '2026-08' }]])
        assert.strictEqual(JSON.parse(fs.readFileSync(fpOf('f5', 'futures', 'TX', '2026-08', 'head.json'), 'utf8')).state, 'unconfirmed')
        assert.ok(!fs.existsSync(fpOf('f5', 'futures', 'TX', '2026-11', 'head.json')), '當月之空回應不寫')
        server.reset()
        let r2 = await wd.saveData('f5', TX, mk({ dayStart: '2026-08-01' }))
        assert.deepStrictEqual([server.reqs().map(monthOfReq), r2.missing], [['2026-10', '2026-11'], [{ dataset: 'futures', unit: '2026-08' }]], '記號之月不自動重抓, 仍記入missing')
        assert.deepStrictEqual((await wd.readData('f5', TX, null, mk())).missingDays, ['2026-08'])
        server.reset()
        let r3 = await wd.saveData('f5', TX, mk({ dayStart: '2026-08-01', recheckMissing: true }))
        assert.deepStrictEqual([server.reqs().map(monthOfReq), r3.nSaved, r3.missing], [['2026-08', '2026-10', '2026-11'], 1, []])
    })

    it('F6 G3於期交所: 某月失敗(格式未知、HTTP 520)記入failed、續抓他月; 520不重試; 下次只補失敗之月(與開放中之月)', async function() {
        //TX-SRC-TAIFEX-3、TX-SRC-TAIFEX-4(tx820 G3: 原型某月失敗即停, 其後之月永遠抓不到)
        server.override((r) => (monthOfReq(r) === '2026-08' ? { body: toBig5(`${HEAD_FUT},新欄\n`) } : monthOfReq(r) === '2026-09' ? { status: 520, body: '' } : undefined))
        let r1 = await wd.saveData('f6', TX, mk({ dayStart: '2026-08-01', retryTimes: 2 }))
        assert.deepStrictEqual(r1.failed, [
            { source: 'taifex', report: 'futures/TX', unit: '2026-08', kind: 'unknownFormat', httpStatus: 200, attempts: 1 },
            { source: 'taifex', report: 'futures/TX', unit: '2026-09', kind: 'badRequest', httpStatus: 520, attempts: 1 },
        ])
        assert.deepStrictEqual([r1.status, r1.nSaved, r1.halted], ['failed', 2, false])
        assert.ok(logs.some((s) => s.startsWith('can not get taifex report[futures/TX] unit[2026-09]') && s.includes('kind[badRequest] status[520]')))
        assert.ok(logs.every((s) => !s.includes(fdRoot) && !s.includes('f6') && !s.includes('127.0.0.1')), '紀錄不含路徑、資料名稱與主機')
        server.reset()
        let r2 = await wd.saveData('f6', TX, mk({ dayStart: '2026-08-01' }))
        assert.deepStrictEqual([server.reqs().map(monthOfReq), r2.nSaved, r2.failed], [['2026-08', '2026-09', '2026-10', '2026-11'], 2, []])
    })

    it('F7 G13於期交所: 重取之回應比既有檔少列(少一日、等量換日、全空)不覆蓋, 記入shrunk(status為anomaly); 列增加者照寫(added)', async function() {
        //TX-SRC-TAIFEX-4(tx820 G13: 原型某日之回應每列合格即整日取代舊列)
        await wd.saveData('f7', TX, mk({ dayStart: '2026-10-01' }))
        let fp = fpOf('f7', 'futures', 'TX', '2026-10', 'body.gz')
        let old = fs.readFileSync(fp)
        let cases = [
            [futCsv(futRows('TX', '2026-10-29')), 10, 5, 5],
            [futCsv([...futRows('TX', '2026-10-28'), ...futRows('TX', '2026-10-29')]), 10, 10, 5],
            [toBig5(`${HEAD_FUT}\n`), 10, 0, 10],
        ]
        for (let [body, nOld, nNew, nLost] of cases) {
            server.reset()
            server.override((r) => (monthOfReq(r) === '2026-10' ? { body } : undefined))
            let r = await wd.saveData('f7', TX, mk({ dayStart: '2026-10-01' }))
            assert.deepStrictEqual([r.status, r.shrunk], ['anomaly', [{ source: 'taifex', report: 'futures/TX', unit: '2026-10', nOld, nNew, nLost }]])
            assert.deepStrictEqual(fs.readFileSync(fp), old, '既有檔不變')
        }
        server.reset()
        server.override((r) => (monthOfReq(r) === '2026-10' ? { body: futCsv([...futRows('TX', '2026-10-28'), ...futRows('TX', '2026-10-29'), ...futRows('TX', '2026-10-30')]) } : undefined))
        let r4 = await wd.saveData('f7', TX, mk({ dayStart: '2026-10-01' }))
        assert.deepStrictEqual([r4.status, r4.added], ['saved', [{ source: 'taifex', report: 'futures/TX', unit: '2026-10', n: 5 }]])
    })

    it('F8 開放中之月(當月與前一月): 月底之資料於次月補上(前一月重取而列增加); 再過一月後不再請求', async function() {
        //TX-SRC-TAIFEX-4
        await wd.saveData('f8', TX, mk({ dayStart: '2026-11-01' }))
        let k = () => JSON.parse(fs.readFileSync(fpOf('f8', 'futures', 'TX', '2026-11', 'head.json'), 'utf8')).size
        let s1 = k()
        setNow(Date.parse('2026-12-01T02:00:00Z'))
        server.reset()
        let r = await wd.saveData('f8', TX, mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual(reqsOf(), ['TX 2026/11/01-2026/11/30', 'TX 2026/12/01-2026/12/01'])
        assert.deepStrictEqual(r.added.find((a) => a.unit === '2026-11'), { source: 'taifex', report: 'futures/TX', unit: '2026-11', n: 5 }, '11-30之5列於12月才取得')
        assert.ok(k() > s1)
        setNow(Date.parse('2027-01-05T02:00:00Z'))
        server.reset()
        await wd.saveData('f8', TX, mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2026-12', '2027-01'], '2026-11已非開放中')
    })

    it('F9 saveData(instFutures): 窗外之月不送出(記入unavailable); 窗之首月自窗之起日請求, 來源回日期時間錯誤者(窗之邊界)亦記為unavailable; 已結束之月查無資料寫unconfirmed記號; 回應之商品與請求不符(G8)為unknownFormat', async function() {
        //TX-SRC-TAIFEX-4、TX-SRC-TAIFEX-2
        let r1 = await wd.saveData('f9', TXF, mk({ dayStart: '2023-09-15', dayEnd: '2024-01-31' }))
        assert.deepStrictEqual(reqsOf(), ['TXF 2023/11/28-2023/11/30', 'TXF 2023/12/01-2023/12/31', 'TXF 2024/01/01-2024/01/31'])
        assert.deepStrictEqual(r1.unavailable, [{ source: 'taifex', report: 'instFutures/TXF', unit: '2023-09' }, { source: 'taifex', report: 'instFutures/TXF', unit: '2023-10' }])
        assert.deepStrictEqual([r1.nSaved, r1.nMarked, r1.missing], [2, 1, [{ dataset: 'instFutures', unit: '2024-01' }]])
        let rd = await wd.readData('f9', TXF, null, mk())
        assert.deepStrictEqual(rd, { rows: instOf('2023-11-28', '2023-12-31'), missingDays: ['2024-01'] })
        server.reset()
        server.override((r) => (monthOfReq(r) === '2023-11' ? { body: alertPage('日期時間錯誤 DateTime error') } : undefined))
        let r2 = await wd.saveData('f9b', TXF, mk({ dayStart: '2023-11-01', dayEnd: '2023-12-31' }))
        assert.deepStrictEqual([r2.unavailable.map((u) => u.unit), r2.nSaved, r2.failed], [['2023-11'], 1, []])
        server.reset()
        server.override((r) => (monthOfReq(r) === '2023-12' ? { body: instCsv(instRows('小型臺指期貨', '2023-12-04')) } : undefined))
        let r3 = await wd.saveData('f9c', TXF, mk({ dayStart: '2023-12-01', dayEnd: '2023-12-31' }))
        assert.deepStrictEqual(r3.failed.map((f) => [f.unit, f.kind]), [['2023-12', 'unknownFormat']])
    })

    it('F10 停抓只停同一主機: 期交所回疑似封鎖頁(非CSV之HTML)用盡重試即停抓期交所, 同一呼叫之證交所照常(各以主機為節制鍵)', async function() {
        //TX-SRC-TAIFEX-3、TX-API-2(w-dwdata-source之停抓限同鍵)
        let tw = await createTwseServer({ '2026-11': ['2026-11-26', '2026-11-27'] })
        try {
            server.override(() => ({ body: '<html><body>busy</body></html>' }))
            let r = await wd.saveData('f10', ['instStock', TX], mk({ dayStart: '2026-11-26', retryTimes: 1, endpoint: { twse: tw.base, taifex: server.base } }))
            assert.deepStrictEqual([r.halted, r.haltedKeys, r.nSaved], [true, [`127.0.0.1:${server.port}`], 2])
            assert.deepStrictEqual(r.failed.map((f) => [f.source, f.unit, f.kind, f.attempts]), [['taifex', '2026-11', 'invalidResponse', 2]])
            assert.strictEqual(server.reqs().length, 2)
        }
        finally {
            await tw.close()
        }
    })

    it('F11 readData與aggregateFutures: 讀回之期貨行情交aggregateFutures得各日之主力月份日線; 依代號之資料集之symbol須不給; 未存者回空', async function() {
        //TX-SRC-TAIFEX-6、TX-API-1
        await wd.saveData('f11', TX, mk({ dayStart: '2026-11-01' }))
        let rd = await wd.readData('f11', TX, null, mk())
        let bars = wd.aggregateFutures(rd.rows)
        assert.deepStrictEqual(bars.map((b) => [b.time, b.month]), ['2026-11-02', '2026-11-26', '2026-11-27', '2026-11-28'].map((d) => [`${d}T00:00:00`, '202611']))
        let d0 = futRows('TX', '2026-11-02').filter((r) => r.session === 'regular' && !r.month.includes('/'))
        assert.deepStrictEqual(bars[0], { time: '2026-11-02T00:00:00', open: d0[0].open, high: d0[0].high, low: d0[0].low, close: d0[0].close, volume: d0[0].volume + d0[1].volume, openInterest: d0[0].openInterest + d0[1].openInterest, month: '202611' })
        let e = await rejected(wd.readData('f11', TX, 'TX', mk()))
        assert.strictEqual(e.message, 'invalid symbol: must be null or undefined for a dataset given with a code (give the code in { dataset, code })')
        assert.deepStrictEqual(await wd.readData('f11', { dataset: 'futures', code: 'MTX' }, null, mk()), { rows: [], missingDays: [] })
    })

    it('F12 來源之事後更正(tx820 §4第7點): opt.refetchDays所在之月、opt.refetchRecent之最近N個月不論已存皆重取; 重取而較少者仍不覆蓋', async function() {
        //TX-SRC-TAIFEX-4、TX-API-2
        await wd.saveData('f12', TX, mk({ dayStart: '2026-08-01' }))
        server.reset()
        await wd.saveData('f12', TX, mk({ dayStart: '2026-08-01', refetchDays: ['2026-08-31'] }))
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2026-08', '2026-10', '2026-11'])
        server.reset()
        server.override((r) => (monthOfReq(r) === '2026-09' ? { body: futCsv(futRows('TX', '2026-09-01')) } : undefined))
        let r = await wd.saveData('f12', TX, mk({ dayStart: '2026-08-01', refetchRecent: 3 }))
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2026-09', '2026-10', '2026-11'])
        assert.deepStrictEqual([r.status, r.shrunk.map((s) => [s.unit, s.nLost])], ['anomaly', [['2026-09', 5]]])
    })

    it('F13 單月之截斷回應(列之欄數不足)重試後只該月失敗(unknownFormat)、不停抓期交所, 其後之月照存; 非CSV之頁(疑似封鎖)則停抓(對照)', async function() {
        //TX-SRC-TAIFEX-3(獨立複審指出: 截斷若歸invalidResponse, 用盡即停抓主機, 單月之壞回應將擋住其後各月)
        let cut = toBig5(`${HEAD_FUT}\n2026/09/01,TX,202609  ,1,2,3\n`)
        server.override((r) => (monthOfReq(r) === '2026-09' ? { body: cut } : undefined))
        let r = await wd.saveData('f13', TX, mk({ dayStart: '2026-08-01', retryTimes: 1 }))
        assert.deepStrictEqual([r.halted, r.failed.map((f) => [f.unit, f.kind, f.attempts]), r.nSaved], [false, [['2026-09', 'unknownFormat', 2]], 3])
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2026-08', '2026-09', '2026-09', '2026-10', '2026-11'])
        server.reset()
        server.override((r) => (monthOfReq(r) === '2026-09' ? { body: '<html>maintenance</html>' } : undefined))
        let r2 = await wd.saveData('f13b', TX, mk({ dayStart: '2026-08-01', retryTimes: 1 }))
        assert.deepStrictEqual([r2.halted, r2.failed.map((f) => [f.unit, f.kind])], [true, [['2026-09', 'invalidResponse'], ['2026-10', 'notRequested'], ['2026-11', 'notRequested']]])
    })

})
