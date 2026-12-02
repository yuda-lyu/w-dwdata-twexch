//big5, 測試用之Big5編碼器(Node只內建Big5之解碼, 無編碼): 以TextDecoder('big5')逐一解碼雙位元組之區間建立「字元 -> 位元組」之反查表, 供把UTF-8之夾具轉為來源之Big5回應; 首次使用時建立(約數毫秒)
let table = null
let build = () => {
    let dec = new TextDecoder('big5', { fatal: true })
    let m = new Map()
    //先排Big5本體之區間(首位元組0xA1~0xF9), 再排其餘(HKSCS擴充); 同一字元取先出現者
    let leads = []
    for (let b = 0xA1; b <= 0xF9; b++) {
        leads.push(b)
    }
    for (let b = 0x81; b <= 0xA0; b++) {
        leads.push(b)
    }
    for (let b = 0xFA; b <= 0xFE; b++) {
        leads.push(b)
    }
    for (let a of leads) {
        for (let b = 0x40; b <= 0xFE; b++) {
            if (b > 0x7E && b < 0xA1) {
                continue
            }
            let s = null
            try {
                s = dec.decode(Uint8Array.from([a, b]))
            }
            catch (err) {
                continue
            }
            if (s.length === 1 && !m.has(s)) {
                m.set(s, [a, b])
            }
        }
    }
    return m
}

//toBig5, 文字轉為Big5之Buffer(ASCII原樣, 其餘查表; 查無者拋錯); eol為'crlf'時把LF換為CRLF(來源之換行)
let toBig5 = (text, eol = 'crlf') => {
    if (table === null) {
        table = build()
    }
    let t = eol === 'crlf' ? text.replace(/\r?\n/g, '\r\n') : text
    let bytes = []
    for (let ch of t) {
        let c = ch.codePointAt(0)
        if (c < 0x80) {
            bytes.push(c)
            continue
        }
        let p = table.get(ch)
        if (!p) {
            throw new Error(`no big5 code for U+${c.toString(16)}`)
        }
        bytes.push(p[0], p[1])
    }
    return Buffer.from(bytes)
}


export default toBig5
export { toBig5 }
