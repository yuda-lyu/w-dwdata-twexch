//days, 曆日與月份之輔助(內部使用; 各來源共用): 日期為'YYYY-MM-DD'、月份為'YYYY-MM'之字串(字串之大小順序即時間順序); 以UTC之曆法計算, 不涉本機時區(「今日」由各來源之時鐘給)


let p2 = (v) => String(v).padStart(2, '0')
let p4 = (v) => String(v).padStart(4, '0')


//dayOfUtc, UTC之年、月(1~12)、日(可溢位, 由Date進位)轉'YYYY-MM-DD'
let dayOfUtc = (y, m, d) => {
    let t = new Date(Date.UTC(y, m - 1, d))
    return `${p4(t.getUTCFullYear())}-${p2(t.getUTCMonth() + 1)}-${p2(t.getUTCDate())}`
}


//monthsOf, 自a之月至b之月(含)之'YYYY-MM'(a、b為日期或月份; wsemi之getTimeBetween於起訖同月回[], 本函數須回該月, 故自寫)
let monthsOf = (a, b) => {
    let r = []
    let y = Number(a.slice(0, 4))
    let m = Number(a.slice(5, 7))
    let end = b.slice(0, 7)
    while (true) {
        let ym = `${p4(y)}-${p2(m)}`
        if (ym > end) {
            break
        }
        r.push(ym)
        m++
        if (m > 12) {
            m = 1
            y++
        }
    }
    return r
}


//lastDayOf, 月之末日'YYYY-MM-DD'(ym為月份或該月之日期)
let lastDayOf = (ym) => {
    return dayOfUtc(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) + 1, 0)
}


//monthOf, 日期所屬之月份
let monthOf = (day) => day.slice(0, 7)


//addDays, 日期加減日數
let addDays = (day, n) => {
    return dayOfUtc(Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8, 10)) + n)
}


//addMonths, 月份加減月數
let addMonths = (ym, n) => {
    return dayOfUtc(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) + n, 1).slice(0, 7)
}


//addYears, 日期加減年數(2月29日落在非閏年時取2月28日)
let addYears = (day, n) => {
    let y = Number(day.slice(0, 4)) + n
    let m = Number(day.slice(5, 7))
    let d = Number(day.slice(8, 10))
    let last = Number(lastDayOf(`${p4(y)}-${p2(m)}`).slice(8, 10))
    return `${p4(y)}-${p2(m)}-${p2(Math.min(d, last))}`
}


//maxDay, minDay, 兩日期(或月份)之較晚、較早者
let maxDay = (a, b) => (a >= b ? a : b)
let minDay = (a, b) => (a <= b ? a : b)


export { monthsOf, lastDayOf, monthOf, addDays, addMonths, addYears, maxDay, minDay }
