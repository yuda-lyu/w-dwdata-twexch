import assert from 'assert'
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import crypto from 'crypto'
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

//NOW, 台北2026-11-28(週六)10:00: 當月為2026-11(於此時取得即開放中), 2026-10以前已結束(於此時取得即完成)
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

    it('F3 saveData(futures): 每月存<fdData>/<name>/taifex/futures/<代號>/<YYYY>/<YYYY-MM>.body.gz(回應之原樣)與.head.json(v2); 再存一次: 月結束後取得之月不請求, 月中取得之當月重取(內容相同不寫); readData與downloadData逐列相同', async function() {
        //TX-SRC-TAIFEX-4、TX-API-2
        let r1 = await wd.saveData('f3', TX, mk({ dayStart: '2026-08-01' }))
        assert.deepStrictEqual([r1.status, r1.nSaved, r1.failed], ['saved', 4, []])
        let raw = server.reqs().map((r) => futCsv(futOf('TX', r.form.queryStartDate.replace(/\//g, '-'), r.form.queryEndDate.replace(/\//g, '-')).sort((a, b) => (a.month.includes('/') - b.month.includes('/')) || (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))))
        assert.deepStrictEqual(zlib.gunzipSync(fs.readFileSync(fpOf('f3', 'futures', 'TX', '2026-09', 'body.gz'))), raw[1], '本體為回應之原樣(Big5)')
        let h = JSON.parse(fs.readFileSync(fpOf('f3', 'futures', 'TX', '2026-09', 'head.json'), 'utf8'))
        assert.deepStrictEqual([h.v, h.source, h.report, h.unit, h.state, h.fmt, h.endpoint, h.fetchedAt], [2, 'taifex', 'futures/TX', '2026-09', 'data', 'raw', server.base, new Date(NOW).toISOString()])
        server.reset()
        let r2 = await wd.saveData('f3', TX, mk({ dayStart: '2026-08-01' }))
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2026-11'], '月結束後取得之月(08、09、10)不請求; 月中取得之當月重取')
        assert.deepStrictEqual([r2.status, r2.nSkipped, r2.nUnchanged, r2.nSaved], ['upToDate', 3, 1, 0])
        let rd = await wd.readData('f3', TX, null, mk({ dayStart: '2026-08-15' }))
        server.reset()
        assert.deepStrictEqual(rd, { rows: await wd.downloadData(TX, '2026-08-15', '2026-11-28', mk()), missingDays: [] })
        assert.strictEqual(rd.rows.length, futOf('TX', '2026-08-15', '2026-11-28').length)
    })

    it('F4 G1於期交所: 刪除中間之月(兩檔皆刪、或只刪表頭)與壞檔(本體被改)下次即補抓, 只請求該月與開放中之月; readData不靜默缺月(只有本體者即reject)', async function() {
        //TX-SRC-TAIFEX-4(tx820 G1: 原型之續抓只自最新月之末日起, 中間之月不補回)
        await wd.saveData('f4', TX, mk({ dayStart: '2026-08-01' }))
        fs.rmSync(fpOf('f4', 'futures', 'TX', '2026-09', 'body.gz'))
        fs.rmSync(fpOf('f4', 'futures', 'TX', '2026-09', 'head.json'))
        fs.rmSync(fpOf('f4', 'futures', 'TX', '2026-08', 'head.json'))
        let e = await rejected(wd.readData('f4', TX, null, mk()))
        assert.strictEqual(e.message, 'invalid data file: must be a complete file written by the save function (save again to fetch it), report[futures/TX] unit[2026-08]', '只有本體(表頭遺失)之月不靜默略過(w-dwdata-source 1.0.2)')
        server.reset()
        let r = await wd.saveData('f4', TX, mk({ dayStart: '2026-08-01' }))
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2026-08', '2026-09', '2026-11'])
        assert.deepStrictEqual([r.nSaved, r.nUnchanged, r.nSkipped], [2, 1, 1])
        fs.writeFileSync(fpOf('f4', 'futures', 'TX', '2026-08', 'body.gz'), zlib.gzipSync(futCsv(futOf('TX', '2026-08-01', '2026-08-03'))))
        server.reset()
        await wd.saveData('f4', TX, mk({ dayStart: '2026-08-01' }))
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2026-08', '2026-11'], '雜湊不符之月重取')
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
        assert.deepStrictEqual([server.reqs().map(monthOfReq), r2.missing], [['2026-11'], [{ dataset: 'futures', unit: '2026-08' }]], '記號之月(月結束後取得)不自動重抓, 仍記入missing')
        assert.deepStrictEqual((await wd.readData('f5', TX, null, mk())).missingDays, ['2026-08'])
        server.reset()
        let r3 = await wd.saveData('f5', TX, mk({ dayStart: '2026-08-01', recheckMissing: true }))
        assert.deepStrictEqual([server.reqs().map(monthOfReq), r3.nSaved, r3.missing], [['2026-08', '2026-11'], 1, []])
    })

    it('F6 G3於期交所: 某月失敗(格式未知、HTTP 520)記入failed、續抓他月; 520不重試; 下次只補失敗之月(與開放中之月)', async function() {
        //TX-SRC-TAIFEX-3、TX-SRC-TAIFEX-4(tx820 G3: 原型某月失敗即停, 其後之月永遠抓不到)
        server.override((r) => (monthOfReq(r) === '2026-08' ? { body: toBig5(`${HEAD_FUT},新欄\n`) } : monthOfReq(r) === '2026-09' ? { status: 520, body: '' } : undefined))
        let r1 = await wd.saveData('f6', TX, mk({ dayStart: '2026-08-01', retryTimes: 2 }))
        assert.deepStrictEqual(r1.failed, [
            { source: 'taifex', report: 'futures/TX', unit: '2026-08', kind: 'unknownFormat', httpStatus: 200, attempts: 1, request: 1 },
            { source: 'taifex', report: 'futures/TX', unit: '2026-09', kind: 'badRequest', httpStatus: 520, attempts: 1, request: 2 },
        ])
        assert.deepStrictEqual([r1.status, r1.nSaved, r1.halted], ['failed', 2, false])
        assert.ok(logs.some((s) => s.startsWith('can not get taifex report[futures/TX] unit[2026-09]') && s.includes('kind[badRequest] status[520]')))
        assert.ok(logs.every((s) => !s.includes(fdRoot) && !s.includes('f6') && !s.includes('127.0.0.1')), '紀錄不含路徑、資料名稱與主機')
        server.reset()
        let r2 = await wd.saveData('f6', TX, mk({ dayStart: '2026-08-01' }))
        assert.deepStrictEqual([server.reqs().map(monthOfReq), r2.nSaved, r2.failed], [['2026-08', '2026-09', '2026-11'], 2, []])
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
        let re = mk({ dayStart: '2026-10-01', refetchDays: ['2026-10-30'] }) //2026-10已於月後取得, 以refetchDays重取
        for (let [body, nOld, nNew, nLost] of cases) {
            server.reset()
            server.override((r) => (monthOfReq(r) === '2026-10' ? { body } : undefined))
            let r = await wd.saveData('f7', TX, re)
            assert.deepStrictEqual([r.status, r.shrunk], ['anomaly', [{ source: 'taifex', report: 'futures/TX', unit: '2026-10', nOld, nNew, nLost }]])
            assert.deepStrictEqual(fs.readFileSync(fp), old, '既有檔不變')
        }
        server.reset()
        await wd.saveData('f7', TX, mk({ dayStart: '2026-10-01' }))
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2026-11'], '以refetch重取而shrunk之已結束月, 移除選項後仍略過(不因shrunk轉為開放)')
        server.reset()
        server.override((r) => (monthOfReq(r) === '2026-10' ? { body: futCsv([...futRows('TX', '2026-10-28'), ...futRows('TX', '2026-10-29'), ...futRows('TX', '2026-10-30')]) } : undefined))
        let r4 = await wd.saveData('f7', TX, re)
        assert.deepStrictEqual([r4.status, r4.added], ['saved', [{ source: 'taifex', report: 'futures/TX', unit: '2026-10', n: 5 }]])
    })

    it('F8 開放中之月(月中取得): 月底之資料於月後重取並依鍵提交(列增加); 再過一月後不再請求', async function() {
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
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2026-12', '2027-01'], '2026-11已非開放中(月後取得); 2026-12為月中取得')
        server.reset()
        setNow(Date.parse('2027-01-06T02:00:00Z'))
        await wd.saveData('f8', TX, mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2027-01'], '再過一次: 11與12月皆月後取得, 不再請求')
    })

    it('F14 月中取得之月: 其後整數月皆未存檔仍補重取; 重取之本體位元組相同者只更新表頭(refreshed), 其後不再請求; 重取較少列者不覆蓋而維持開放', async function() {
        //TX-SRC-TAIFEX-4(w-dwdata-source之isOpen(unit, env, stored)與只更新表頭)
        let head = (name, ym) => JSON.parse(fs.readFileSync(fpOf(name, 'futures', 'TX', ym, 'head.json'), 'utf8'))
        //1. 其後整月皆未存檔(11-28取得2026-11, 次次呼叫在2027-02)
        await wd.saveData('f14a', TX, mk({ dayStart: '2026-11-01' }))
        setNow(Date.parse('2027-02-10T02:00:00Z'))
        server.reset()
        let r1 = await wd.saveData('f14a', TX, mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2026-11', '2026-12', '2027-01', '2027-02'])
        assert.deepStrictEqual(r1.added.find((a) => a.unit === '2026-11'), { source: 'taifex', report: 'futures/TX', unit: '2026-11', n: 5 }, '11-30之列補上')
        server.reset()
        setNow(Date.parse('2027-02-11T02:00:00Z'))
        await wd.saveData('f14a', TX, mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2027-02'])

        //2. 位元組相同: 2026-10於10-30(月中)取得, 之後無新交易日; 11-02重取同一本體, 只更新表頭, 11-03不再請求
        setNow(Date.parse('2026-10-30T02:00:00Z'))
        server.reset()
        await wd.saveData('f14b', TX, mk({ dayStart: '2026-10-01' }))
        let body0 = fs.readFileSync(fpOf('f14b', 'futures', 'TX', '2026-10', 'body.gz'))
        let mtime0 = fs.statSync(fpOf('f14b', 'futures', 'TX', '2026-10', 'body.gz')).mtimeMs
        let h0 = head('f14b', '2026-10')
        assert.strictEqual(h0.fetchedAt, '2026-10-30T02:00:00.000Z')
        setNow(Date.parse('2026-11-02T02:00:00Z'))
        server.reset()
        let r2 = await wd.saveData('f14b', TX, mk({ dayStart: '2026-10-01' }))
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2026-10', '2026-11'])
        assert.ok(events.some((e) => e.type === 'unit' && e.unit === '2026-10' && e.state === 'refreshed'), '只更新表頭之事件')
        assert.deepStrictEqual([r2.nUnchanged, r2.added.map((a) => a.unit)], [1, ['2026-11']])
        assert.deepStrictEqual(head('f14b', '2026-10'), { ...h0, fetchedAt: '2026-11-02T02:00:00.000Z' }, '表頭只改取得時刻')
        assert.deepStrictEqual(fs.readFileSync(fpOf('f14b', 'futures', 'TX', '2026-10', 'body.gz')), body0)
        assert.strictEqual(fs.statSync(fpOf('f14b', 'futures', 'TX', '2026-10', 'body.gz')).mtimeMs, mtime0, '本體不重寫')
        setNow(Date.parse('2026-11-03T02:00:00Z'))
        server.reset()
        await wd.saveData('f14b', TX, mk({ dayStart: '2026-10-01' }))
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2026-11'], '2026-10已記為月後取得')

        //3. 重取之回應未涵蓋既有列(等量換日): 不覆蓋(shrunk)、取得時刻不前進, 每次呼叫重取; 來源涵蓋後寫入並完成
        setNow(Date.parse('2026-10-29T02:00:00Z'))
        server.reset()
        let o3 = () => mk({ dayStart: '2026-10-01', dayEnd: '2026-10-31' })
        await wd.saveData('f14c', TX, o3())
        let h1 = head('f14c', '2026-10')
        setNow(Date.parse('2026-11-02T02:00:00Z'))
        for (let i = 0; i < 2; i++) {
            server.reset()
            server.override(() => ({ body: futCsv(futRows('TX', '2026-10-28')) }))
            let r3 = await wd.saveData('f14c', TX, o3())
            assert.deepStrictEqual([server.reqs().map(monthOfReq), r3.status, r3.shrunk.map((s) => [s.unit, s.nLost])], [['2026-10'], 'anomaly', [['2026-10', 5]]])
            assert.deepStrictEqual(head('f14c', '2026-10'), h1, '取得時刻不前進')
        }
        server.reset()
        let r4 = await wd.saveData('f14c', TX, o3())
        assert.deepStrictEqual([server.reqs().map(monthOfReq), r4.added], [['2026-10'], [{ source: 'taifex', report: 'futures/TX', unit: '2026-10', n: 5 }]])
        server.reset()
        await wd.saveData('f14c', TX, o3())
        assert.deepStrictEqual(server.reqs(), [], '寫入後(月後取得)不再請求')

        //4. 前一月首次取得即在月後而回無資料: 寫記號(完成), 其後不自動重取, 由recheckMissing重驗(1.0.1時代於次月整月自動重取)
        server.reset()
        server.override(() => ({ body: alertPage('查無資料') }))
        let r5 = await wd.saveData('f14d', TX, o3())
        assert.deepStrictEqual([r5.nMarked, r5.missing], [1, [{ dataset: 'futures', unit: '2026-10' }]])
        setNow(Date.parse('2026-11-03T02:00:00Z'))
        server.reset()
        await wd.saveData('f14d', TX, o3())
        assert.deepStrictEqual(server.reqs(), [], '記號寫於月後, 不開放')
        let r6 = await wd.saveData('f14d', TX, { ...o3(), recheckMissing: true })
        assert.deepStrictEqual([server.reqs().map(monthOfReq), r6.nSaved, r6.missing], [['2026-10'], 1, []])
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

    it('F15 三大法人之離窗之月: 壞檔之本體不可解析者記unrepaired(不送出、不寫、原檔保留)、仍可解析者(只缺表頭)記unavailable; 可查窗已切入之月中存檔無法補齊(shrunk)', async function() {
        //TX-SRC-TAIFEX-4、TX-API-2(w-dwdata-source 1.0.2之壞檔保留)
        let o = () => mk({ dayStart: '2023-11-01', dayEnd: '2023-12-31' })
        await wd.saveData('f15', TXF, o())
        let fpb = fpOf('f15', 'instFutures', 'TXF', '2023-12', 'body.gz')
        fs.writeFileSync(fpb, 'garbage')
        fs.rmSync(fpOf('f15', 'instFutures', 'TXF', '2023-11', 'head.json'))
        setNow(Date.parse('2027-02-01T02:00:00Z')) //可查窗之起日為2024-02-01: 兩月皆在窗外
        server.reset()
        let r = await wd.saveData('f15', TXF, o())
        assert.deepStrictEqual(server.reqs(), [], '窗外之月不送出')
        assert.deepStrictEqual([r.status, r.failed.map((f) => [f.unit, f.kind]), r.unavailable.map((u) => u.unit)], ['failed', [['2023-12', 'unrepaired']], ['2023-11']])
        assert.deepStrictEqual(fs.readFileSync(fpb), Buffer.from('garbage'), '原檔保留')

        //已知限制: 月中存檔後至可查窗切入該月才再存, 較短之回應缺離窗之日, 依鍵提交拒收(shrunk), 無法補齊(外審指出; README已列)
        setNow(Date.parse('2023-11-28T02:00:00Z'))
        server.reset()
        await wd.saveData('f15b', TXF, mk({ dayStart: '2023-11-28', dayEnd: '2023-11-30' }))
        setNow(Date.parse('2026-11-29T02:00:00Z')) //可查窗之起日為2023-11-29
        server.reset()
        let r2 = await wd.saveData('f15b', TXF, mk({ dayStart: '2023-11-28', dayEnd: '2023-11-30' }))
        assert.deepStrictEqual([reqsOf(), r2.status, r2.shrunk.map((s) => [s.unit, s.nLost])], [['TXF 2023/11/29-2023/11/30'], 'anomaly', [['2023-11', 3]]])
    })

    it('F10 停抓只停同一主機: 期交所回疑似封鎖頁(非CSV之HTML)用盡重試即停抓期交所, 同一呼叫之證交所照常(各以主機為節制鍵)', async function() {
        //TX-SRC-TAIFEX-3、TX-API-2(w-dwdata-source之停抓限同鍵)
        let tw = await createTwseServer({ '2026-11': ['2026-11-26', '2026-11-27'] })
        try {
            server.override(() => ({ body: '<html><body>busy</body></html>' }))
            let r = await wd.saveData('f10', [TX, 'instStock'], mk({ dayStart: '2026-11-26', retryTimes: 1, endpoint: { twse: tw.base, taifex: server.base } })) //期交所在前: 其停抓發生後仍須送出證交所
            assert.deepStrictEqual([r.halted, r.haltedKeys, r.nSaved], [true, [`127.0.0.1:${server.port}`], 2])
            assert.deepStrictEqual(r.failed.map((f) => [f.source, f.unit, f.kind, f.attempts]), [['taifex', '2026-11', 'invalidResponse', 2]])
            assert.strictEqual(server.reqs().length, 2)
            assert.deepStrictEqual(tw.reqs(), ['FMTQIK 2026-11', 'T86 2026-11-26', 'T86 2026-11-27'], '停抓期交所之後, 證交所之請求照常送出')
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
        assert.deepStrictEqual(server.reqs().map(monthOfReq), ['2026-08', '2026-11'])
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

    it('F16 已結束之月只缺表頭(本體仍可解析)而來源本次回僅表頭之CSV: 記failed(unrepaired)而不記shrunk、不寫記號, 本體不動; 其後來源有資料即修復', async function() {
        //TX-SRC-TAIFEX-4、TX-API-2(w-dwdata-source之壞檔之保留)
        await wd.saveData('f16', TX, mk({ dayStart: '2026-09-01', dayEnd: '2026-09-30' }))
        let fpb = fpOf('f16', 'futures', 'TX', '2026-09', 'body.gz')
        let fph = fpOf('f16', 'futures', 'TX', '2026-09', 'head.json')
        fs.rmSync(fph)
        let b0 = fs.readFileSync(fpb)
        server.override(() => ({ body: toBig5(`${HEAD_FUT}\n`) }))
        let r = await wd.saveData('f16', TX, mk({ dayStart: '2026-09-01', dayEnd: '2026-09-30' }))
        assert.deepStrictEqual([r.status, r.failed.map((f) => [f.unit, f.kind]), r.shrunk, r.nMarked, r.missing], ['failed', [['2026-09', 'unrepaired']], [], 0, []])
        assert.ok(fs.readFileSync(fpb).equals(b0) && !fs.existsSync(fph), '本體不動、不寫表頭')
        server.reset()
        let r2 = await wd.saveData('f16', TX, mk({ dayStart: '2026-09-01', dayEnd: '2026-09-30' }))
        assert.deepStrictEqual([r2.status, r2.nSaved], ['saved', 1])
        assert.deepStrictEqual((await wd.readData('f16', TX, null, mk())).rows, futOf('TX', '2026-09-01', '2026-09-30'))
    })

    it('F17 本體未收完(斷在末欄之數字中間, 或少三大法人之最後一列): 重試後收完者照存正確之值; 重試用盡者只該月失敗(unknownFormat)、不寫檔, 其他月照存; 已存之檔如此者readData拒絕, saveData重抓修復', async function() {
        //TX-SRC-TAIFEX-2、TX-SRC-TAIFEX-3、TX-API-2
        let M = '2026-09'
        let full = instCsv(instOf('2026-09-01', '2026-09-30'))
        let cutDigit = full.subarray(0, full.length - 3) //少換行與末欄之最後一位數字: 欄數仍足
        let cutRow = full.subarray(0, full.lastIndexOf(10, full.length - 2) + 1) //斷點恰在換行之後: 少一列
        assert.ok(/\d$/.test(cutDigit.toString('latin1')) && cutRow.toString('latin1').endsWith('\n') && cutRow.length < full.length)
        for (let [k, body] of Object.entries({ digit: cutDigit, row: cutRow })) {
            //第一次收不完, 第二次收完
            let n = 0
            server.reset()
            server.override((r) => (monthOfReq(r) === M && ++n === 1 ? { body } : undefined))
            let r1 = await wd.saveData(`f17-${k}`, TXF, mk({ dayStart: '2026-08-01', dayEnd: '2026-10-31', retryTimes: 1 }))
            assert.deepStrictEqual([r1.status, r1.nSaved, r1.failed, server.reqs().map(monthOfReq)], ['saved', 3, [], ['2026-08', M, M, '2026-10']], k)
            assert.deepStrictEqual((await wd.readData(`f17-${k}`, TXF, null, mk())).rows, instOf('2026-08-01', '2026-10-31'), k)
            //皆收不完
            server.reset()
            server.override((r) => (monthOfReq(r) === M ? { body } : undefined))
            let r2 = await wd.saveData(`f17b-${k}`, TXF, mk({ dayStart: '2026-08-01', dayEnd: '2026-10-31', retryTimes: 1 }))
            assert.deepStrictEqual([r2.status, r2.halted, r2.nSaved, r2.failed.map((f) => [f.unit, f.kind, f.attempts])], ['failed', false, 2, [[M, 'unknownFormat', 2]]], k)
            assert.strictEqual(fs.existsSync(fpOf(`f17b-${k}`, 'instFutures', 'TXF', M, 'body.gz')), false, k)
            assert.strictEqual(await wd.downloadData(TXF, '2026-09-01', '2026-09-30', mk()), undefined, k)
            //已存之檔(表頭與本體相符)
            let fph = fpOf(`f17-${k}`, 'instFutures', 'TXF', M, 'head.json')
            let h = JSON.parse(fs.readFileSync(fph, 'utf8'))
            fs.writeFileSync(fpOf(`f17-${k}`, 'instFutures', 'TXF', M, 'body.gz'), zlib.gzipSync(body))
            fs.writeFileSync(fph, JSON.stringify({ ...h, size: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex') }))
            let e = await rejected(wd.readData(`f17-${k}`, TXF, null, mk()))
            assert.ok(e.message.startsWith('invalid data file: ') && e.message.includes(`unit[${M}]`), k)
            server.reset()
            let r3 = await wd.saveData(`f17-${k}`, TXF, mk({ dayStart: '2026-08-01', dayEnd: '2026-10-31' }))
            assert.deepStrictEqual([r3.status, r3.nSaved, server.reqs().map(monthOfReq)], ['saved', 1, [M]], k)
            assert.deepStrictEqual((await wd.readData(`f17-${k}`, TXF, null, mk())).rows, instOf('2026-08-01', '2026-10-31'), k)
        }
    })

    it('F18 opt.debug為true: 期交所之資料集照常下載、儲存(兩資料集一次給)、讀取, 各用其代號, 沒有提示', async function() {
        //TX-SRC-TAIFEX-1、TX-SRC-TAIFEX-4
        let msgs = []
        let on = { debug: true, funLog: (m) => msgs.push(m), dayStart: '2026-10-01', dayEnd: '2026-10-31' }
        let r = await wd.saveData('f18', [TX, TXF], mk(on))
        assert.deepStrictEqual([r.status, r.nSaved, reqsOf().sort()], ['saved', 2, ['TX 2026/10/01-2026/10/31', 'TXF 2026/10/01-2026/10/31']])
        assert.deepStrictEqual((await wd.readData('f18', TX, null, mk(on))).rows, futOf('TX', '2026-10-01', '2026-10-31'))
        assert.deepStrictEqual((await wd.readData('f18', TXF, null, mk(on))).rows, instOf('2026-10-01', '2026-10-31'))
        let { dayStart, dayEnd, ...dl } = on
        assert.deepStrictEqual(await wd.downloadData(TXF, dayStart, dayEnd, mk(dl)), instOf('2026-10-01', '2026-10-31'))
        assert.deepStrictEqual(msgs, [])
    })

})
