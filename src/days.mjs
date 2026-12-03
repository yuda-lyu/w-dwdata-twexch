//days, 日期字串之輔助(內部使用; 各來源共用): 日期為'YYYY-MM-DD'、月份為'YYYY-MM'之字串(字串之大小順序即時間順序); 本檔只放字串運算, 曆法運算(月份序列、月末日、加減年)一律用wsemi(getTimeBetween、getMonthLastDay、addYear; 不涉本機時區, 無效輸入回[]或''), 「今日」由各來源之時鐘給


//monthOf, 日期所屬之月份
let monthOf = (day) => day.slice(0, 7)


//maxDay, minDay, 兩日期(或月份)之較晚、較早者
let maxDay = (a, b) => (a >= b ? a : b)
let minDay = (a, b) => (a <= b ? a : b)


export { monthOf, maxDay, minDay }
