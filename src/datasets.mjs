import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import { ADAPTERS as TWSE, SOURCE as TWSE_SOURCE, ENDPOINT as TWSE_ENDPOINT } from './sources/twse/adapters.mjs'
import { adapterOf as taifexOf, SOURCE as TAIFEX_SOURCE, ENDPOINT as TAIFEX_ENDPOINT, checkFuturesCode, checkInstCode } from './sources/taifex/adapters.mjs'


//datasets, 資料集之登錄與指定之檢測(單一擁有者): 資料集名稱 → 來源、報表之鉤子、範圍(個股、全市場或依代號)、是否須帶代號
//指定資料集之形式: 字串(資料集名稱; 不需代號之資料集)或一般物件 { dataset, code }(code供須帶代號之資料集, 如期交所之期貨行情; 不需者多帶即拒, 以免誤以為已篩選; dspec K2)


//SOURCES, 各來源之預設網址(opt.endpoint之鍵)
let SOURCES = {
    [TWSE_SOURCE]: { endpoint: TWSE_ENDPOINT },
    [TAIFEX_SOURCE]: { endpoint: TAIFEX_ENDPOINT },
}


//DATASETS, 各資料集: source為來源代號, adapterOf(code)回傳報表之鉤子, scope為'stock'(每日每檔一列; readData之symbol選代號)、'market'(每日一列)或'code'(依指定之代號; readData之symbol不給), checkCode為代號之檢測(回傳正規化之代號或null; null為不需代號), descCode為代號之種類描述
let DATASETS = {
    instStock: { source: TWSE_SOURCE, adapterOf: () => TWSE.T86, scope: 'stock', checkCode: null },
    instMarket: { source: TWSE_SOURCE, adapterOf: () => TWSE.BFI82U, scope: 'market', checkCode: null },
    marginStock: { source: TWSE_SOURCE, adapterOf: () => TWSE.MI_MARGN, scope: 'stock', checkCode: null },
    marginMarket: { source: TWSE_SOURCE, adapterOf: () => TWSE.MI_MARGN, scope: 'market', checkCode: null },
    futures: { source: TAIFEX_SOURCE, adapterOf: (code) => taifexOf('futures', code), scope: 'code', checkCode: checkFuturesCode, descCode: 'a futures code like \'TX\' or \'MTX\'' },
    instFutures: { source: TAIFEX_SOURCE, adapterOf: (code) => taifexOf('instFutures', code), scope: 'code', checkCode: checkInstCode, descCode: 'a futures product code like \'TXF\' or \'MXF\', or \'ALL\'' },
}
let DATASET_NAMES = Object.keys(DATASETS)
let DESC_DATASET = `one of ${DATASET_NAMES.map((v) => `'${v}'`).join(', ')}, or an object { dataset, code } naming one`


//ownData, 一般物件之自有資料屬性(存取器與讀取拋錯為undefined; 每鍵只取一次)
let ownData = (o, k) => {
    try {
        let d = Object.getOwnPropertyDescriptor(o, k)
        return d && 'value' in d ? d.value : undefined
    }
    catch (err) {
        return undefined
    }
}


//isObj, 一般物件(判型拋錯為false)
let isObj = (v) => {
    try {
        return isPlainObj(v)
    }
    catch (err) {
        return false
    }
}


/**
 * 檢測一個資料集之指定(內部使用)：字串須為已知之資料集名稱；一般物件取其自有資料屬性dataset與code(dataset同字串之規則；需代號之資料集須給合格之code，不需者code須為undefined或null)。不合即拋(訊息不帶輸入值)。
 *
 * @function parseTarget
 * @param {*} v - 指定
 * @param {String} label - 訊息之名稱(如'dataset'、'dataset[2]')
 * @returns {Object} 回傳 { name, code, def }
 */
let parseTarget = (v, label) => {
    let name = v
    let code
    let isO = isObj(v)
    if (isO) {
        name = ownData(v, 'dataset')
        code = ownData(v, 'code')
    }
    if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(DATASETS, name)) {
        throw new Error(`invalid ${label}: must be ${DESC_DATASET}`)
    }
    let def = DATASETS[name]
    if (def.checkCode === null) {
        if (code !== undefined && code !== null) {
            throw new Error(`invalid ${label}.code: must be absent for a dataset without codes`)
        }
        return { name, code: null, def }
    }
    let c = def.checkCode(code)
    if (c === null) {
        throw new Error(`invalid ${label}.code: must be ${def.descCode}`)
    }
    return { name, code: c, def }
}


/**
 * 檢測資料集之指定或其陣列(內部使用)：allowArray為true時可為非空陣列(元素依parseTarget，訊息帶索引'dataset[i]'；同名同代號者去重複，保留首次之次序)。
 *
 * @function parseTargets
 * @param {*} v - 指定或其陣列
 * @param {Boolean} allowArray - 是否可為陣列
 * @returns {Array} 回傳 [{ name, code, def }]
 */
let parseTargets = (v, allowArray) => {
    let isArr = false
    try {
        isArr = Array.isArray(v)
    }
    catch (err) {
        throw new Error(`invalid dataset: must be ${DESC_DATASET}`) //已撤銷之Proxy
    }
    if (!isArr) {
        return [parseTarget(v, 'dataset')]
    }
    if (!allowArray) {
        throw new Error(`invalid dataset: must be ${DESC_DATASET}`)
    }
    let arr = null
    try {
        arr = Array.from(v)
    }
    catch (err) {
        throw new Error('invalid dataset: must be a readable array')
    }
    if (arr.length === 0) {
        throw new Error(`invalid dataset: must be ${DESC_DATASET}, or a non-empty array of them`)
    }
    let r = []
    let seen = new Set()
    arr.forEach((x, i) => {
        let t = parseTarget(x, `dataset[${i}]`)
        let k = JSON.stringify([t.name, t.code])
        if (!seen.has(k)) {
            seen.add(k)
            r.push(t)
        }
    })
    return r
}


export { SOURCES, DATASETS, DATASET_NAMES, DESC_DATASET, parseTarget, parseTargets }
