import assert from 'assert/strict'
import path from 'path'
import rootOf, { joinIn } from '../src/rootOf.mjs'


//規格: sgud/rule/rulebook.md 之 TX-API-4(存放與讀取之資料夾於呼叫當時定案; Windows以外不依字面消去路徑中之'..')


describe('unit-rootOf', function() {

    it('R1 joinIn: Windows以外之資料夾含「..」段者以其原寫法接上名稱(「..」之前為目錄連結者, 系統由連結所指處往上, 先依字面消去會指到另一個資料夾); 不含者正規化', function() {
        //TX-API-4
        let p = (fd) => joinIn(fd, 'twexch', path.posix)
        assert.equal(p('/a/link/../b'), '/a/link/../b/twexch')
        assert.equal(p('/a/b/..'), '/a/b/../twexch')
        assert.equal(p('/../a'), '/../a/twexch')
        assert.equal(p('/a/b'), '/a/b/twexch')
        assert.equal(p('/a//b/./c/'), '/a/b/c/twexch')
        assert.equal(p('/a/..b/c..'), '/a/..b/c../twexch', '只有整段為「..」者算')
        assert.equal(p('/'), '/twexch')
    })

    it('R2 joinIn: Windows之資料夾一律正規化(系統本即先依字面消去「..」), 分隔符統一為反斜線', function() {
        //TX-API-4
        let p = (fd) => joinIn(fd, 'twexch', path.win32)
        assert.equal(p('C:\\a\\link\\..\\b'), 'C:\\a\\b\\twexch')
        assert.equal(p('C:/a/b/../c'), 'C:\\a\\c\\twexch')
        assert.equal(p('C:\\'), 'C:\\twexch')
        assert.equal(p('\\\\srv\\share\\x'), '\\\\srv\\share\\x\\twexch')
    })

    it('R3 rootOf: 相對路徑依呼叫當時之工作目錄得絕對路徑, 絕對路徑者與工作目錄無關', function() {
        //TX-API-4
        let cwd = process.cwd()
        assert.equal(rootOf('./data', 'twexch'), path.join(cwd, 'data', 'twexch'))
        assert.equal(rootOf('data/x', 'twexch'), path.join(cwd, 'data', 'x', 'twexch'))
        assert.equal(rootOf(path.join(cwd, 'x'), 'twexch'), path.join(cwd, 'x', 'twexch'))
        let r0 = rootOf('data', 'twexch')
        try {
            process.chdir(path.join(cwd, 'test'))
            assert.equal(rootOf('data', 'twexch'), path.join(cwd, 'test', 'data', 'twexch'))
            assert.equal(rootOf(cwd, 'twexch'), path.join(cwd, 'twexch'))
        }
        finally {
            process.chdir(cwd)
        }
        assert.equal(r0, path.join(cwd, 'data', 'twexch'))
    })

})
