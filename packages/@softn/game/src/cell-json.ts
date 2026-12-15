import type {GameNode,PolygonMesh} from './project';

// Whitespace is the only addition to the archive format. Older players and
// the editor can still parse the entire file as a normal JSON array. A raw
// newline cannot occur inside a string produced by JSON.stringify.
const parseThreshold=16*1024;
const open='[\t\n',close='\n]',separator=',\n\n';
const chunkSize=128;
const maxChunks=8192/chunkSize;

export function needsDecode(text:string) {
  return text.length>=parseThreshold || text.startsWith(open);
}

function rows(values:number[][]) {
  const groups:string[]=[];
  for(let i=0;i<values.length;i+=chunkSize)
    groups.push(JSON.stringify(values.slice(i,i+chunkSize)).slice(1,-1));
  return '[\n'+groups.join(',\n')+'\n]';
}

function record(node:GameNode) {
  if(!node.mesh || (node.mesh.vertices.length<=chunkSize && node.mesh.faces.length<=chunkSize))
    return JSON.stringify(node);
  const {mesh,...rest}=node;
  const {vertices,faces,...extra}=mesh;
  // Keep the original field values, including any extra mesh metadata.
  const header=JSON.stringify({...rest,mesh:extra}).slice(0,-2);
  const prefix=header.endsWith('{') ? header : header+',';
  return prefix+'"vertices":'+rows(vertices)+',"faces":'+rows(faces)+'}}';
}

export function encodeCell(nodes:GameNode[]) {
  const records=nodes.map(record);
  if(records.length<64 && !records.some(line=>line.includes('\n')) &&
    records.reduce((n,line)=>n+line.length+1,1)<parseThreshold)return '['+records.join(',')+']';
  return open+records.join(separator)+close;
}

// Move JSON parsing off the update that issued the read. Parse one record
// or one block of mesh rows at a time, retaining native number/string handling.
export class CellDecoder {
  private records?:string[];
  private readonly nodes:GameNode[]=[];
  private mesh?:{node:GameNode;lines:string[];index:number;divider:number};

  constructor(private text:string,private count:number) {}

  step():GameNode[]|undefined {
    if(!this.records) {
      if(!this.text.startsWith(open) || !this.text.endsWith(close)) {
        const nodes=JSON.parse(this.text);
        if(!Array.isArray(nodes) || nodes.length!==this.count)throw new Error('Cell does not match its world index.');
        return nodes;
      }
      this.records=this.text.slice(open.length,-close.length).split(separator,this.count+1);
      this.text='';
      if(this.records.length!==this.count)throw new Error('Cell does not match its world index.');
    }
    if(!this.mesh) {
      const record=this.records[this.nodes.length];
      if(!record.includes('\n')) {
        this.nodes.push(JSON.parse(record));
        return this.nodes.length===this.count ? this.nodes : undefined;
      }
      // Two arrays of at most 8,192 rows, with a header, divider and footer.
      const lines=record.split('\n',2*maxChunks+4);
      const divider=lines.indexOf('],"faces":[');
      if(!lines[0].endsWith('"vertices":[') || divider<2 || divider>maxChunks+1 ||
         lines.length-divider<3 || lines.length-divider>maxChunks+2 || lines[lines.length-1]!==']}}')
        throw new Error('Invalid streamed polygon data.');
      const node=JSON.parse(lines[0]+lines[divider]+']}}') as GameNode;
      this.mesh={node,lines,index:1,divider};
    }
    const {node,lines,index,divider}=this.mesh;
    const points=index<divider;
    const end=points ? divider : lines.length-1;
    const line=lines[index],more=index+1<end;
    if(more && !line.endsWith(','))throw new Error('Incomplete streamed polygon data.');
    const block=JSON.parse('['+(more ? line.slice(0,-1) : line)+']');
    if(!block.length || block.length>chunkSize)throw new Error('Invalid polygon block size.');
    const mesh=node.mesh as PolygonMesh;
    const output:number[][]=points ? mesh.vertices : mesh.faces;
    for(const row of block)output.push(row);
    if(more)this.mesh.index++;
    else if(points)this.mesh.index=divider+1;
    else {
      this.nodes.push(node);
      this.mesh=undefined;
      if(this.nodes.length===this.count)return this.nodes;
    }
  }
}
