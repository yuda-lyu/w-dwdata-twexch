import fs from 'fs'
import path from 'path'
import fsWriteBufferAtomic from 'wsemi/src/fsWriteBufferAtomic.mjs'
import { showCode } from 'w-dwdata-source/src/WDwdataSource.mjs'
import { monthsOf, lastDayOf } from '../../days.mjs'
import { decodeBody, parseResponse, classifyTwseBody, urlOf } from './reports.mjs'


//calendar, 證交所之交易日曆(每月市場成交資訊FMTQIK; 來源自理之輔助資料, w-dwdata-source之rulebook_users〈日報型〉): 已過完之月之回應原樣快取於<來源資料夾>/FMTQIK/<YYYY>/<YYYY-MM>.json(原子寫入; 讀取時重驗stat、date與各日, 不合即重取), 未過完之月一律請求; 月份之輔助(monthsOf、lastDayOf)在src/days.mjs(各來源共用), 此處轉出


//fileOf, 某月之快取檔(env.fdSource為null時不快取)
let fileOf = (fdSource, ym) => {
    return fdSource === null ? null : path.join(fdSource, 'FMTQIK', ym.slice(0, 4), `${ym}.json`)
}


//daysOfBody, 驗並解析交易日曆之本體(stat為OK、date為該月首日、各日合格且有交易日), 不合回傳null
let daysOfBody = (body, ym) => {
    let data = decodeBody(body)
    if (data === null || data.stat !== 'OK') {
        return null
    }
    let p = parseResponse('FMTQIK', data, ym)
    return p.ok && p.days.length > 0 ? p.days : null
}


/**
 * 取得某月之交易日(內部使用；供鉤子listUnits)：env.fdSource給定、整月已過(月末早於台北之今日；今日為月末者不算)且其月份不在env.forceDays者先讀快取，合格即用；否則經env.fetch(底層之節制、重試與停抓)請求FMTQIK。
 * 請求成功：整月已過且有交易日者原樣寫入快取(寫檔失敗只印出報表、月份與錯誤碼，不影響本次)。來源回無資料：整月已過者為失敗(不當作該月無交易日)，當月者為無交易日([])。整月已過而回0個交易日亦為失敗。失敗之kind冠'calendar-'(如'calendar-noData'、'calendar-httpError')，以與日報之失敗區分。
 *
 * @async
 * @function getTradingDays
 * @param {Object} env - 底層之環境(fetch、today、fdSource、endpoint、forceDays)
 * @param {String} ym - 月份'YYYY-MM'
 * @returns {Promise} resolve回傳 { ok: true, days } 或 { ok: false, failed: { unit, kind, httpStatus, attempts } }
 */
let getTradingDays = async (env, ym) => {
    let done = lastDayOf(ym) < env.today
    let fp = fileOf(env.fdSource, ym)
    let force = env.forceDays.some((d) => d.startsWith(ym))
    if (done && fp !== null && !force) {
        let buf = null
        try {
            buf = await fs.promises.readFile(fp)
        }
        catch (err) {
            buf = null
        }
        let days = buf === null ? null : daysOfBody(buf, ym)
        if (days !== null) {
            return { ok: true, days }
        }
    }
    let r = await env.fetch({ method: 'GET', url: urlOf(env.endpoint, 'FMTQIK', `${ym.replace('-', '')}01`) }, (body) => classifyTwseBody('FMTQIK', body, ym))
    let failed = (kind) => ({ ok: false, failed: { unit: ym, kind: `calendar-${kind}`, httpStatus: r.httpStatus, attempts: r.attempts } })
    if (r.kind === 'ok') {
        let days = r.result.days
        if (days.length === 0) {
            return done ? failed('noTradingDay') : { ok: true, days }
        }
        if (done && fp !== null) {
            let w = fsWriteBufferAtomic(fp, r.body)
            if (w.error) {
                console.log(`can not save twse report[FMTQIK] unit[${ym}]`, `code[${showCode(w.error && w.error.code)}]`)
            }
        }
        return { ok: true, days }
    }
    if (r.kind === 'empty') {
        if (done || r.result.empty !== 'noData') {
            return failed(r.result.empty) //'noData'(整月已過而回無資料; 不當作無交易日)、'before'、'after'
        }
        return { ok: true, days: [] }
    }
    return failed(r.kind)
}


export { monthsOf, lastDayOf, getTradingDays }
