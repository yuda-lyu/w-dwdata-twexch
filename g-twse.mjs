import WDwdataTwexch from './src/WDwdataTwexch.mjs'


async function test() {

    let wd = WDwdataTwexch()

    //補抓並逐日存檔(已存之日不重抓), 三大法人買賣超與融資融券
    let res = await wd.saveData('twse', ['instStock', 'marginStock', 'marginMarket'], { dayStart: '2026-11-02', useShowLog: true })
    console.log(res.status, res.nSaved, res.failed, res.missing)

    //讀取(不連網)
    let r = await wd.readData('twse', 'instStock', '2330', { dayStart: '2026-11-02' })
    console.log(r.rows[0], r.missingDays)

}
test()
    .catch((err) => {
        console.log(err)
    })
