/** Studio projects keep embedded archives in base64. Exports store them as binary files. */
export type LevelLink = { id:string; name:string } & (
  { bundle:string; url?:never; sha256?:never } | { url:string; sha256:string; bundle?:never }
);
export type PlayerStats = Record<string,number|string|boolean>;
export interface LevelState {
  playerId:string;
  totalScore:number;
  stats:PlayerStats;
  from:string;
}
export interface LevelSession {
  id:string;
  levels:{id:string;name:string}[];
  state?:LevelState;
  open(id:string,state:LevelState):void|Promise<void>;
  error?(reason:string):void;
}
export const maxLevelBytes=16*1024*1024;
export const levelIdPattern=/^[a-z][a-z0-9_-]{0,39}$/;

export function validateLevels(links:LevelLink[]) {
  if(!Array.isArray(links) || links.length>24)throw new Error('A game may link up to 24 levels.');
  const ids=new Set(['home']);
  let size=0;
  for(const link of links) {
    if(!link || typeof link.id!=='string' || !levelIdPattern.test(link.id) || ids.has(link.id) ||
      typeof link.name!=='string' || !link.name.trim() || link.name.length>80)
      throw new Error('Use a unique lowercase level ID starting with a letter. Home is reserved.');
    ids.add(link.id);
    if(link.bundle!==undefined) {
      if(typeof link.bundle!=='string' || link.url!==undefined || link.sha256!==undefined ||
        !link.bundle.startsWith('UEsD') || link.bundle.length>Math.ceil(maxLevelBytes/3)*4 ||
        link.bundle.length%4 || /[^a-zA-Z0-9+/=]/.test(link.bundle))throw new Error('Choose a Game Studio .softn file up to 16 MiB.');
      size+=link.bundle.length;
    } else {
      if(typeof link.url!=='string' || link.url.length>2048 || typeof link.sha256!=='string' || !/^[a-f0-9]{64}$/.test(link.sha256))
        throw new Error('Please supply an HTTPS address and the SHA-256 of the published .softn file.');
      const url=new URL(link.url);
      if(url.protocol!=='https:' || url.username || url.password || url.hash || !url.hostname || url.hostname.includes('*'))
        throw new Error('Use an HTTPS address without a password or fragment.');
    }
  }
  if(size>64*1024*1024)throw new Error('Embedded levels exceed 48 MiB. Link large levels by HTTPS.');
}

/** Copy only bounded data. Never transfer objects, closures, renderer handles or input state. */
export function levelState(playerId:string,totalScore:number,stats:PlayerStats,from:string):LevelState {
  if(typeof playerId!=='string' || !playerId || playerId.length>100 || !Number.isFinite(totalScore) ||
    typeof from!=='string' || !levelIdPattern.test(from) || !stats || typeof stats!=='object' || Array.isArray(stats))
    throw new Error('Invalid player state.');
  const copy:PlayerStats=Object.create(null);
  for(const [key,value] of Object.entries(stats)) {
    if(!/^[a-zA-Z][\w.-]{0,47}$/.test(key) || key==='constructor' || key==='prototype' ||
       !(typeof value==='boolean' || Number.isFinite(value) || (typeof value==='string' && value.length<=512)))
      throw new Error('Use short stat names and finite numbers, booleans or short strings.');
    copy[key]=value;
  }
  const result={playerId,totalScore,stats:copy,from};
  if(Object.keys(copy).length>128 || JSON.stringify(result).length>8192)throw new Error('Player state exceeds the level transfer limit.');
  return result;
}
