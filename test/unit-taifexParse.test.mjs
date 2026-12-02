import assert from 'assert'
import fs from 'fs'
import { parseFutures, FUTURES_FIELDS, FUTURES_NAMES } from '../src/sources/taifex/futures.mjs'
import { parseInstitutional, INSTITUTIONAL_FIELDS, INSTITUTIONAL_NAMES } from '../src/sources/taifex/institutional.mjs'
import { classifyBody, classifyStatus } from '../src/sources/taifex/adapters.mjs'
import { readAlert } from '../src/sources/taifex/csv.mjs'
import { monthsOf, lastDayOf, monthOf, addDays, addMonths, addYears, maxDay, minDay } from '../src/days.mjs'
import toBig5 from './tools/big5.mjs'
import { HEAD_FUT, HEAD_INST, alertPage } from './tools/fakeTaifex.mjs'


//規格: sgud/rule/rulebook.md 之 TX-SRC-TAIFEX-1(欄位與列之形狀)、TX-SRC-TAIFEX-2(格式未知即失敗: 表頭恰為已知之欄組、列之欄數、逐列嚴格檢核; 移入自Gitea #269之原型, 依tx820之G8、G10收嚴)、TX-SRC-TAIFEX-3(回應之分類)
//夾具為實查所得之回應(2026-12-02; UTF-8與LF, 測試時以test/tools/big5.mjs還原為來源之Big5與CRLF): TX 2026-07-01~07-03、MTX 2001-04-09~04-10、TXF 2026-07-01~07-03、MXF 2026-07-01


let fx = (name) => toBig5(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
let PF = { code: 'TX', from: '2026-07-01', to: '2026-07-03', convert: true }
let PI = { code: 'TXF', from: '2026-07-01', to: '2026-07-03', convert: true }
let OKF = '2026/07/01,TX,202607  ,47516,47695,46895,47231,452,0.97%,58097,47221,105030,47204,47232,49240,36972,,一般,,'
let OKI = '2026/07/01,臺股期貨,自營商,6418,60587881,6351,59934030,67,653852,6129,58029771,4537,42959343,1592,15070428'
let respF = (...lines) => toBig5([HEAD_FUT, ...lines].join('\n') + '\n')
let respI = (...lines) => toBig5([HEAD_INST, ...lines].join('\n') + '\n')
let subF = (idx, v) => OKF.split(',').map((c, i) => (i === idx ? v : c)).join(',')
let subI = (idx, v) => OKI.split(',').map((c, i) => (i === idx ? v : c)).join(',')


describe('unit-taifexParse', function() {

    it('T1 實查之TX回應: 67列、欄位之順序、首列之值(time、月份去補空白、時段、數值、百分比、盤後之null、無成交月份之null); 依日期遞增(來源先列單一月份再列價差)', function() {
        //TX-SRC-TAIFEX-1
        let p = parseFutures(fx('taifex-fut-TX-20260701-0703.csv'), PF)
        assert.deepStrictEqual([p.ok, p.n, p.rows.length], [true, 67, 67])
        assert.deepStrictEqual(Object.keys(p.rows[0]), FUTURES_FIELDS)
        assert.deepStrictEqual(p.rows[0], { time: '2026-07-01T00:00:00', code: 'TX', month: '202607', session: 'regular', open: 47516, high: 47695, low: 46895, close: 47231, change: 452, changePct: 0.97, volume: 58097, settle: 47221, openInterest: 105030, lastBid: 47204, lastAsk: 47232, historyHigh: 49240, historyLow: 36972, halted: '', spreadVolume: null })
        assert.deepStrictEqual(p.rows[1], { time: '2026-07-01T00:00:00', code: 'TX', month: '202607', session: 'after', open: 46684, high: 47520, low: 46365, close: 47428, change: 649, changePct: 1.39, volume: 39982, settle: null, openInterest: null, lastBid: 47424, lastAsk: 47430, historyHigh: 49240, historyLow: 36972, halted: '', spreadVolume: null })
        let r = p.rows.find((x) => x.time.startsWith('2026-07-01') && x.month === '202703' && x.session === 'regular')
        assert.deepStrictEqual([r.open, r.high, r.low, r.close, r.change, r.changePct, r.volume, r.settle, r.openInterest], [null, null, null, null, null, null, 0, 49320, 155])
        let times = p.rows.map((x) => x.time)
        assert.deepStrictEqual(times, [...times].sort(), '依日期遞增')
        assert.ok(p.rows.findIndex((x) => x.month.includes('/')) < p.rows.findIndex((x) => x.time.startsWith('2026-07-02')), '同日內維持來源之次序(價差移到該日)')
    })

    it('T2 實查之價差列(月份含"/"、價差對單式委託成交量)與MTX早期之回應(2001: 月份無補空白、首日之漲跌為"-")', function() {
        //TX-SRC-TAIFEX-1
        let sp = parseFutures(fx('taifex-fut-TX-20260701-0703.csv'), PF).rows.filter((x) => x.month.includes('/'))
        assert.strictEqual(sp.length, 31)
        assert.deepStrictEqual(sp[0], { time: '2026-07-01T00:00:00', code: 'TX', month: '202607/202608', session: 'regular', open: 212, high: 212, low: 201, close: 202, change: null, changePct: null, volume: 3, settle: null, openInterest: null, lastBid: 200, lastAsk: 205, historyHigh: 305, historyLow: 134, halted: '', spreadVolume: 584 })
        let m = parseFutures(fx('taifex-fut-MTX-20010409-0410.csv'), { code: 'MTX', from: '2001-04-09', to: '2001-04-10', convert: true })
        assert.strictEqual(m.n, 10)
        assert.deepStrictEqual(m.rows[0], { time: '2001-04-09T00:00:00', code: 'MTX', month: '200104', session: 'regular', open: 5480, high: 5487, low: 5389, close: 5418, change: null, changePct: null, volume: 518, settle: 5419, openInterest: 287, lastBid: 5410, lastAsk: 5418, historyHigh: 5487, historyLow: 5389, halted: '', spreadVolume: null })
        assert.deepStrictEqual([m.rows[5].change, m.rows[5].changePct], [-88, -1.62])
    })

    it('T3 只有表頭: ok且0列(來源對無交易日、不存在之代號與早於上市日者回僅表頭之CSV); CRLF與LF皆可, 空行略過; convert為false時只驗不產生列, 鍵相同', function() {
        //TX-SRC-TAIFEX-1、TX-SRC-TAIFEX-3
        assert.deepStrictEqual(parseFutures(toBig5(`${HEAD_FUT}\n`), PF), { ok: true, why: '', n: 0, keys: [], rows: [] })
        assert.deepStrictEqual(parseFutures(toBig5(`${HEAD_FUT}\r\n\r\n`, 'lf'), PF).n, 0)
        assert.strictEqual(parseFutures(toBig5(`${HEAD_FUT}\n${OKF}\n\n${OKF.replace('202607  ', '202608  ')}\n`, 'lf'), PF).n, 2)
        let full = parseFutures(fx('taifex-fut-TX-20260701-0703.csv'), PF)
        let only = parseFutures(fx('taifex-fut-TX-20260701-0703.csv'), { ...PF, convert: false })
        assert.deepStrictEqual([only.ok, only.n, only.rows, only.keys], [true, 67, null, full.keys])
    })

    it('T4 表頭須恰為已知之19欄(G10): 逐欄各缺一次、欄序改變、多一欄、重複欄名皆為unknownField; 首欄不是交易日期(提示頁、空本體)為notCsv', function() {
        //TX-SRC-TAIFEX-2
        let cols = HEAD_FUT.split(',')
        assert.deepStrictEqual(cols, FUTURES_NAMES)
        for (let i = 1; i < cols.length; i++) {
            let h = cols.filter((c, j) => j !== i).join(',')
            assert.strictEqual(parseFutures(toBig5(`${h}\n`), PF).why, 'unknownField', `缺${cols[i]}`)
        }
        let swap = [...cols]
        swap[3] = cols[4]
        swap[4] = cols[3]
        let heads = [swap.join(','), `${HEAD_FUT},新欄`, `${HEAD_FUT},開盤價`]
        assert.deepStrictEqual(heads.map((h) => parseFutures(toBig5(`${h}\n`), PF).why), ['unknownField', 'unknownField', 'unknownField'])
        assert.deepStrictEqual([Buffer.alloc(0), alertPage('查無資料'), Buffer.from('<html></html>')].map((b) => parseFutures(b, PF).why), ['notCsv', 'notCsv', 'notCsv'])
    })

    it('T5 列之欄數(G10): 少於應有為truncated(重試), 多於應有或尾端之欄非空為rowShape; 逐列嚴格檢核: 日期、範圍、契約、月份、時段、成交量(非負之安全整數)、數值欄(含超出安全整數)、百分比', function() {
        //TX-SRC-TAIFEX-2
        let why = (line) => parseFutures(respF(line), PF).why
        assert.strictEqual(why(OKF.split(',').slice(0, 12).join(',')), 'truncated')
        assert.strictEqual(why(OKF.slice(0, -1)), 'truncated', '少了尾端之逗號')
        assert.strictEqual(why(`${OKF},`), 'rowShape')
        assert.strictEqual(why(`${OKF}x`), 'rowShape', '尾端之欄非空')
        let bad = [
            [subF(0, '2026/02/30'), 'date'], [subF(0, '2026-07-01'), 'date'], [subF(0, '2026/06/30'), 'date'], [subF(0, '2026/07/04'), 'date'],
            [subF(1, 'MTX'), 'code'], [subF(2, '2026'), 'month'], [subF(2, '202607X'), 'month'], [subF(17, '夜盤'), 'session'],
            [subF(9, '-'), 'volume'], [subF(9, '-1'), 'volume'], [subF(9, '1.5'), 'volume'], [subF(9, '9007199254740993'), 'volume'],
            [subF(3, 'abc'), 'number'], [subF(3, '1e3'), 'number'], [subF(3, '9007199254740993'), 'number'], [subF(11, '1.5'), 'number'], [subF(8, '0.97'), 'number'],
        ]
        assert.deepStrictEqual(bad.map(([l]) => why(l)), bad.map(([, w]) => w))
        assert.strictEqual(why(subF(2, '202607W1  ')), '', '週別')
        assert.strictEqual(why(subF(2, '202607W1/202607W2')), '', '週別之價差')
    })

    it('T6 身分鍵: 日期|月份|時段; 來源之身分相同而內容不同之列(實有: MTX 2013-12-25之價差兩列)兩列皆保留, 第二列之鍵加#2', function() {
        //TX-SRC-TAIFEX-1(依鍵提交之鍵須不重複)
        let a = '2013/12/25,MTX,201312W4/201401,1,1,1,1,-,-,2,-,-,1,2,10,-9,,一般,3,'
        let b = '2013/12/25,MTX,201312W4/201401,1,2,1,2,-,-,4,-,-,1,2,10,1,,一般,5,'
        let p = parseFutures(respF(a, b), { code: 'MTX', from: '2013-12-01', to: '2013-12-31', convert: true })
        assert.deepStrictEqual([p.ok, p.keys], [true, ['2013-12-25|201312W4/201401|regular', '2013-12-25|201312W4/201401|regular#2']])
        assert.deepStrictEqual(p.rows.map((r) => r.historyLow), [-9, 1])
    })

    it('T7 實查之三大法人: TXF 9列(3日 x 3身份別; 淨額可為負)、MXF 3列; 口數之淨額為多減空, 金額之淨額差±2(來源各自四捨五入, 不強制)', function() {
        //TX-SRC-TAIFEX-1
        let p = parseInstitutional(fx('taifex-inst-TXF-20260701-0703.csv'), PI)
        assert.deepStrictEqual([p.ok, p.n], [true, 9])
        assert.deepStrictEqual(Object.keys(p.rows[0]), INSTITUTIONAL_FIELDS)
        assert.deepStrictEqual(p.rows[0], { time: '2026-07-01T00:00:00', product: '臺股期貨', investor: '自營商', tradeLong: 6418, tradeLongAmount: 60587881, tradeShort: 6351, tradeShortAmount: 59934030, tradeNet: 67, tradeNetAmount: 653852, oiLong: 6129, oiLongAmount: 58029771, oiShort: 4537, oiShortAmount: 42959343, oiNet: 1592, oiNetAmount: 15070428 })
        assert.deepStrictEqual(p.rows[2].tradeNet, -1088)
        let m = parseInstitutional(fx('taifex-inst-MXF-20260701.csv'), { code: 'MXF', from: '2026-07-01', to: '2026-07-01', convert: true })
        assert.deepStrictEqual([m.n, m.rows[0].product, m.rows[0].oiNet], [3, '小型臺指期貨', -6678])
        for (let r of [...p.rows, ...m.rows]) {
            assert.strictEqual(r.tradeNet, r.tradeLong - r.tradeShort)
            assert.strictEqual(r.oiNet, r.oiLong - r.oiShort)
            assert.ok(Math.abs(r.tradeNetAmount - (r.tradeLongAmount - r.tradeShortAmount)) <= 2)
        }
        assert.deepStrictEqual(p.keys.slice(0, 3), ['2026-07-01|臺股期貨|自營商', '2026-07-01|臺股期貨|投信', '2026-07-01|臺股期貨|外資及陸資'])
    })

    it('T8 三大法人之商品之核對(G8): 已實測之代號須恰為其商品名稱; 他代號之回應只能有一種商品; ALL可多種; 身份別須為三者之一; 表頭須恰為15欄、列亦15欄', function() {
        //TX-SRC-TAIFEX-2
        let mxf = OKI.replace('臺股期貨', '小型臺指期貨')
        let why = (code, ...lines) => parseInstitutional(respI(...lines), { ...PI, code }).why
        assert.strictEqual(why('TXF', mxf), 'product', '要TXF而回小型臺指期貨')
        assert.strictEqual(why('TXF', OKI, mxf), 'product', '要TXF而回全部商品')
        assert.strictEqual(why('MXF', mxf), '')
        assert.strictEqual(why('TEF', OKI.replace('臺股期貨', '電子期貨')), '', '未實測之代號: 單一商品可')
        assert.strictEqual(why('TEF', OKI.replace('臺股期貨', '電子期貨'), mxf), 'product')
        assert.strictEqual(why('ALL', OKI, mxf), '')
        assert.strictEqual(why('TXF', subI(2, '外資')), 'text')
        assert.strictEqual(why('TXF', subI(1, '')), 'text')
        assert.deepStrictEqual([subI(0, '2026/07/04'), subI(3, '1.5'), subI(3, '-'), subI(14, '9007199254740993')].map((l) => why('TXF', l)), ['date', 'number', 'number', 'number'])
        assert.deepStrictEqual([why('TXF', `${OKI},1`), why('TXF', OKI.split(',').slice(0, 10).join(','))], ['rowShape', 'truncated'])
        assert.deepStrictEqual(HEAD_INST.split(','), INSTITUTIONAL_NAMES)
        assert.strictEqual(parseInstitutional(toBig5(`${HEAD_INST},x\n`), PI).why, 'unknownField')
    })

    it('T9 回應之分類(classifyBody, 交底層之env.fetch): ok、僅表頭與查無資料為empty、日期時間錯誤依資料集為empty或badRequest、他種提示頁為badRequest、非CSV為invalidResponse(重試; 用盡停抓)、截斷為unknownFormat而重試(用盡不停抓)、表頭不明或列不合格為unknownFormat(不重試); HTTP 520不重試', function() {
        //TX-SRC-TAIFEX-3
        let parse = (b) => parseFutures(b, { ...PF, convert: false })
        let k = (b, de) => {
            let c = classifyBody(b, parse, de)
            return [c.kind, c.retry, c.result && c.result.empty ? c.result.empty : c.code]
        }
        assert.deepStrictEqual(k(respF(OKF), false).slice(0, 2), ['ok', false])
        assert.deepStrictEqual(k(toBig5(`${HEAD_FUT}\n`), false), ['empty', false, 'noData'])
        assert.deepStrictEqual(k(alertPage('查無資料'), false), ['empty', false, 'noData'])
        assert.deepStrictEqual(k(alertPage('日期時間錯誤'), false), ['badRequest', false, 'dateError'])
        assert.deepStrictEqual(k(alertPage('日期時間錯誤 DateTime error'), true), ['empty', false, 'dateError'])
        assert.deepStrictEqual(k(alertPage('系統維護中'), false), ['badRequest', false, 'alert'])
        assert.deepStrictEqual(k(Buffer.from('<html>busy</html>'), false), ['invalidResponse', true, 'notCsv'])
        assert.deepStrictEqual(k(Buffer.alloc(0), false), ['invalidResponse', true, 'notCsv'])
        assert.deepStrictEqual(k(respF(OKF.split(',').slice(0, 9).join(',')), false), ['unknownFormat', true, 'truncated'])
        assert.deepStrictEqual(k(toBig5(`${HEAD_FUT},x\n`), false), ['unknownFormat', false, 'unknownField'])
        assert.deepStrictEqual(k(respF(subF(1, 'MTX')), false), ['unknownFormat', false, 'code'])
        assert.deepStrictEqual(classifyStatus(520), { kind: 'badRequest', retry: false, code: 'HTTP520' })
        assert.deepStrictEqual([classifyStatus(200), classifyStatus(500), classifyStatus(429)], [null, null, null])
        assert.deepStrictEqual([readAlert(alertPage('查無資料')), readAlert(respF(OKF))], ['查無資料', null])
    })

    it('T10 曆日之輔助(src/days.mjs, 各來源共用): 跨月與跨年之月份序列、閏年之月末、加減日與月與年(2月29日)、較晚與較早', function() {
        //TX-SRC-TAIFEX-4(單位為月)
        assert.deepStrictEqual(monthsOf('2025-11-15', '2026-02'), ['2025-11', '2025-12', '2026-01', '2026-02'])
        assert.deepStrictEqual([lastDayOf('2024-02'), lastDayOf('2026-02-10'), lastDayOf('2026-12')], ['2024-02-29', '2026-02-28', '2026-12-31'])
        assert.deepStrictEqual([addDays('2026-12-31', 1), addDays('2024-03-01', -1), addDays('1998-07-21', 0)], ['2027-01-01', '2024-02-29', '1998-07-21'])
        assert.deepStrictEqual([addMonths('2026-01', -1), addMonths('2026-12', 1), addMonths('2026-05', -17)], ['2025-12', '2027-01', '2024-12'])
        assert.deepStrictEqual([addYears('2026-12-02', -3), addYears('2024-02-29', -3), addYears('2027-02-28', -3)], ['2023-12-02', '2021-02-28', '2024-02-28'])
        assert.deepStrictEqual([maxDay('2026-01-02', '2026-01-10'), minDay('2026-01-02', '2026-01-10'), monthOf('2026-07-03')], ['2026-01-10', '2026-01-02', '2026-07'])
    })

})
