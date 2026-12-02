import assert from 'assert'
import fs from 'fs'
import { checkAdapterContract } from 'w-dwdata-source/test/tools/adapterContract.mjs'
import { ADAPTERS, CLOCK } from '../src/sources/twse/adapters.mjs'
import { monthsOf, lastDayOf } from '../src/sources/twse/calendar.mjs'
import { REPORTS, DATASETS as REPORT_DATASETS } from '../src/sources/twse/reports.mjs'
import { DATASETS } from '../src/datasets.mjs'
import { CODES, STAT_NODATA, STAT_BEFORE, STAT_AFTER, t86Body, t86Expect, bfiBody, margnBody } from './tools/fixtureTwse.mjs'


//規格: sgud/rule/rulebook.md 之 TX-SRC-TWSE-6(證交所之鉤子合於w-dwdata-source之契約: 鍵之字典序即時間序、本體可過checkStored、keysOf為穩定且不重複之字串、replace)、TX-SRC-TWSE-4(交易日曆之月份輔助)、TX-SRC-TWSE-5(空回應之類別)
let buf = (o) => Buffer.from(JSON.stringify(o), 'utf8')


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

    it('H2 keysOf: T86為代號、BFI82U為列之鍵之前綴、MI_MARGN為統計列與個股代號(加前綴); 不受checkStored之codes影響(依鍵提交以全集比較)', function() {
        //TX-SRC-TWSE-6
        let ck = (a, key, o, codes) => a.checkStored(buf(o), { state: 'data' }, { key }, codes)
        let t = ck(ADAPTERS.T86, '2026-11-27', t86Body('2026-11-27', 4), new Set())
        assert.deepStrictEqual(ADAPTERS.T86.keysOf(t.parsed), CODES.slice(0, 4))
        assert.deepStrictEqual(ADAPTERS.T86.keysOf(ck(ADAPTERS.T86, '2026-11-27', t86Body('2026-11-27', 4), new Set(['2317'])).parsed), CODES.slice(0, 4), 'codes只影響轉換之列')
        let bk = ['dealerSelf', 'dealerHedge', 'trust', 'foreignMainlandExDealer', 'foreignDealer', 'total']
        assert.deepStrictEqual(ADAPTERS.BFI82U.keysOf(ck(ADAPTERS.BFI82U, '2026-11-27', bfiBody('2026-11-27'), null).parsed), bk)
        assert.deepStrictEqual(ADAPTERS.BFI82U.keysOf(ck(ADAPTERS.BFI82U, '2026-11-27', bfiBody('2026-11-27'), new Set()).parsed), bk, 'codes為空Set(只驗不轉換)亦同')
        let mk = ['sum:margin', 'sum:short', 'sum:marginAmount', 'stk:2330', 'stk:2317']
        assert.deepStrictEqual(ADAPTERS.MI_MARGN.keysOf(ck(ADAPTERS.MI_MARGN, '2026-11-27', margnBody('2026-11-27', 2), null).parsed), mk)
        assert.deepStrictEqual(ADAPTERS.MI_MARGN.keysOf(ck(ADAPTERS.MI_MARGN, '2026-11-27', margnBody('2026-11-27', 2), new Set()).parsed), mk, 'codes為空Set亦同')
        assert.deepStrictEqual(ADAPTERS.MI_MARGN.keysOf(ck(ADAPTERS.MI_MARGN, '2026-11-27', margnBody('2026-11-27', 2), new Set(['2317'])).parsed), mk, 'codes只影響轉換之列')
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

    it('H5 台北之時鐘(fixedOffsetClock(480))與月份之輔助: 跨日之界、跨年之月份序列、閏年之月末', function() {
        //TX-SRC-TWSE-4、TX-SRC-TWSE-5(寬限自台北00:00起算)
        assert.strictEqual(CLOCK.dayOf(Date.parse('2026-11-27T15:59:59.999Z')), '2026-11-27')
        assert.strictEqual(CLOCK.dayOf(Date.parse('2026-11-27T16:00:00Z')), '2026-11-28')
        assert.strictEqual(CLOCK.midnightOf('2026-11-28'), Date.parse('2026-11-27T16:00:00Z'))
        assert.deepStrictEqual(monthsOf('2025-11-15', '2026-02-01'), ['2025-11', '2025-12', '2026-01', '2026-02'])
        assert.deepStrictEqual(monthsOf('2026-02-01', '2026-02-28'), ['2026-02'])
        assert.strictEqual(lastDayOf('2024-02'), '2024-02-29')
        assert.strictEqual(lastDayOf('2026-02'), '2026-02-28')
        assert.strictEqual(lastDayOf('2026-12'), '2026-12-31')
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
