import {validate,initial,readSave,writeSave,type Progress} from './save.ts'
import type {Game} from '@softn/game'
export function saveSlot(game:Game,standalone:boolean,onFail:(message:string,conflict:boolean)=>void){
 // The same opted-in project runs for humans. Only an isolated simulation,
 // a standalone island or an explicitly local journey skips the journal.
 let current=initial(),serial=Promise.resolve(),failed=false,local=standalone||game.headless||!!game.stats.local
 let status='',until=0,active=true,locked=false,revision=0
 let latest:Progress|null=null
 function error(e:unknown){
   if(!active)return
   failed=true;status='Save interrupted'
   const issue=typeof e==='object' && e!==null?e:null
   let message=issue && 'message' in issue && issue.message?String(issue.message):String(e)
   let conflict=false
   if(issue && 'current' in issue && issue.current){
     try{
       latest=validate(issue.current)
       conflict=true
     }catch(invalid){
       // Only offer Reload when the replacement checkpoint is usable.
       message=invalid instanceof Error?invalid.message:'Invalid save'
     }
   }
   onFail(message,conflict)
 }
 function commit(){
   const snapshot={...current}
   if(local)return Promise.resolve()
   status='Saving…'
   serial=serial.then(async()=>{
     if(!active||failed||local)return
     const record=await writeSave({...snapshot,revision})
     if(!active)return
     revision=current.revision=record.revision
     latest=record
     status='Saved  ✓';until=game.time+2
   }).catch(error)
   return serial
 }
 return {
  get data(){return current},
  get saved(){return latest},
  get status(){return local?'Session only':status==='Saved  ✓'&&game.time>until?'':status},
  get local(){return local},
  abandon(){active=false},
  resume(s:Progress){current=validate(s);revision=s.revision;failed=false},
  sessionOnly(){local=true;failed=false},
  async load(){
    try{
     latest=local?null:await readSave()
     if(!active)return false
     revision=latest?.revision||0
     return true
    }catch(e){error(e);return false}
  },
  commit,
  async travel(record:Progress,reason:string,refused:()=>void){
    if(locked||game.loadingLevel)return
    locked=true
    await serial
    if(!active||failed){locked=false;return}
    let ok:boolean
    try{ok=await game.travel(record.currentLevel,{record:JSON.stringify(validate({...record,revision})),reason,local,options:JSON.stringify(prefs)})}
    catch{ok=false}
    if(!ok&&active){locked=false;refused()}
  }
 }
}
import {prefs} from './ui.ts'
