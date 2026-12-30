import assert from 'assert'
import fs from 'fs'
import aggregateFutures from '../src/sources/taifex/aggregate.mjs'
import { parseFutures } from '../src/sources/taifex/futures.mjs'
import toBig5 from './tools/big5.mjs'


//規格: sgud/rule/rulebook.md 之 TX-SRC-TAIFEX-6(主力月份連續日線: 只取一般時段、單一月份; 每日取成交量最大之月份之開高低收, 平手取到期較早之月份(與列序無關, tx820 G16); 量與未沖銷量為各單一月份之合計; 無量或無未沖銷量之日略過; 無opt.session(G4))


let real = () => parseFutures(toBig5(fs.readFileSync(new URL('./fixtures/taifex-fut-TX-20260701-0703.csv', import.meta.url), 'utf8')), { code: 'TX', from: '2026-07-01', to: '2026-07-03', convert: true }).rows

//row, 合成之一列(未給之欄取預設; 各欄之值依月份相異)
let row = (o) => ({ time: '2026-07-01T00:00:00', code: 'TX', month: '202607', session: 'regular', open: 100, high: 110, low: 90, close: 105, change: 5, changePct: 0.5, volume: 10, settle: 100, openInterest: 50, lastBid: 1, lastAsk: 2, historyHigh: 3, historyLow: 0, halted: '', spreadVolume: null, ...o })


describe('unit-taifexAggregate', function() {

    it('G1 實查之TX 2026-07-01~07-03: 每日取成交量最大之月份(202607)之開高低收; 成交量與未沖銷契約數為各單一月份之合計(價差與盤後不計; 開高低收為"-"之月份仍計入量)', function() {
        //TX-SRC-TAIFEX-6
        assert.deepStrictEqual(aggregateFutures(real()), [
            //量: 58097+790+33+3+0+2; 未沖銷: 105030+2094+1421+285+155+20
            { time: '2026-07-01T00:00:00', open: 47516, high: 47695, low: 46895, close: 47231, volume: 58925, openInterest: 109005, month: '202607' },
            { time: '2026-07-02T00:00:00', open: 46200, high: 46987, low: 45780, close: 46599, volume: 66881, openInterest: 108795, month: '202607' },
            { time: '2026-07-03T00:00:00', open: 45700, high: 47084, low: 45608, close: 46966, volume: 59651, openInterest: 107666, month: '202607' },
        ])
    })

    it('G2 只取一般時段之單一月份: 盤後(G4: 不提供盤後之日線)、週別與價差之列不計; 盤後之量大於一般亦不影響', function() {
        //TX-SRC-TAIFEX-6
        let rs = [row({ volume: 10 }), row({ session: 'after', month: '202607', volume: 999, open: 1, openInterest: null }), row({ month: '202607W1', volume: 500 }), row({ month: '202607/202608', volume: 400 })]
        assert.deepStrictEqual(aggregateFutures(rs), [{ time: '2026-07-01T00:00:00', open: 100, high: 110, low: 90, close: 105, volume: 10, openInterest: 50, month: '202607' }])
    })

    it('G3 主力月份之開高低收須皆大於0: 成交量最大而開高低收有null或非正者改取次大者, 其量與未沖銷量仍計入合計', function() {
        //TX-SRC-TAIFEX-6
        let rs = [row({ month: '202608', volume: 90, open: null, openInterest: 7 }), row({ month: '202609', volume: 80, low: 0, openInterest: 3 }), row({ month: '202607', volume: 20, open: 200, high: 210, low: 190, close: 205, openInterest: 11 })]
        assert.deepStrictEqual(aggregateFutures(rs), [{ time: '2026-07-01T00:00:00', open: 200, high: 210, low: 190, close: 205, volume: 190, openInterest: 21, month: '202607' }])
    })

    it('G4 平手規則與列序無關(tx820 G16): 成交量相同取到期較早之月份, 同月份之重複列取開高低收較小者; 輸入之各種排列結果相同(實查之來源於同日依月份遞增列出, 故與使用端既有之彙整「取次序在前者」一致)', function() {
        //TX-SRC-TAIFEX-6
        let a = row({ month: '202608', volume: 50, open: 300, high: 310, low: 290, close: 305 })
        let b = row({ month: '202607', volume: 50, open: 200, high: 210, low: 190, close: 205 })
        let c = row({ month: '202609', volume: 50, open: 400, high: 410, low: 390, close: 405 })
        let want = [{ time: '2026-07-01T00:00:00', open: 200, high: 210, low: 190, close: 205, volume: 150, openInterest: 150, month: '202607' }]
        for (let rs of [[a, b, c], [c, b, a], [b, c, a], [a, c, b]]) {
            assert.deepStrictEqual(aggregateFutures(rs), want)
        }
        let d1 = row({ month: '202607', volume: 50, open: 201, high: 210, low: 190, close: 205 })
        let d2 = row({ month: '202607', volume: 50, open: 199, high: 210, low: 190, close: 205 })
        assert.deepStrictEqual(aggregateFutures([d1, d2]), aggregateFutures([d2, d1]))
        assert.strictEqual(aggregateFutures([d1, d2])[0].open, 199)
        //實查: 同日之單一月份依月份遞增(取到期較早者即取次序在前者)
        let single = real().filter((r) => r.session === 'regular' && /^\d{6}$/.test(r.month))
        for (let t of [...new Set(single.map((r) => r.time))]) {
            let ms = single.filter((r) => r.time === t).map((r) => r.month)
            assert.deepStrictEqual(ms, [...ms].sort(), t)
        }
    })

    it('G5 略過之日: 無可作主力之列、成交量合計為0、未沖銷契約數合計為0(null以0計); 輸入不依日期亦依日期遞增輸出; 空陣列回空陣列', function() {
        //TX-SRC-TAIFEX-6
        let rs = [
            row({ time: '2026-07-03T00:00:00', volume: 5, openInterest: 9 }),
            row({ time: '2026-07-01T00:00:00', open: null }),
            row({ time: '2026-07-02T00:00:00', volume: 0, openInterest: 9 }),
            row({ time: '2026-07-04T00:00:00', volume: 5, openInterest: null }),
        ]
        assert.deepStrictEqual(aggregateFutures(rs).map((x) => x.time), ['2026-07-03T00:00:00'])
        assert.deepStrictEqual(aggregateFutures([]), [])
    })

    it('G6 輸入之檢測(訊息不帶輸入值): 非陣列、含非列之項目、多個代號、已撤銷之Proxy皆拋; 不改動輸入', function() {
        //TX-SRC-TAIFEX-6、dspec V20
        let msg = 'invalid rows: must be an array of rows of the futures dataset'
        let { proxy, revoke } = Proxy.revocable([], {})
        revoke()
        for (let v of [undefined, null, 'TX', {}, [null], [row({}), { time: 'x' }], proxy]) {
            assert.throws(() => aggregateFutures(v), (err) => err.message === msg)
        }
        assert.throws(() => aggregateFutures([row({}), row({ code: 'MTX' })]), (err) => err.message === 'invalid rows: must be of one code')
        let rs = real()
        let snap = JSON.stringify(rs)
        aggregateFutures(rs)
        assert.strictEqual(JSON.stringify(rs), snap)
    })

    it('G7 陣列之空洞不是列: 不論在首、中、尾皆以同一固定訊息拋(不拋執行環境之TypeError)', function() {
        //TX-SRC-TAIFEX-6
        let first = [row({}), row({ month: '202608' })]
        delete first[0]
        let mid = [row({}), row({ month: '202608' }), row({ month: '202609' })]
        delete mid[1]
        let last = [row({})]
        last.length = 2
        for (let v of [new Array(1), first, mid, last]) {
            assert.throws(() => aggregateFutures(v), (err) => err.constructor === Error && err.message === 'invalid rows: must be an array of rows of the futures dataset')
        }
    })

    it('G8 可作主力之月份皆無量而一為null、一為0(該日之量全在無報價之月份): null以0計, 取到期較早之月份, 與列序無關', function() {
        //TX-SRC-TAIFEX-6
        let a = row({ month: '202607', open: 101, high: 111, low: 91, close: 106, volume: null, openInterest: 3 })
        let b = row({ month: '202608', open: 102, high: 112, low: 92, close: 107, volume: 0, openInterest: 4 })
        let c = row({ month: '202609', open: null, volume: 5, openInterest: 6 })
        for (let rs of [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]) {
            let r = aggregateFutures(rs)
            assert.deepStrictEqual(r.map((x) => [x.month, x.open, x.high, x.low, x.close, x.volume, x.openInterest]), [['202607', 101, 111, 91, 106, 5, 13]])
        }
        //early為0、late為null者亦同
        let r2 = [[{ ...a, volume: 0 }, { ...b, volume: null }, c], [{ ...b, volume: null }, { ...a, volume: 0 }, c]].map((rs) => aggregateFutures(rs)[0].month)
        assert.deepStrictEqual(r2, ['202607', '202607'])
    })

})
