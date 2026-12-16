import {createServer} from 'vite'
import {fileURLToPath} from 'node:url'
import {mkdirSync} from 'node:fs'
export const root=fileURLToPath(new URL('../',import.meta.url))
export const dist=root+'dist/'
mkdirSync(dist,{recursive:true})
export async function studio(fn){
  const before=process.cwd()
  process.chdir(fileURLToPath(new URL('../../../../apps/softn-game/',import.meta.url)))
  let vite
  try {
    vite=await createServer({server:{middlewareMode:true,watch:null,hmr:false},optimizeDeps:{noDiscovery:true,include:[]},appType:'custom'})
    return await fn(await vite.ssrLoadModule('/src/bundle.ts'))
  }finally{await vite?.close();process.chdir(before)}
}
