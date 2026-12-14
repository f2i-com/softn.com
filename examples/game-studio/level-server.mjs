// Run behind a public HTTPS reverse proxy. Publish only files you intend to share.
// node level-server.mjs ./Wildlight-Ridge.softn ./Other-Map.softn
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {readFileSync,statSync} from 'node:fs';
import {basename} from 'node:path';

const levels=new Map();
for(const file of process.argv.slice(2)) {
  const key='/levels/'+basename(file);
  if(!/^\/levels\/[a-z0-9_-]+\.softn$/i.test(key) || levels.has(key) || statSync(file).size>16*1024*1024)
    throw new Error('Use unique .softn filenames with letters, numbers, underscores and dashes up to 16 MiB each.');
  const data=readFileSync(file);
  const hash=createHash('sha256').update(data).digest('hex');
  levels.set(key,{data,hash});
  console.log(key,hash);
}
if(!levels.size)throw new Error('Provide at least one exported .softn filename.');
createServer((request,response)=>{
  const level=levels.get(request.url);
  response.setHeader('Access-Control-Allow-Origin','*');
  response.setHeader('X-Content-Type-Options','nosniff');
  if(!level){response.writeHead(404);response.end();return;}
  if(request.method!=='GET' && request.method!=='HEAD'){
    response.writeHead(405,{Allow:'GET, HEAD'});response.end();return;
  }
  response.writeHead(200,{
    'Content-Type':'application/octet-stream',
    'Content-Length':level.data.length,
    'Cache-Control':'no-cache',
    ETag:'"'+level.hash+'"',
  });
  response.end(request.method==='HEAD'?undefined:level.data);
}).listen(Number(process.env.PORT || 8134),'127.0.0.1',function(){
  console.log('Listening on 127.0.0.1 port',this.address().port);
});
