import assert from 'assert'
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import crypto from 'crypto'
import { createFakeTimers, traceAdvance, waitUntil, realSetTimeout } from 'w-dwdata-source/test/tools/fakeTimers.mjs'
import { resetGates } from 'w-dwdata-source/test/tools/resetGates.mjs'
import * as netGuard from 'w-dwdata-source/test/tools/netGuard.mjs'
import runtime from '../src/runtime.mjs'
import WDwdataTwexch from '../src/WDwdataTwexch.mjs'
import {
    STAT_NODATA, STAT_BEFORE, STAT_AFTER, t86Body, t86Expect, bfiBody, bfiExpect, margnBody, margnStockExpect, margnMarketExpect, fmtqikBody
} from './tools/fixtureTwse.mjs'
import { createTwseServer } from './tools/fakeTwse.mjs'


//規格: sgud/rule/rulebook.md 之 TX-SRC-TWSE-3~6、TX-API-1~2(介面、存檔形式、失敗政策、空回應之類別、寬限、交易日曆、依鍵提交、讀取與日線對齊; 經w-dwdata-source之接線)
//經真實之底層(w-dwdata-source: Node內建fetch、HTTP分類、節制、重試、單位迴圈)與本機假伺服器(listen(0)); 對外之連線一律擋下(w-dwdata-source之netGuard); 時鐘以w-dwdata-source之假時鐘注入(src/runtime), 等待以觀察事件推進(traceAdvance)

let fdRoot = path.resolve('./test/_tmp/api-twse')

//NOW, 注入之現在: 台北2026-11-28(週六)10:00; 預設寬限(次日起)下2026-11-27已可取
let NOW = Date.parse('2026-11-28T02:00:00Z')

//CAL, 合成之交易日曆: 2026-10已過完(會被快取), 2026-11為當月; 2026-11-21為週六之交易日(驗交易日取自日曆而非星期)
let CAL = {
    '2026-10': ['2026-10-29', '2026-10-30'],
    '2026-11': ['2026-11-02', '2026-11-21', '2026-11-26', '2026-11-27'],
}
let NOV = CAL['2026-11']


let rejected = async (p) => {
    try {
        await p
    }
    catch (err) {
        return err
    }
    assert.fail('Missing expected rejection')
}


describe('api-twse', function() {
    let server = null
    let clock = null
    let events = []
    let logs = []
    let logReal = null
    let wd = WDwdataTwexch()

    //setNow, 換一個假時鐘(牆鐘起點為t; 各自之節制與冷卻狀態)
    let setNow = (t) => {
        clock = createFakeTimers({ now: t })
        runtime.timers = clock
        events = []
    }

    //waitsOf, 觀察事件中某型之等待毫秒數
    let waitsOf = (type) => events.filter((e) => e.type === type).map((e) => e.ms)

    //mk, 本機假伺服器、不節制、不重試、存檔至暫存夾; 等待(節制、重試)以觀察事件推進假時鐘
    let mk = (x = {}) => ({ endpoint: { twse: server.base }, timeRequestGap: 0, retryTimes: 0, fdData: fdRoot, onTrace: traceAdvance(clock, events), ...x })

    //fpOf, 單位檔之路徑
    let fpOf = (name, report, key, ext) => path.join(fdRoot, name, 'twse', report, key.slice(0, 4), `${key}.${ext}`)
    let headOf = (name, report, key) => JSON.parse(fs.readFileSync(fpOf(name, report, key, 'head.json'), 'utf8'))
    let bodyOf = (name, report, key) => zlib.gunzipSync(fs.readFileSync(fpOf(name, report, key, 'body.gz')))
    let calOf = (name, ym) => path.join(fdRoot, name, 'twse', 'FMTQIK', ym.slice(0, 4), `${ym}.json`)

    before(async function() {
        netGuard.install()
        server = await createTwseServer(CAL)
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
        await server.close()
        fs.rmSync(fdRoot, { recursive: true, force: true })
        assert.deepStrictEqual(netGuard.uninstall(), [], '本檔不得連出本機')
    })

    it('A1 downloadData(instStock): 交易日取自每月之交易日曆(含週六交易日), 逐交易日請求T86; 期間夾在今日以前; 各列依規格且time為YYYY-MM-DDT00:00:00; 字串與{ dataset }兩形相同', async function() {
        //TX-API-1、TX-SRC-TWSE-4
        let rows = await wd.downloadData('instStock', '2026-10-30', '2026-12-31', mk())
        let days = ['2026-10-30', ...NOV]
        assert.deepStrictEqual(rows, days.flatMap((d) => [0, 1, 2, 3].map((r) => t86Expect(d, r))))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-10', 'FMTQIK 2026-11', ...days.map((d) => `T86 ${d}`)])
        assert.strictEqual(rows[0].time, '2026-10-30T00:00:00', 'time與w-dwdata-twstock日線同格式')
        server.reset()
        let rows2 = await wd.downloadData({ dataset: 'instStock' }, '2026-10-30', '2026-12-31', mk())
        assert.deepStrictEqual(rows2, rows)
    })

    it('A2 downloadData之其他資料集: instMarket(BFI82U)、marginStock與marginMarket(MI_MARGN)之各列; 起日早於最早日者自最早日起', async function() {
        //TX-API-1、TX-SRC-TWSE-1
        let day = '2026-11-27'
        assert.deepStrictEqual(await wd.downloadData('instMarket', day, day, mk()), [bfiExpect(day)])
        assert.deepStrictEqual(await wd.downloadData('marginStock', day, day, mk()), [0, 1, 2, 3].map((r) => margnStockExpect(day, r)))
        assert.deepStrictEqual(await wd.downloadData('marginMarket', day, day, mk()), [margnMarketExpect(day)])
        server.reset()
        server.override((report, key) => (report === 'FMTQIK' && key === '2004-04' ? { body: fmtqikBody('2004-04', ['2004-04-06', '2004-04-07', '2004-04-08']) } : (report === 'BFI82U' ? { body: bfiBody(key) } : undefined)))
        let r = await wd.downloadData('instMarket', '2004-01-01', '2004-04-30', mk())
        assert.deepStrictEqual(r, [bfiExpect('2004-04-07'), bfiExpect('2004-04-08')])
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2004-04', 'BFI82U 2004-04-07', 'BFI82U 2004-04-08'], '早於BFI82U之最早日(2004-04-07)者不請求')
    })

    it('A3 downloadData: 交易日而來源回無資料者不產生列; 請求失敗、格式未知、交易日曆失敗(含已過完之月回無資料)回undefined; 格式未知不重試, 回應非JSON者重試', async function() {
        //TX-API-2(經w-dwdata-source之HTTP分類與重試)、TX-SRC-TWSE-4(F13)
        server.override((report, key) => (report === 'T86' && key === '2026-11-21' ? { body: { stat: STAT_NODATA } } : undefined))
        let rows = await wd.downloadData('instStock', '2026-11-01', '2026-11-30', mk())
        assert.deepStrictEqual(rows.map((r) => r.time.slice(0, 10)).filter((v, i, a) => a.indexOf(v) === i), ['2026-11-02', '2026-11-26', '2026-11-27'])
        server.reset()
        server.override((report, key) => (report === 'T86' && key === '2026-11-02' ? { status: 500, body: 'x' } : undefined))
        assert.strictEqual(await wd.downloadData('instStock', '2026-11-01', '2026-11-30', mk()), undefined)
        assert.ok(!server.reqs().includes('T86 2026-11-21'), '失敗後不再請求其後之日')
        server.reset()
        let uf = t86Body('2026-11-02')
        uf.fields[2] = '未知'
        server.override((report, key) => (report === 'T86' && key === '2026-11-02' ? { body: uf } : undefined))
        assert.strictEqual(await wd.downloadData('instStock', '2026-11-01', '2026-11-30', mk({ retryTimes: 2 })), undefined)
        assert.strictEqual(server.reqs().filter((v) => v === 'T86 2026-11-02').length, 1, '格式未知不重試')
        server.reset()
        server.override((report, key) => (report === 'T86' && key === '2026-11-02' ? { body: '<html>proxy</html>' } : undefined))
        assert.strictEqual(await wd.downloadData('instStock', '2026-11-02', '2026-11-02', mk({ retryTimes: 2 })), undefined)
        assert.strictEqual(server.reqs().filter((v) => v === 'T86 2026-11-02').length, 3, '非JSON者重試(1+2次)')
        server.reset()
        resetGates() //前段之invalidResponse用盡即停抓同主機, 同一注入時鐘之冷卻跨呼叫保留(A6)
        assert.strictEqual(await wd.downloadData('instStock', '2026-09-01', '2026-09-30', mk()), undefined, '已過完之月之交易日曆回無資料即失敗(F13)')
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-09'])
    })

    it('A4 saveData: 逐交易日存<fdData>/<name>/twse/<報表>/<YYYY>/<日>.body.gz(回應之原樣位元組)與.head.json(表頭); 已過完之月之交易日曆存快取、當月不存; 再呼叫不重抓已有之日(status為upToDate)', async function() {
        //TX-API-2(w-dwdata-source之單位檔; F5、F19)、TX-SRC-TWSE-4、TX-API-1
        let res = await wd.saveData('a4', 'instStock', mk({ dayStart: '2026-10-29' }))
        let days = [...CAL['2026-10'], ...NOV]
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-10', 'FMTQIK 2026-11', ...days.map((d) => `T86 ${d}`)])
        assert.strictEqual(res.status, 'saved')
        assert.deepStrictEqual([res.nSaved, res.nSkipped, res.nMarked, res.nPending, res.first, res.last], [6, 0, 0, 0, '2026-10-29', '2026-11-27'])
        assert.deepStrictEqual([res.failed, res.missing, res.shrunk, res.unavailable, res.halted], [[], [], [], [], false])
        assert.strictEqual(res.fd, path.join(fdRoot, 'a4'))
        for (let d of days) {
            assert.deepStrictEqual(bodyOf('a4', 'T86', d), server.sent(`T86 ${d}`), '本體與回應逐位元組相同(原樣保存, 含notes等鍵)')
        }
        let h = headOf('a4', 'T86', '2026-11-27')
        let sent = server.sent('T86 2026-11-27')
        assert.deepStrictEqual(h, { v: 2, source: 'twse', report: 'T86', unit: '2026-11-27', state: 'data', fmt: 'json', endpoint: server.base, fetchedAt: new Date(NOW).toISOString(), size: sent.length, sha256: crypto.createHash('sha256').update(sent).digest('hex') }, '表頭(w-dwdata-source之v2: 端點與本體之SHA-256)')
        assert.deepStrictEqual(fs.readFileSync(calOf('a4', '2026-10')), server.sent('FMTQIK 2026-10'), '已過完之月之交易日曆以原樣快取')
        assert.ok(!fs.existsSync(calOf('a4', '2026-11')), '當月之交易日曆不快取')
        server.reset()
        let res2 = await wd.saveData('a4', 'instStock', mk({ dayStart: '2026-10-29' }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11'], '已有之日與已過完之月不重抓')
        assert.deepStrictEqual([res2.status, res2.nSaved, res2.nSkipped], ['upToDate', 0, 6])
        server.reset()
        await wd.saveData('a4', 'instStock', mk({ dayStart: '2026-10-29', refetchDays: ['2026-10-30'] }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-10', 'FMTQIK 2026-11', 'T86 2026-10-30'], 'refetchDays所在之月不讀快取(重驗交易日曆)')
    })

    it('A5 saveData: dayStart早於最早日者自最早日起; dayEnd限迄日; 起日晚於今日者無請求', async function() {
        //TX-API-1
        server.override((report, key) => (report === 'FMTQIK' && key === '2012-05' ? { body: fmtqikBody('2012-05', ['2012-05-01', '2012-05-02', '2012-05-03', '2012-05-04']) } : (report === 'T86' && key.startsWith('2012') ? { body: t86Body(key) } : undefined)))
        let res = await wd.saveData('a5', 'instStock', mk({ dayStart: '2012-01-01', dayEnd: '2012-05-03' }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2012-05', 'T86 2012-05-02', 'T86 2012-05-03'], '早於T86之最早日(2012-05-02)與晚於dayEnd者不請求')
        assert.strictEqual(res.nSaved, 2)
        server.reset()
        let res2 = await wd.saveData('a5', 'instStock', mk({ dayStart: '2026-12-15' }))
        assert.deepStrictEqual([server.reqs(), res2.status], [[], 'upToDate'])

        //跨年: 2025-12至2026-01, 存於各年之資料夾, 讀回依日期遞增
        server.reset()
        let cy = { '2025-12': ['2025-12-30', '2025-12-31'], '2026-01': ['2026-01-02', '2026-01-05'] }
        server.override((report, key) => (report === 'FMTQIK' && cy[key] ? { body: fmtqikBody(key, cy[key]) } : (report === 'T86' && (key.startsWith('2025-12') || key.startsWith('2026-01')) ? { body: t86Body(key) } : undefined)))
        let res3 = await wd.saveData('a5y', 'instStock', mk({ dayStart: '2025-12-29', dayEnd: '2026-01-05' }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2025-12', 'FMTQIK 2026-01', 'T86 2025-12-30', 'T86 2025-12-31', 'T86 2026-01-02', 'T86 2026-01-05'])
        assert.deepStrictEqual([res3.nSaved, res3.failed], [4, []])
        assert.ok(fs.existsSync(fpOf('a5y', 'T86', '2025-12-31', 'head.json')) && fs.existsSync(fpOf('a5y', 'T86', '2026-01-02', 'head.json')))
        let ry = await wd.readData('a5y', 'instStock', '2317', { fdData: fdRoot, dayStart: '2025-12-31', dayEnd: '2026-01-02' })
        assert.deepStrictEqual(ry.rows, [t86Expect('2025-12-31', 1), t86Expect('2026-01-02', 1)], '跨年之讀取含兩端且依日期遞增')
    })

    it('A6 saveData之失敗政策: 單日失敗記入failed、續抓他日, 下次只補該日; 429用盡重試即停同一主機(其後之日為notRequested); 連續netFailTimes次連線失敗即停, 0不停; 格式未知亦續抓他日', async function() {
        //TX-API-2(w-dwdata-source之失敗政策, 家族慣例; 草案為遇第一個失敗即停)
        server.override((report, key) => (report === 'T86' && key === '2026-11-21' ? { status: 500, body: 'x' } : undefined))
        let res = await wd.saveData('a6', 'instStock', mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual(res.failed, [{ source: 'twse', report: 'T86', unit: '2026-11-21', kind: 'httpError', httpStatus: 500, attempts: 1, request: 3 }], 'request為本次呼叫內之請求序號(交易日曆為1)')
        assert.deepStrictEqual([res.status, res.kind, res.nSaved, res.halted], ['failed', 'httpError', 3, false])
        assert.ok(server.reqs().includes('T86 2026-11-27'), '失敗之日以後之日照常請求')
        assert.ok(logs.some((s) => s.includes('can not get twse report[T86] unit[2026-11-21]') && s.includes('kind[httpError] status[500]')))
        server.reset()
        let res2 = await wd.saveData('a6', 'instStock', mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11', 'T86 2026-11-21'], '下次只補失敗之日')
        assert.deepStrictEqual([res2.status, res2.nSaved, res2.nSkipped], ['saved', 1, 3])

        server.reset()
        server.override((report, key) => (report === 'T86' && key === '2026-11-02' ? { status: 429, body: 'slow down' } : undefined))
        let res3 = await wd.saveData('a6b', 'instStock', mk({ dayStart: '2026-11-01', retryTimes: 1 }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11', 'T86 2026-11-02', 'T86 2026-11-02'])
        assert.deepStrictEqual([res3.halted, res3.haltedKeys, res3.haltedSources, res3.status], [true, [`127.0.0.1:${server.port}`], [], 'failed'], '停抓限於同一主機(節制鍵)')
        assert.deepStrictEqual(res3.failed.map((f) => [f.unit, f.kind, f.attempts]), [['2026-11-02', 'rateLimited', 2], ['2026-11-21', 'notRequested', 0], ['2026-11-26', 'notRequested', 0], ['2026-11-27', 'notRequested', 0]])
        //同一注入時鐘之停抓冷卻(429無Retry-After者10分鐘)跨呼叫保留(runtime之時鐘原樣交底層): 下一次呼叫不送出, 交易日曆即notRequested; 冷卻期滿後照常
        server.reset()
        let res3b = await wd.saveData('a6b2', 'instStock', mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual([server.reqs(), res3b.failed.map((f) => [f.unit, f.kind, f.attempts])], [[], [['2026-11', 'calendar-notRequested', 0]]])
        clock.advance(10 * 60 * 1000)
        let res3c = await wd.saveData('a6b2', 'instStock', mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual([server.reqs()[0], res3c.nSaved], ['FMTQIK 2026-11', 4])

        resetGates() //以下各段明示換新時鐘與節制狀態
        setNow(NOW)
        server.reset()
        server.override((report, key) => (report === 'T86' && (key === '2026-11-02' || key === '2026-11-21') ? { destroy: true } : undefined))
        let res4 = await wd.saveData('a6c', 'instStock', mk({ dayStart: '2026-11-01', netFailTimes: 2 }))
        assert.deepStrictEqual(res4.failed.map((f) => [f.unit, f.kind]), [['2026-11-02', 'network'], ['2026-11-21', 'network'], ['2026-11-26', 'notRequested'], ['2026-11-27', 'notRequested']])
        assert.strictEqual(res4.halted, true)
        resetGates()
        setNow(NOW)
        server.reset()
        server.override((report, key) => (report === 'T86' && (key === '2026-11-02' || key === '2026-11-21') ? { destroy: true } : undefined))
        let res5 = await wd.saveData('a6d', 'instStock', mk({ dayStart: '2026-11-01', netFailTimes: 0 }))
        assert.deepStrictEqual([res5.halted, res5.nSaved], [false, 2], 'netFailTimes為0不停')

        resetGates()
        setNow(NOW)
        server.reset()
        let uf = t86Body('2026-11-02')
        uf.fields[2] = '未知'
        server.override((report, key) => (report === 'T86' && key === '2026-11-02' ? { body: uf } : undefined))
        let res6 = await wd.saveData('a6e', 'instStock', mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual([res6.failed.map((f) => [f.unit, f.kind]), res6.nSaved], [[['2026-11-02', 'unknownFormat']], 3], '格式未知之日不擋其後之日')
    })

    it('A7 空回應之類別與寬限: 交易日而無資料寫unconfirmed記號(記入missing, 不自動重抓, recheckMissing重驗); 查詢日期小於寫notListed(終態); 查詢日期大於為unavailable(不寫); 未過寬限之日不請求(nPending)', async function() {
        //TX-API-2、TX-SRC-TWSE-5(F4)
        server.override((report, key) => {
            if (report !== 'T86') {
                return undefined
            }
            return { '2026-11-02': { body: { stat: STAT_BEFORE } }, '2026-11-26': { body: { stat: STAT_NODATA } }, '2026-11-27': { body: { stat: STAT_AFTER } } }[key]
        })
        let res = await wd.saveData('a7', 'instStock', mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual([res.nSaved, res.nMarked, res.status], [1, 2, 'saved'])
        assert.deepStrictEqual(res.missing, [{ dataset: 'instStock', unit: '2026-11-26' }])
        assert.deepStrictEqual(res.unavailable, [{ source: 'twse', report: 'T86', unit: '2026-11-27' }])
        assert.strictEqual(headOf('a7', 'T86', '2026-11-26').state, 'unconfirmed')
        assert.strictEqual(headOf('a7', 'T86', '2026-11-02').state, 'notListed')
        assert.deepStrictEqual(bodyOf('a7', 'T86', '2026-11-26'), server.sent('T86 2026-11-26'), '記號亦存回應之原樣')
        assert.ok(!fs.existsSync(fpOf('a7', 'T86', '2026-11-27', 'head.json')), '超出可查窗者不寫')
        server.reset()
        let res2 = await wd.saveData('a7', 'instStock', mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11', 'T86 2026-11-27'], '記號之日不自動重抓; 不可查之日下次再試')
        assert.deepStrictEqual(res2.missing, [{ dataset: 'instStock', unit: '2026-11-26' }])
        server.reset()
        let res3 = await wd.saveData('a7', 'instStock', mk({ dayStart: '2026-11-01', recheckMissing: true }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11', 'T86 2026-11-26'], 'recheckMissing只重驗unconfirmed(notListed為終態)')
        assert.deepStrictEqual([res3.nSaved, res3.missing], [1, []])
        assert.strictEqual(headOf('a7', 'T86', '2026-11-26').state, 'data')

        server.reset()
        let res4 = await wd.saveData('a7b', 'instStock', mk({ dayStart: '2026-11-01', timeGrace: 2 * 86400000 }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11', 'T86 2026-11-02', 'T86 2026-11-21', 'T86 2026-11-26'], '2026-11-27未過48小時之寬限')
        assert.deepStrictEqual([res4.nPending, res4.nSaved], [1, 3])

        server.reset()
        let res4b = await wd.saveData('a7d', 'instStock', mk({ dayStart: '2026-11-01', timeGrace: 30 * 86400000 })) //超過2147483647毫秒(w-dwdata-source 1.0.1之舊上限, 超過即改用預設)
        assert.deepStrictEqual([server.reqs(), res4b.nPending, res4b.nSaved], [['FMTQIK 2026-11'], 4, 0], 'opt.timeGrace為非負安全整數即採用')

        setNow(Date.parse('2026-11-27T10:00:00Z')) //台北2026-11-27 18:00(交易日之當日)
        server.reset()
        let res5 = await wd.saveData('a7c', 'instStock', mk({ dayStart: '2026-11-26' }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11', 'T86 2026-11-26'], '預設寬限(次日起)下當日不請求')
        assert.deepStrictEqual([res5.nPending, res5.nSaved], [1, 1])
    })

    it('A8 readData: 讀回之各列與downloadData逐欄相同(依日期遞增); 代號可帶.TW與小寫; 代號陣列回{ 代號: 各列 }; dayStart與dayEnd含兩端; 全市場之資料集', async function() {
        //TX-API-1(跨套件契約: time為'YYYY-MM-DDT00:00:00')
        await wd.saveData('a8', ['instStock', 'instMarket'], mk({ dayStart: '2026-10-29' }))
        let days = [...CAL['2026-10'], ...NOV]
        let r1 = await wd.readData('a8', 'instStock', '2330.tw', { fdData: fdRoot })
        assert.deepStrictEqual(r1, { rows: days.map((d) => t86Expect(d, 0)), missingDays: [] })
        let dl = await wd.downloadData('instStock', '2026-10-29', '2026-11-27', mk())
        assert.deepStrictEqual(r1.rows, dl.filter((r) => r.code === '2330'))
        let r2 = await wd.readData('a8', 'instStock', ['2317', '0050', '2317'], { fdData: fdRoot, dayStart: '2026-11-02', dayEnd: '2026-11-26' })
        assert.deepStrictEqual(r2.rows, { '2317': ['2026-11-02', '2026-11-21', '2026-11-26'].map((d) => t86Expect(d, 1)), '0050': ['2026-11-02', '2026-11-21', '2026-11-26'].map((d) => t86Expect(d, 2)) })
        assert.deepStrictEqual(Object.keys(r2.rows), ['2317', '0050'], '去重複; 鍵之列舉序依JS之屬性次序(README載明)')
        let r3 = await wd.readData('a8', { dataset: 'instMarket' }, null, { fdData: fdRoot, dayStart: '2026-11-27' })
        assert.deepStrictEqual(r3, { rows: [bfiExpect('2026-11-27')], missingDays: [] })
        let r4 = await wd.readData('none', 'instStock', '2330', { fdData: fdRoot })
        assert.deepStrictEqual(r4, { rows: [], missingDays: [] }, '尚未存檔者回空結果')
    })

    it('A9 壞檔: readData遇不合之檔即reject(報表與日期); saveData驗正文(格式、日期)而非只看存在, 壞檔、寫到一半、正文日期不符者重抓; 非日檔名之檔與資料夾略過', async function() {
        //TX-API-2(w-dwdata-source之壞檔重抓; F14、G1)、TX-SRC-TWSE-6(checkStored驗正文)
        await wd.saveData('a9', 'instStock', mk({ dayStart: '2026-11-01' }))
        fs.writeFileSync(fpOf('a9', 'T86', '2026-11-02', 'body.gz'), 'garbage')
        fs.unlinkSync(fpOf('a9', 'T86', '2026-11-21', 'head.json'))
        let other = Buffer.from(JSON.stringify(t86Body('2026-11-25')), 'utf8')
        fs.writeFileSync(fpOf('a9', 'T86', '2026-11-26', 'body.gz'), zlib.gzipSync(other))
        let h = headOf('a9', 'T86', '2026-11-26')
        fs.writeFileSync(fpOf('a9', 'T86', '2026-11-26', 'head.json'), JSON.stringify({ ...h, size: other.length, sha256: crypto.createHash('sha256').update(other).digest('hex') })) //表頭之大小與雜湊皆配合他日之本體: 只有正文之日期不符(由鉤子checkStored驗)
        fs.writeFileSync(path.join(fdRoot, 'a9', 'twse', 'T86', '2026', 'readme.txt'), 'x')
        fs.writeFileSync(path.join(fdRoot, 'a9', 'twse', 'T86', '2026', '2026-13-45.head.json'), '{}') //檔名形似日期而非真實之日: 略過
        fs.mkdirSync(path.join(fdRoot, 'a9', 'twse', 'T86', '2026', 'sub'))
        let err = await rejected(wd.readData('a9', 'instStock', '2330', { fdData: fdRoot }))
        assert.strictEqual(err.message, 'invalid data file: must be a complete file written by the save function (save again to fetch it), report[T86] unit[2026-11-02]', 'w-dwdata-source之runRead之固定訊息')
        let lone = await rejected(wd.readData('a9', 'instStock', '2330', { fdData: fdRoot, dayStart: '2026-11-21', dayEnd: '2026-11-21' }))
        assert.strictEqual(lone.message, 'invalid data file: must be a complete file written by the save function (save again to fetch it), report[T86] unit[2026-11-21]', '只有本體(表頭遺失)者不靜默略過')
        server.reset()
        let res = await wd.saveData('a9', 'instStock', mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11', 'T86 2026-11-02', 'T86 2026-11-21', 'T86 2026-11-26'], '壞檔、只有本體、正文日期不符者重抓')
        assert.deepStrictEqual([res.nSaved, res.nSkipped], [3, 1])
        let r = await wd.readData('a9', 'instStock', '2330', { fdData: fdRoot })
        assert.deepStrictEqual(r.rows, NOV.map((d) => t86Expect(d, 0)))
    })

    it('A10 MI_MARGN之個股表無列而統計表有列: 存檔, marginMarket照取, marginStock記入missing與missingDays(F10); marginStock與marginMarket以陣列給定時同日只請求一次', async function() {
        //TX-SRC-TWSE-3、TX-API-2(同報表之互斥; F15)
        let e = margnBody('2026-11-27')
        e.tables[1].data = []
        server.override((report, key) => (report === 'MI_MARGN' && key === '2026-11-27' ? { body: e } : undefined))
        let res = await wd.saveData('a10', ['marginStock', 'marginMarket'], mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11', ...NOV.map((d) => `MI_MARGN ${d}`)], '同報表之兩資料集同日只請求一次')
        assert.deepStrictEqual([res.nSaved, res.missing], [4, [{ dataset: 'marginStock', unit: '2026-11-27' }]])
        let m = await wd.readData('a10', 'marginMarket', undefined, { fdData: fdRoot })
        assert.deepStrictEqual(m, { rows: NOV.map((d) => margnMarketExpect(d)), missingDays: [] })
        let s = await wd.readData('a10', 'marginStock', '2330', { fdData: fdRoot })
        assert.deepStrictEqual(s, { rows: ['2026-11-02', '2026-11-21', '2026-11-26'].map((d) => margnStockExpect(d, 0)), missingDays: ['2026-11-27'] })
        server.reset()
        let res2 = await wd.saveData('a10', 'marginMarket', mk({ dayStart: '2026-11-01', recheckMissing: true }))
        assert.deepStrictEqual([server.reqs(), res2.missing], [['FMTQIK 2026-11'], []], 'marginMarket於該日有列, 不重驗')
        server.reset()
        let res3 = await wd.saveData('a10', 'marginStock', mk({ dayStart: '2026-11-01', recheckMissing: true }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11', 'MI_MARGN 2026-11-27'], 'recheckMissing重驗該資料集無列之日')
        assert.deepStrictEqual([res3.nSaved, res3.missing], [1, []])
    })

    it('A11 交易日曆: 今日為月末時當月不快取(F9); 次月起快取該月; 已過完之月回無資料為失敗(記於所列之報表、單位為該月、kind冠calendar-), 他月照常(F13); 快取檔不合即重取', async function() {
        //TX-SRC-TWSE-4
        setNow(Date.parse('2026-11-30T02:00:00Z'))
        let r1 = await wd.saveData('a11', 'instStock', mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual([r1.status, r1.nSaved, r1.failed], ['saved', 4, []])
        assert.ok(!fs.existsSync(calOf('a11', '2026-11')), '今日為月末時當月不快取')
        setNow(Date.parse('2026-12-01T02:00:00Z'))
        server.reset()
        let r2 = await wd.saveData('a11', 'instStock', mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11', 'FMTQIK 2026-12'])
        assert.deepStrictEqual([r2.status, r2.failed], ['upToDate', []], '當月(2026-12)回無資料為無交易日, 不算失敗')
        assert.ok(!fs.existsSync(calOf('a11', '2026-12')), '當月之無資料不快取')
        assert.ok(fs.existsSync(calOf('a11', '2026-11')), '次月起快取')
        fs.writeFileSync(calOf('a11', '2026-11'), '{"stat":"OK"')
        server.reset()
        await wd.saveData('a11', 'instStock', mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11', 'FMTQIK 2026-12'], '快取檔不合即重取')
        assert.deepStrictEqual(fs.readFileSync(calOf('a11', '2026-11')), server.sent('FMTQIK 2026-11'), '重取後改寫快取')
        server.reset()
        let res = await wd.saveData('a11b', 'instStock', mk({ dayStart: '2026-09-01' }))
        assert.deepStrictEqual(res.failed, [{ source: 'twse', report: 'T86', unit: '2026-09', kind: 'calendar-noData', httpStatus: 200, attempts: 1, request: 1 }])
        assert.strictEqual(res.nSaved, 6, '他月之交易日照常存檔')
    })

    it('A12 同報表之兩個存檔並行(同一行程)不重複請求同一日(互斥); status之三值(saved、upToDate、failed)', async function() {
        //TX-API-2(同報表之互斥; F15)、TX-API-1(F16)
        let [a, b] = await Promise.all([
            wd.saveData('a12', 'marginStock', mk({ dayStart: '2026-11-01' })),
            wd.saveData('a12', 'marginMarket', mk({ dayStart: '2026-11-01' })),
        ])
        assert.strictEqual(server.reqs().filter((v) => v.startsWith('MI_MARGN')).length, 4, '每日只請求一次')
        assert.deepStrictEqual([a.status, a.nSaved, b.status, b.nSkipped], ['saved', 4, 'upToDate', 4])
    })

    it('A13 refetchDays與refetchRecent: 指定之日不論已存皆重抓; 依鍵提交(replace): 新回應之代號未涵蓋既有者不覆蓋(shrunk、status為anomaly), 涵蓋者覆蓋(added); 既有資料而新回應為無資料者亦不覆蓋; 新舊本體相同不寫(nUnchanged)', async function() {
        //TX-API-2(w-dwdata-source之依鍵提交; G13)、F14之重抓選項
        await wd.saveData('a13', 'instStock', mk({ dayStart: '2026-11-01' }))
        let orig = bodyOf('a13', 'T86', '2026-11-27')
        server.reset()
        server.override((report, key) => (report === 'T86' && key === '2026-11-27' ? { body: t86Body(key, 2) } : undefined))
        let r1 = await wd.saveData('a13', 'instStock', mk({ dayStart: '2026-11-01', refetchDays: ['2026-11-27'] }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11', 'T86 2026-11-27'])
        assert.deepStrictEqual([r1.status, r1.shrunk], ['anomaly', [{ source: 'twse', report: 'T86', unit: '2026-11-27', nOld: 4, nNew: 2, nLost: 2 }]])
        assert.deepStrictEqual(bodyOf('a13', 'T86', '2026-11-27'), orig, '較少之回應不覆蓋')
        server.reset()
        let swapped = t86Body('2026-11-27', 4)
        swapped.data[3][0] = '9999' //等量換鍵: 列數相同而少了一個既有之代號
        server.override((report, key) => (report === 'T86' && key === '2026-11-27' ? { body: swapped } : undefined))
        let r1b = await wd.saveData('a13', 'instStock', mk({ dayStart: '2026-11-01', refetchDays: ['2026-11-27'] }))
        assert.deepStrictEqual(r1b.shrunk.map((x) => [x.nOld, x.nNew, x.nLost]), [[4, 4, 1]], '列數相同而換掉代號者亦不覆蓋(只比列數時漏網)')
        assert.deepStrictEqual(bodyOf('a13', 'T86', '2026-11-27'), orig)
        server.reset()
        server.override((report, key) => (report === 'T86' && key === '2026-11-27' ? { body: { stat: STAT_NODATA } } : undefined))
        let r2 = await wd.saveData('a13', 'instStock', mk({ dayStart: '2026-11-01', refetchDays: ['2026-11-27'] }))
        assert.deepStrictEqual(r2.shrunk.map((x) => [x.unit, x.nNew, x.nLost]), [['2026-11-27', 0, 4]])
        assert.strictEqual(headOf('a13', 'T86', '2026-11-27').state, 'data')
        server.reset()
        server.override((report, key) => (report === 'T86' && key === '2026-11-27' ? { body: t86Body(key, 5) } : undefined))
        let r3 = await wd.saveData('a13', 'instStock', mk({ dayStart: '2026-11-01', refetchDays: ['2026-11-27'] }))
        assert.deepStrictEqual([r3.status, r3.nSaved, r3.shrunk, r3.added], ['saved', 1, [], [{ source: 'twse', report: 'T86', unit: '2026-11-27', n: 1 }]])
        assert.deepStrictEqual(bodyOf('a13', 'T86', '2026-11-27'), server.sent('T86 2026-11-27'), '涵蓋既有代號之回應覆蓋')
        server.reset()
        let r4 = await wd.saveData('a13', 'instStock', mk({ dayStart: '2026-11-01', refetchRecent: 2 }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11', 'T86 2026-11-26', 'T86 2026-11-27'])
        assert.deepStrictEqual([r4.nSaved, r4.nUnchanged, r4.shrunk.map((x) => x.unit)], [0, 1, ['2026-11-27']], '11-26之本體相同不寫; 11-27少一代號不覆蓋')
        server.reset()
        await wd.saveData('a13', 'instStock', mk({ dayStart: '2026-11-01', refetchDays: ['2026-10-30'] }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11'], '範圍外之重抓日不請求')
    })

    it('A14 syncData: run之首輪補抓並以syncDone通知, 其後stop; 執行參數無效改用預設(不拋); 排程與各輪用建立時之時鐘', async function() {
        //TX-API-2(w-dwdata-source之同步)
        let evs = []
        let done = null
        let p = new Promise((resolve) => {
            done = resolve
        })
        let onTrace = (e) => {
            evs.push(e)
            if (e.type === 'syncDone') {
                done()
            }
        }
        let sync = wd.syncData('a14', 'instStock', mk({ dayStart: '2026-11-01', timeSyncInterval: 'x', retryTimes: -1, onTrace }))
        runtime.timers = undefined //建立後改回真時鐘: 排程與各輪仍用建立時之時鐘
        sync.run()
        await p
        assert.ok(clock.delays.includes(6 * 3600 * 1000), 'timeSyncInterval無效改用預設6小時(下一輪之計時器)')
        assert.deepStrictEqual([headOf('a14', 'T86', '2026-11-27').fetchedAt, server.reqs().includes('FMTQIK 2026-12')], [new Date(NOW).toISOString(), false], '各輪之現在與今日取自建立時之時鐘')
        sync.stop()
        let d = evs.find((e) => e.type === 'syncDone')
        assert.deepStrictEqual([d.n, d.status, d.kind], [1, 'saved', ''])
        assert.ok(evs.some((e) => e.type === 'unit' && e.unit === '2026-11-27' && e.state === 'saved'))
        let at = evs.filter((e) => e.type === 'attempt')
        assert.ok(at.length > 0 && at.every((e) => JSON.stringify(Object.keys(e)) === JSON.stringify(['type', 'n'])), 'attempt事件不帶主機(V20)')
        let n = evs.length
        clock.advance(6 * 3600 * 1000)
        await new Promise((resolve) => realSetTimeout(resolve, 20)) //否定斷言之觀察窗
        assert.strictEqual(evs.length, n, 'stop後推進時鐘過同步間隔亦不再開新輪')
        sync.run()
        sync.stop()
        let n2 = evs.length
        clock.advance(6 * 3600 * 1000)
        await new Promise((resolve) => realSetTimeout(resolve, 20)) //否定斷言之觀察窗
        assert.strictEqual(evs.length, n2, 'stop後不再呼叫觀察回調')
        assert.ok(fs.existsSync(fpOf('a14', 'T86', '2026-11-27', 'head.json')))
    })

    it('A17 syncData之stop於請求進行中: 進行中之單位完成後不再請求他單位, 且stop後不再呼叫觀察回調(含該輪之單位與請求之事件)', async function() {
        //TX-API-2(w-dwdata-source之同步; dspec〈計時器相關函數之觀察回調與測試〉§2: 函數釋放後不再呼叫)
        let release = null
        let hold = new Promise((resolve) => {
            release = resolve
        })
        let reached = false
        server.override((report, key) => {
            if (report === 'T86' && key === '2026-11-21') {
                reached = true
                return { hold, body: t86Body(key) }
            }
            return undefined
        })
        let evs = []
        let sync = wd.syncData('a17', 'instStock', mk({ dayStart: '2026-11-01', onTrace: (e) => evs.push(e) }))
        try {
            sync.run()
            await waitUntil(() => reached)
            sync.stop()
            let n = evs.length
            release()
            await waitUntil(() => fs.existsSync(fpOf('a17', 'T86', '2026-11-21', 'head.json'))) //進行中之單位照常完成
            await new Promise((resolve) => realSetTimeout(resolve, 20)) //否定斷言之觀察窗
            assert.strictEqual(evs.length, n, 'stop後不再呼叫觀察回調')
            assert.deepStrictEqual(server.reqs().filter((v) => v.startsWith('T86')), ['T86 2026-11-02', 'T86 2026-11-21'], '進行中之單位之後不再請求')
        }
        finally {
            sync.stop()
            release()
        }
    })

    it('A18 HTTP層之實路徑: 403用盡重試即停抓; 轉址不跟隨(目標不被連)而為invalidResponse; 疑似封鎖頁(非JSON)用盡重試亦停抓; 逾時(timeRequest)為timeout', async function() {
        //TX-API-2(w-dwdata-source之HTTP分類、轉址政策與停抓; 第819項§5重用②: 封鎖含疑似封鎖頁之invalidResponse重試用盡)
        server.override((report, key) => (report === 'T86' && key === '2026-11-26' ? { status: 403, body: 'forbidden' } : undefined))
        let r1 = await wd.saveData('a18a', 'instStock', mk({ dayStart: '2026-11-26', retryTimes: 1 }))
        assert.deepStrictEqual([r1.halted, r1.failed.map((f) => [f.unit, f.kind, f.attempts])], [true, [['2026-11-26', 'blocked', 2], ['2026-11-27', 'notRequested', 0]]])

        let other = await createTwseServer(CAL)
        try {
            resetGates() //各段明示換新時鐘與節制狀態(同A6)
            setNow(NOW)
            server.reset()
            server.override((report, key) => (report === 'T86' && key === '2026-11-26' ? { status: 302, headers: { 'Location': `${other.base}fund/T86?date=20261126&selectType=ALLBUT0999&response=json` }, body: '' } : undefined))
            let r2 = await wd.saveData('a18b', 'instStock', mk({ dayStart: '2026-11-26', retryTimes: 1 }))
            assert.deepStrictEqual(other.reqs(), [], '轉址之目標不被連')
            assert.deepStrictEqual([r2.halted, r2.failed.map((f) => [f.unit, f.kind, f.httpStatus])], [true, [['2026-11-26', 'invalidResponse', 302], ['2026-11-27', 'notRequested', null]]])
        }
        finally {
            await other.close()
        }

        resetGates()
        setNow(NOW)
        server.reset()
        server.override((report, key) => (report === 'T86' && key === '2026-11-26' ? { body: '<html>please wait</html>' } : undefined))
        let r3 = await wd.saveData('a18c', 'instStock', mk({ dayStart: '2026-11-26', retryTimes: 1 }))
        assert.deepStrictEqual([r3.halted, r3.failed.map((f) => [f.unit, f.kind])], [true, [['2026-11-26', 'invalidResponse'], ['2026-11-27', 'notRequested']]], '疑似封鎖頁用盡重試即停抓')

        resetGates()
        setNow(NOW)
        let release = null
        let hold = new Promise((resolve) => {
            release = resolve
        })
        let reached = false
        try {
            server.reset()
            server.override((report, key) => {
                if (report === 'T86' && key === '2026-11-26') {
                    reached = true
                    return { hold, body: t86Body(key) }
                }
                return undefined
            })
            let p4 = wd.saveData('a18d', 'instStock', mk({ dayStart: '2026-11-26', timeRequest: 100 }))
            await waitUntil(() => reached)
            clock.advance(100) //假時鐘推進至timeRequest: 請求逾時而中止
            let r4 = await p4
            assert.deepStrictEqual(r4.failed.map((f) => [f.unit, f.kind]), [['2026-11-26', 'timeout']])
            assert.strictEqual(r4.nSaved, 1, '逾時之日不擋他日')
        }
        finally {
            release()
        }
    })

    it('A15 節制: 證交所之請求預設相隔3000毫秒(同一行程, 以主機為鍵; opt.timeRequestGap), 可改; 重試等待1、3秒; 429之Retry-After', async function() {
        //TX-API-2(w-dwdata-source之節制與重試; 預設由本套件給)
        let o = mk({ dayStart: '2026-11-26' })
        delete o.timeRequestGap
        await wd.saveData('a15', 'instStock', o)
        assert.deepStrictEqual(waitsOf('wait'), [3000, 3000], 'FMTQIK與兩日共3個請求, 其間各等3000(預設)')
        resetGates()
        setNow(NOW)
        await wd.saveData('a15b', 'instStock', mk({ dayStart: '2026-11-26', timeRequestGap: 500 }))
        assert.deepStrictEqual(waitsOf('wait'), [500, 500])
        resetGates()
        setNow(NOW)
        server.reset()
        server.override((report, key) => (report === 'T86' && key === '2026-11-26' ? { status: 503, body: '' } : undefined))
        await wd.saveData('a15c', 'instStock', mk({ dayStart: '2026-11-26', retryTimes: 2 }))
        assert.deepStrictEqual(waitsOf('retry'), [1000, 3000])
        resetGates()
        setNow(NOW)
        server.reset()
        server.override((report, key) => (report === 'T86' && key === '2026-11-26' && server.reqs().filter((v) => v === 'T86 2026-11-26').length === 1 ? { status: 429, headers: { 'Retry-After': '7' }, body: '' } : undefined))
        let r = await wd.saveData('a15d', 'instStock', mk({ dayStart: '2026-11-26', retryTimes: 2 }))
        assert.deepStrictEqual([waitsOf('retry'), r.nSaved, r.halted], [[7000], 2, false], '429附Retry-After者改等其值')
        resetGates()
        setNow(NOW)
        server.reset()
        server.override((report, key) => (report === 'T86' ? { status: 429, headers: { 'Retry-After': '120' }, body: '' } : undefined))
        let r2 = await wd.saveData('a15e', 'instStock', mk({ dayStart: '2026-11-26', retryTimes: 3 }))
        assert.deepStrictEqual([waitsOf('retry'), r2.halted, server.reqs()], [[], true, ['FMTQIK 2026-11', 'T86 2026-11-26']], 'Retry-After超過timeRetryMax即不重試並停抓')
    })

    it('A16 寫檔失敗: 記入failed(kind為saveError)並續抓他日; console只印報表、日期與錯誤碼, 不含存檔路徑(V20)', async function() {
        //TX-API-2(w-dwdata-source之寫檔失敗與紀錄; F18)
        let blocker = path.join(fdRoot, 'blocker')
        fs.mkdirSync(fdRoot, { recursive: true })
        fs.writeFileSync(blocker, 'file')
        let res = await wd.saveData('a16', 'instStock', mk({ dayStart: '2026-11-26', fdData: blocker }))
        assert.deepStrictEqual(res.failed.map((f) => [f.unit, f.kind]), [['2026-11-26', 'saveError'], ['2026-11-27', 'saveError']])
        assert.ok(logs.some((s) => s.startsWith('can not save twse report[T86] unit[2026-11-26] code[')))
        assert.ok(logs.length > 0 && logs.every((s) => !s.includes(blocker) && !s.includes('blocker')), 'console不含路徑')
    })

    it('A19 交易日曆之失敗路徑: 已過完之月回stat為OK而0個交易日為calendar-noTradingDay(不快取); 請求之HTTP失敗為calendar-httpError(記於所列之報表、單位為該月); 快取寫入失敗只印報表、月份與錯誤碼(不含路徑), 本次照常', async function() {
        //TX-SRC-TWSE-4
        server.override((report, key) => (report === 'FMTQIK' && key === '2026-10' ? { body: fmtqikBody('2026-10', []) } : undefined))
        let r1 = await wd.saveData('a19', 'instStock', mk({ dayStart: '2026-10-01' }))
        assert.deepStrictEqual(r1.failed, [{ source: 'twse', report: 'T86', unit: '2026-10', kind: 'calendar-noTradingDay', httpStatus: 200, attempts: 1, request: 1 }])
        assert.strictEqual(r1.nSaved, 4, '他月照常')
        assert.ok(!fs.existsSync(calOf('a19', '2026-10')), '0個交易日之月不快取')

        server.reset()
        server.override((report, key) => (report === 'FMTQIK' && key === '2026-10' ? { status: 500, body: 'x' } : undefined))
        let r2 = await wd.saveData('a19b', 'instStock', mk({ dayStart: '2026-10-01' }))
        assert.deepStrictEqual(r2.failed, [{ source: 'twse', report: 'T86', unit: '2026-10', kind: 'calendar-httpError', httpStatus: 500, attempts: 1, request: 1 }])
        assert.ok(logs.some((s) => s.includes('can not get twse report[T86] unit[list] req[2026-10]') && s.includes('kind[httpError] status[500]')), '交易日曆之請求以月份標示')

        server.reset()
        logs = []
        let blocker = path.join(fdRoot, 'a19c', 'twse', 'FMTQIK', '2026') //快取之年資料夾被同名之檔占住
        fs.mkdirSync(path.dirname(blocker), { recursive: true })
        fs.writeFileSync(blocker, 'file')
        let r3 = await wd.saveData('a19c', 'instStock', mk({ dayStart: '2026-10-01' }))
        assert.deepStrictEqual([r3.status, r3.nSaved, r3.failed], ['saved', 6, []], '快取寫入失敗不影響本次')
        assert.ok(logs.some((s) => s.startsWith('can not save twse report[FMTQIK] unit[2026-10] code[')))
        assert.ok(logs.every((s) => !s.includes(fdRoot) && !s.includes('a19c')), 'console不含路徑與資料名稱')
    })

    it('A20 交易日曆於同一次呼叫內跨報表只請求一次(env.shared): 當月與refetchDays之月各一次; 失敗亦共用(各報表之failed帶同一request); 下一次呼叫重取', async function() {
        //TX-SRC-TWSE-4
        let DS = ['instStock', 'instMarket', 'marginStock'] //三個報表
        let cal = () => server.reqs().filter((v) => v.startsWith('FMTQIK'))
        let r1 = await wd.saveData('a20', DS, mk({ dayStart: '2026-10-29' }))
        assert.deepStrictEqual([cal(), r1.nSaved, r1.failed], [['FMTQIK 2026-10', 'FMTQIK 2026-11'], 18, []], '6個交易日 × 3報表, 交易日曆每月一個請求')
        server.reset()
        await wd.saveData('a20', DS, mk({ dayStart: '2026-10-29', refetchDays: ['2026-10-30'] }))
        assert.deepStrictEqual(cal(), ['FMTQIK 2026-10', 'FMTQIK 2026-11'], 'refetchDays之月(不讀快取)與當月亦各一次')

        server.reset()
        let r2 = await wd.saveData('a20b', DS, mk({ dayStart: '2026-09-01' }))
        assert.deepStrictEqual(cal(), ['FMTQIK 2026-09', 'FMTQIK 2026-10', 'FMTQIK 2026-11'])
        assert.deepStrictEqual(r2.failed.map((f) => [f.report, f.unit, f.kind, f.attempts, f.request]), ['T86', 'BFI82U', 'MI_MARGN'].map((rep) => [rep, '2026-09', 'calendar-noData', 1, 1]), '一個請求供三報表: 各一筆, 同一request')
        server.reset()
        await wd.saveData('a20b', DS, mk({ dayStart: '2026-09-01' }))
        assert.deepStrictEqual(cal(), ['FMTQIK 2026-09', 'FMTQIK 2026-11'], '失敗之結果不跨呼叫留存')

        server.reset()
        logs = []
        server.override((report, key) => (report === 'FMTQIK' && key === '2026-10' ? { status: 500, body: 'x' } : undefined))
        let r3 = await wd.saveData('a20c', DS, mk({ dayStart: '2026-10-29' }))
        assert.deepStrictEqual(cal(), ['FMTQIK 2026-10', 'FMTQIK 2026-11'])
        assert.deepStrictEqual(r3.failed.map((f) => [f.report, f.kind, f.request]), ['T86', 'BFI82U', 'MI_MARGN'].map((rep) => [rep, 'calendar-httpError', 1]))
        assert.strictEqual(logs.filter((s) => s.includes('req[2026-10]')).length, 1, '請求只送一次, 紀錄一行')
    })

    it('A21 已存之檔不合格而來源本次無資料可寫: 保留原檔、記unrepaired、不寫無資料記號; 其後來源有資料即重抓修復', async function() {
        //TX-API-2(w-dwdata-source 1.0.2之壞檔保留)
        await wd.saveData('a21', 'instStock', mk({ dayStart: '2026-11-26' }))
        let fpb = fpOf('a21', 'T86', '2026-11-27', 'body.gz')
        let fph = fpOf('a21', 'T86', '2026-11-27', 'head.json')
        fs.writeFileSync(fpb, 'garbage')
        let h0 = fs.readFileSync(fph)
        server.reset()
        server.override((report, key) => (report === 'T86' && key === '2026-11-27' ? { body: { stat: STAT_NODATA } } : undefined))
        let r = await wd.saveData('a21', 'instStock', mk({ dayStart: '2026-11-26' }))
        assert.deepStrictEqual([r.status, r.failed.map((f) => [f.unit, f.kind]), r.nMarked, r.missing], ['failed', [['2026-11-27', 'unrepaired']], 0, []])
        assert.deepStrictEqual([fs.readFileSync(fpb), fs.readFileSync(fph)], [Buffer.from('garbage'), h0], '兩檔原樣保留')
        server.reset()
        let r2 = await wd.saveData('a21', 'instStock', mk({ dayStart: '2026-11-26' }))
        assert.deepStrictEqual([r2.status, r2.nSaved], ['saved', 1])
    })

    it('A22 共用之交易日曆限同一台北日: 呼叫中途跨日者其後之報表重取日曆, 剛過寬限之日不漏列', async function() {
        //TX-SRC-TWSE-4、TX-SRC-TWSE-5(寬限依各報表列單位時之台北日)
        setNow(Date.parse('2026-11-30T15:59:00Z')) //台北2026-11-30 23:59
        let n = 0
        server.override((report, key) => {
            if (report === 'FMTQIK' && key === '2026-11') {
                n++
                return { body: fmtqikBody(key, n === 1 ? ['2026-11-27'] : ['2026-11-27', '2026-11-30']) } //11-30於第一次取日曆之後才公布
            }
            return key === '2026-11-30' ? { body: report === 'T86' ? t86Body(key) : bfiBody(key) } : undefined
        })
        let advance = traceAdvance(clock, events)
        let crossed = false
        let onTrace = (e) => {
            if (!crossed && e.type === 'unit' && e.report === 'T86' && e.state === 'saved') {
                crossed = true
                clock.advance(2 * 60 * 1000) //台北2026-12-01 00:01, 11-30恰過24小時之寬限
            }
            return advance(e)
        }
        let res = await wd.saveData('a22', ['instStock', 'instMarket'], mk({ dayStart: '2026-11-27', onTrace }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11', 'T86 2026-11-27', 'FMTQIK 2026-11', 'FMTQIK 2026-12', 'BFI82U 2026-11-27', 'BFI82U 2026-11-30'])
        assert.deepStrictEqual([res.nSaved, res.failed], [3, []])
        assert.ok(fs.existsSync(calOf('a22', '2026-11')), '跨月後重取之整月快取')
    })

    it('A23 syncData之再起動: stop後而舊輪尚未結束時再run者, 舊輪結束後立即開新輪(不並行、不等同步間隔), 其間又stop者不開; 於syncDone之回調內run者立即開新輪', async function() {
        //TX-API-2(w-dwdata-source之createSync; README之Known limitations)
        let release = null
        let reached = false
        let holdDay = (day) => {
            let hold = new Promise((resolve) => {
                release = resolve
            })
            reached = false
            server.reset()
            server.override((report, key) => {
                if (report === 'T86' && key === day && !reached) {
                    reached = true
                    return { hold, body: t86Body(key) }
                }
                return undefined
            })
        }
        let evs = []
        let nOf = (type) => evs.filter((e) => e.type === type).length
        let onSync = null
        let onTrace = (e) => {
            evs.push(e)
            if (e.type === 'syncDone' && onSync !== null) {
                onSync()
            }
        }
        let sync = wd.syncData('a23', 'instStock', mk({ dayStart: '2026-11-01', onTrace }))
        try {
            holdDay('2026-11-21')
            sync.run()
            await waitUntil(() => reached)
            sync.stop()
            sync.run()
            await new Promise((resolve) => realSetTimeout(resolve, 20)) //否定斷言之觀察窗
            assert.deepStrictEqual([nOf('syncRun'), server.reqs()], [1, ['FMTQIK 2026-11', 'T86 2026-11-02', 'T86 2026-11-21']], '舊輪未結束前不並行')
            release()
            await waitUntil(() => nOf('syncDone') === 1)
            assert.deepStrictEqual([nOf('syncRun'), nOf('syncSkip'), clock.mono()], [2, 0, 0], '舊輪結束後即開新輪, 時鐘未推進')
            assert.deepStrictEqual(server.reqs().slice(3), ['FMTQIK 2026-11', 'T86 2026-11-26', 'T86 2026-11-27'], '新輪自未存之日接續')
            sync.stop()

            //其間又stop者不開新輪
            evs = []
            fs.rmSync(path.join(fdRoot, 'a23'), { recursive: true, force: true })
            holdDay('2026-11-02')
            sync.run()
            await waitUntil(() => reached)
            sync.stop()
            sync.run()
            sync.stop()
            release()
            await waitUntil(() => fs.existsSync(fpOf('a23', 'T86', '2026-11-02', 'head.json')))
            await new Promise((resolve) => realSetTimeout(resolve, 20)) //否定斷言之觀察窗
            assert.deepStrictEqual([nOf('syncRun'), server.reqs()], [1, ['FMTQIK 2026-11', 'T86 2026-11-02']])

            //於syncDone之回調內run
            evs = []
            server.reset()
            onSync = () => {
                if (nOf('syncDone') === 1) {
                    sync.run()
                }
                else {
                    sync.stop()
                }
            }
            sync.run()
            await waitUntil(() => nOf('syncDone') === 2)
            assert.deepStrictEqual([evs.filter((e) => e.type.startsWith('sync')).map((e) => e.type), clock.mono()], [['syncRun', 'syncDone', 'syncRun', 'syncDone'], 0])
        }
        finally {
            sync.stop()
            release()
        }
    })

    it('A24 已存之檔不合格而來源本次回無資料: 本體仍可解析者(缺表頭、大小不符、端點不同)亦記failed(unrepaired)而不記shrunk, 兩檔不動; 其後來源有資料即修復', async function() {
        //TX-API-2(w-dwdata-source之依鍵提交與壞檔之保留; README之Behaviour of saveData)
        let damages = {
            headMissing: (fph) => fs.rmSync(fph),
            size: (fph) => fs.writeFileSync(fph, JSON.stringify({ ...JSON.parse(fs.readFileSync(fph, 'utf8')), size: 1 })),
            endpoint: (fph) => fs.writeFileSync(fph, JSON.stringify({ ...JSON.parse(fs.readFileSync(fph, 'utf8')), endpoint: 'http://127.0.0.1:1/' })),
        }
        for (let [k, damage] of Object.entries(damages)) {
            let name = `a24-${k}`
            server.reset()
            await wd.saveData(name, 'instStock', mk({ dayStart: '2026-11-27' }))
            let fpb = fpOf(name, 'T86', '2026-11-27', 'body.gz')
            let fph = fpOf(name, 'T86', '2026-11-27', 'head.json')
            damage(fph)
            let snap = () => [fpb, fph].map((fp) => (fs.existsSync(fp) ? crypto.createHash('sha256').update(fs.readFileSync(fp)).digest('hex') : null))
            let s0 = snap()
            server.override((report) => (report === 'T86' ? { body: { stat: STAT_NODATA } } : undefined))
            let r = await wd.saveData(name, 'instStock', mk({ dayStart: '2026-11-27' }))
            assert.deepStrictEqual([r.status, r.failed.map((f) => [f.unit, f.kind, f.request]), r.shrunk, r.nMarked, r.missing], ['failed', [['2026-11-27', 'unrepaired', null]], [], 0, []], k)
            assert.deepStrictEqual(snap(), s0, `${k}: 兩檔不動`)
            server.reset()
            let r2 = await wd.saveData(name, 'instStock', mk({ dayStart: '2026-11-27' }))
            assert.deepStrictEqual([r2.status, r2.nSaved, r2.failed], ['saved', 1, []], `${k}: 修復`)
            assert.deepStrictEqual((await wd.readData(name, 'instStock', '2330', { fdData: fdRoot })).rows, [t86Expect('2026-11-27', 0)])
        }
    })

    it('A25 停抓冷卻中而未送出之請求: 同一次執行、同一主機只印一列(kind為notRequested、attempts為0), failed仍逐報表記; downloadData同, 回undefined; 同一次執行內停抓後略過之日不另印', async function() {
        //TX-API-2(w-dwdata-source之冷卻與紀錄; downloadData之JSDoc)
        server.override((report) => (report === 'T86' ? { status: 429, body: '' } : undefined))
        let r1 = await wd.saveData('a25', 'instStock', mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual(r1.failed.map((f) => f.kind), ['rateLimited', 'notRequested', 'notRequested', 'notRequested'])
        assert.deepStrictEqual(logs.filter((v) => v.includes('kind[notRequested]')), [], '同一次執行內停抓後略過之日不另印')
        server.reset()
        logs = []
        let r2 = await wd.saveData('a25', ['instStock', 'instMarket', 'marginMarket'], mk({ dayStart: '2026-11-01', refetchDays: ['2026-10-30'] }))
        assert.deepStrictEqual([server.reqs(), r2.failed.map((f) => [f.report, f.kind, f.attempts])], [[], ['T86', 'BFI82U', 'MI_MARGN'].map((v) => [v, 'calendar-notRequested', 0])])
        let line = logs.filter((v) => v.includes('kind[notRequested]'))
        assert.ok(line.length === 1 && line[0].startsWith('can not get twse report[T86] unit[list] req[2026-11] kind[notRequested]') && line[0].includes('attempts[0]'), '三個報表只印一列')
        logs = []
        assert.strictEqual(await wd.downloadData('instStock', '2026-10-29', '2026-11-27', mk()), undefined)
        assert.deepStrictEqual([server.reqs(), logs.filter((v) => v.includes('kind[notRequested]')).length], [[], 1])
    })

    it('A26 結果之first與last只計寫入資料之單位(只寫無資料記號者為null); readData只檢核範圍內之單位(範圍外之壞檔不讀不驗)', async function() {
        //TX-API-2(w-dwdata-source之runSave、runRead; README之Result與Options)
        server.override((report, key) => (report === 'T86' && key === '2026-11-27' ? { body: { stat: STAT_NODATA } } : undefined))
        let r1 = await wd.saveData('a26', 'instStock', mk({ dayStart: '2026-11-27' }))
        assert.deepStrictEqual([r1.status, r1.nSaved, r1.nMarked, r1.first, r1.last], ['saved', 0, 1, null, null])
        let r2 = await wd.saveData('a26', 'instStock', mk({ dayStart: '2026-11-01' }))
        assert.deepStrictEqual([r2.nSaved, r2.first, r2.last], [3, '2026-11-02', '2026-11-26'])
        fs.writeFileSync(fpOf('a26', 'T86', '2026-11-02', 'body.gz'), 'garbage')
        assert.strictEqual((await wd.readData('a26', 'instStock', '2330', { fdData: fdRoot, dayStart: '2026-11-03' })).rows.length, 2)
        let e = await rejected(wd.readData('a26', 'instStock', '2330', { fdData: fdRoot }))
        assert.ok(e.message.startsWith('invalid data file: ') && e.message.includes('unit[2026-11-02]'), '範圍內之壞檔即拒')
    })

    it('A27 來源改了數值之寫法(某數值欄之值全部無法辨認): 該日failed(unknownFormat)而不重試、不寫檔, 續抓他日, 來源恢復後補齊; downloadData回undefined; 已存之檔如此者readData拒絕, saveData重抓修復', async function() {
        //TX-SRC-TWSE-2、TX-API-2: 值全為null而照存為靜默缺漏
        let DAY = '2026-11-26'
        let broken = t86Body(DAY)
        broken.data.forEach((r) => {
            r[4] = `${r[4]}.00`
        })
        let bad = (report, key) => (report === 'T86' && key === DAY ? { body: broken } : undefined)
        server.override(bad)
        let r1 = await wd.saveData('a27', 'instStock', mk({ dayStart: DAY, retryTimes: 3 }))
        assert.deepStrictEqual([r1.status, r1.halted, r1.nSaved, r1.failed.map((f) => [f.unit, f.kind, f.attempts]), r1.missing], ['failed', false, 1, [[DAY, 'unknownFormat', 1]], []])
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11', `T86 ${DAY}`, 'T86 2026-11-27'])
        assert.deepStrictEqual(['body.gz', 'head.json'].map((x) => fs.existsSync(fpOf('a27', 'T86', DAY, x))), [false, false])
        assert.strictEqual(await wd.downloadData('instStock', DAY, '2026-11-27', mk()), undefined)
        server.reset()
        let r2 = await wd.saveData('a27', 'instStock', mk({ dayStart: DAY }))
        assert.deepStrictEqual([r2.status, r2.nSaved, r2.nSkipped], ['saved', 1, 1])

        //已存之檔: 表頭與本體相符而某欄全部無法辨認
        let buf = Buffer.from(JSON.stringify(broken), 'utf8')
        let h = headOf('a27', 'T86', DAY)
        fs.writeFileSync(fpOf('a27', 'T86', DAY, 'body.gz'), zlib.gzipSync(buf))
        fs.writeFileSync(fpOf('a27', 'T86', DAY, 'head.json'), JSON.stringify({ ...h, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') }))
        let e = await rejected(wd.readData('a27', 'instStock', '2330', { fdData: fdRoot }))
        assert.ok(e.message.startsWith('invalid data file: ') && e.message.includes(`unit[${DAY}]`))
        server.reset()
        let r3 = await wd.saveData('a27', 'instStock', mk({ dayStart: DAY }))
        assert.deepStrictEqual([r3.status, r3.nSaved, server.reqs()], ['saved', 1, ['FMTQIK 2026-11', `T86 ${DAY}`]])
        assert.deepStrictEqual((await wd.readData('a27', 'instStock', '2330', { fdData: fdRoot })).rows, [t86Expect(DAY, 0), t86Expect('2026-11-27', 0)])
    })

})
