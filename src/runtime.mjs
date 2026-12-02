//runtime, 本套件執行時之時鐘(測試之注入接縫; 家族慣例「timers為可替換之物件屬性」): timers為undefined時用w-dwdata-source之真時鐘(realTimers); 測試以w-dwdata-source之test/tools/fakeTimers.mjs之假時鐘替換, 各入口於每次呼叫時取用(交runSave、runDownload、createSync)
let runtime = {
    timers: undefined,
}


export default runtime
