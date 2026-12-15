import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import mysql from 'mysql2/promise';
import { validateEndpoint } from './fivem-status.js';

type Config={host:string;port:number;username:string;database_name:string;framework:'vrp'|'creative';tls:boolean};
type Row={guild_id:string;encrypted:string;updated_at:string;tested_at:string|null;test_ok:number|null};
export function createDatabaseConnections(db:DatabaseSync){
  db.exec('CREATE TABLE IF NOT EXISTS city_database(guild_id TEXT PRIMARY KEY,encrypted TEXT NOT NULL,updated_at TEXT NOT NULL,tested_at TEXT,test_ok INTEGER)');
  function key(){const value=process.env.DATABASE_ENCRYPTION_KEY||'';if(!/^[0-9a-fA-F]{64}$/.test(value))throw new Error('Configure DATABASE_ENCRYPTION_KEY com 64 caracteres hexadecimais na Discloud.');return Buffer.from(value,'hex');}
  const ready=()=>/^[0-9a-fA-F]{64}$/.test(process.env.DATABASE_ENCRYPTION_KEY||'');
  const row=(id:string)=>db.prepare('SELECT * FROM city_database WHERE guild_id=?').get(id) as Row|undefined;
  function decrypt(id:string,value:string):Config&{password:string}{const [iv,tag,data]=value.split('.');const cipher=crypto.createDecipheriv('aes-256-gcm',key(),Buffer.from(iv,'hex'));cipher.setAAD(Buffer.from(id));cipher.setAuthTag(Buffer.from(tag,'hex'));return JSON.parse(Buffer.concat([cipher.update(Buffer.from(data,'hex')),cipher.final()]).toString());}
  const get=(id:string)=>{const saved=row(id);if(!saved)return {configured:false,encryption_ready:ready()};let stored:Config&{password:string};try{stored=decrypt(id,saved.encrypted);}catch{throw new Error('Não foi possível ler a conexão. Confira a chave de criptografia original.');}const {password,...config}=stored;return {configured:true,encryption_ready:ready(),config,password_saved:!!password,updated_at:saved.updated_at,tested_at:saved.tested_at,test_ok:saved.test_ok===null?null:!!saved.test_ok};};
  const save=(id:string,input:Record<string,unknown>)=>{
    const {host,port}=validateEndpoint(input.host,input.port);
    for(const name of ['username','database_name'] as const)if(typeof input[name]!=='string'||!(input[name] as string).trim()||(input[name] as string).length>128)throw new Error('Preencha usuário e nome do banco (até 128 caracteres).');
    if(!['vrp','creative'].includes(String(input.framework))||typeof input.tls!=='boolean'||typeof input.password!=='string'||input.password.length>1024)throw new Error('Configuração inválida.');
    const previous=row(id);const password=input.password||(previous?decrypt(id,previous.encrypted).password:'');if(!password)throw new Error('Informe a senha do usuário do banco.');
    const payload={host,port,username:(input.username as string).trim(),database_name:(input.database_name as string).trim(),framework:input.framework,tls:input.tls,password};
    const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key(),iv);cipher.setAAD(Buffer.from(id));const encrypted=Buffer.concat([cipher.update(JSON.stringify(payload),'utf8'),cipher.final()]);
    db.prepare('INSERT INTO city_database(guild_id,encrypted,updated_at) VALUES(?,?,?) ON CONFLICT(guild_id) DO UPDATE SET encrypted=excluded.encrypted,updated_at=excluded.updated_at,tested_at=NULL,test_ok=NULL').run(id,[iv.toString('hex'),cipher.getAuthTag().toString('hex'),encrypted.toString('hex')].join('.'),new Date().toISOString());
  };
  const pending=new Set<string>(),lastTest=new Map<string,number>();
  async function test(id:string){
    if(pending.has(id)||Date.now()-(lastTest.get(id)||0)<30000)throw new Error('Aguarde 30 segundos entre os testes.');
    const saved=row(id);if(!saved)throw new Error('Salve a conexão primeiro.');
    const c=decrypt(id,saved.encrypted);validateEndpoint(c.host,c.port);pending.add(id);lastTest.set(id,Date.now());
    let connection:mysql.Connection|undefined;let deadline:ReturnType<typeof setTimeout>|undefined;
    try{
      const connect=mysql.createConnection({host:c.host,port:c.port,user:c.username,password:c.password,database:c.database_name,connectTimeout:7000,multipleStatements:false,enableKeepAlive:false,infileStreamFactory:()=>{throw new Error('Local infile disabled');},...(c.tls?{ssl:{rejectUnauthorized:true}}:{})});
      let expired=false;
      connect.then(conn=>{if(expired)conn.destroy();}).catch(()=>{});
      connection=await Promise.race([connect,new Promise<never>((_,reject)=>{deadline=setTimeout(()=>{expired=true;reject(new Error('CONNECTION_TIMEOUT'));},10000);})]);
      if(deadline)clearTimeout(deadline);
      const result=await connection.query({sql:'SELECT 1 AS connection_ok, DATABASE() AS database_name',timeout:5000});
      if(!Array.isArray(result[0]))throw new Error('INVALID_RESPONSE');
      db.prepare('UPDATE city_database SET tested_at=?,test_ok=1 WHERE guild_id=? AND encrypted=?').run(new Date().toISOString(),id,saved.encrypted);
      return {ok:true,message:'Conexão confirmada: servidor acessível, autenticação aceita e banco selecionado.'};
    }catch(e){
      db.prepare('UPDATE city_database SET tested_at=?,test_ok=0 WHERE guild_id=? AND encrypted=?').run(new Date().toISOString(),id,saved.encrypted);
      const code=(e as {code?:string}).code||'';
      const message=code==='ER_ACCESS_DENIED_ERROR'?'Autenticação recusada. Confira usuário, senha e permissão de acesso remoto.':code==='ER_BAD_DB_ERROR'?'Banco não encontrado. Confira o nome informado.':code==='ER_DBACCESS_DENIED_ERROR'?'O usuário não possui acesso ao banco informado.':/SSL|TLS|CERT/.test(code)?'Falha na conexão TLS. Confira o certificado do servidor MySQL.':'Não foi possível conectar. Confira IP, porta TCP, firewall e configuração TLS.';
      return {ok:false,message};
    }finally{if(deadline)clearTimeout(deadline);connection?.destroy();pending.delete(id);}
  }
  return {get,save,test};
}
