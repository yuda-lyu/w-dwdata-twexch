import assert from 'assert'
import fs from 'fs'
import getMonthLastDay from 'wsemi/src/getMonthLastDay.mjs'
import { checkAdapterContract } from 'w-dwdata-source/test/tools/adapterContract.mjs'
import { adapterOf, makeAdapter, CLOCK, FUTURES_FIRST, checkFuturesCode, checkInstCode } from '../src/sources/taifex/adapters.mjs'
import toBig5 from './tools/big5.mjs'
import { HEAD_FUT, alertPage, futRows, futCsv, instRows, instCsv } from './tools/fakeTaifex.mjs'


//規格: sgud/rule/rulebook.md 之 TX-SRC-TAIFEX-4(單位為資料集 × 代號 × 月、分桶為年、開放中之單位、空回應之類別)、TX-SRC-TAIFEX-5(鉤子合於w-dwdata-source之契約: 鍵之字典序即時間序、本體可過checkStored、keysOf穩定不重複、replace)、TX-SRC-TAIFEX-2(checkStored之正文涵蓋區間)


let fx = (name) => toBig5(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
let head = (state, fetchedAt) => ({ state, fetchedAt })


describe('unit-taifexAdapters', function() {

    it('K1 鉤子之契約(w-dwdata-source之checkAdapterContract): 期貨行情與三大法人之單位鍵依時間遞增、實查與合成之本體皆過checkStored、keysOf穩定且不重複(含身分重複之列); 負對照', function() {
        //TX-SRC-TAIFEX-5
        let days = ['1998-07-21', '2001-04-09', '2013-12-25', '2025-12-31', '2026-01-02', '2026-07-01', '2026-11-27']
        let tx = adapterOf('futures', 'TX')
        let dup = toBig5([HEAD_FUT, '2013/12/25,TX,201312W4/201401,1,1,1,1,-,-,2,-,-,1,2,10,-9,,一般,3,', '2013/12/25,TX,201312W4/201401,1,2,1,2,-,-,4,-,-,1,2,10,1,,一般,5,'].join('\n') + '\n')
        let bodies = [{ key: '2026-07', body: fx('taifex-fut-TX-20260701-0703.csv') }, { key: '2026-11', body: futCsv(futRows('TX', '2026-11-27')) }, { key: '2013-12', body: dup }]
        assert.deepStrictEqual(checkAdapterContract(tx, { days, bodies }), [])
        assert.deepStrictEqual(checkAdapterContract(adapterOf('futures', 'MTX'), { days, bodies: [{ key: '2001-04', body: fx('taifex-fut-MTX-20010409-0410.csv') }] }), [])
        let txf = adapterOf('instFutures', 'TXF')
        assert.deepStrictEqual(checkAdapterContract(txf, { days, bodies: [{ key: '2026-07', body: fx('taifex-inst-TXF-20260701-0703.csv') }, { key: '2026-11', body: instCsv(instRows('臺股期貨', '2026-11-27')) }] }), [])
        assert.deepStrictEqual(checkAdapterContract(adapterOf('instFutures', 'ALL'), { bodies: [{ key: '2026-11', body: instCsv([...instRows('臺股期貨', '2026-11-27', 0), ...instRows('小型臺指期貨', '2026-11-27', 1)]) }] }), [])
        for (let a of [tx, txf]) {
            assert.deepStrictEqual([a.source, a.commit, a.fmt, a.redirect, typeof a.classifyStatus], ['taifex', 'replace', 'raw', 'none', 'function'])
        }
        assert.deepStrictEqual([tx.report, txf.report, adapterOf('instFutures', 'ALL').report], ['futures/TX', 'instFutures/TXF', 'instFutures/ALL'])
        //負對照: 他月之回應、他代號之回應、他商品之回應不過checkStored
        assert.deepStrictEqual(checkAdapterContract(tx, { bodies: [{ key: '2026-06', body: fx('taifex-fut-TX-20260701-0703.csv') }] }), ['body of 2026-06 does not pass checkStored'])
        assert.deepStrictEqual(checkAdapterContract(adapterOf('futures', 'MTX'), { bodies: [{ key: '2026-07', body: fx('taifex-fut-TX-20260701-0703.csv') }] }), ['body of 2026-07 does not pass checkStored'])
        assert.deepStrictEqual(checkAdapterContract(adapterOf('instFutures', 'MXF'), { bodies: [{ key: '2026-07', body: fx('taifex-inst-TXF-20260701-0703.csv') }] }), ['body of 2026-07 does not pass checkStored'])
    })

    it('K2 單位鍵與分桶: 月份(YYYY-MM, 只收01~12月)、unitKeyOfDay取月、bucketOf取年; 同資料集同代號共用同一鉤子物件(同報表之資料集合為一組)', function() {
        //TX-SRC-TAIFEX-4
        let a = adapterOf('futures', 'TX')
        assert.deepStrictEqual(['2026-07', '2026-13', '2026-00', '2026-7', '2026-07-01', 'x', '2026-07\n', ' 2026-07', '２０２６-07', '-2026-07', '2026/07', ''].map((k) => a.isUnitKey(k)), [true, ...Array(11).fill(false)])
        assert.deepStrictEqual([a.unitKeyOfDay('2026-07-31'), a.bucketOf('2026-07')], ['2026-07', '2026'])
        assert.strictEqual(adapterOf('futures', 'TX'), a)
        assert.notStrictEqual(adapterOf('futures', 'MTX'), a)
        assert.notStrictEqual(makeAdapter('futures', 'TX'), a)
    })

    it('K3 開放中之單位(isOpen(unit, env, stored)): 已存本體取得於該月結束(台北)之前者開放(月中取得之月於月後重取), 月後取得者完成; 與今日無關; 取得時刻不明(未存、壞檔)者開放', function() {
        //TX-SRC-TAIFEX-4
        for (let a of [adapterOf('futures', 'TX'), adapterOf('instFutures', 'TXF')]) {
            let open = (key, fetchedAt) => a.isOpen({ key }, { today: '2030-01-01' }, { state: 'data', fetchedAt })
            //月末台北23:59:59.999(UTC 15:59:59.999)取得仍開放, 次月首日00:00(UTC 16:00)取得即完成
            assert.deepStrictEqual([open('2026-11', '2026-11-30T15:59:59.999Z'), open('2026-11', '2026-11-30T16:00:00.000Z')], [true, false])
            assert.deepStrictEqual([open('2025-12', '2025-12-31T15:59:59.999Z'), open('2025-12', '2025-12-31T16:00:00.000Z')], [true, false], '跨年之月末')
            assert.deepStrictEqual([open('2024-02', '2024-02-29T15:59:59.999Z'), open('2024-02', '2024-02-29T16:00:00.000Z')], [true, false], '閏年之月末')
            assert.deepStrictEqual([open('2025-03', '2025-03-15T02:00:00.000Z'), open('2025-03', '2025-04-01T02:00:00.000Z')], [true, false], '月中取得開放、月後取得完成(不論今日離該月多遠)')
            assert.deepStrictEqual([open('2026-07', null), open('2026-07', 'x'), a.isOpen({ key: '2026-07' }, {}, { state: 'absent', fetchedAt: null }), a.isOpen({ key: '2026-07' }, {})], [true, true, true, true], '取得時刻不明者開放')
        }
        assert.strictEqual(CLOCK.dayOf(Date.parse('2026-11-30T16:00:00Z')), '2026-12-01', '台北之日界')
    })

    it('K4 空回應之類別: transient(當月, 不寫)、outOfWindow(三大法人之窗外, 不寫)、其餘為unconfirmed(記號); 記號之本體須為僅表頭之CSV或查無資料之提示頁', function() {
        //TX-SRC-TAIFEX-4
        let a = adapterOf('futures', 'TX')
        assert.deepStrictEqual(['transient', 'window', 'noData'].map((e) => a.classifyEmpty({ key: '2026-07' }, { empty: e })), ['transient', 'outOfWindow', 'unconfirmed'])
        let u = { key: '2026-07' }
        assert.strictEqual(a.checkStored(toBig5(`${HEAD_FUT}\n`), head('unconfirmed'), u, new Set()).ok, true)
        assert.strictEqual(a.checkStored(alertPage('查無資料'), head('unconfirmed'), u, new Set()).ok, true)
        assert.strictEqual(a.checkStored(alertPage('日期時間錯誤'), head('unconfirmed'), u, new Set()).ok, false)
        assert.strictEqual(a.checkStored(fx('taifex-fut-TX-20260701-0703.csv'), head('unconfirmed'), u, new Set()).ok, false, '有資料之本體不是記號')
        assert.strictEqual(a.checkStored(toBig5(`${HEAD_FUT}\n`), head('data'), u, new Set()).ok, false, '僅表頭不是資料')
        assert.strictEqual(a.checkStored(toBig5(`${HEAD_FUT}\n`), head('notListed'), u, new Set()).ok, false, '期交所不產生notListed、closed')
        let i = adapterOf('instFutures', 'TXF')
        assert.strictEqual(i.checkStored(alertPage('查無資料'), head('unconfirmed'), u, new Set()).ok, true)
    })

    it('K5 checkStored之正文涵蓋區間(G1、G15): 各列之日期須在該月內且不晚於表頭之取得之日(台北); 代號、商品須相符; codes為Set時只驗不產生列, 為null時產生各列; 鍵與codes無關', function() {
        //TX-SRC-TAIFEX-2
        let a = adapterOf('futures', 'TX')
        let b = fx('taifex-fut-TX-20260701-0703.csv')
        let u = { key: '2026-07' }
        assert.strictEqual(a.checkStored(b, head('data', '2026-07-03T08:00:00.000Z'), u, null).ok, true)
        assert.strictEqual(a.checkStored(b, head('data', '2026-07-02T15:59:59.000Z'), u, null).ok, false, '台北07-02取得而含07-03之列')
        assert.strictEqual(a.checkStored(b, head('data', '2026-07-02T16:00:00.000Z'), u, null).ok, true, '台北07-03 00:00取得')
        assert.strictEqual(a.checkStored(b, head('data'), u, null).ok, true, '無取得時刻(如契約檢查)不限')
        let s = a.checkStored(b, head('data'), u, new Set())
        let n = a.checkStored(b, head('data'), u, null)
        assert.deepStrictEqual([s.parsed.rows, n.parsed.rows.length, a.keysOf(s.parsed)], [null, 67, a.keysOf(n.parsed)])
        assert.deepStrictEqual(a.rowsOf(n.parsed, 'futures', { from: '2026-07-02', to: '2026-07-02' }).map((r) => r.time), Array(22).fill('2026-07-02T00:00:00'))
        assert.strictEqual(a.isMissing(n.parsed), false)
    })

    it('K6 代號之檢測: 期貨行情為字母開頭之1~6位英數(轉大寫; 不收ALL); 三大法人為1~8位英數或ALL; 已實測之最早日', function() {
        //TX-SRC-TAIFEX-1
        assert.deepStrictEqual(['TX', 'mtx', 'TE', 'A1B2C3', 'ALL', '1TX', 'TOOLONG', '', 'T X', null, 5].map(checkFuturesCode), ['TX', 'MTX', 'TE', 'A1B2C3', null, null, null, null, null, null, null])
        assert.deepStrictEqual(['TXF', 'mxf', 'ALL', 'all', '12345678', '123456789', '', 'T-F', undefined].map(checkInstCode), ['TXF', 'MXF', 'ALL', 'ALL', '12345678', null, null, null, null])
        assert.deepStrictEqual(FUTURES_FIRST, { TX: '1998-07-21', MTX: '2001-04-09' })
    })

    it('K7 listUnits之月份序列: 起訖同月(含同日)只列該月、跨年依序、起晚於迄(同月內亦然)與起日在未來者不列、迄日夾至今日、起日夾至最早日; 迄月9999-12不多列', async function() {
        //TX-SRC-TAIFEX-4(單位為月; 範圍夾在最早日與台北之今日之間)
        let keys = async (a, from, to, today) => (await a.listUnits({ from, to, today })).units.map((u) => u.key)
        let tx = adapterOf('futures', 'TX')
        assert.deepStrictEqual(await keys(tx, '2026-07-01', '2026-07-31', '2026-12-03'), ['2026-07'], '起訖同月')
        assert.deepStrictEqual(await keys(tx, '2026-07-15', '2026-07-15', '2026-12-03'), ['2026-07'], '起訖同日')
        assert.deepStrictEqual(await keys(tx, '2025-11-15', '2026-02-01', '2026-12-03'), ['2025-11', '2025-12', '2026-01', '2026-02'], '跨年')
        assert.deepStrictEqual(await keys(tx, null, null, '1998-09-30'), ['1998-07', '1998-08', '1998-09'], '預設自首日之月至今日之月')
        assert.deepStrictEqual(await keys(tx, '1990-01-01', null, '1998-07-21'), ['1998-07'], '起日夾至首日; 今日即首日')
        assert.deepStrictEqual(await keys(tx, '2026-07-10', '2026-07-05', '2026-12-03'), [], '起晚於迄(同月)')
        assert.deepStrictEqual(await keys(tx, '2026-08-01', '2026-07-01', '2026-12-03'), [], '起晚於迄(跨月)')
        assert.deepStrictEqual(await keys(tx, '2027-01-01', null, '2026-12-03'), [], '起日在未來')
        assert.deepStrictEqual(await keys(tx, '2026-11-01', '2027-05-01', '2026-12-03'), ['2026-11', '2026-12'], '迄日夾至今日')
        let edge = await keys(tx, '9999-11-01', null, '9999-12-31')
        assert.deepStrictEqual([edge.length, edge.slice(0, 3)], [2, ['9999-11', '9999-12']], '迄月9999-12')
    })

    it('K8 obtain之請求範圍與三大法人之可查窗: 該月首日(或最早日、窗之起日)至月末(閏年2月29日、平年28日、12月31日)或今日之較早者; 早於最早日之月不送出; 窗之起日為今日前推3年(今日2月29日者為2月28日)', async function() {
        //TX-SRC-TAIFEX-4
        let sent = []
        let fetch = async (req) => {
            let f = new URLSearchParams(req.body)
            sent.push([f.get('queryStartDate'), f.get('queryEndDate')])
            return { kind: 'ok', body: Buffer.from('x') }
        }
        let ask = async (a, key, today) => {
            let r = await a.obtain({ key }, { today, endpoint: 'http://127.0.0.1/', fetch })
            return r.kind === 'ok' ? sent.pop() : r
        }
        let tx = adapterOf('futures', 'TX')
        assert.deepStrictEqual(await ask(tx, '2024-02', '2026-12-03'), ['2024/02/01', '2024/02/29'], '閏年之月末')
        assert.deepStrictEqual(await ask(tx, '2000-02', '2026-12-03'), ['2000/02/01', '2000/02/29'], '世紀之閏年')
        assert.deepStrictEqual(await ask(tx, '2026-02', '2026-12-03'), ['2026/02/01', '2026/02/28'], '平年之月末')
        assert.deepStrictEqual(await ask(tx, '2025-12', '2026-12-03'), ['2025/12/01', '2025/12/31'], '年末')
        assert.deepStrictEqual(await ask(tx, '2026-12', '2026-12-03'), ['2026/12/01', '2026/12/03'], '當月夾至今日')
        assert.deepStrictEqual(await ask(tx, '2026-12', '2026-12-31'), ['2026/12/01', '2026/12/31'], '今日即月末')
        assert.deepStrictEqual(await ask(tx, '1998-07', '2026-12-03'), ['1998/07/21', '1998/07/31'], '代號之首日')
        assert.deepStrictEqual(await ask(tx, '1998-06', '2026-12-03'), { kind: 'invalid' })
        assert.strictEqual(sent.length, 0, '早於首日之月未送出')
        let txf = adapterOf('instFutures', 'TXF')
        assert.deepStrictEqual(await ask(txf, '2025-02', '2028-02-29'), ['2025/02/28', '2025/02/28'], '今日2月29日: 窗之起日為2025-02-28')
        assert.deepStrictEqual(await ask(txf, '2025-03', '2028-02-29'), ['2025/03/01', '2025/03/31'])
        assert.deepStrictEqual(await ask(txf, '2025-01', '2028-02-29'), { kind: 'empty', result: { empty: 'window' } }, '整月在窗外')
        assert.deepStrictEqual(await ask(txf, '2024-02', '2027-02-28'), ['2024/02/28', '2024/02/29'], '平年2月28日前推3年為2024-02-28(非月末)')
        assert.strictEqual(sent.length, 0)
        let keys = async (today) => (await txf.listUnits({ from: null, to: null, today })).units.map((u) => u.key)
        let w = await keys('2028-02-29')
        assert.deepStrictEqual([w.length, w[0], w[w.length - 1]], [37, '2025-02', '2028-02'], '未給起日者自窗之起日之月至今日之月')
        assert.deepStrictEqual(await keys('0002-06-15'), [], '窗之起日早於0000年(無法表示)者不列單位')
        assert.deepStrictEqual(await ask(txf, '0000-01', '0002-06-15'), ['0000/01/01', '0000/01/31'], '同上之今日而明給該月: 請求範圍仍限該月')
    })

    it('K9 月末之判定: 年份0000~0099依該年之曆(不對映為19xx); checkStored收月末之列而拒次月首日之列; isUnitKey所收之鍵皆有月末', function() {
        //TX-SRC-TAIFEX-4
        let a = adapterOf('futures', 'TX')
        let open = (key, fetchedAt) => a.isOpen({ key }, {}, { state: 'data', fetchedAt })
        assert.deepStrictEqual([open('0050-02', '0050-02-28T15:59:59.999Z'), open('0050-02', '0050-02-28T16:00:00.000Z')], [true, false])
        assert.deepStrictEqual([open('0000-02', '0000-02-29T15:59:59.999Z'), open('0000-02', '0000-02-29T16:00:00.000Z')], [true, false], '0000年為閏年')
        let row = (d) => toBig5([HEAD_FUT, `${d},TX,202402  ,1,1,1,1,-,-,2,-,-,1,2,10,-9,,一般,,`].join('\n') + '\n')
        let ok = (key, d) => a.checkStored(row(d), head('data'), { key }, new Set()).ok
        let cases = [['2024-02', '2024/02/29', '2024/03/01'], ['2026-02', '2026/02/28', '2026/03/01'], ['2025-12', '2025/12/31', '2026/01/01'], ['0050-02', '0050/02/28', '0050/03/01']]
        assert.deepStrictEqual(cases.map(([key, last, next]) => [ok(key, last), ok(key, next)]), cases.map(() => [true, false]))
        //取得日在次月者, 範圍之上限仍為該月末日(非取得日)
        let late = (d) => a.checkStored(row(d), head('data', '2026-03-02T02:00:00.000Z'), { key: '2026-02' }, new Set()).ok
        assert.deepStrictEqual([late('2026/02/28'), late('2026/03/01'), late('2026/03/02')], [true, false, false])
        for (let y of ['0000', '0099', '0100', '1998', '9999']) {
            for (let m = 1; m <= 12; m++) {
                let key = `${y}-${String(m).padStart(2, '0')}`
                assert.deepStrictEqual([a.isUnitKey(key), getMonthLastDay(key).slice(0, 7)], [true, key])
            }
        }
        assert.deepStrictEqual(['2026-13', '2026-00', '999-01', '10000-01'].map((k) => a.isUnitKey(k)), [false, false, false, false])
    })

})
