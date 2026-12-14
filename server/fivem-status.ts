import http from 'node:http';
import { isIPv4 } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';

export function validateEndpoint(host:unknown,port:unknown){
  if(typeof host!=='string'||!isIPv4(host))throw new Error('Informe um endereço IPv4 público válido.');
  const [a,b]=host.split('.').map(Number);
  if(a===0||a===10||a===127||a>=224||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&(b===168||b===0||b===2))||(a===100&&b>=64&&b<=127)||(a===198&&(b===18||b===19||b===51))||(a===203&&b===0))throw new Error('Use o IP público da VPS. Endereços internos ou reservados não são aceitos.');
  if(!Number.isInteger(port)||Number(port)<1024||Number(port)>65535)throw new Error('Informe uma porta entre 1024 e 65535.');
  return {host,port:Number(port)};
}
function json(host:string,port:number,path:string):Promise<unknown>{
  return new Promise((resolve,reject)=>{
    const req=http.get({host,port,path,timeout:5000,headers:{Accept:'application/json'}},res=>{
      if(res.statusCode!==200){res.resume();reject(new Error('Status indisponível'));return;}
      let raw='';res.setEncoding('utf8');res.on('data',chunk=>{raw+=chunk;if(raw.length>1048576)req.destroy(new Error('Resposta muito grande'));});
      res.on('end',()=>{try{resolve(JSON.parse(raw));}catch{reject(new Error('Resposta inválida'));}});res.on('error',reject);
    });
    req.setTimeout(5000,()=>req.destroy(new Error('Tempo esgotado')));const deadline=setTimeout(()=>req.destroy(new Error('Tempo esgotado')),6000);req.on('close',()=>clearTimeout(deadline));req.on('error',reject);
  });
}
export function createServerStatus(db:DatabaseSync){
  db.exec(`CREATE TABLE IF NOT EXISTS fivem_endpoint(guild_id TEXT PRIMARY KEY,host TEXT NOT NULL,port INTEGER NOT NULL,players INTEGER,max_players INTEGER,server_name TEXT,last_checked TEXT,last_success TEXT,error TEXT);`);
  type Row={guild_id:string;host:string;port:number;players:number|null;max_players:number|null;server_name:string|null;last_checked:string|null;last_success:string|null;error:string|null};
  const read=(id:string)=>db.prepare('SELECT * FROM fivem_endpoint WHERE guild_id=?').get(id) as Row|undefined;
  const running=new Map<string,Promise<void>>();
  async function query(id:string){
    const row=read(id);if(!row)return;
    const checked=new Date().toISOString();
    try{
      validateEndpoint(row.host,row.port);
      const players=await json(row.host,row.port,'/players.json');
      if(!Array.isArray(players)||players.length>2048)throw new Error('Resposta inválida');
      const info=await json(row.host,row.port,'/info.json').catch(()=>null) as {vars?:Record<string,unknown>}|null;
      const rawMax=info?.vars?.sv_maxClients??info?.vars?.sv_maxclients;const max=Number(rawMax);
      const name=String(info?.vars?.sv_projectName||'Servidor FiveM').slice(0,100);
      db.prepare('UPDATE fivem_endpoint SET players=?,max_players=?,server_name=?,last_checked=?,last_success=?,error=NULL WHERE guild_id=? AND host=? AND port=?').run(players.length,Number.isInteger(max)&&max>=players.length&&max<=2048?max:null,name,checked,checked,id,row.host,row.port);
    }catch{
      db.prepare('UPDATE fivem_endpoint SET error=?,last_checked=? WHERE guild_id=? AND host=? AND port=?').run('Sem conexão. Confira o IP, a porta TCP e a disponibilidade de players.json.',checked,id,row.host,row.port);
    }
  }
  const poll=(id:string)=>{const existing=running.get(id);if(existing)return existing;const promise=query(id).finally(()=>running.delete(id));running.set(id,promise);return promise;};
  const get=(id:string)=>{const row=read(id);return row?{...row,online:!row.error&&!!row.last_success&&Date.now()-Date.parse(row.last_success)<120000}:null;};
  const save=(id:string,input:Record<string,unknown>)=>{if(running.has(id))throw new Error('Consulta em andamento. Aguarde alguns segundos.');const {host,port}=validateEndpoint(input.host,input.port);db.prepare('INSERT INTO fivem_endpoint(guild_id,host,port) VALUES(?,?,?) ON CONFLICT(guild_id) DO UPDATE SET host=excluded.host,port=excluded.port,players=NULL,max_players=NULL,server_name=NULL,last_checked=NULL,last_success=NULL,error=NULL').run(id,host,port);};
  const timer=setInterval(()=>{for(const row of db.prepare('SELECT guild_id FROM fivem_endpoint').all() as {guild_id:string}[])void poll(row.guild_id);},60000);timer.unref();
  for(const row of db.prepare('SELECT guild_id FROM fivem_endpoint').all() as {guild_id:string}[])void poll(row.guild_id);
  return {get,save,poll};
}
