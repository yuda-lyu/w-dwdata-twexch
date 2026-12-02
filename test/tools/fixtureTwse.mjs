//fixtureTwse, 證交所報表之測試夾具(合成之回應與依規格之預期)
//欄名、列名、分組與stat之字面取自2026-12-02之實測(各期見sgud/rule/rulebook.md之TX-SRC-TWSE); 數值為合成, 各列各欄逐一相異(值由日序、列序、欄序決定, 看值即知來自哪一格)
//預期之鍵依規格(定義不同之欄分鍵: 外資foreign*、外陸資(不含外資自營商)foreignMainlandExDealer*、外資自營商foreignDealer*; BFI82U之外資及陸資foreignMainland*), 與src之對應表獨立寫一份


//T86之各期欄名(實測)
let T86_ERA1 = ['證券代號', '證券名稱', '外資買進股數', '外資賣出股數', '外資買賣超股數', '投信買進股數', '投信賣出股數', '投信買賣超股數', '自營商買賣超股數', '自營商買進股數', '自營商賣出股數', '三大法人買賣超股數']
let T86_ERA2 = ['證券代號', '證券名稱', '外資買進股數', '外資賣出股數', '外資買賣超股數', '投信買進股數', '投信賣出股數', '投信買賣超股數', '自營商買賣超股數', '自營商買進股數(自行買賣)', '自營商賣出股數(自行買賣)', '自營商買賣超股數(自行買賣)', '自營商買進股數(避險)', '自營商賣出股數(避險)', '自營商買賣超股數(避險)', '三大法人買賣超股數']
let T86_ERA3 = ['證券代號', '證券名稱', '外陸資買進股數(不含外資自營商)', '外陸資賣出股數(不含外資自營商)', '外陸資買賣超股數(不含外資自營商)', '外資自營商買進股數', '外資自營商賣出股數', '外資自營商買賣超股數', '投信買進股數', '投信賣出股數', '投信買賣超股數', '自營商買賣超股數', '自營商買進股數(自行買賣)', '自營商賣出股數(自行買賣)', '自營商買賣超股數(自行買賣)', '自營商買進股數(避險)', '自營商賣出股數(避險)', '自營商買賣超股數(避險)', '三大法人買賣超股數']

//各期之T86欄 → 鍵(規格之翻譯)
let T86_KEYS_ERA1 = ['code', 'name', 'foreignBuy', 'foreignSell', 'foreignNet', 'trustBuy', 'trustSell', 'trustNet', 'dealerNet', 'dealerBuy', 'dealerSell', 'totalNet']
let T86_KEYS_ERA2 = ['code', 'name', 'foreignBuy', 'foreignSell', 'foreignNet', 'trustBuy', 'trustSell', 'trustNet', 'dealerNet', 'dealerSelfBuy', 'dealerSelfSell', 'dealerSelfNet', 'dealerHedgeBuy', 'dealerHedgeSell', 'dealerHedgeNet', 'totalNet']
let T86_KEYS_ERA3 = ['code', 'name', 'foreignMainlandExDealerBuy', 'foreignMainlandExDealerSell', 'foreignMainlandExDealerNet', 'foreignDealerBuy', 'foreignDealerSell', 'foreignDealerNet', 'trustBuy', 'trustSell', 'trustNet', 'dealerNet', 'dealerSelfBuy', 'dealerSelfSell', 'dealerSelfNet', 'dealerHedgeBuy', 'dealerHedgeSell', 'dealerHedgeNet', 'totalNet']
let T86_ALL_KEYS = ['foreignBuy', 'foreignSell', 'foreignNet', 'foreignMainlandExDealerBuy', 'foreignMainlandExDealerSell', 'foreignMainlandExDealerNet', 'foreignDealerBuy', 'foreignDealerSell', 'foreignDealerNet', 'trustBuy', 'trustSell', 'trustNet', 'dealerBuy', 'dealerSell', 'dealerNet', 'dealerSelfBuy', 'dealerSelfSell', 'dealerSelfNet', 'dealerHedgeBuy', 'dealerHedgeSell', 'dealerHedgeNet', 'totalNet']

//BFI82U之各期列名(實測) → 鍵之前綴(規格之翻譯)
let BFI_ROWS_ERA1 = [['自營商', 'dealer'], ['投信', 'trust'], ['外資', 'foreign'], ['合計', 'total']]
let BFI_ROWS_ERA2 = [['自營商(自行買賣)', 'dealerSelf'], ['自營商(避險)', 'dealerHedge'], ['投信', 'trust'], ['外資及陸資', 'foreignMainland'], ['合計', 'total']]
let BFI_ROWS_ERA3 = [['自營商(自行買賣)', 'dealerSelf'], ['自營商(避險)', 'dealerHedge'], ['投信', 'trust'], ['外資及陸資(不含外資自營商)', 'foreignMainlandExDealer'], ['外資自營商', 'foreignDealer'], ['合計', 'total']]
let BFI_PREFIXES = ['dealer', 'dealerSelf', 'dealerHedge', 'trust', 'foreign', 'foreignMainland', 'foreignMainlandExDealer', 'foreignDealer', 'total']

//MI_MARGN之欄、分組與信用交易統計之列名(實測; 2001-01-02與2026-11-27相同)
let MARGN_FIELDS = ['代號', '名稱', '買進', '賣出', '現金償還', '前日餘額', '今日餘額', '次一營業日限額', '買進', '賣出', '現券償還', '前日餘額', '今日餘額', '次一營業日限額', '資券互抵', '註記']
let MARGN_KEYS = ['code', 'name', 'marginBuy', 'marginSell', 'marginRedeem', 'marginPrev', 'marginBalance', 'marginLimit', 'shortBuy', 'shortSell', 'shortRedeem', 'shortPrev', 'shortBalance', 'shortLimit', 'offset', 'note']
let MARGN_GROUPS = [{ title: '股票', span: 2 }, { title: '融資', span: 6 }, { title: '融券', span: 6 }, { title: '', span: 1 }, { title: '', span: 1 }]
let MARGN_SUM_FIELDS = ['項目', '買進', '賣出', '現金(券)償還', '前日餘額', '今日餘額']
let MARGN_SUM_ROWS = [['融資(交易單位)', 'margin'], ['融券(交易單位)', 'short'], ['融資金額(仟元)', 'marginAmount']]

//stat之字面(實測)
let STAT_NODATA = '很抱歉，沒有符合條件的資料!' //T86、BFI82U之非交易日
let STAT_NODATA2 = '很抱歉，沒有符合條件的資料' //MI_MARGN之當日尚未公布(無驚嘆號)
let STAT_BEFORE = '查詢日期小於101年05月02日，請重新查詢!'
let STAT_AFTER = '查詢日期大於可查詢最大日期，請重新查詢!'

//CODES, 合成之代號(上市個股、ETF、槓桿ETF、主動式ETF; 依序取前n個)
let CODES = ['2330', '2317', '0050', '00878', '00631L', '00981A', '1101']
let NAMES = ['台積電', '鴻海', '元大台灣50', '國泰永續高股息', '元大台灣50正2', '主動統一台股增長', '台泥']


//fmtNum, 整數轉為來源之千分位字串
let fmtNum = (v) => {
    let s = String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    return v < 0 ? `-${s}` : s
}

//dayIndex, 日期之序(2000-01-01起之日數), 使不同日之值相異
let dayIndex = (day) => {
    return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse('2000-01-01T00:00:00Z')) / 86400000)
}

//val, 第day日、第r列、第c欄之合成值(逐格相異; 奇數欄為負)
let val = (day, r, c) => {
    let v = dayIndex(day) * 100000 + r * 1000 + c * 7 + 3
    return c % 2 === 1 ? -v : v
}

//ymdOf
let ymdOf = (day) => day.replace(/-/g, '')

//eraOf, T86與BFI82U之期: 2014-12-01前為1, 2017-12-18前為2, 其後為3
let eraOf = (day) => {
    if (day < '2014-12-01') {
        return 1
    }
    if (day < '2017-12-18') {
        return 2
    }
    return 3
}


//t86Body, 三大法人買賣超日報之回應(合成): 名稱後補空白(同來源); 頂層鍵同實測(stat, date, title, hints, fields, data, selectType, notes, total)
let t86Body = (day, n = 4) => {
    let era = eraOf(day)
    let fields = [T86_ERA1, T86_ERA2, T86_ERA3][era - 1]
    let data = []
    for (let r = 0; r < n; r++) {
        let row = [CODES[r], `${NAMES[r]}${' '.repeat(16 - NAMES[r].length)}`]
        for (let c = 2; c < fields.length; c++) {
            row.push(fmtNum(val(day, r, c)))
        }
        data.push(row)
    }
    return { stat: 'OK', date: ymdOf(day), title: `${day} 三大法人買賣超日報`, hints: '單位：股', fields: [...fields], data, selectType: 'ALLBUT0999', notes: ['n'], total: n }
}

//t86Expect, 該日第r列之預期(依規格之欄名對應; 該期無之鍵為null)
let t86Expect = (day, r) => {
    let keys = [T86_KEYS_ERA1, T86_KEYS_ERA2, T86_KEYS_ERA3][eraOf(day) - 1]
    let o = { time: `${day}T00:00:00`, code: CODES[r], name: NAMES[r] }
    for (let k of T86_ALL_KEYS) {
        let c = keys.indexOf(k)
        o[k] = c >= 0 ? val(day, r, c) : null
    }
    return o
}


//bfiBody, 三大法人買賣金額統計表之回應(合成)
let bfiBody = (day) => {
    let rows = [BFI_ROWS_ERA1, BFI_ROWS_ERA2, BFI_ROWS_ERA3][eraOf(day) - 1]
    let data = rows.map(([name], r) => [name, fmtNum(val(day, r, 1) * -1), fmtNum(val(day, r, 2)), fmtNum(val(day, r, 3))])
    return { stat: 'OK', date: ymdOf(day), title: `${day} 三大法人買賣金額統計表`, fields: ['單位名稱', '買進金額', '賣出金額', '買賣差額'], data, params: {}, notes: ['n'], hints: '單位：元' }
}

//bfiExpect, 該日之預期之一列
let bfiExpect = (day) => {
    let o = { time: `${day}T00:00:00` }
    for (let p of BFI_PREFIXES) {
        o[`${p}Buy`] = null
        o[`${p}Sell`] = null
        o[`${p}Net`] = null
    }
    let rows = [BFI_ROWS_ERA1, BFI_ROWS_ERA2, BFI_ROWS_ERA3][eraOf(day) - 1]
    rows.forEach(([, p], r) => {
        o[`${p}Buy`] = val(day, r, 1) * -1
        o[`${p}Sell`] = val(day, r, 2)
        o[`${p}Net`] = val(day, r, 3)
    })
    return o
}


//NOTES, 融資融券之註記(合成; 含首尾空白, 同來源)
let NOTES = [' ', 'X ', 'OX ', '@ ', '%', ' ', '!']

//margnBody, 融資融券彙總之回應(合成)
let margnBody = (day, n = 4) => {
    let sum = MARGN_SUM_ROWS.map(([name], r) => [name, ...[1, 2, 3, 4, 5].map((c) => fmtNum(Math.abs(val(day, 50 + r, c))))])
    let data = []
    for (let r = 0; r < n; r++) {
        let row = [CODES[r], NAMES[r]]
        for (let c = 2; c < 15; c++) {
            row.push(fmtNum(Math.abs(val(day, r, c))))
        }
        row.push(NOTES[r])
        data.push(row)
    }
    return {
        stat: 'OK',
        date: ymdOf(day),
        tables: [
            { title: `${day} 信用交易統計`, fields: [...MARGN_SUM_FIELDS], data: sum },
            { title: `${day} 融資融券彙總 (全部)`, fields: [...MARGN_FIELDS], data, notes: ['n'], groups: MARGN_GROUPS.map((g) => ({ ...g })) },
        ],
    }
}

//margnStockExpect與margnMarketExpect, 該日之預期
let margnStockExpect = (day, r) => {
    let o = { time: `${day}T00:00:00`, code: CODES[r], name: NAMES[r] }
    for (let c = 2; c < 15; c++) {
        o[MARGN_KEYS[c]] = Math.abs(val(day, r, c))
    }
    o.note = NOTES[r].trim()
    return o
}
let margnMarketExpect = (day) => {
    let o = { time: `${day}T00:00:00` }
    MARGN_SUM_ROWS.forEach(([, p], r) => {
        ;['Buy', 'Sell', 'Redeem', 'Prev', 'Balance'].forEach((s, i) => {
            o[`${p}${s}`] = Math.abs(val(day, 50 + r, i + 1))
        })
    })
    return o
}


//fmtqikBody, 每月市場成交資訊之回應(合成): days為該月之交易日'YYYY-MM-DD'
let fmtqikBody = (ym, days) => {
    let roc = (d) => `${Number(d.slice(0, 4)) - 1911}/${d.slice(5, 7)}/${d.slice(8, 10)}`
    return {
        stat: 'OK',
        date: `${ym.replace('-', '')}01`,
        title: `${ym} 市場成交資訊`,
        hints: '單位：元、股',
        fields: ['日期', '成交股數', '成交金額', '成交筆數', '發行量加權股價指數', '漲跌點數'],
        data: days.map((d, i) => [roc(d), fmtNum(1000 + i), fmtNum(2000 + i), fmtNum(3000 + i), '1.00', '0.00']),
        notes: ['n'],
    }
}


export {
    T86_ERA1, T86_ERA2, T86_ERA3, T86_KEYS_ERA1, T86_KEYS_ERA2, T86_KEYS_ERA3, T86_ALL_KEYS,
    BFI_ROWS_ERA1, BFI_ROWS_ERA2, BFI_ROWS_ERA3, BFI_PREFIXES,
    MARGN_FIELDS, MARGN_KEYS, MARGN_GROUPS, MARGN_SUM_FIELDS, MARGN_SUM_ROWS,
    STAT_NODATA, STAT_NODATA2, STAT_BEFORE, STAT_AFTER, CODES, NAMES,
    fmtNum, val, eraOf, t86Body, t86Expect, bfiBody, bfiExpect, margnBody, margnStockExpect, margnMarketExpect, fmtqikBody
}
