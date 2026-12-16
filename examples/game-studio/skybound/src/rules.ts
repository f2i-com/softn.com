import type {Progress} from './save.ts'
export const parts:Record<string,number>={repair_coil_a:1,repair_coil_b:2,repair_patch:4}
export const names:Record<string,string>={
  repair_coil_a:'Quay coil',repair_coil_b:'Mill coil',repair_patch:'Sail patch',
  mara:'Mara',tavi:'Tavi',oren:'Oren',hull:'Airship',practice_bell:'Practice bell',
  quay_helm:'Helm',harbour_bell:'Harbour bell',bell_arch:'Arch bell',bell_feather:'Feather bell',
  bell_sun:'Sun bell',beacon_lens:'Beacon lens'
}
export const sequence=['bell_arch','bell_feather','bell_sun']
export const missing=(s:Progress)=>Object.keys(parts).filter(k=>!(s.parts&parts[k]))
export function targets(s:Progress){
 if(s.currentLevel==='bellspire'){
   if(s.beaconLit)return ['quay_helm']
   return [sequence[s.bellStep]||'beacon_lens']
 }
 if(s.beaconLit)return ['harbour_bell']
 return s.parts!==7?missing(s):[s.repaired?'quay_helm':'hull']
}
export function use(s:Progress,id:string){
 if(parts[id])s.parts|=parts[id]
 if(id==='practice_bell')s.lessonDone=true
 if(id==='hull'&&s.parts===7){s.repaired=true;s.checkpoint='ship'}
 if((id==='oren'||id==='quay_helm')&&s.repaired)s.hasChart=true
 if(s.currentLevel==='bellspire'){
   if(sequence.includes(id)&&s.bellStep<3){
     s.bellStep=id===sequence[s.bellStep]?s.bellStep+1:0
     if(s.bellStep===3)s.lessonDone=true
     s.checkpoint='chamber'
   }
   if(id==='beacon_lens'&&s.bellStep===3){s.beaconLit=true;s.checkpoint='lens'}
 }else if(id==='harbour_bell'&&s.beaconLit)s.finished=true
}
export function dialogue(id:string,s:Progress){
 if(s.beaconLit){
   if(id==='oren')return 'Look up. They followed you home.'
   if(id==='mara')return 'First cargo in a season. Fresh lemons, sailcloth, and a crate that’s purring.'
   return 'Hear that? The wind knows the way again. Give the harbour bell a turn.'
 }
 if(id==='mara')return s.repaired?'Hear those coils sing? Take her up.':s.parts===7?'Both coils and a patch! Wind them in at the stern.':
   'The mast will hold. The lift won’t. Find me two coils and a sail patch. Try the trolley, the mill and the orange awning.'
 if(id==='tavi')return s.lessonDone?'Sinder hears the little bells before the big ones. Watch him when you ask for help.':
   'Ring the practice bell by the loom. Listen for the answer behind the screen. Sinder will find it.'
 return s.repaired?'Three bells. Follow the marks on their rims. If you lose the tune, watch his ears.':
   'The last supply ship is circling in the mist. Help Mara get you airborne and I’ll mark the route.'
}
