import assert from 'assert'
import fs from 'fs'
import { checkAdapterContract } from 'w-dwdata-source/test/tools/adapterContract.mjs'
import { ADAPTERS, CLOCK, adapterOf } from '../src/sources/twse/adapters.mjs'
import { REPORTS, DATASETS as REPORT_DATASETS } from '../src/sources/twse/reports.mjs'
import { DATASETS } from '../src/datasets.mjs'
import { CODES, STAT_NODATA, STAT_BEFORE, STAT_AFTER, t86Body, t86Expect, bfiBody, margnBody } from './tools/fixtureTwse.mjs'


//規格: sgud/rule/rulebook.md 之 TX-SRC-TWSE-6(證交所之鉤子合於w-dwdata-source之契約: 鍵之字典序即時間序、本體可過checkStored、keysOf為穩定且不重複之字串、replace)、TX-SRC-TWSE-4(交易日曆之月份序列與整月已過)、TX-SRC-TWSE-5(空回應之類別)
let buf = (o) => Buffer.from(JSON.stringify(o), 'utf8')

//listCalendar, 以替身之env呼叫T86之listUnits: 交易日曆之請求(env.fetch之label為月份)一律回「0個交易日」; 回傳所請求之月與failed
let listCalendar = async (from, to, today) => {
    let asked = []
    let env = {
        from,
        to,
        today,
        now: Date.parse(`${today}T00:00:00Z`),
        timeGrace: 0,
        clock: CLOCK,
        stopped: () => false,
        shared: new Map(),
        forceDays: [],
        fdSource: null,
        endpoint: 'http://127.0.0.1/',
        fetch: async (req, classify, opt) => {
            asked.push(opt.label)
            return { kind: 'ok', result: { days: [] }, body: Buffer.from('{}') }
        },
    }
    let r = await ADAPTERS.T86.listUnits(env)
    return { asked, failed: r.failed.map((f) => `${f.unit} ${f.kind}`) }
}


describe('unit-twseAdapters', function() {

    it('H1 鉤子之契約(w-dwdata-source之checkAdapterContract): 三報表之單位鍵依時間遞增、合成與實際回應之本體皆過checkStored、keysOf穩定且不重複', function() {
        //TX-SRC-TWSE-6
        let days = ['2012-05-02', '2016-06-01', '2017-12-15', '2017-12-18', '2025-12-31', '2026-01-02', '2026-11-27']
        let real = fs.readFileSync(new URL('./fixtures/twse-BFI82U-20100601.json', import.meta.url))
        let cases = {
            T86: [['2013-06-03', t86Body('2013-06-03')], ['2016-06-01', t86Body('2016-06-01')], ['2026-11-27', t86Body('2026-11-27')]],
            BFI82U: [['2013-06-03', bfiBody('2013-06-03')], ['2016-06-01', bfiBody('2016-06-01')], ['2026-11-27', bfiBody('2026-11-27')]],
            MI_MARGN: [['2026-11-27', margnBody('2026-11-27')]],
        }
        for (let [rep, a] of Object.entries(ADAPTERS)) {
            let bodies = cases[rep].map(([key, o]) => ({ key, body: buf(o) }))
            if (rep === 'BFI82U') {
                bodies.push({ key: '2010-06-01', body: real })
            }
            assert.deepStrictEqual(checkAdapterContract(a, { days, bodies }), [], `${rep}合於契約`)
            assert.deepStrictEqual([a.source, a.report, a.commit, a.fmt, a.redirect], ['twse', rep, 'replace', 'json', 'none'])
        }
        //負對照: 契約檢查抓得到不合之本體(他日之回應)
        let bad = checkAdapterContract(ADAPTERS.T86, { bodies: [{ key: '2026-11-26', body: buf(t86Body('2026-11-27')) }] })
        assert.deepStrictEqual(bad, ['body of 2026-11-26 does not pass checkStored'])
    })

    it('H2 keysOf之組成: T86為代號、BFI82U為列之鍵之前綴、MI_MARGN為統計列與個股代號(加前綴); 以單位迴圈提交所用之parsed(codes為null)驗', function() {
        //TX-SRC-TWSE-6: 鍵之組成由本案驗; 「以codes為null之parsed取鍵、非空本體不得空鍵、穩定不重複」由H1之checkAdapterContract驗(w-dwdata-source 1.0.2)
        let keys = (a, o) => a.keysOf(a.checkStored(buf(o), { state: 'data' }, { key: '2026-11-27' }, null).parsed)
        assert.deepStrictEqual(keys(ADAPTERS.T86, t86Body('2026-11-27', 4)), CODES.slice(0, 4))
        assert.deepStrictEqual(keys(ADAPTERS.BFI82U, bfiBody('2026-11-27')), ['dealerSelf', 'dealerHedge', 'trust', 'foreignMainlandExDealer', 'foreignDealer', 'total'])
        assert.deepStrictEqual(keys(ADAPTERS.MI_MARGN, margnBody('2026-11-27', 2)), ['sum:margin', 'sum:short', 'sum:marginAmount', 'stk:2330', 'stk:2317'])
    })

    it('H3 checkStored之記號與classifyEmpty: unconfirmed之本體須為「很抱歉」、notListed須為「查詢日期小於」, closed(證交所不產生)與不符者不合; 空回應之類別對應', function() {
        //TX-SRC-TWSE-5
        let a = ADAPTERS.T86
        let u = { key: '2026-11-27' }
        assert.strictEqual(a.checkStored(buf({ stat: STAT_NODATA }), { state: 'unconfirmed' }, u, new Set()).ok, true)
        assert.strictEqual(a.checkStored(buf({ stat: STAT_BEFORE }), { state: 'notListed' }, u, new Set()).ok, true)
        assert.strictEqual(a.checkStored(buf({ stat: STAT_BEFORE }), { state: 'unconfirmed' }, u, new Set()).ok, false)
        assert.strictEqual(a.checkStored(buf({ stat: STAT_NODATA }), { state: 'closed' }, u, new Set()).ok, false)
        assert.strictEqual(a.checkStored(buf(t86Body('2026-11-27')), { state: 'unconfirmed' }, u, new Set()).ok, false)
        assert.strictEqual(a.checkStored(Buffer.from('<html>'), { state: 'data' }, u, new Set()).ok, false)
        for (let state of Object.getOwnPropertyNames(Object.prototype)) {
            assert.strictEqual(a.checkStored(buf({ stat: STAT_NODATA }), { state }, u, new Set()).ok, false, '類別為物件原型上之屬性名者不合')
        }
        assert.strictEqual(a.classifyEmpty(u, { empty: 'noData' }), 'unconfirmed')
        assert.strictEqual(a.classifyEmpty(u, { empty: 'before' }), 'notListed')
        assert.strictEqual(a.classifyEmpty(u, { empty: 'after' }), 'outOfWindow')
        assert.strictEqual(STAT_AFTER.startsWith('查詢日期大於'), true)
    })

    it('H4 rowsOf依範圍裁切; isMissing依資料集; 分桶為年; isUnitKey只收真實之日期; isOpen恆false', function() {
        //TX-SRC-TWSE-3、TX-SRC-TWSE-6
        let a = ADAPTERS.T86
        let p = a.checkStored(buf(t86Body('2026-11-27', 2)), { state: 'data' }, { key: '2026-11-27' }, null).parsed
        assert.deepStrictEqual(a.rowsOf(p, 'instStock', { from: null, to: null }), [t86Expect('2026-11-27', 0), t86Expect('2026-11-27', 1)])
        assert.deepStrictEqual(a.rowsOf(p, 'instStock', { from: '2026-11-28', to: null }), [])
        assert.deepStrictEqual(a.rowsOf(p, 'instStock', { from: null, to: '2026-11-26' }), [])
        assert.deepStrictEqual(a.rowsOf(p, 'instStock', { from: '2026-11-27', to: '2026-11-27' }).length, 2)
        let e = margnBody('2026-11-27')
        e.tables[1].data = []
        let pm = ADAPTERS.MI_MARGN.checkStored(buf(e), { state: 'data' }, { key: '2026-11-27' }, new Set()).parsed
        assert.deepStrictEqual([ADAPTERS.MI_MARGN.isMissing(pm, 'marginStock'), ADAPTERS.MI_MARGN.isMissing(pm, 'marginMarket')], [true, false])
        assert.strictEqual(a.bucketOf('2026-11-27'), '2026')
        assert.deepStrictEqual(['2026-11-27', '2026-13-45', '2026-02-30', 'x'].map((k) => a.isUnitKey(k)), [true, false, false, false])
        assert.strictEqual(a.isOpen({ key: '2026-11-27' }, {}), false)
        assert.strictEqual(a.unitKeyOfDay('2026-11-27'), '2026-11-27')
    })

    it('H5 台北之時鐘(fixedOffsetClock(480)): 跨日之界; listUnits逐月取交易日曆: 起訖同月只該月一次、跨年依序、起晚於迄不請求、起日夾至報表之最早日', async function() {
        //TX-SRC-TWSE-4、TX-SRC-TWSE-5(寬限自台北00:00起算)
        assert.strictEqual(CLOCK.dayOf(Date.parse('2026-11-27T15:59:59.999Z')), '2026-11-27')
        assert.strictEqual(CLOCK.dayOf(Date.parse('2026-11-27T16:00:00Z')), '2026-11-28')
        assert.strictEqual(CLOCK.midnightOf('2026-11-28'), Date.parse('2026-11-27T16:00:00Z'))
        let asked = async (from, to) => (await listCalendar(from, to, '2026-12-03')).asked
        assert.deepStrictEqual(await asked('2026-07-01', '2026-07-31'), ['2026-07'], '起訖同月')
        assert.deepStrictEqual(await asked('2026-07-15', '2026-07-15'), ['2026-07'], '起訖同日')
        assert.deepStrictEqual(await asked('2025-11-15', '2026-02-01'), ['2025-11', '2025-12', '2026-01', '2026-02'], '跨年')
        assert.deepStrictEqual(await asked('2026-07-10', '2026-07-05'), [], '起晚於迄(同月)')
        assert.deepStrictEqual(await asked(null, '2012-06-30'), ['2012-05', '2012-06'], 'T86之最早日2012-05-02')
        let edge = (await listCalendar('9999-11-01', null, '9999-12-31')).asked
        assert.deepStrictEqual([edge.length, edge.slice(0, 3)], [2, ['9999-11', '9999-12']], '迄月9999-12')
    })

    it('H7 交易日曆之整月已過: 今日為月末(閏年2月29日、平年2月28日、12月31日)不算已過, 次日起算; 已過之月回0個交易日為失敗', async function() {
        //TX-SRC-TWSE-4
        for (let [ym, last, next] of [['2024-02', '2024-02-29', '2024-03-01'], ['2026-02', '2026-02-28', '2026-03-01'], ['2025-12', '2025-12-31', '2026-01-01']]) {
            let atEnd = await listCalendar(`${ym}-01`, last, last)
            let after = await listCalendar(`${ym}-01`, last, next)
            assert.deepStrictEqual([atEnd.asked, atEnd.failed, after.asked, after.failed], [[ym], [], [ym], [`${ym} calendar-noTradingDay`]], ym)
        }
    })

    it('H8 數值儲存格無法辨認之通知(adapterOf之note): 只於正文合格而有無法辨認之格時呼叫, 給報表名、格數與有內容之格數; 沒有者、全欄無法辨認(不合格)者與記號不呼叫; 未給note者同一報表恆為同一鉤子', function() {
        //TX-SRC-TWSE-2、TX-SRC-TWSE-6
        let calls = []
        let day = '2026-11-27'
        let a = adapterOf('T86', (...v) => calls.push(v))
        let ck = (o, state = 'data') => a.checkStored(buf(o), { state }, { key: day }, null)
        assert.deepStrictEqual([ck(t86Body(day, 2)).ok, ck({ stat: STAT_NODATA }, 'unconfirmed').ok, calls], [true, true, []])
        let part = t86Body(day, 2)
        part.data[0][3] = '1.5'
        part.data[1][4] = '--'
        let p = ck(part)
        assert.deepStrictEqual([p.ok, p.parsed.sets.instStock.length, calls], [true, 2, [['T86', 1, 33]]])
        let all = t86Body(day, 2)
        all.data.forEach((r) => {
            r[3] = '1.5'
        })
        assert.deepStrictEqual([ck(all), calls.length], [{ ok: false, parsed: null }, 1])
        assert.deepStrictEqual(['T86', 'BFI82U', 'MI_MARGN'].map((r) => adapterOf(r) === ADAPTERS[r]), [true, true, true])
        assert.deepStrictEqual([a === ADAPTERS.T86, a.report], [false, 'T86'])
        assert.strictEqual(ADAPTERS.T86.checkStored(buf(part), { state: 'data' }, { key: day }, null).ok, true, '未給note者照收')
    })

    it('H6 資料集之兩處登錄一致(src/datasets.mjs之報表與範圍 = 報表之DATASETS, 鉤子之datasets含之); 各報表之最早日同README之資料集表', function() {
        //TX-API-1、TX-SRC-TWSE-1
        let twse = Object.entries(DATASETS).filter(([, d]) => d.source === 'twse')
        assert.deepStrictEqual(twse.map(([k]) => k), Object.keys(REPORT_DATASETS))
        for (let [name, d] of twse) {
            let a = d.adapterOf(null)
            assert.deepStrictEqual([d.source, a.report, d.scope, a.datasets.includes(name)], ['twse', REPORT_DATASETS[name].report, REPORT_DATASETS[name].scope, true], name)
        }
        assert.deepStrictEqual([REPORTS.T86.dayFirst, REPORTS.BFI82U.dayFirst, REPORTS.MI_MARGN.dayFirst], ['2012-05-02', '2004-04-07', '2001-01-02'])
    })

})
