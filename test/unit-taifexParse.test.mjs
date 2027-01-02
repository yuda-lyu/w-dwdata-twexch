import assert from 'assert'
import fs from 'fs'
import { parseFutures, FUTURES_FIELDS, FUTURES_NAMES } from '../src/sources/taifex/futures.mjs'
import { parseInstitutional, INSTITUTIONAL_FIELDS, INSTITUTIONAL_NAMES } from '../src/sources/taifex/institutional.mjs'
import { classifyBody, classifyStatus } from '../src/sources/taifex/adapters.mjs'
import { readAlert, readTable, dayOfSlash, numOrNull, intOrNull, intOnly, pctOrNull } from '../src/sources/taifex/csv.mjs'
import { monthOf, maxDay, minDay } from '../src/days.mjs'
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

//full3, 一列三大法人之資料補為同日同商品之三種身份別(來源每日每商品恆為3列)
let full3 = (line) => ['自營商', '投信', '外資及陸資'].map((v) => line.replace('自營商', v))

//cut, 本體自尾端少n個位元組; dropLast, 少最後一整列(斷點恰在前一列之換行之後)
let cut = (b, n) => b.subarray(0, b.length - n)
let dropLast = (b) => b.subarray(0, b.lastIndexOf(10, b.length - 2) + 1)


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
        assert.strictEqual(why('MXF', ...full3(mxf)), '')
        assert.strictEqual(why('TEF', ...full3(OKI.replace('臺股期貨', '電子期貨'))), '', '未實測之代號: 單一商品可')
        assert.strictEqual(why('TEF', OKI.replace('臺股期貨', '電子期貨'), mxf), 'product')
        assert.strictEqual(why('ALL', ...full3(OKI), ...full3(mxf)), '')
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

    it('T10 日期字串之輔助(src/days.mjs, 各來源共用): 較晚與較早(相同者亦可)、日期所屬之月', function() {
        //TX-SRC-TAIFEX-4(單位為月; 曆法運算用wsemi, 其呼叫點之案見unit-taifexAdapters之K7~K9、unit-twseAdapters之H5、H7)
        assert.deepStrictEqual([maxDay('2026-01-02', '2026-01-10'), minDay('2026-01-02', '2026-01-10'), maxDay('2026-02', '2026-02'), monthOf('2026-07-03')], ['2026-01-10', '2026-01-02', '2026-02', '2026-07'])
    })

    it('T11 回應之日期(dayOfSlash): 須為存在之曆日(閏年與世紀年、月與日之界外), 非斜線寫法為null; 前後空白去除', function() {
        //TX-SRC-TAIFEX-2(日期為存在之曆日)
        assert.deepStrictEqual(['2024/02/29', '2000/02/29', '2026/12/31', ' 2026/07/01 ', '0000/02/29'].map(dayOfSlash), ['2024-02-29', '2000-02-29', '2026-12-31', '2026-07-01', '0000-02-29'])
        let bad = ['2026/02/29', '1900/02/29', '2026/04/31', '2026/13/01', '2026/00/10', '2026/07/00', '2026-07-01', '2026/7/1', '20260701', '', '2026/07/01x', '2026-07/01']
        assert.deepStrictEqual(bad.map(dayOfSlash), bad.map(() => null))
    })

    it('T12 本體未收完(不以換行結尾)為truncated而重試: 期貨行情與三大法人之本體少1~5位元組(含斷在末欄之數字中間者, 欄數仍足而值已錯); 完整之本體與只有表頭者(空月)照收', function() {
        //TX-SRC-TAIFEX-2、TX-SRC-TAIFEX-3: 來源之每列皆以換行結尾, 沒有者即未收完, 整份不合格
        let f = fx('taifex-fut-TX-20260701-0703.csv')
        let i = fx('taifex-inst-TXF-20260701-0703.csv')
        let whyF = (b) => parseFutures(b, PF).why
        let whyI = (b) => parseInstitutional(b, PI).why
        assert.deepStrictEqual([0, 1, 2, 3, 4, 5].map((n) => whyF(cut(f, n))), ['', ...Array(5).fill('truncated')])
        assert.deepStrictEqual([0, 1, 2, 3, 4, 5].map((n) => whyI(cut(i, n))), ['', ...Array(5).fill('truncated')])
        for (let n of [1, 3, 5]) {
            let c = classifyBody(cut(i, n), (b) => parseInstitutional(b, { ...PI, convert: false }), true)
            assert.deepStrictEqual([c.kind, c.retry, c.code], ['unknownFormat', true, 'truncated'], '重試; 用盡只該月失敗')
        }
        //結尾為LF之本體同此判定
        let lf = toBig5(`${HEAD_FUT}\n${OKF}\n`, 'lf')
        assert.deepStrictEqual([whyF(lf), whyF(cut(lf, 1))], ['', 'truncated'])
        //只有表頭: 有換行(來源之空月)、無換行、換行只收到CR者皆為0列
        for (let [head, parse, p] of [[HEAD_FUT, parseFutures, PF], [HEAD_INST, parseInstitutional, PI]]) {
            let h = toBig5(`${head}\n`)
            assert.deepStrictEqual([h, cut(h, 1), cut(h, 2)].map((b) => [parse(b, p).ok, parse(b, p).n]), [[true, 0], [true, 0], [true, 0]])
        }
        //兩資料集共用之readTable
        let t = (s) => readTable(toBig5(s, 'lf'), ['a', 'b'], false)
        assert.deepStrictEqual([t('a,b\n1,2\n'), t('a,b\n1,2')], [{ ok: true, why: '', rows: [['1', '2']] }, { ok: false, why: 'truncated', rows: null }])
    })

    it('T13 三大法人每日每商品須有三種身份別: 少一列(斷點恰在換行之後者, 換行之判定看不出)、整日只有一種、同一身份別重複而少另一種、ALL之其中一種商品不全者皆為truncated; 商品不符者仍為product(不重試)', function() {
        //TX-SRC-TAIFEX-2: 來源每日每商品恆為3列(實查), 缺列即未收完
        let i = fx('taifex-inst-TXF-20260701-0703.csv')
        let why = (code, ...lines) => parseInstitutional(respI(...lines), { ...PI, code }).why
        let one = dropLast(i)
        assert.deepStrictEqual([one[one.length - 1], parseInstitutional(one, PI).why, parseInstitutional(dropLast(one), PI).why], [10, 'truncated', 'truncated'])
        let [a, b, c] = full3(OKI)
        assert.deepStrictEqual([why('TXF', a, b, c), why('TXF', c, a, b)], ['', ''], '齊全者照收, 與列序無關')
        assert.deepStrictEqual([why('TXF', b, c), why('TXF', a, c), why('TXF', a, b), why('TXF', a), why('TXF', a, a, b)], Array(5).fill('truncated'))
        let day2 = full3(OKI.replace('2026/07/01', '2026/07/02'))
        assert.deepStrictEqual([why('TXF', a, b, c, ...day2), why('TXF', a, b, ...day2), why('TXF', a, b, c, day2[0], day2[2])], ['', 'truncated', 'truncated'], '逐日各自判定')
        let mxf = full3(OKI.replace('臺股期貨', '小型臺指期貨'))
        assert.deepStrictEqual([why('ALL', a, b, c, ...mxf), why('ALL', a, b, c, mxf[0], mxf[1]), why('ALL', a, b, mxf[2])], ['', 'truncated', 'truncated'], '逐商品各自判定')
        assert.strictEqual(why('TXF', mxf[0]), 'product')
        let only = parseInstitutional(one, { ...PI, convert: false })
        assert.deepStrictEqual(only, { ok: false, why: 'truncated', n: 0, keys: null, rows: null }, '整份不合格, 不回傳部分; 只驗(convert為false)亦同')
    })

    it('T14 交易時段只認「一般」與「盤後」: 值為物件原型上之屬性名者亦為不合格(session), 不得查到函數或物件', function() {
        //TX-SRC-TAIFEX-2
        let why = (v) => parseFutures(respF(subF(17, v)), PF).why
        let keys = Object.getOwnPropertyNames(Object.prototype)
        assert.ok(keys.includes('constructor') && keys.includes('toString') && keys.includes('__proto__'))
        assert.deepStrictEqual(keys.map(why), keys.map(() => 'session'))
        assert.deepStrictEqual([why('一般'), why('盤後')], ['', ''])
    })

    it('T15 負零為0: 各數值欄之轉換(小數、整數、百分比)與兩資料集之列皆不回傳-0; 其他負數不變', function() {
        //TX-SRC-TAIFEX-1(回傳之值為數值; strictEqual視0與-0為不同)
        assert.deepStrictEqual([numOrNull('-0'), numOrNull('-0.00'), intOrNull('-0'), intOnly('-0'), pctOrNull('-0.00%')], [0, 0, 0, 0, 0])
        assert.deepStrictEqual([numOrNull('-0.5'), intOrNull('-88'), intOnly('-1088'), pctOrNull('-1.62%')], [-0.5, -88, -1088, -1.62])
        let r = parseFutures(respF(subF(7, '-0').replace('0.97%', '-0.00%')), PF).rows[0]
        assert.deepStrictEqual([r.change, r.changePct], [0, 0])
        assert.strictEqual(parseInstitutional(respI(...full3(subI(7, '-0'))), PI).rows[0].tradeNet, 0)
    })

    it('T16 數值欄之範圍: 安全整數之上下限(正負9007199254740991)照收原值, 超出一者整份不合格(number)', function() {
        //TX-SRC-TAIFEX-2
        let m = '9007199254740991'
        assert.deepStrictEqual([numOrNull, intOrNull, intOnly].map((f) => [f(m), f(`-${m}`)]), Array(3).fill([Number(m), -Number(m)]))
        let run = (v) => parseInstitutional(respI(...full3(subI(7, v))), PI)
        assert.deepStrictEqual([run(m).rows[0].tradeNet, run(`-${m}`).rows[0].tradeNet], [Number(m), -Number(m)])
        assert.deepStrictEqual(['9007199254740992', '-9007199254740992'].map((v) => run(v).why), ['number', 'number'])
    })

})
