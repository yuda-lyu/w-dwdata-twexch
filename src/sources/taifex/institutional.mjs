import { readTable, BAD, intOnly, dayOfSlash, keysOfIds } from './csv.mjs'


//institutional, 期交所「三大法人-區分各期貨契約」之欄位與解析(內部使用; 移入自Gitea #269之原型src/parseInstitutional.mjs並收嚴; 本套件對此資料之單一擁有者)


//NAMES, 來源之表頭(2026-12-02實測, 共15欄; 資料列亦15欄)
let NAMES = ['日期', '商品名稱', '身份別', '多方交易口數', '多方交易契約金額(千元)', '空方交易口數', '空方交易契約金額(千元)', '多空交易口數淨額', '多空交易契約金額淨額(千元)', '多方未平倉口數', '多方未平倉契約金額(千元)', '空方未平倉口數', '空方未平倉契約金額(千元)', '多空未平倉口數淨額', '多空未平倉契約金額淨額(千元)']

//FIELDS, 回傳之欄位(依序; time之後依來源之欄序)
let FIELDS = ['time', 'product', 'investor', 'tradeLong', 'tradeLongAmount', 'tradeShort', 'tradeShortAmount', 'tradeNet', 'tradeNetAmount', 'oiLong', 'oiLongAmount', 'oiShort', 'oiShortAmount', 'oiNet', 'oiNetAmount']

//INVESTORS, 身份別(來源之原文; 每日每商品3列)
let INVESTORS = new Set(['自營商', '投信', '外資及陸資'])

//PRODUCTS, 已實測之商品代號 → 商品名稱(來源之回應只含商品名稱, 不含代號; 用以核對回應確為所請求之商品)
let PRODUCTS = { TXF: '臺股期貨', MXF: '小型臺指期貨' }


/**
 * 解析三大法人之CSV回應(內部使用)。逐列嚴格檢核，任一列不合格即整份不合格：日期為存在之曆日且在from至to之內、身份別為自營商、投信或外資及陸資、商品名稱非空、其餘各欄為安全範圍內之整數；表頭須恰為已知之15欄、資料列亦15欄。code不為'ALL'者，各列之商品名稱須只有一種(已實測之代號另須等於其名稱；防來源回全部商品而存入單一商品之資料夾)。每日每商品之三種身份別須齊全，少者為'truncated'(來源每日每商品恆為3列，缺列即本體未收完)。不檢核淨額等於多減空(來源之衍生欄；契約金額之淨額與多減空之差實測為-2~+2)。
 * 各列為 { time, product, investor, tradeLong, tradeLongAmount, tradeShort, tradeShortAmount, tradeNet, tradeNetAmount, oiLong, oiLongAmount, oiShort, oiShortAmount, oiNet, oiNetAmount }：time為'YYYY-MM-DDT00:00:00'；product、investor為來源之中文原文；口數之單位為口、契約金額為千元，淨額可為負。依日期遞增(同日維持來源之次序)。
 *
 * @function parseInstitutional
 * @param {Buffer} buf - 回應本體(Big5)
 * @param {Object} p - { code(商品代號或'ALL'), from, to, convert }
 * @returns {Object} 回傳 { ok, why, n, keys(各列之身分鍵：'日期|商品名稱|身份別'，重複者加'#k'), rows }
 */
let parseInstitutional = (buf, p) => {
    let t = readTable(buf, NAMES, false)
    if (!t.ok) {
        return { ok: false, why: t.why, n: 0, keys: null, rows: null }
    }
    let fail = (why) => ({ ok: false, why, n: 0, keys: null, rows: null })
    let want = p.code !== 'ALL' && Object.prototype.hasOwnProperty.call(PRODUCTS, p.code) ? PRODUCTS[p.code] : null
    let products = new Set()
    let groups = new Map() //'日期|商品名稱' → 該日該商品已見之身份別
    let ids = []
    let rows = []
    for (let c of t.rows) {
        let date = dayOfSlash(c[0])
        if (date === null || date < p.from || date > p.to) {
            return fail('date')
        }
        let product = c[1].trim()
        let investor = c[2].trim()
        if (product === '' || !INVESTORS.has(investor)) {
            return fail('text')
        }
        products.add(product)
        let r = { time: `${date}T00:00:00`, product, investor }
        for (let i = 3; i < NAMES.length; i++) {
            let v = intOnly(c[i])
            if (v === BAD) {
                return fail('number')
            }
            r[FIELDS[i]] = v
        }
        let g = `${date}|${product}`
        if (!groups.has(g)) {
            groups.set(g, new Set())
        }
        groups.get(g).add(investor)
        ids.push(`${g}|${investor}`)
        if (p.convert) {
            rows.push(r)
        }
    }
    if (p.code !== 'ALL' && (products.size > 1 || (want !== null && products.size === 1 && !products.has(want)))) {
        return fail('product')
    }
    if ([...groups.values()].some((s) => s.size < INVESTORS.size)) {
        return fail('truncated')
    }
    let out = p.convert ? [...rows].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0)) : null
    return { ok: true, why: '', n: t.rows.length, keys: keysOfIds(ids), rows: out }
}


export { NAMES as INSTITUTIONAL_NAMES, FIELDS as INSTITUTIONAL_FIELDS, PRODUCTS, parseInstitutional }
