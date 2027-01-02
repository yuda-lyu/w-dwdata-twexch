//csv, 期交所回應之判讀(內部使用; 移入自Gitea #269之原型src/csvTable.mjs並收嚴): 成功之回應為Big5(MS950)之CSV附件(CRLF、逗號分隔、不加引號), 錯誤與無資料為UTF-8之提示頁(HTML內含alert("訊息")), 兩者皆為HTTP 200(2026-12-02實測; 期貨行情641個月檔共184,430列與三大法人之回應皆無引號與內含逗號之欄)
import isday from 'wsemi/src/isday.mjs'


//decoder, big5解碼器(首次使用時建立; 執行環境之Node須含完整ICU, 官方發行版皆有)
let decoder = null

//big5, Big5之本體轉為字串
let big5 = (buf) => {
    if (decoder === null) {
        try {
            decoder = new TextDecoder('big5')
        }
        catch (err) {
            throw new Error('unsupported runtime: TextDecoder for big5 is required (Node.js with full ICU)')
        }
    }
    return decoder.decode(buf)
}


//readAlert, 提示頁之訊息: 本體(UTF-8)含alert("訊息")者回傳訊息, 否則null
let readAlert = (buf) => {
    let m = /alert\(\s*"([^"]*)"\s*\)/.exec(buf.toString('utf8'))
    return m ? m[1] : null
}


/**
 * 讀取一份CSV回應為表(內部使用)：表頭須恰為names(依序；來源之中文欄名)；資料列之欄數須恰為表頭之欄數(trailing為true者另多一個空欄：期貨行情之資料列尾端多一個逗號)；空行略過。
 *
 * @function readTable
 * @param {Buffer} buf - 回應本體(Big5)
 * @param {Array} names - 表頭之欄名
 * @param {Boolean} trailing - 資料列是否尾端多一個空欄
 * @returns {Object} 回傳 { ok, why, rows }：why為'notCsv'(空本體或首欄不是names[0]，如提示頁)、'unknownField'(表頭不是已知之完整欄組)、'truncated'(本體未收完：有表頭以外之內容而不以換行結尾，或某列之欄數少於應有)、'rowShape'(某列之欄數多於應有或尾端之欄非空)；rows為各資料列之欄陣列(未去空白)
 */
let readTable = (buf, names, trailing) => {
    if (buf.length === 0) {
        return { ok: false, why: 'notCsv', rows: null }
    }
    let lines = big5(buf).split(/\r?\n/)
    let head = lines[0].split(',').map((s) => s.trim())
    if (head[0] !== names[0]) {
        return { ok: false, why: 'notCsv', rows: null }
    }
    if (head.length !== names.length || names.some((n, i) => head[i] !== n)) {
        return { ok: false, why: 'unknownField', rows: null }
    }
    //來源之每列皆以換行結尾: 沒有者為本體未收完, 先於逐列之檢核判定(斷在最後一欄之數字中間者欄數仍足而值已錯; 只剩CR者亦同). 只有表頭者沒有資料列可斷, 不判
    if (lines.length > 1 && lines[lines.length - 1] !== '') {
        return { ok: false, why: 'truncated', rows: null }
    }
    let n = names.length + (trailing ? 1 : 0)
    let rows = []
    for (let l of lines.slice(1)) {
        if (l === '') {
            continue
        }
        let c = l.split(',')
        if (c.length < n) {
            return { ok: false, why: 'truncated', rows: null }
        }
        if (c.length > n || (trailing && c[n - 1] !== '')) {
            return { ok: false, why: 'rowShape', rows: null }
        }
        rows.push(c)
    }
    return { ok: true, why: '', rows }
}


//BAD, 欄值不合格(與null區分)
let BAD = Symbol('bad')

//reNum, 十進位數字(不收指數、千分位、正號); reInt, 整數
let reNum = /^-?\d+(\.\d+)?$/
let reInt = /^-?\d+$/
let rePct = /^-?\d+(\.\d+)?%$/

//safeNum, 數字字串轉數值: 超出安全整數之範圍者不合格(失真); 加0使'-0'為0
let safeNum = (s) => {
    let v = Number(s)
    return Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER ? v + 0 : BAD
}

//numOrNull, 數字或'-'(無資料)或空字串: 回傳數值、null或BAD
let numOrNull = (v) => {
    let s = v.trim()
    if (s === '-' || s === '') {
        return null
    }
    return reNum.test(s) ? safeNum(s) : BAD
}

//intOrNull, 整數或'-'或空字串
let intOrNull = (v) => {
    let s = v.trim()
    if (s === '-' || s === '') {
        return null
    }
    return reInt.test(s) ? safeNum(s) : BAD
}

//intOnly, 整數(不收'-'與空)
let intOnly = (v) => {
    let s = v.trim()
    return reInt.test(s) ? safeNum(s) : BAD
}

//pctOrNull, 百分比'0.97%'(回傳0.97)或'-'
let pctOrNull = (v) => {
    let s = v.trim()
    if (s === '-' || s === '') {
        return null
    }
    return rePct.test(s) ? safeNum(s.slice(0, -1)) : BAD
}

//dayOfSlash, 'YYYY/MM/DD'轉為'YYYY-MM-DD'(須為存在之日期, 由wsemi之isday判), 否則null
let dayOfSlash = (v) => {
    let s = v.trim()
    if (!/^\d{4}\/\d{2}\/\d{2}$/.test(s)) {
        return null
    }
    let d = s.replace(/\//g, '-')
    return isday(d) ? d : null
}

//toSlash, 'YYYY-MM-DD'轉為來源之'YYYY/MM/DD'
let toSlash = (d) => d.replace(/-/g, '/')


/**
 * 列之身分鍵(內部使用)：同一身分者依出現之次序於第2次起加'#k'(來源確有身分相同而內容不同之列，如MTX 2013-12-25之價差兩列；依鍵提交須不重複之鍵)。
 *
 * @function keysOfIds
 * @param {Array} ids - 各列之身分字串(依來源之次序)
 * @returns {Array} 回傳不重複之鍵
 */
let keysOfIds = (ids) => {
    let seen = new Map()
    return ids.map((id) => {
        let k = (seen.get(id) || 0) + 1
        seen.set(id, k)
        return k === 1 ? id : `${id}#${k}`
    })
}


export { big5, readAlert, readTable, BAD, numOrNull, intOrNull, intOnly, pctOrNull, dayOfSlash, toSlash, keysOfIds }
