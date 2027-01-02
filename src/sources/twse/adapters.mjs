import isday from 'wsemi/src/isday.mjs'
import getTimeBetween from 'wsemi/src/getTimeBetween.mjs'
import { defineAdapter, fixedOffsetClock } from 'w-dwdata-source/src/WDwdataSource.mjs'
import { monthOf } from '../../days.mjs'
import { ENDPOINT, REPORTS, DATASETS, decodeBody, classifyStat, parseResponse, classifyTwseBody, urlOf } from './reports.mjs'
import { getTradingDays } from './calendar.mjs'


//adapters, 證交所之報表鉤子(w-dwdata-source之defineAdapter; 契約見該套件sgud/rule/rulebook_contract.md): 單位為「報表 × 交易日」(每報表每日一檔, 依年分桶), 本體為回應之原樣(fmt為'json'), 依鍵提交為'replace'(鍵為代號或列名; 新鍵集須涵蓋舊鍵集才寫)
//空回應之類別: '很抱歉…'(交易日已過寬限)為'unconfirmed'、'查詢日期小於…'為'notListed'、'查詢日期大於…'為'outOfWindow'; 寬限未過之日不列入單位(計入pending); 證交所不產生'closed'(休市日不在交易日曆內, 不請求)


let SOURCE = 'twse'


//CLOCK, 台北之時鐘(UTC+8, 無日光節約)
let CLOCK = fixedOffsetClock(480)


//MARKER_STAT, 記號之類別 → 其本體之stat分類(以表頭檔之值查表, 故用Map)
let MARKER_STAT = new Map([['unconfirmed', 'noData'], ['notListed', 'before']])


/**
 * 建立某報表(T86、BFI82U、MI_MARGN)之鉤子(內部使用)。
 *
 * @function makeReport
 * @param {String} report - 報表
 * @param {Function|null} [note=null] - 正文合格而有數值儲存格無法辨認時之通知(report, nInvalid, nCell)，null為不通知；取得與讀取之正文皆經checkStored，故只於該處呼叫
 * @returns {Object} 回傳defineAdapter之回傳
 */
let makeReport = (report, note = null) => {
    let def = REPORTS[report]
    let datasets = Object.keys(DATASETS).filter((k) => DATASETS[k].report === report)

    //listUnits: 範圍夾在[最早日, 今日]內; 逐月取交易日, 已過寬限者列為單位
    let listUnits = async (env) => {
        let from = env.from !== null && env.from > def.dayFirst ? env.from : def.dayFirst
        let to = env.to !== null && env.to < env.today ? env.to : env.today
        let units = []
        let failed = []
        let pending = 0
        if (from > to) {
            return { units, failed, pending }
        }
        for (let ym of getTimeBetween(monthOf(from), monthOf(to), 'months')) {
            if (env.stopped()) {
                break
            }
            let cal = await getTradingDays(env, ym)
            if (!cal.ok) {
                failed.push(cal.failed)
                continue
            }
            for (let d of cal.days) {
                if (d < from || d > to) {
                    continue
                }
                if (env.now < env.clock.midnightOf(d) + env.timeGrace) {
                    pending++
                    continue
                }
                units.push({ key: d })
            }
        }
        return { units, failed, pending }
    }

    //obtain: 每單位一請求(經底層之節制、重試與停抓); 回應原樣為本體
    let obtain = async (unit, env) => {
        let r = await env.fetch({ method: 'GET', url: urlOf(env.endpoint, report, unit.key.replace(/-/g, '')) }, (body) => classifyTwseBody(report, body, unit.key))
        if (r.kind === 'ok') {
            return { kind: 'ok', body: r.body }
        }
        if (r.kind === 'empty') {
            return { kind: 'empty', result: r.result, body: r.body }
        }
        return r
    }

    //checkStored: 正文須為該類之回應——state為'data'者stat為'OK'且date與單位相符、欄位為已知之完整欄組; 記號者stat須為對應之空回應
    let checkStored = (body, head, unit, codes) => {
        let data = decodeBody(body)
        if (data === null) {
            return { ok: false, parsed: null }
        }
        let ks = classifyStat(data.stat)
        if (head.state === 'data') {
            if (ks !== 'ok') {
                return { ok: false, parsed: null }
            }
            let p = parseResponse(report, data, unit.key, codes)
            if (!p.ok) {
                return { ok: false, parsed: null }
            }
            if (note !== null && p.nInvalid > 0) {
                note(report, p.nInvalid, p.nCell)
            }
            return { ok: true, parsed: p }
        }
        let want = MARKER_STAT.get(head.state)
        return { ok: want !== undefined && ks === want, parsed: null }
    }

    //rowsOf: 依範圍裁切(各列之time為該單位之日)
    let rowsOf = (parsed, dataset, range) => {
        let from = range && range.from ? range.from : null
        let to = range && range.to ? range.to : null
        return parsed.sets[dataset].filter((r) => {
            let d = r.time.slice(0, 10)
            return (from === null || d >= from) && (to === null || d <= to)
        })
    }

    return defineAdapter({
        source: SOURCE,
        dir: [report],
        bucketOf: (key) => key.slice(0, 4),
        datasets,
        clock: CLOCK,
        fmt: 'json',
        commit: 'replace',
        keysOf: (parsed) => parsed.keys,
        listUnits,
        unitKeyOfDay: (day) => day,
        isUnitKey: (key) => isday(key),
        isOpen: () => false, //已過寬限之日即視為完成; 來源之事後更正以opt.refetchDays、opt.refetchRecent重抓
        obtain,
        classifyEmpty: (unit, er) => {
            if (er.empty === 'before') {
                return 'notListed'
            }
            if (er.empty === 'after') {
                return 'outOfWindow'
            }
            return 'unconfirmed'
        },
        checkStored,
        isMissing: (parsed, dataset) => parsed.counts[dataset] === 0,
        rowsOf,
    })
}


//ADAPTERS, 各報表之鉤子
let ADAPTERS = {
    T86: makeReport('T86'),
    BFI82U: makeReport('BFI82U'),
    MI_MARGN: makeReport('MI_MARGN'),
}


//adapterOf, 某報表(程式常數)之鉤子: 未給note者恆為同一物件(使同報表之資料集合為一組), 給了note者另建
let adapterOf = (report, note = null) => (note === null ? ADAPTERS[report] : makeReport(report, note))


export { SOURCE, ENDPOINT, CLOCK, makeReport, ADAPTERS, adapterOf }
