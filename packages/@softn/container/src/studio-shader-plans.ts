// Persist only a list of known renderer variants. The browser owns native
// shader binaries. Descriptors and WGSL always come from the installed worker.
export const variants=['extract','reduce','present','lens','presentFine','lensFine','cloth','visibility'] as const;
export type ShaderVariant=typeof variants[number];

export interface ShaderPlan {
  read():Promise<ShaderVariant[]>;
  write(used:ShaderVariant[]):void;
  close():void;
}

const store='plans';
const maxPlans=64;

export function filterVariants(value:unknown):ShaderVariant[] {
  if(!Array.isArray(value) || value.length>variants.length)return [];
  return variants.filter(key=>value.includes(key));
}

/** Use the same host-selected, app-private namespace as model persistence.
 * A different worker build or canvas configuration starts a fresh plan. */
export class StudioShaderPlans implements ShaderPlan {
  private db?:IDBDatabase;
  private reading?:Promise<ShaderVariant[]>;
  private key?:string;
  private closed=false;

  constructor(private scope:string,private vendor:string,private post:boolean) {}

  read(){return this.reading??=this.lookup();}

  private async lookup():Promise<ShaderVariant[]> {
    if(this.closed || typeof indexedDB==='undefined' || !globalThis.crypto?.subtle)return [];
    const identity=JSON.stringify([1,this.scope,this.vendor,this.post]);
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(identity));
    this.key=Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
    if(this.closed)return [];
    const db=await new Promise<IDBDatabase|undefined>((resolve,reject)=>{
      const open=indexedDB.open('softn-studio-shaders',1);
      open.onupgradeneeded=()=>open.result.createObjectStore(store,{keyPath:'key'}).createIndex('used','used');
      open.onerror=()=>reject(open.error);
      open.onblocked=()=>{this.closed=true;resolve(undefined);};
      open.onsuccess=()=>{
        if(this.closed){open.result.close();resolve(undefined);return;}
        this.db=open.result;
        this.db.onversionchange=()=>this.close();
        resolve(this.db);
      };
    });
    if(!db || this.closed)return [];
    return new Promise((resolve,reject)=>{
      const request=db.transaction(store).objectStore(store).get(this.key!);
      request.onsuccess=()=>resolve(filterVariants(request.result?.variants));
      request.onerror=()=>reject(request.error);
    });
  }

  write(used:ShaderVariant[]) {
    if(!this.db || this.closed || !this.key)return;
    const tx=this.db.transaction(store,'readwrite');
    const plans=tx.objectStore(store);
    plans.put({key:this.key,used:Date.now(),variants:used});
    const request=plans.index('used').openKeyCursor(null,'prev');
    let count=1;
    request.onsuccess=()=>{
      const cursor=request.result;
      if(!cursor)return;
      if(cursor.primaryKey!==this.key && ++count>maxPlans)plans.delete(cursor.primaryKey);
      cursor.continue();
    };
  }

  close(){
    this.closed=true;
    this.db?.close();
    this.db=undefined;
  }
}
