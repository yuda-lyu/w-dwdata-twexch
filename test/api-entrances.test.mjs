import assert from 'assert'
import fs from 'fs'
import path from 'path'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import { createFakeTimers, traceAdvance, realSetTimeout } from 'w-dwdata-source/test/tools/fakeTimers.mjs'
import { resetGates } from 'w-dwdata-source/test/tools/resetGates.mjs'
import * as netGuard from 'w-dwdata-source/test/tools/netGuard.mjs'
import runtime from '../src/runtime.mjs'
import WDwdataTwexch from '../src/WDwdataTwexch.mjs'
import { STAT_NODATA, t86Body, bfiBody, margnBody, fmtqikBody } from './tools/fixtureTwse.mjs'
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


//thrower, 第二個元素讀取即拋錯之陣列; noProto, 沒有原型之陣列
let thrower = (v) => {
    let a = [v, v]
    Object.defineProperty(a, 1, {
        enumerable: true,
        get: () => {
            throw new Error(SECRET)
        },
    })
    return a
}
let noProto = (a) => Object.setPrototypeOf(a, null)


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
            [() => wd.saveData('e3', 5, mk()), `${DS}, or a non-empty array of them`],
            [() => wd.saveData('e3', null, mk()), `${DS}, or a non-empty array of them`],
            [() => wd.saveData('e3', undefined, mk()), `${DS}, or a non-empty array of them`],
            [() => wd.saveData('e3', new Map(), mk()), `${DS}, or a non-empty array of them`],
            [() => wd.saveData('e3', noProto(['instStock']), mk({ dayStart: SECRET })), 'invalid opt.dayStart: must be a date string YYYY-MM-DD'],
            [() => wd.saveData('e3', thrower('instStock'), mk()), `${DS}, or a non-empty array of them`],
            [() => wd.saveData('e3', { dataset: SECRET }, mk()), DS],
            [() => wd.saveData('e3', { dataset: 'instStock', code: SECRET }, mk()), 'invalid dataset.code: must be absent for a dataset without codes'],
            [() => wd.saveData('e3', [], mk()), `${DS}, or a non-empty array of them`],
            [() => wd.saveData('e3', ['instStock', SECRET], mk()), DS.replace('invalid dataset:', 'invalid dataset[1]:')],
            [() => wd.saveData('e3', ['instStock', { dataset: 'instMarket', code: 'X' }], mk()), 'invalid dataset[1].code: must be absent for a dataset without codes'],
            [() => wd.saveData('e3', revoked(), mk()), `${DS}, or a non-empty array of them`],
            [() => wd.downloadData(['instStock'], '2026-11-26', '2026-11-27', mk()), DS],
            [() => wd.downloadData(noProto(['instStock']), '2026-11-26', '2026-11-27', mk()), DS],
            [() => wd.downloadData(revoked(), '2026-11-26', '2026-11-27', mk()), DS],
            [() => wd.downloadData(5, '2026-11-26', '2026-11-27', mk()), DS],
            [() => wd.downloadData('instStock', SECRET, '2026-11-27', mk()), 'invalid timeStart: must be a date string YYYY-MM-DD'],
            [() => wd.downloadData('instStock', '2026-11-26', '2026-02-30', mk()), 'invalid timeEnd: must be a date string YYYY-MM-DD'],
            [() => wd.downloadData('instStock', '2026-11-27', '2026-11-26', mk()), 'invalid timeEnd: must be a date string YYYY-MM-DD not earlier than timeStart'],
            [() => wd.readData('e3', 'instStock', SECRET, mk()), 'invalid symbol: must be a TWSE-listed code like \'2330\', \'2330.TW\' or \'00878\''],
            [() => wd.readData('e3', 'instStock', '2330.TWO', mk()), 'invalid symbol: must be a TWSE-listed code like \'2330\', \'2330.TW\' or \'00878\''],
            [() => wd.readData('e3', 'instStock', ['2330', SECRET], mk()), 'invalid symbol[1]: must be a TWSE-listed code like \'2330\', \'2330.TW\' or \'00878\''],
            [() => wd.readData('e3', 'instStock', [], mk()), 'invalid symbol: must be a TWSE-listed code like \'2330\', \'2330.TW\' or \'00878\', or a non-empty array of them'],
            [() => wd.readData('e3', 'instStock', revoked(), mk()), 'invalid symbol: must be a TWSE-listed code like \'2330\', \'2330.TW\' or \'00878\', or a non-empty array of them'],
            ...[5, null, undefined, {}, Object('2330'), thrower('2330')].map((v) => [() => wd.readData('e3', 'instStock', v, mk()), 'invalid symbol: must be a TWSE-listed code like \'2330\', \'2330.TW\' or \'00878\', or a non-empty array of them']),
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
        assert.deepStrictEqual(msgs, ['[w-dwdata-twexch readData] invalid opt.fdData: must be a non-blank string without blank path segments or NUL characters, using default \'./data\''])
        assert.ok(!fs.existsSync(path.resolve('./data/e6-none')), '讀取不建夾')
        let e = await rejected(wd.readData('e6', 'instStock', '2330', { fdData: fdRoot, dayStart: '2026-11-27', dayEnd: '2026-11-26' }))
        assert.ok(e.message === 'invalid opt.dayEnd: must be a date string YYYY-MM-DD not earlier than opt.dayStart')
        let e2 = await rejected(wd.readData('e6', 'instStock', '2330', { fdData: fdRoot, dayEnd: SECRET }))
        assert.ok(e2.message === 'invalid opt.dayEnd: must be a date string YYYY-MM-DD')
        let e3 = await rejected(wd.readData('e6', 'instStock', '2330', { fdData: fdRoot, dayStart: '2026-02-30' }))
        assert.ok(e3.message === 'invalid opt.dayStart: must be a date string YYYY-MM-DD')
    })

    it('E7 代號之結尾帶換行(CR、LF)者於各入口即拒(期交所之代號、個股之代號與其陣列), 不去除換行後照收; syncData同步拋', async function() {
        //TX-API-1、TX-SRC-TAIFEX-1(代號之格式為整個字串相符)
        let FUT = 'invalid dataset.code: must be a futures code like \'TX\' or \'MTX\''
        let INST = 'invalid dataset.code: must be a futures product code like \'TXF\' or \'MXF\', or \'ALL\''
        let SYM = 'must be a TWSE-listed code like \'2330\', \'2330.TW\' or \'00878\''
        for (let [dataset, code, msg] of [['futures', 'TX\r', FUT], ['futures', 'TX\n', FUT], ['futures', 'ALL\r', FUT], ['instFutures', 'TXF\n', INST], ['instFutures', 'ALL\r\n', INST]]) {
            let d = { dataset, code }
            let es = [
                await rejected(wd.downloadData(d, '2026-11-26', '2026-11-27', mk())),
                await rejected(wd.saveData('e7', d, mk())),
                await rejected(wd.readData('e7', d, null, mk())),
                thrown(() => wd.syncData('e7', d, mk())),
            ]
            assert.deepStrictEqual(es.map((e) => e.message), [msg, msg, msg, msg])
        }
        for (let s of ['2330\r', '2330\n', '2330.TW\r', '00631L\r\n']) {
            assert.strictEqual((await rejected(wd.readData('e7', 'instStock', s, mk()))).message, `invalid symbol: ${SYM}`)
            assert.strictEqual((await rejected(wd.readData('e7', 'instStock', ['2317', s], mk()))).message, `invalid symbol[1]: ${SYM}`)
        }
        noSideEffect('e7')
    })

    it('E8 opt.onTrace給了而不是函數者視為未給: opt.debug為true時各入口各警告一次(固定詞彙), 未給debug者不警告', async function() {
        //TX-API-3(執行參數無效改用預設; w-dwdata-source之readRun)
        let run = async (x) => {
            getOptReader.resetWarned()
            let msgs = []
            let o = mk({ dayStart: '2099-01-01', onTrace: SECRET, funLog: (m) => msgs.push(m), ...x })
            await wd.downloadData('instStock', '2099-01-01', '2099-01-02', o)
            await wd.saveData('e8', 'instStock', o)
            wd.syncData('e8', 'instStock', o).stop()
            return msgs
        }
        assert.deepStrictEqual(await run({ debug: true }), ['downloadData', 'saveData', 'syncData'].map((fn) => `[w-dwdata-twexch ${fn}] invalid opt.onTrace: must be a function, using default null`))
        assert.deepStrictEqual([await run({}), warns], [[], []], '未給debug者不警告')
    })

    it('E9 opt.fdData(寫入目標): 純空白、含純空白之路徑段者即拒; Windows另拒保留名與以點、空白結尾之段; 先於連網與建夾, syncData同步拋; readData(只供讀取)之純空白改用預設並於debug時警告, 不檢Windows之名稱', async function() {
        //TX-API-3(w-dwdata-source之readFdWrite、readFdRead)
        let WIN = 'invalid opt.fdData: must not contain a name that is reserved on Windows or ends with a dot or space'
        let cases = [
            ['  ', 'invalid opt.fdData: must be a non-blank string'],
            ['\u3000', 'invalid opt.fdData: must be a non-blank string'],
            [`${fdRoot}/e9/ /x`, 'invalid opt.fdData: must not contain a blank path segment'],
        ]
        if (process.platform === 'win32') {
            cases.push(...['con', 'NUL', 'com1', 'x.', 'x ', 'con/x'].map((v) => [`${fdRoot}/e9/${v}`, WIN]))
            cases.push(...['x<', 'x>', 'x:y', 'x"', 'x|y', 'x?', 'x*', 'x\u0001'].map((v) => [`${fdRoot}/e9/${v}`, 'invalid opt.fdData: must not contain a name with control characters or <>:"|?*']))
            cases.push([`${fdRoot}/e9/x|y/z`, 'invalid opt.fdData: must not contain a parent folder name with control characters or <>:"|?*'])
        }
        cases.push([`${fdRoot}/e9/x\ud800y`, 'invalid opt.fdData: must not contain a lone surrogate'])
        for (let [fdData, msg] of cases) {
            assert.strictEqual((await rejected(wd.saveData('e9', 'instStock', mk({ fdData })))).message, msg)
            assert.strictEqual(thrown(() => wd.syncData('e9', 'instStock', mk({ fdData }))).message, msg, 'syncData同步拋')
        }
        noSideEffect('e9')
        for (let fdData of ['  ', `${fdRoot}/e9/ /x`]) {
            getOptReader.resetWarned()
            let msgs = []
            assert.deepStrictEqual(await wd.readData('e9-none', 'instStock', '2330', { fdData, debug: true, funLog: (m) => msgs.push(m) }), { rows: [], missingDays: [] })
            assert.deepStrictEqual(msgs, ['[w-dwdata-twexch readData] invalid opt.fdData: must be a non-blank string without blank path segments or NUL characters, using default \'./data\''])
        }
        let msgs = []
        await wd.readData('e9-none', 'instStock', '2330', { fdData: `${fdRoot}/e9/con`, debug: true, funLog: (m) => msgs.push(m) })
        assert.deepStrictEqual(msgs, [], '只供讀取之路徑不檢Windows之名稱')
    })

    it('E10 嚴格鍵所適用之函數(README之Strict options): readData不連網, 不讀opt.proxy、opt.endpoint與重抓之鍵; downloadData不存檔, 不讀opt.fdData、opt.dayStart、opt.dayEnd與重抓之鍵(給了無效值亦不拒)', async function() {
        //TX-API-3(各入口所讀之鍵)
        let refetch = { refetchDays: SECRET, refetchRecent: -1, recheckMissing: 'x' }
        assert.deepStrictEqual(await wd.readData('e10', 'instMarket', null, { fdData: fdRoot, proxy: SECRET, endpoint: SECRET, ...refetch }), { rows: [], missingDays: [] })
        let rows = await wd.downloadData('instStock', '2026-11-26', '2026-11-27', mk({ fdData: '', dayStart: SECRET, dayEnd: SECRET, ...refetch }))
        assert.deepStrictEqual([...new Set(rows.map((r) => r.time))], ['2026-11-26T00:00:00', '2026-11-27T00:00:00'])
    })

    it('E11 陣列之空洞視為無效之元素而拒(訊息帶索引): dataset、symbol、opt.refetchDays', async function() {
        //TX-API-1、TX-API-3
        let hole = (a, b) => {
            let r = [a]
            r[2] = b
            return r
        }
        let ds = await rejected(wd.saveData('e11', hole('instStock', 'instMarket'), mk()))
        assert.ok(ds.message.startsWith('invalid dataset[1]: must be one of '), 'dataset之空洞')
        assert.ok(thrown(() => wd.syncData('e11', hole('instStock', 'instMarket'), mk())).message === ds.message, 'syncData同')
        assert.strictEqual((await rejected(wd.readData('e11', 'instStock', hole('2330', '2317'), mk()))).message, 'invalid symbol[1]: must be a TWSE-listed code like \'2330\', \'2330.TW\' or \'00878\'')
        assert.strictEqual((await rejected(wd.saveData('e11', 'instStock', mk({ refetchDays: hole('2026-11-26', '2026-11-27') })))).message, 'invalid opt.refetchDays[1]: must be a date string YYYY-MM-DD')
        noSideEffect('e11')
    })

    it('E13 opt.fdData為相對路徑(含未給之預設)者於呼叫當時定案: saveData、syncData(含其後各輪)、readData呼叫後改變工作目錄, 寫讀(含已過完之月之交易日曆快取)仍在呼叫時之位置', async function() {
        //TX-API-4
        server.override((report, key) => (report === 'FMTQIK' && key === '2026-10' ? { body: fmtqikBody(key, ['2026-10-30']) } : report === 'T86' && key === '2026-10-30' ? { body: t86Body(key) } : undefined))
        let dayStart = '2026-10-30'
        let DAYS = ['2026-10-30', ...CAL['2026-11']]
        let calOf = (fd, name) => path.join(fd, name, 'twse', 'FMTQIK', '2026', '2026-10.json')
        let cwd = process.cwd()
        let a = path.join(fdRoot, 'e13', 'a')
        let b = path.join(fdRoot, 'e13', 'b')
        fs.mkdirSync(a, { recursive: true })
        fs.mkdirSync(b, { recursive: true })
        //at, 於a呼叫f後立即改到b
        let at = (f) => {
            process.chdir(a)
            let r = f()
            process.chdir(b)
            return r
        }
        let noFd = (x) => {
            let o = mk(x)
            delete o.fdData
            return o
        }
        try {
            for (let [name, o, fd] of [['rel', mk({ fdData: './d/e', dayStart }), path.join(a, 'd', 'e')], ['def', noFd({ dayStart }), path.join(a, 'data')]]) {
                let res = await at(() => wd.saveData(name, 'instStock', o))
                assert.deepStrictEqual([res.nSaved, res.fd, fs.existsSync(path.join(fd, name, 'twse', 'T86')), fs.existsSync(calOf(fd, name))], [6, path.join(fd, name), true, true])
                let r = await at(() => wd.readData(name, 'instStock', '2330', { ...(o.fdData && { fdData: o.fdData }) }))
                assert.deepStrictEqual(r.rows.map((v) => v.time), DAYS.map((d) => `${d}T00:00:00`))
            }
            //syncData: 建立後即改變工作目錄才run; 第二輪亦寫於建立時之位置(刪除一日後於該處補回)
            let waits = []
            let done = () => new Promise((resolve) => waits.push(resolve))
            let sync = at(() => wd.syncData('sync', 'instStock', mk({
                fdData: 'd',
                dayStart,
                timeSyncInterval: 1000,
                onTrace: (e) => {
                    if (e.type === 'syncDone') {
                        waits.shift()()
                    }
                }
            })))
            try {
                let fps = [path.join(a, 'd', 'sync', 'twse', 'T86', '2026', '2026-11-27.body.gz'), calOf(path.join(a, 'd'), 'sync')]
                let exists = () => fps.map((fp) => fs.existsSync(fp))
                let p1 = done()
                sync.run()
                await p1
                assert.deepStrictEqual(exists(), [true, true], '第一輪')
                fps.forEach((fp) => fs.rmSync(fp))
                let p2 = done()
                clock.advance(1000)
                await p2
                assert.deepStrictEqual(exists(), [true, true], '第二輪')
            }
            finally {
                sync.stop()
            }
            assert.deepStrictEqual(fs.readdirSync(b), [], '改變後之工作目錄不得有寫入')
        }
        finally {
            process.chdir(cwd)
        }
    })

    it('E14 工作目錄本身含純空白之資料夾而opt.fdData為相對路徑者拒絕, 訊息指明使用端之參數(不是底層之內部名稱), 先於連網與建夾', async function() {
        //TX-API-4(交給底層之rootName)
        let cwd = process.cwd()
        let fd = path.join(fdRoot, 'e14', '\u3000', 'x')
        fs.mkdirSync(fd, { recursive: true })
        let statuses = []
        try {
            process.chdir(fd)
            let MSG = 'must not contain a blank path segment'
            assert.strictEqual((await rejected(wd.saveData('e14', 'instStock', mk({ fdData: './d' })))).message, `invalid opt.fdData: ${MSG}`)
            assert.strictEqual((await rejected(wd.readData('e14', 'instStock', '2330', { fdData: './d' }))).message, `invalid opt.fdData: ${MSG}`)
            await new Promise((resolve) => {
                let sync = wd.syncData('e14', 'instStock', mk({
                    fdData: './d',
                    onTrace: (e) => {
                        if (e.type === 'syncDone') {
                            statuses.push(e.status)
                            sync.stop()
                            resolve()
                        }
                    }
                }))
                sync.run()
            })
            assert.deepStrictEqual([statuses, server.reqs(), fs.readdirSync(fd)], [['error'], [], []])
        }
        finally {
            process.chdir(cwd)
        }
    })

    it('E15 部分數值儲存格無法辨認: 各列照收(該格為null), opt.debug為true時各函數每報表提示一次(經opt.funLog, 未給者console.warn; 只含報表名與格數之比例), 不帶內容; 未給debug者不提示; funLog拋錯不影響結果', async function() {
        //TX-API-3、TX-SRC-TWSE-2
        let CELL = '12.3456789' //不合整數格式之內容(不得出現於提示)
        server.override((report, key) => {
            if (report === 'T86') {
                let b = t86Body(key, 3)
                b.data[1][2] = CELL
                if (key === '2026-11-27') {
                    b.data[2][3] = CELL //各日之比例不同, 仍只提示一次
                }
                return { body: b }
            }
            if (report === 'MI_MARGN') {
                let b = margnBody(key, 2)
                b.tables[1].data[0][2] = CELL
                return { body: b }
            }
            if (report === 'BFI82U') {
                let b = bfiBody(key)
                b.data[0][1] = CELL
                return { body: b }
            }
            return undefined
        })
        let line = (fn, report, n, m) => `[w-dwdata-twexch ${fn}] invalid twse report[${report}]: must be integers in all number cells (${n} of ${m} cells are not), using default null`
        let msgs = []
        let infos = []
        let on = {
            debug: true,
            funLog: (m, info) => {
                msgs.push(m)
                infos.push(info)
            }
        }
        let take = () => msgs.splice(0)

        let rows = await wd.downloadData('instStock', '2026-11-26', '2026-11-27', mk(on))
        assert.deepStrictEqual([rows.length, rows[1].foreignMainlandExDealerBuy, rows[5].foreignMainlandExDealerSell, rows[0].foreignMainlandExDealerBuy !== null], [6, null, null, true])
        assert.deepStrictEqual(take(), [line('downloadData', 'T86', 1, 51)])
        assert.deepStrictEqual(infos, [{ fn: 'w-dwdata-twexch downloadData', reason: 'invalid', key: 'T86' }])
        await wd.downloadData('instMarket', '2026-11-26', '2026-11-26', mk(on))
        await wd.downloadData('marginMarket', '2026-11-26', '2026-11-26', mk(on))
        assert.deepStrictEqual(take(), [line('downloadData', 'BFI82U', 1, 3 * bfiBody('2026-11-26').data.length), line('downloadData', 'MI_MARGN', 1, 41)], '大盤之兩資料集')

        //同一報表之兩資料集仍只請求一次、提示一次; 不同報表各一次
        let n0 = server.reqs().length
        let res = await wd.saveData('e15', ['instStock', 'marginStock', 'marginMarket'], mk(on))
        assert.deepStrictEqual([res.status, res.nSaved, server.reqs().length - n0], ['saved', 4, 5])
        assert.deepStrictEqual(take(), [line('saveData', 'T86', 1, 51), line('saveData', 'MI_MARGN', 1, 41)])
        await wd.saveData('e15', 'instStock', mk(on))
        assert.deepStrictEqual(take(), [line('saveData', 'T86', 1, 51)], '每次呼叫各自計')
        let r = await wd.readData('e15', 'marginStock', '2317', { fdData: fdRoot, ...on })
        assert.deepStrictEqual([r.rows.length, take()], [2, [line('readData', 'MI_MARGN', 1, 41)]])

        //syncData: 兩輪合計一次
        let waits = []
        let done = () => new Promise((resolve) => waits.push(resolve))
        let sync = wd.syncData('e15', 'instStock', mk({
            ...on,
            timeSyncInterval: 1000,
            onTrace: (e) => {
                if (e.type === 'syncDone') {
                    waits.shift()()
                }
            }
        }))
        try {
            let p1 = done()
            sync.run()
            await p1
            let p2 = done()
            clock.advance(1000)
            await p2
        }
        finally {
            sync.stop()
        }
        assert.deepStrictEqual(take(), [line('syncData', 'T86', 1, 51)])

        //未給funLog者經console.warn; 未給debug者不提示; funLog拋錯不影響結果
        assert.deepStrictEqual(warns, [])
        await wd.downloadData('instStock', '2026-11-26', '2026-11-26', mk({ debug: true }))
        assert.deepStrictEqual(warns.splice(0), [line('downloadData', 'T86', 1, 51)])
        await wd.downloadData('instStock', '2026-11-26', '2026-11-26', mk({ funLog: on.funLog }))
        assert.deepStrictEqual([msgs, warns], [[], []])
        let bad = await wd.downloadData('instStock', '2026-11-26', '2026-11-26', mk({
            debug: true,
            funLog: () => {
                throw new Error(SECRET)
            }
        }))
        assert.strictEqual(bad.length, 3)
        //沒有無法辨認之格者不提示
        server.override(null)
        await wd.downloadData('instStock', '2026-11-26', '2026-11-26', mk(on))
        assert.deepStrictEqual(msgs, [])
    })

    it('E16 陣列之每個元素只讀一次(檢測之值即使用之值): dataset、symbol', async function() {
        //TX-API-3
        let flip = (first, then) => {
            let n = 0
            let a = [null]
            Object.defineProperty(a, 0, {
                enumerable: true,
                get: () => {
                    n++
                    return n === 1 ? first : then
                },
            })
            return [a, () => n]
        }
        let [ds, nDs] = flip('instStock', SECRET)
        let res = await wd.saveData('e16', ds, mk())
        assert.deepStrictEqual([res.datasets, res.nSaved, nDs()], [['instStock'], 2, 1])
        let [sym, nSym] = flip('2330.tw', SECRET)
        let r = await wd.readData('e16', 'instStock', sym, { fdData: fdRoot })
        assert.deepStrictEqual([Object.keys(r.rows), r.rows['2330'].length, nSym()], [['2330'], 2, 1])
        let dup = await wd.readData('e16', 'instStock', ['2317', '2330.TW', '2317.tw', '2330'], { fdData: fdRoot })
        assert.deepStrictEqual(Object.keys(dup.rows), ['2317', '2330'], '去後綴後去重複')
    })

    it('E12 JSDoc與README所載之回傳形狀與實際之鍵相同: 入口之五個函數、syncData之控制物件、readData、aggregateFutures之列、saveData之結果與其failed、missing、shrunk之列', async function() {
        //TX-API-1
        let read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
        let src = read('../src/WDwdataTwexch.mjs')
        let agg = read('../src/sources/taifex/aggregate.mjs')
        let md = read('../README.md')
        //returnsOf, 某宣告之前最近一段JSDoc之@returns(一列)
        let returnsOf = (c, decl) => {
            let i = c.indexOf(decl)
            assert.ok(i > 0 && c.indexOf(decl, i + 1) === -1, `宣告恰一處: ${decl}`)
            let m = /@returns (.*)/.exec(c.slice(c.lastIndexOf('/**', i), i))
            assert.ok(m !== null, `有@returns: ${decl}`)
            return m[1]
        }
        //keysIn, 文字內head之後第一個「{ a, b }」之各鍵
        let keysIn = (s, head) => {
            let i = s.indexOf(head)
            assert.ok(i >= 0, `有「${head}」`)
            let m = /\{ ([A-Za-z]+(?:, [A-Za-z]+)*) \}/.exec(s.slice(i + head.length))
            assert.ok(m !== null, `「${head}」之後有鍵之列舉`)
            return m[1].split(', ')
        }
        assert.deepStrictEqual(keysIn(returnsOf(src, 'let WDwdataTwexch = '), '回傳物件'), Object.keys(wd))
        let table = md.slice(md.indexOf('returns an object with exactly these keys'), md.indexOf('## Datasets (TWSE'))
        assert.deepStrictEqual([...table.matchAll(/^\| `([A-Za-z]+)` \|/gm)].map((m) => m[1]), Object.keys(wd), 'README之表')

        let sync = wd.syncData('e12', 'instStock', mk())
        sync.stop()
        assert.deepStrictEqual(keysIn(returnsOf(src, 'let syncData = '), '控制物件'), Object.keys(sync))

        let bars = wd.aggregateFutures([{ time: '2026-07-01T00:00:00', code: 'TX', session: 'regular', month: '202607', open: 100, high: 110, low: 90, close: 105, volume: 30, openInterest: 50 }])
        assert.deepStrictEqual(keysIn(returnsOf(agg, 'let aggregateFutures = '), '每筆為'), Object.keys(bars[0]))

        //一次存檔同時得failed(11-25)、missing(11-26)、shrunk(11-27; 重取之回應少一檔)
        await wd.saveData('e12', 'instStock', mk({ dayStart: '2026-11-27' }))
        server.override((report, key) => {
            if (report !== 'T86') {
                return undefined
            }
            return key === '2026-11-25' ? { status: 500, body: '' } : key === '2026-11-26' ? { body: { stat: STAT_NODATA } } : { body: t86Body(key, 3) }
        })
        let res = await wd.saveData('e12', 'instStock', mk({ dayStart: '2026-11-25', refetchDays: ['2026-11-27'] }))
        assert.deepStrictEqual([res.failed.length, res.missing.length, res.shrunk.length], [1, 1, 1])
        let doc = returnsOf(src, 'let saveData = ')
        assert.deepStrictEqual(keysIn(doc, '結果物件').sort(), Object.keys(res).sort())
        assert.deepStrictEqual(keysIn(md, 'Result (from `w-dwdata-source`): ').sort(), Object.keys(res).sort(), 'README之結果物件')
        for (let k of ['failed', 'missing', 'shrunk']) {
            assert.deepStrictEqual(keysIn(doc, `${k}為 [`).sort(), Object.keys(res[k][0]).sort(), k)
        }
        assert.deepStrictEqual(keysIn(returnsOf(src, 'let readData = '), 'resolve回傳'), Object.keys(await wd.readData('e12', 'instStock', '2330', mk())))
    })

})
