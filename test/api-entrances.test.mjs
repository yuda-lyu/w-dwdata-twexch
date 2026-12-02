import assert from 'assert'
import fs from 'fs'
import path from 'path'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import { createFakeTimers, traceAdvance, realSetTimeout } from 'w-dwdata-source/test/tools/fakeTimers.mjs'
import { resetGates } from 'w-dwdata-source/test/tools/resetGates.mjs'
import * as netGuard from 'w-dwdata-source/test/tools/netGuard.mjs'
import runtime from '../src/runtime.mjs'
import WDwdataTwexch from '../src/WDwdataTwexch.mjs'
import { createTwseServer } from './tools/fakeTwse.mjs'


//規格: sgud/rule/rulebook.md 之 TX-API-3(dspec〈輸入參數之檢測機制〉經w-dwdata-source之選項讀取: V4 opt本身、K2 一般參數必給、K3例外之嚴格鍵給了而無效即拒、opt.proxy給了即拒、執行參數無效改用預設〔V5、K3〕、V17 檢測先於連網建夾寫檔、V19 訊息格式與陣列索引、V20 不回顯輸入值、§11第660行 讀取函數之資料夾依K3)、TX-API-1(預設匯出之鍵)
let fdRoot = path.resolve('./test/_tmp/api-entrances')
let NOW = Date.parse('2026-11-28T02:00:00Z')
let CAL = { '2026-11': ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27'] }
let MSG_OPT = 'invalid opt: must be a readable object'
let SECRET = 'SECRET-7f3a'


let rejected = async (p) => {
    try {
        await p
    }
    catch (err) {
        return err
    }
    assert.fail('Missing expected rejection')
}


let thrown = (f) => {
    try {
        f()
    }
    catch (err) {
        return err
    }
    assert.fail('Missing expected exception')
}


//revoked, 已撤銷之Proxy(讀取即拋錯; 斷言一律用assert.ok加固定訊息, 不內插其值)
let revoked = () => {
    let p = Proxy.revocable({}, {})
    p.revoke()
    return p.proxy
}


describe('api-entrances', function() {
    let server = null
    let logReal = null
    let warnReal = null
    let warns = []
    let clock = null
    let events = []
    let wd = WDwdataTwexch()
    let setNow = (t) => {
        clock = createFakeTimers({ now: t })
        runtime.timers = clock
        events = []
    }
    let mk = (x = {}) => ({ endpoint: { twse: server.base }, timeRequestGap: 0, retryTimes: 0, fdData: fdRoot, dayStart: '2026-11-26', onTrace: traceAdvance(clock, events), ...x })

    //noSideEffect, 未連網且未建夾(V17)
    let noSideEffect = (name) => {
        assert.deepStrictEqual(server.reqs(), [], '檢測先於任何連網')
        assert.ok(!fs.existsSync(path.join(fdRoot, name)), '檢測先於建夾')
    }

    before(async function() {
        netGuard.install()
        server = await createTwseServer(CAL)
        fs.rmSync(fdRoot, { recursive: true, force: true })
        fs.mkdirSync(fdRoot, { recursive: true })
        logReal = console.log
        console.log = () => {}
        warnReal = console.warn
        console.warn = (...a) => warns.push(a.join(' '))
    })

    beforeEach(function() {
        server.reset()
        warns = []
        resetGates()
        setNow(NOW)
        getOptReader.resetWarned()
    })

    after(async function() {
        console.log = logReal
        console.warn = warnReal
        runtime.timers = undefined
        await server.close()
        fs.rmSync(fdRoot, { recursive: true, force: true })
        assert.deepStrictEqual(netGuard.uninstall(), [], '本檔不得連出本機')
    })

    it('E1 預設匯出WDwdataTwexch()回傳之鍵恰為downloadData、saveData、syncData、readData、aggregateFutures(期交所之主力月份連續日線, 純函數)', function() {
        //TX-API-1(README所列)
        assert.deepStrictEqual(Object.keys(wd), ['downloadData', 'saveData', 'syncData', 'readData', 'aggregateFutures'])
    })

    it('E2 opt本身(V4): 非一般物件(陣列、函數、類別實例、Map、已撤銷之Proxy)即拒, 各入口皆同; syncData同步拋; undefined與null視為未給', async function() {
        //TX-API-3: 四入口皆讀嚴格鍵, 故拒非一般物件之opt
        class K {}
        for (let o of [[], () => {}, new K(), new Map(), revoked(), 'x', 1]) {
            let e1 = await rejected(wd.downloadData('instStock', '2026-11-26', '2026-11-27', o))
            let e2 = await rejected(wd.saveData('e2', 'instStock', o))
            let e3 = await rejected(wd.readData('e2', 'instStock', '2330', o))
            let e4 = thrown(() => wd.syncData('e2', 'instStock', o))
            assert.ok([e1, e2, e3, e4].every((e) => e.message === MSG_OPT), 'opt非一般物件即拒')
        }
        noSideEffect('e2')
        assert.deepStrictEqual(await wd.readData('e2', 'instStock', '2330', null), { rows: [], missingDays: [] })
        assert.deepStrictEqual(await wd.readData('e2', 'instStock', '2330'), { rows: [], missingDays: [] })
    })

    it('E3 一般參數(K2, V19, V20): name、dataset、timeStart與timeEnd、symbol無效即拒, 訊息固定且不帶輸入值; 陣列之元素帶索引; 已撤銷之Proxy亦為固定訊息', async function() {
        //TX-API-3
        let DS = 'invalid dataset: must be one of \'instStock\', \'instMarket\', \'marginStock\', \'marginMarket\', \'futures\', \'instFutures\', or an object { dataset, code } naming one'
        let cases = [
            [() => wd.saveData('', 'instStock', mk()), 'invalid name: must be a non-empty string'],
            [() => wd.saveData(1, 'instStock', mk()), 'invalid name: must be a non-empty string'],
            [() => wd.saveData('a/b', 'instStock', mk()), null],
            [() => wd.saveData('..', 'instStock', mk()), null],
            [() => wd.saveData('e3', SECRET, mk()), DS],
            [() => wd.saveData('e3', 5, mk()), DS],
            [() => wd.saveData('e3', { dataset: SECRET }, mk()), DS],
            [() => wd.saveData('e3', { dataset: 'instStock', code: SECRET }, mk()), 'invalid dataset.code: must be absent for a dataset without codes'],
            [() => wd.saveData('e3', [], mk()), `${DS}, or a non-empty array of them`],
            [() => wd.saveData('e3', ['instStock', SECRET], mk()), DS.replace('invalid dataset:', 'invalid dataset[1]:')],
            [() => wd.saveData('e3', ['instStock', { dataset: 'instMarket', code: 'X' }], mk()), 'invalid dataset[1].code: must be absent for a dataset without codes'],
            [() => wd.saveData('e3', revoked(), mk()), DS],
            [() => wd.downloadData(['instStock'], '2026-11-26', '2026-11-27', mk()), DS],
            [() => wd.downloadData('instStock', SECRET, '2026-11-27', mk()), 'invalid timeStart: must be a date string YYYY-MM-DD'],
            [() => wd.downloadData('instStock', '2026-11-26', '2026-02-30', mk()), 'invalid timeEnd: must be a date string YYYY-MM-DD'],
            [() => wd.downloadData('instStock', '2026-11-27', '2026-11-26', mk()), 'invalid timeEnd: must be a date string YYYY-MM-DD not earlier than timeStart'],
            [() => wd.readData('e3', 'instStock', SECRET, mk()), 'invalid symbol: must be a TWSE-listed code like \'2330\', \'2330.TW\' or \'00878\''],
            [() => wd.readData('e3', 'instStock', '2330.TWO', mk()), 'invalid symbol: must be a TWSE-listed code like \'2330\', \'2330.TW\' or \'00878\''],
            [() => wd.readData('e3', 'instStock', ['2330', SECRET], mk()), 'invalid symbol[1]: must be a TWSE-listed code like \'2330\', \'2330.TW\' or \'00878\''],
            [() => wd.readData('e3', 'instStock', [], mk()), 'invalid symbol: must be a TWSE-listed code like \'2330\', \'2330.TW\' or \'00878\', or a non-empty array of them'],
            [() => wd.readData('e3', 'instStock', revoked(), mk()), 'invalid symbol: must be a TWSE-listed code like \'2330\', \'2330.TW\' or \'00878\', or a non-empty array of them'],
            [() => wd.readData('e3', 'instMarket', '2330', mk()), 'invalid symbol: must be null or undefined for a market-wide dataset'],
            [() => wd.saveData('e3', 'futures', mk()), 'invalid dataset.code: must be a futures code like \'TX\' or \'MTX\''],
            [() => wd.saveData('e3', { dataset: 'futures', code: 'ALL' }, mk()), 'invalid dataset.code: must be a futures code like \'TX\' or \'MTX\''],
            [() => wd.saveData('e3', { dataset: 'futures', code: SECRET }, mk()), 'invalid dataset.code: must be a futures code like \'TX\' or \'MTX\''],
            [() => wd.saveData('e3', ['instStock', { dataset: 'instFutures', code: 'T-F' }], mk()), 'invalid dataset[1].code: must be a futures product code like \'TXF\' or \'MXF\', or \'ALL\''],
            [() => wd.readData('e3', { dataset: 'futures', code: 'TX' }, '2330', mk()), 'invalid symbol: must be null or undefined for a dataset given with a code (give the code in { dataset, code })'],
        ]
        for (let [f, msg] of cases) {
            let e = await rejected(f())
            if (msg !== null) {
                assert.ok(e.message === msg, `訊息為固定之格式: ${msg}`)
            }
            else {
                assert.ok(e.message.startsWith('invalid name: must be a single file or folder name'), '名稱須為單一段')
            }
            assert.ok(!e.message.includes(SECRET), '訊息不帶輸入值(V20)')
        }
        assert.ok(thrown(() => wd.syncData('e3', SECRET, mk())).message === DS, 'syncData同步拋')
        noSideEffect('e3')
    })

    it('E4 嚴格鍵(K3例外: 下載來源、資料口徑、寫入目標)給了而無效即拒, 先於連網與建夾; 未給或null取預設', async function() {
        //TX-API-3
        let EP = 'invalid opt.endpoint: must be an object whose keys are among \'twse\', \'taifex\' and whose values are http or https URLs without credentials, query, fragment or spaces'
        let PROXY = 'invalid opt.proxy: must be absent (proxies are not supported; use NODE_USE_ENV_PROXY=1 with HTTPS_PROXY)'
        let cases = [
            [{ endpoint: server.base }, EP],
            [{ endpoint: { twse: 'ftp://x/' } }, EP],
            [{ endpoint: { twse: `${server.base}?a=${SECRET}` } }, EP],
            [{ endpoint: { tpex: server.base } }, EP],
            [{ endpoint: { taifex: 'ftp://x/' } }, EP],
            [{ endpoint: { twse: server.base, other: server.base } }, EP],
            [{ fdData: '' }, 'invalid opt.fdData: must be a non-empty string'],
            [{ fdData: 1 }, 'invalid opt.fdData: must be a non-empty string'],
            [{ fdData: 'a\u{0}b' }, 'invalid opt.fdData: must not contain a NUL character'],
            [{ dayStart: SECRET }, 'invalid opt.dayStart: must be a date string YYYY-MM-DD'],
            [{ dayStart: 20261126 }, 'invalid opt.dayStart: must be a date string YYYY-MM-DD'],
            [{ dayEnd: '2026-11-25' }, 'invalid opt.dayEnd: must be a date string YYYY-MM-DD not earlier than opt.dayStart'],
            [{ refetchDays: SECRET }, 'invalid opt.refetchDays: must be an array of at most 10000 date strings YYYY-MM-DD'],
            [{ refetchDays: ['2026-11-27', SECRET] }, 'invalid opt.refetchDays[1]: must be a date string YYYY-MM-DD'],
            [{ refetchDays: revoked() }, 'invalid opt.refetchDays: must be an array of at most 10000 date strings YYYY-MM-DD'],
            [{ endpoint: revoked() }, EP],
            [{ endpoint: { twse: revoked() } }, EP],
            [{ refetchRecent: -1 }, 'invalid opt.refetchRecent: must be a non-negative integer'],
            [{ refetchRecent: 'x' }, 'invalid opt.refetchRecent: must be a non-negative integer'],
            [{ recheckMissing: 'true' }, 'invalid opt.recheckMissing: must be a boolean'],
            [{ proxy: `http://${SECRET}:8080` }, PROXY],
            [{ proxy: false }, PROXY],
        ]
        for (let [x, msg] of cases) {
            let e = await rejected(wd.saveData('e4', 'instStock', mk(x)))
            assert.ok(e.message === msg, `嚴格鍵: ${msg}`)
            assert.ok(!e.message.includes(SECRET), '不帶輸入值')
            assert.ok(thrown(() => wd.syncData('e4', 'instStock', mk(x))).message === msg, 'syncData同')
        }
        let e = await rejected(wd.downloadData('instStock', '2026-11-26', '2026-11-27', mk({ endpoint: 'x' })))
        assert.ok(e.message === EP)
        let ep = await rejected(wd.downloadData('instStock', '2026-11-26', '2026-11-27', mk({ proxy: SECRET })))
        assert.ok(ep.message === PROXY, '會連網之入口皆拒opt.proxy(家族之一致處置; 原則4)')
        let g = mk()
        delete g.fdData
        Object.defineProperty(g, 'fdData', {
            enumerable: true,
            get: () => {
                throw new Error(SECRET)
            },
        })
        let eg = await rejected(wd.saveData('e4', 'instStock', g))
        assert.ok(eg.message === 'invalid opt.fdData: must be a non-empty string', '讀取拋錯即拒')
        noSideEffect('e4')
        let ok = await wd.saveData('e4', 'instStock', mk({ dayEnd: null, refetchDays: null, refetchRecent: '1', recheckMissing: null }))
        assert.deepStrictEqual([ok.status, ok.nSaved], ['saved', 2], 'null視為未給; 整數類收數字字串')
    })

    it('E5 執行參數無效改用預設(V5、K3)不拒, 部分以可觀察之效果驗所採之值確為預設; opt.debug為true時經opt.funLog逐鍵警告(固定詞彙, 不含輸入值)', async function() {
        //TX-API-3: 以效果驗者為retryTimes 3、timeRequestGap 3000、timeRetry 1000起之退避、timeRetryMax不封頂9秒、timeGrace 24小時、netFailTimes 3、timeSyncInterval 6小時; timeRequest、userAgent、useShowLog只驗警告(採預設之效果由w-dwdata-source之readRun與其測試保證)
        setNow(Date.parse('2026-11-27T10:00:00Z')) //台北2026-11-27 18:00: 預設寬限下當日未到
        server.override((report, key) => (report === 'T86' && key === '2026-11-26' ? { status: 503, body: '' } : undefined))
        let msgs = []
        let res = await wd.saveData('e5', 'instStock', mk({ retryTimes: SECRET, timeRequestGap: -1, timeRetry: 'x', timeRetryMax: [], timeRequest: 0, userAgent: `bad\n${SECRET}`, useShowLog: 'yes', netFailTimes: 1.5, timeGrace: 'x', debug: true, funLog: (m) => msgs.push(m) }))
        assert.deepStrictEqual(server.reqs(), ['FMTQIK 2026-11', 'T86 2026-11-26', 'T86 2026-11-26', 'T86 2026-11-26', 'T86 2026-11-26'], '重試3次(預設); 當日未過24小時之寬限(預設)不請求')
        let ms = (type) => events.filter((x) => x.type === type).map((x) => x.ms)
        assert.deepStrictEqual(ms('retry'), [1000, 3000, 9000], '退避1、3、9秒(timeRetry與timeRetryMax之預設)')
        assert.strictEqual(ms('wait')[0], 3000, '同主機之第二個請求等3000(timeRequestGap之預設)')
        assert.deepStrictEqual([res.nPending, res.failed.map((f) => [f.unit, f.kind, f.attempts])], [1, [['2026-11-26', 'httpError', 4]]])
        let keys = ['retryTimes', 'timeRequestGap', 'timeRetry', 'timeRetryMax', 'timeRequest', 'userAgent', 'useShowLog', 'netFailTimes', 'timeGrace']
        assert.deepStrictEqual(keys.filter((k) => !msgs.some((m) => m.startsWith(`[w-dwdata-twexch saveData] invalid opt.${k}: must be `))), [], '各無效之執行參數逐鍵警告')
        assert.ok(msgs.every((m) => m.startsWith('[w-dwdata-twexch saveData] invalid opt.') && m.includes(', using default ') && !m.includes(SECRET)), '固定詞彙、不含輸入值')

        //netFailTimes 1.5 → 預設3: 連續2次連線失敗不停抓(若誤用1.5則第2次即停); onTrace非函數視為未給(本段無等待, 不需推進時鐘)
        resetGates()
        setNow(NOW)
        server.reset()
        server.override((report, key) => (report === 'T86' && (key === '2026-11-23' || key === '2026-11-24') ? { destroy: true } : undefined))
        let res2 = await wd.saveData('e5b', 'instStock', mk({ dayStart: '2026-11-23', netFailTimes: 1.5, onTrace: 5 }))
        assert.deepStrictEqual([res2.halted, res2.nSaved], [false, 3], '連續2次未達預設之3次')

        //timeSyncInterval 'x' → 預設6小時: 下一輪之計時器以6小時登記; 推進時鐘未達6小時不開新輪
        server.reset()
        let evs = []
        let first = null
        let pDone = new Promise((resolve) => {
            first = resolve
        })
        let onTrace = (e) => {
            evs.push(e.type)
            if (e.type === 'syncDone') {
                first()
            }
        }
        let sync = wd.syncData('e5c', 'instStock', mk({ timeSyncInterval: 'x', onTrace }))
        try {
            sync.run()
            await pDone
            assert.ok(clock.delays.includes(6 * 3600 * 1000), '下一輪以預設之6小時登記')
            clock.advance(6 * 3600 * 1000 - 1)
            await new Promise((resolve) => realSetTimeout(resolve, 20)) //否定斷言之觀察窗
            assert.deepStrictEqual(evs.filter((t) => t.startsWith('sync')), ['syncRun', 'syncDone'], '未達6小時無第二輪')
        }
        finally {
            sync.stop()
        }
    })

    it('E6 readData之opt.fdData(只供讀取之來源資料夾; dspec §11第660行末句依K3): 無效改用預設不拒, debug時警告; dayStart與dayEnd為嚴格鍵', async function() {
        //TX-API-3(F6)
        let msgs = []
        let r = await wd.readData('e6-none', 'instStock', '2330', { fdData: '', debug: true, funLog: (m) => msgs.push(m) })
        assert.deepStrictEqual(r, { rows: [], missingDays: [] })
        assert.deepStrictEqual(msgs, ['[w-dwdata-twexch readData] invalid opt.fdData: must be a non-empty string without NUL characters, using default \'./data\''])
        assert.ok(!fs.existsSync(path.resolve('./data/e6-none')), '讀取不建夾')
        let e = await rejected(wd.readData('e6', 'instStock', '2330', { fdData: fdRoot, dayStart: '2026-11-27', dayEnd: '2026-11-26' }))
        assert.ok(e.message === 'invalid opt.dayEnd: must be a date string YYYY-MM-DD not earlier than opt.dayStart')
        let e2 = await rejected(wd.readData('e6', 'instStock', '2330', { fdData: fdRoot, dayEnd: SECRET }))
        assert.ok(e2.message === 'invalid opt.dayEnd: must be a date string YYYY-MM-DD')
        let e3 = await rejected(wd.readData('e6', 'instStock', '2330', { fdData: fdRoot, dayStart: '2026-02-30' }))
        assert.ok(e3.message === 'invalid opt.dayStart: must be a date string YYYY-MM-DD')
    })

})
