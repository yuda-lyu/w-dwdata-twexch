import assert from 'assert'
import fs from 'fs'
import {
    toNum, UNSAFE, parseT86, parseBFI82U, parseMI_MARGN, parseFMTQIK, classifyStat, parseResponse, classifyTwseBody, urlOf
} from '../src/sources/twse/reports.mjs'
import {
    T86_ERA1, T86_ERA2, T86_ERA3, CODES, STAT_NODATA, STAT_NODATA2, STAT_BEFORE, STAT_AFTER,
    t86Body, t86Expect, bfiBody, bfiExpect, margnBody, margnStockExpect, margnMarketExpect, fmtqikBody
} from './tools/fixtureTwse.mjs'


//規格: sgud/rule/rulebook.md 之 TX-SRC-TWSE-1(欄名與列名依名稱對應; 定義不同者分鍵)、TX-SRC-TWSE-2(欄名須恰為已知各期之完整欄組、date須存在且相符、超出安全整數判格式未知、表須為一般物件)、TX-SRC-TWSE-3(MI_MARGN依資料集判斷有無資料)
//三期之代表日: 2013-06-03(第1期)、2016-06-01(第2期)、2026-11-27(第3期)
let DAYS = ['2013-06-03', '2016-06-01', '2026-11-27']


let buf = (o) => Buffer.from(JSON.stringify(o), 'utf8')


describe('unit-twseReports', function() {

    it('U1 toNum: 千分位或不帶逗號之整數(可帶負號, 去首尾空白)轉為數值; 空白、--、逗號位置不對、小數、非字串為null; 超出安全整數為UNSAFE', function() {
        //TX-SRC-TWSE-2: 數值只收整數與千分位; 超出安全整數判格式未知(F11)
        assert.strictEqual(toNum('1,234,567'), 1234567)
        assert.strictEqual(toNum(' -7,206,085 '), -7206085)
        assert.strictEqual(toNum('912051'), 912051)
        assert.strictEqual(toNum('-0'), 0)
        for (let v of ['', ' ', '--', '1,23', '12,3456', '1.5', '1e3', 'abc', null, 12, undefined]) {
            assert.strictEqual(toNum(v), null, '非整數格式為null')
        }
        assert.strictEqual(toNum('9,007,199,254,740,991'), 9007199254740991, '安全整數之上限可收')
        assert.strictEqual(toNum('9,007,199,254,740,992'), UNSAFE, '超出安全整數為UNSAFE')
        assert.strictEqual(toNum('-9007199254740993'), UNSAFE)
    })

    it('U2 parseT86: 三期之欄名皆依名稱對應; 外資、外陸資(不含外資自營商)、外資自營商分鍵(F3); 名稱去首尾空白; codes只轉換指定之代號, counts為全部列數', function() {
        //TX-SRC-TWSE-1: 依欄名對應, 定義不同之欄分鍵(不把2017-12-15前之「外資」與其後之「外陸資(不含外資自營商)」併為同一鍵)
        for (let day of DAYS) {
            let p = parseT86(t86Body(day, 4), day)
            assert.strictEqual(p.ok, true)
            assert.deepStrictEqual(p.sets.instStock, [0, 1, 2, 3].map((r) => t86Expect(day, r)))
            assert.deepStrictEqual(p.counts, { instStock: 4 })
            assert.deepStrictEqual([p.why, p.nInvalid, p.nCell], ['', 0, 4 * (t86Body(day, 1).fields.length - 2)])
        }
        let p3 = parseT86(t86Body('2026-11-27', 2), '2026-11-27')
        assert.strictEqual(p3.sets.instStock[0].foreignBuy, null, '第3期無「外資」之鍵')
        assert.notStrictEqual(p3.sets.instStock[0].foreignMainlandExDealerBuy, null, '第3期之外陸資(不含外資自營商)為獨立之鍵')
        let p1 = parseT86(t86Body('2013-06-03', 2), '2013-06-03')
        assert.strictEqual(p1.sets.instStock[0].foreignMainlandExDealerBuy, null, '第1期無外陸資之鍵')
        assert.notStrictEqual(p1.sets.instStock[0].foreignBuy, null)
        let pc = parseT86(t86Body('2026-11-27', 4), '2026-11-27', new Set(['2317', '00878']))
        assert.deepStrictEqual(pc.sets.instStock.map((r) => r.code), ['2317', '00878'])
        assert.deepStrictEqual(pc.counts, { instStock: 4 }, 'counts不受codes影響')
        let pe = parseT86(t86Body('2026-11-27', 4), '2026-11-27', new Set())
        assert.deepStrictEqual(pe.sets.instStock, [], '空Set只驗不轉換')
    })

    it('U3 parseT86: 部分儲存格不合數值格式者該格為null而整日照收, 無法辨認者計入nInvalid(空白、只含減號與JSON之null為無資料, 不計), nCell為有內容之格數; 合於格式而超出安全整數者整日為unsafeInt', function() {
        //TX-SRC-TWSE-2
        let b = t86Body('2026-11-27', 3)
        b.data[1][4] = '--'
        b.data[2][6] = ''
        b.data[0][7] = null
        b.data[1][8] = ' - '
        let p0 = parseT86(b, '2026-11-27')
        assert.deepStrictEqual([p0.ok, p0.nInvalid, p0.nCell], [true, 0, 3 * 17 - 4], '無資料之格不是無法辨認')
        assert.strictEqual(p0.sets.instStock[1].foreignMainlandExDealerNet, null)
        b.data[0][4] = '1.5'
        b.data[2][5] = 12
        let p = parseT86(b, '2026-11-27')
        assert.deepStrictEqual([p.ok, p.nInvalid, p.nCell], [true, 2, 3 * 17 - 4])
        assert.deepStrictEqual([p.sets.instStock[0].foreignMainlandExDealerNet, p.sets.instStock[2].foreignDealerBuy, p.sets.instStock[2].foreignDealerSell], [null, null, null])
        let pc = parseT86(b, '2026-11-27', new Set(['2317']))
        assert.deepStrictEqual([pc.nInvalid, pc.nCell], [2, 3 * 17 - 4], '計數不受codes影響')
        let b2 = t86Body('2026-11-27', 3)
        b2.data[2][5] = '9,007,199,254,740,993'
        assert.deepStrictEqual([parseT86(b2, '2026-11-27').ok, parseT86(b2, '2026-11-27').why], [false, 'unsafeInt'])
        let b3 = t86Body('2026-11-27', 3)
        b3.data[2][5] = '9,007,199,254,740,993'
        assert.strictEqual(parseT86(b3, '2026-11-27', new Set(['2330'])).why, 'unsafeInt', '未轉換之列亦驗安全整數')
    })

    it('U14 數值欄於該日有內容之格全部無法辨認者為格式未知(number): 三報表(MI_MARGN之兩表)整表改寫法(帶小數、JSON數值、全形逗號、帶單位)皆失敗, 只有一欄改寫法者亦失敗; 全為無資料(空白、減號、null)者照收; 欄內尚有一格可辨認者照收', function() {
        //TX-SRC-TWSE-2: 值全為null而照存為靜默缺漏, 以格式未知處置(classifyTwseBody不重試; 該日失敗)
        let day = '2026-11-27'
        //各報表之數值格: [名稱, 產生本體, 取該表之各列, 首個與末個數值欄, 解析]
        let tables = [
            ['T86', () => t86Body(day, 3), (b) => b.data, 2, 18, (b, c) => parseT86(b, day, c)],
            ['BFI82U', () => bfiBody(day), (b) => b.data, 1, 3, (b) => parseBFI82U(b, day)],
            ['MI_MARGN', () => margnBody(day, 3), (b) => b.tables[0].data, 1, 5, (b, c) => parseMI_MARGN(b, day, c)],
            ['MI_MARGN', () => margnBody(day, 3), (b) => b.tables[1].data, 2, 14, (b, c) => parseMI_MARGN(b, day, c)],
        ]
        let bad = [(s) => `${s}.00`, (s) => Number(s.replace(/,/g, '')), (s) => s.replace(/^/, '約'), (s) => `${s}張`]
        let none = [() => '', () => ' ', () => '-', () => '--', () => null]
        for (let [report, body, rowsOf, c0, c1, parse] of tables) {
            //made, 將各列之第i欄(from~to)以f改寫; rowMax為只改前幾列
            let made = (f, from, to, rowMax = Infinity) => {
                let b = body()
                for (let r of rowsOf(b).slice(0, rowMax)) {
                    for (let i = from; i <= to; i++) {
                        r[i] = f(r[i])
                    }
                }
                return b
            }
            for (let f of bad) {
                assert.deepStrictEqual([parse(made(f, c0, c1)).ok, parse(made(f, c0, c1)).why], [false, 'number'], `${report}整表`)
                for (let i = c0; i <= c1; i++) {
                    assert.strictEqual(parse(made(f, i, i)).why, 'number', `${report}只有第${i}欄`)
                }
                let n = rowsOf(body()).length
                let part = parse(made(f, c0, c0, n - 1))
                assert.deepStrictEqual([part.ok, part.nInvalid], [true, n - 1], `${report}該欄尚有一格可辨認`)
            }
            for (let f of none) {
                let p = parse(made(f, c0, c1))
                assert.deepStrictEqual([p.ok, p.nInvalid], [true, 0], `${report}全為無資料`)
            }
            assert.deepStrictEqual(classifyTwseBody(report, buf(made(bad[0], c0, c1)), day), { kind: 'unknownFormat', code: 'number', retry: false, result: null })
        }
        //欄內其餘為無資料而有內容者皆無法辨認: 沒有可辨認之格, 同為失敗; 只轉換部分代號者判定相同; 沒有列者照收
        let mix = t86Body(day, 3)
        mix.data.forEach((r, k) => {
            r[2] = k === 0 ? '1.5' : '--'
        })
        assert.deepStrictEqual([parseT86(mix, day).why, parseT86(mix, day, new Set(['2317'])).why, parseT86(mix, day, new Set()).why], ['number', 'number', 'number'])
        let empty = t86Body(day, 0)
        assert.deepStrictEqual([parseT86(empty, day).ok, parseT86(empty, day).nCell], [true, 0])
    })

    it('U4 parseT86: 欄名須恰為已知三期之完整欄組之一(F11); 缺一欄、多一未知欄、重複欄、列長不符、代號空白或重複即失敗', function() {
        //TX-SRC-TWSE-2: 格式未知即失敗(原則3), 不只要求代號、名稱、合計三欄
        let day = '2026-11-27'
        let drop = t86Body(day, 2)
        let i = drop.fields.indexOf('投信買進股數')
        drop.fields.splice(i, 1)
        drop.data.forEach((r) => r.splice(i, 1))
        assert.deepStrictEqual(parseT86(drop, day), { ok: false, why: 'unknownField', sets: null, counts: null, keys: null }, '刪去投信一欄即失敗(草案為成功並填null)')
        let extra = t86Body(day, 2)
        extra.fields.push('未知欄')
        extra.data.forEach((r) => r.push('1'))
        assert.strictEqual(parseT86(extra, day).why, 'unknownField')
        let dup = t86Body(day, 2)
        dup.fields[3] = dup.fields[2]
        assert.strictEqual(parseT86(dup, day).why, 'unknownField')
        let mix = t86Body(day, 2)
        mix.fields[2] = T86_ERA1[2] //第3期之欄組混入第1期之外資欄
        assert.strictEqual(parseT86(mix, day).why, 'unknownField')
        let shape = t86Body(day, 2)
        shape.data[1].pop()
        assert.strictEqual(parseT86(shape, day).why, 'rowShape')
        let blank = t86Body(day, 2)
        blank.data[1][0] = '  '
        assert.strictEqual(parseT86(blank, day).why, 'code')
        let dc = t86Body(day, 2)
        dc.data[1][0] = dc.data[0][0]
        assert.strictEqual(parseT86(dc, day).why, 'duplicateCode')
        for (let set of [T86_ERA1, T86_ERA2, T86_ERA3]) {
            let reordered = t86Body(day, 1)
            reordered.fields = [...set].reverse()
            reordered.data = [[...set].reverse().map((f) => (f === '證券代號' ? '2330' : f === '證券名稱' ? 'x' : '1'))]
            assert.strictEqual(parseT86(reordered, day).ok, true, '欄之次序不同而欄組相同者可(依名稱對應)')
        }
    })

    it('U5 parseBFI82U: 三期之列名依名稱對應; 外資、外資及陸資、外資及陸資(不含外資自營商)、外資自營商分鍵(F3); 欄不同、列組非已知三期之一即失敗', function() {
        //TX-SRC-TWSE-1、TX-SRC-TWSE-2
        for (let day of DAYS) {
            let p = parseBFI82U(bfiBody(day), day)
            assert.strictEqual(p.ok, true)
            assert.deepStrictEqual(p.sets.instMarket, [bfiExpect(day)])
            assert.deepStrictEqual([p.why, p.counts, p.nInvalid, p.nCell], ['', { instMarket: 1 }, 0, 3 * bfiBody(day).data.length])
        }
        let p2 = parseBFI82U(bfiBody('2016-06-01'), '2016-06-01')
        assert.strictEqual(p2.sets.instMarket[0].foreignBuy, null, '第2期之外資及陸資不併入foreign')
        assert.notStrictEqual(p2.sets.instMarket[0].foreignMainlandBuy, null)
        let day = '2026-11-27'
        let f = bfiBody(day)
        f.fields[1] = '買進'
        assert.strictEqual(parseBFI82U(f, day).why, 'unknownField')
        let unk = bfiBody(day)
        unk.data[0][0] = '未知'
        assert.strictEqual(parseBFI82U(unk, day).why, 'unknownRow')
        let dup = bfiBody(day)
        dup.data[1][0] = dup.data[0][0]
        assert.strictEqual(parseBFI82U(dup, day).why, 'unknownRow')
        let miss = bfiBody(day)
        miss.data.splice(1, 1)
        assert.strictEqual(parseBFI82U(miss, day).why, 'unknownRow', '少一列(非完整列組)即失敗')
        let mix = bfiBody('2016-06-01')
        mix.data.push(['外資自營商', '1', '2', '3'])
        assert.strictEqual(parseBFI82U(mix, '2016-06-01').why, 'unknownRow', '混期之列組即失敗')
        let big = bfiBody(day)
        big.data[0][1] = '9,007,199,254,740,993'
        assert.strictEqual(parseBFI82U(big, day).why, 'unsafeInt')
    })

    it('U6 parseMI_MARGN: 個股表依位置對應(融資與融券同名之欄不混), 註記去空白; 信用交易統計三列各五欄; codes只轉換指定之代號', function() {
        //TX-SRC-TWSE-1
        let day = '2026-11-27'
        let p = parseMI_MARGN(margnBody(day, 4), day)
        assert.strictEqual(p.ok, true)
        assert.deepStrictEqual(p.sets.marginStock, [0, 1, 2, 3].map((r) => margnStockExpect(day, r)))
        assert.deepStrictEqual(p.sets.marginMarket, [margnMarketExpect(day)])
        assert.deepStrictEqual(p.counts, { marginStock: 4, marginMarket: 1 })
        assert.deepStrictEqual([p.why, p.nInvalid, p.nCell], ['', 0, 3 * 5 + 4 * 13])
        let pc = parseMI_MARGN(margnBody(day, 4), day, new Set(['0050']))
        assert.deepStrictEqual(pc.sets.marginStock, [margnStockExpect(day, 2)])
    })

    it('U7 parseMI_MARGN: 個股表無列而信用交易統計有列者成功(marginStock為0列、marginMarket照取; F10); tables含null或非物件即失敗(F12); 缺表、欄名或分組不符、列名未知或缺即失敗', function() {
        //TX-SRC-TWSE-3: 依資料集判斷有無資料, 不因個股表空而丟棄全市場列
        let day = '2026-11-27'
        let e = margnBody(day, 4)
        e.tables[1].data = []
        let pe = parseMI_MARGN(e, day)
        assert.strictEqual(pe.ok, true)
        assert.deepStrictEqual(pe.counts, { marginStock: 0, marginMarket: 1 })
        assert.deepStrictEqual(pe.sets.marginMarket, [margnMarketExpect(day)])
        //TX-SRC-TWSE-2: 表須為一般物件(草案拋原生TypeError)
        for (let bad of [null, 1, 'x', []]) {
            let b = margnBody(day)
            b.tables.push(bad)
            assert.strictEqual(parseMI_MARGN(b, day).why, 'tables')
        }
        let noT = margnBody(day)
        noT.tables.pop()
        assert.strictEqual(parseMI_MARGN(noT, day).why, 'missingTable')
        let f = margnBody(day)
        f.tables[1].fields[2] = '融資買進'
        assert.strictEqual(parseMI_MARGN(f, day).why, 'unknownField')
        let g = margnBody(day)
        g.tables[1].groups[1].span = 5
        assert.strictEqual(parseMI_MARGN(g, day).why, 'unknownField')
        let r = margnBody(day)
        r.tables[0].data[1][0] = '融券'
        assert.strictEqual(parseMI_MARGN(r, day).why, 'unknownRow')
        let m = margnBody(day)
        m.tables[0].data.pop()
        assert.strictEqual(parseMI_MARGN(m, day).why, 'missingRow')
        let dc = margnBody(day)
        dc.tables[1].data[1][0] = dc.tables[1].data[0][0]
        assert.strictEqual(parseMI_MARGN(dc, day).why, 'duplicateCode')
        let big = margnBody(day)
        big.tables[0].data[0][1] = '9007199254740993'
        assert.strictEqual(parseMI_MARGN(big, day).why, 'unsafeInt')
    })

    it('U8 parseFMTQIK: 民國日期轉西元(含週六交易日), 須屬於該月且嚴格遞增; 格式不合即失敗', function() {
        //TX-SRC-TWSE-4
        let p = parseFMTQIK(fmtqikBody('2013-02', ['2013-02-01', '2013-02-23', '2013-02-25']), '2013-02')
        assert.deepStrictEqual(p, { ok: true, why: '', days: ['2013-02-01', '2013-02-23', '2013-02-25'] })
        assert.strictEqual(parseFMTQIK(fmtqikBody('2013-02', ['2013-03-01']), '2013-02').ok, false, '不屬該月')
        assert.strictEqual(parseFMTQIK(fmtqikBody('2013-02', ['2013-02-05', '2013-02-04']), '2013-02').ok, false, '不遞增')
        let bad = fmtqikBody('2013-02', ['2013-02-01'])
        bad.data[0][0] = '102-02-01'
        assert.strictEqual(parseFMTQIK(bad, '2013-02').ok, false)
        let f = fmtqikBody('2013-02', ['2013-02-01'])
        f.fields[0] = '日'
        assert.strictEqual(parseFMTQIK(f, '2013-02').why, 'unknownField')
    })

    it('U9 classifyStat: OK為ok; 很抱歉(含無驚嘆號者)為noData、查詢日期小於為before、查詢日期大於為after; 其餘為badRequest', function() {
        //TX-SRC-TWSE-5: 空回應分三種, 供classifyEmpty分類
        assert.strictEqual(classifyStat('OK'), 'ok')
        assert.strictEqual(classifyStat(STAT_NODATA), 'noData')
        assert.strictEqual(classifyStat(STAT_NODATA2), 'noData')
        assert.strictEqual(classifyStat(STAT_BEFORE), 'before')
        assert.strictEqual(classifyStat(STAT_AFTER), 'after')
        assert.strictEqual(classifyStat('ok'), 'badRequest')
        assert.strictEqual(classifyStat('參數錯誤'), 'badRequest')
    })

    it('U10 parseResponse: 回應之date須存在且為所請求之日(缺date亦為dateMismatch; F11); FMTQIK為該月之首日', function() {
        //TX-SRC-TWSE-2
        let day = '2026-11-27'
        assert.strictEqual(parseResponse('T86', t86Body(day), day).ok, true)
        let noDate = t86Body(day)
        delete noDate.date
        assert.strictEqual(parseResponse('T86', noDate, day).why, 'dateMismatch', '缺date即失敗(草案為成功)')
        assert.strictEqual(parseResponse('T86', t86Body('2026-11-26'), day).why, 'dateMismatch')
        assert.strictEqual(parseResponse('MI_MARGN', margnBody('2026-11-26'), day).why, 'dateMismatch')
        assert.strictEqual(parseResponse('FMTQIK', fmtqikBody('2026-11', ['2026-11-02']), '2026-11').ok, true)
        let fq = fmtqikBody('2026-11', ['2026-11-02'])
        fq.date = '20261102'
        assert.strictEqual(parseResponse('FMTQIK', fq, '2026-11').why, 'dateMismatch')
    })

    it('U11 urlOf: 各報表之網址(T86為selectType=ALLBUT0999、MI_MARGN為ALL、BFI82U為type=day&dayDate)', function() {
        //TX-SRC-TWSE-1
        let ep = 'https://www.twse.com.tw/rwd/zh/'
        assert.strictEqual(urlOf(ep, 'T86', '20261127'), 'https://www.twse.com.tw/rwd/zh/fund/T86?date=20261127&selectType=ALLBUT0999&response=json')
        assert.strictEqual(urlOf(ep, 'BFI82U', '20261127'), 'https://www.twse.com.tw/rwd/zh/fund/BFI82U?type=day&dayDate=20261127&response=json')
        assert.strictEqual(urlOf(ep, 'MI_MARGN', '20261127'), 'https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date=20261127&selectType=ALL&response=json')
        assert.strictEqual(urlOf(ep, 'FMTQIK', '20261101'), 'https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?date=20261101&response=json')
    })

    it('U12 classifyTwseBody: 非JSON或無字串stat為invalidResponse(重試); OK解析成功為ok、失敗為unknownFormat(不重試); 無資料之stat為empty(帶類別); 其他stat為badRequest', function() {
        //TX-SRC-TWSE-5、TX-SRC-TWSE-6
        let day = '2026-11-27'
        assert.deepStrictEqual(classifyTwseBody('T86', Buffer.from('<html>blocked</html>'), day), { kind: 'invalidResponse', code: null, retry: true, result: null })
        assert.strictEqual(classifyTwseBody('T86', buf({ stat: 1 }), day).kind, 'invalidResponse')
        assert.strictEqual(classifyTwseBody('T86', buf([1]), day).kind, 'invalidResponse')
        let ok = classifyTwseBody('T86', buf(t86Body(day, 2)), day)
        assert.strictEqual(ok.kind, 'ok')
        assert.deepStrictEqual(ok.result.sets.instStock, [t86Expect(day, 0), t86Expect(day, 1)])
        let uf = t86Body(day)
        uf.fields[2] = 'x'
        assert.deepStrictEqual(classifyTwseBody('T86', buf(uf), day), { kind: 'unknownFormat', code: 'unknownField', retry: false, result: null })
        assert.deepStrictEqual(classifyTwseBody('T86', buf({ stat: STAT_NODATA }), day), { kind: 'empty', code: STAT_NODATA, retry: false, result: { empty: 'noData', code: STAT_NODATA } })
        assert.strictEqual(classifyTwseBody('T86', buf({ stat: STAT_BEFORE }), day).result.empty, 'before')
        assert.strictEqual(classifyTwseBody('T86', buf({ stat: STAT_AFTER }), day).result.empty, 'after')
        assert.deepStrictEqual(classifyTwseBody('T86', buf({ stat: '系統忙碌' }), day), { kind: 'badRequest', code: '系統忙碌', retry: false, result: null })
        assert.strictEqual(CODES.length > 4, true)
    })

    it('U13 實際回應(BFI82U 2010-06-01, 2026-12-02取得之原樣位元組): 列組為自營商、投信、外資及陸資、合計(第2組), 外資及陸資取foreignMainland*, 合計等於三者之和', function() {
        //TX-SRC-TWSE-1、TX-SRC-TWSE-2(以真實資料核對: 連網核對時此日因列組未知而失敗, 補入實測之列組後通過)
        let b = fs.readFileSync(new URL('./fixtures/twse-BFI82U-20100601.json', import.meta.url))
        let r = classifyTwseBody('BFI82U', b, '2010-06-01')
        assert.strictEqual(r.kind, 'ok')
        let o = r.result.sets.instMarket[0]
        assert.deepStrictEqual([o.foreignBuy, o.foreignMainlandExDealerBuy, o.dealerSelfBuy], [null, null, null])
        assert.strictEqual(o.foreignMainlandNet, -6010480055)
        assert.strictEqual(o.totalNet, o.dealerNet + o.trustNet + o.foreignMainlandNet)
        assert.strictEqual(o.totalBuy, o.dealerBuy + o.trustBuy + o.foreignMainlandBuy)
        assert.strictEqual(classifyTwseBody('BFI82U', b, '2010-06-02').code, 'dateMismatch')
    })

})
