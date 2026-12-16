import {session} from './browser.mjs'
import {dist} from '../tools/studio.mjs'
const {browser,open}=await session({recordVideo:{dir:dist+'lab'}})
try{
 const a=await open('Rooms')
 await a.wait('Steer')
 await a.key.down('d')
 await a.wait('Cross')
 await a.key.up('d')
 await a.shot('steer')
 await a.key.press('e')
 await a.wait('Saved 8')
 await a.page.waitForTimeout(600)
 await a.page.close()
 const b=await open('Rooms')
 await b.wait('Resumed 8')
 await b.key.press('e')
 await b.wait('Home 8')
 await b.shot('return')
 await b.page.close()
}finally{await browser.close()}
