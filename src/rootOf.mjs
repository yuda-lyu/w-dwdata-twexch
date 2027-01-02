import path from 'path'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'


//rootOf, 由opt.fdData與資料名稱組存放或讀取之資料夾之絕對路徑(內部使用)


/**
 * 組絕對路徑之資料夾fd內單一名稱name之路徑，本套件組此類路徑之單一寫法：Windows以外之fd含'..'者以其原寫法接上名稱，不以path.resolve、path.join組('..'之前為目錄連結者，系統由連結所指處往上，先依字面消去會指到另一個資料夾)；其餘以path.resolve。
 *
 * @function joinIn
 * @param {String} fd - 資料夾之絕對路徑
 * @param {String} name - 單一段之名稱
 * @param {Object} [pm=path] - 路徑模組(path.posix或path.win32，供測試指定平台)
 * @returns {String} 回傳絕對路徑
 */
let joinIn = (fd, name, pm = path) => {
    if (pm.sep === '/' && fd.split('/').includes('..')) {
        return `${fd}/${name}`
    }
    return pm.resolve(fd, name)
}


/**
 * 存放或讀取之資料夾<fdData>/<name>之絕對路徑。於各入口之同步段呼叫：相對路徑依當時之工作目錄定案，使用端其後改變工作目錄不影響寫讀之位置。
 *
 * @function rootOf
 * @param {String} fdData - 已檢測之opt.fdData
 * @param {String} name - 已檢測之資料名稱(單一段之檔名)
 * @returns {String} 回傳絕對路徑
 */
let rootOf = (fdData, name) => joinIn(fsGetAbsPath(fdData), name)


export { joinIn }
export default rootOf
