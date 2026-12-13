import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

const hash=(value:string)=>crypto.createHash('sha256').update(value).digest('hex');
export function createFiveM(db:DatabaseSync){
  db.exec(`CREATE TABLE IF NOT EXISTS fivem_bridge(guild_id TEXT PRIMARY KEY,secret_hash TEXT NOT NULL,server_name TEXT NOT NULL DEFAULT '',players INTEGER NOT NULL DEFAULT 0,max_players INTEGER NOT NULL DEFAULT 0,last_seen TEXT);
  CREATE TABLE IF NOT EXISTS fivem_links(guild_id TEXT NOT NULL,discord_id TEXT NOT NULL,game_id TEXT NOT NULL,linked_at TEXT NOT NULL,PRIMARY KEY(guild_id,discord_id),UNIQUE(guild_id,game_id));
  CREATE TABLE IF NOT EXISTS fivem_codes(code_hash TEXT PRIMARY KEY,guild_id TEXT NOT NULL,discord_id TEXT NOT NULL,expires_at INTEGER NOT NULL);`);
  const status=(guildId:string)=>{
    const record=db.prepare('SELECT server_name,players,max_players,last_seen FROM fivem_bridge WHERE guild_id=?').get(guildId) as {server_name:string;players:number;max_players:number;last_seen:string|null}|undefined;
    return {configured:!!record,server_name:record?.server_name||'',players:record?.players||0,max_players:record?.max_players||0,last_seen:record?.last_seen||null,online:!!record?.last_seen&&Date.now()-new Date(record.last_seen).getTime()<90000,links:db.prepare('SELECT discord_id,game_id,linked_at FROM fivem_links WHERE guild_id=? ORDER BY linked_at DESC LIMIT 50').all(guildId)};
  };
  const rotate=(guildId:string)=>{
    const secret=crypto.randomBytes(32).toString('hex');
    db.prepare("INSERT INTO fivem_bridge(guild_id,secret_hash) VALUES(?,?) ON CONFLICT(guild_id) DO UPDATE SET secret_hash=excluded.secret_hash").run(guildId,hash(secret));
    return secret;
  };
  const authorized=(guildId:string,secret:string)=>{
    const record=db.prepare('SELECT secret_hash FROM fivem_bridge WHERE guild_id=?').get(guildId) as {secret_hash:string}|undefined;
    if(!record||!/^[0-9a-f]{64}$/.test(secret))return false;
    return crypto.timingSafeEqual(Buffer.from(record.secret_hash,'hex'),Buffer.from(hash(secret),'hex'));
  };
  const heartbeat=(guildId:string,input:Record<string,unknown>)=>{
    const players=input.players,max=input.max_players,name=input.server_name;
    if(!Number.isInteger(players)||!Number.isInteger(max)||Number(players)<0||Number(max)<0||Number(max)>2048||Number(players)>Number(max)||typeof name!=='string'||name.length>100)throw new Error('Status inválido.');
    db.prepare('UPDATE fivem_bridge SET players=?,max_players=?,server_name=?,last_seen=? WHERE guild_id=?').run(players as number,max as number,name,new Date().toISOString(),guildId);
  };
  const code=(guildId:string,discordId:string)=>{
    db.prepare('DELETE FROM fivem_codes WHERE expires_at<?').run(Date.now());
    db.prepare('DELETE FROM fivem_codes WHERE guild_id=? AND discord_id=?').run(guildId,discordId);
    const value=crypto.randomBytes(6).toString('hex').toUpperCase();
    db.prepare('INSERT INTO fivem_codes(code_hash,guild_id,discord_id,expires_at) VALUES(?,?,?,?)').run(hash(value),guildId,discordId,Date.now()+600000);
    return {code:value,expires_in:600};
  };
  const link=(guildId:string,input:Record<string,unknown>)=>{
    const value=input.code,gameId=input.game_id;
    if(typeof value!=='string'||!/^[0-9a-fA-F]{12}$/.test(value)||typeof gameId!=='string'||!/^\d{1,16}$/.test(gameId))throw new Error('Código ou ID inválido.');
    const record=db.prepare('SELECT discord_id,expires_at FROM fivem_codes WHERE code_hash=? AND guild_id=?').get(hash(value.toUpperCase()),guildId) as {discord_id:string;expires_at:number}|undefined;
    if(!record||record.expires_at<Date.now())throw new Error('Código inválido ou expirado.');
    const existing=db.prepare('SELECT discord_id FROM fivem_links WHERE guild_id=? AND game_id=?').get(guildId,gameId) as {discord_id:string}|undefined;
    if(existing&&existing.discord_id!==record.discord_id)throw new Error('Esse ID já está vinculado a outra conta Discord.');
    db.prepare('INSERT INTO fivem_links(guild_id,discord_id,game_id,linked_at) VALUES(?,?,?,?) ON CONFLICT(guild_id,discord_id) DO UPDATE SET game_id=excluded.game_id,linked_at=excluded.linked_at').run(guildId,record.discord_id,gameId,new Date().toISOString());
    db.prepare('DELETE FROM fivem_codes WHERE code_hash=?').run(hash(value.toUpperCase()));
    return {discord_id:record.discord_id,game_id:gameId};
  };
  const linked=(guildId:string,discordId:string)=>db.prepare('SELECT game_id,linked_at FROM fivem_links WHERE guild_id=? AND discord_id=?').get(guildId,discordId)||null;
  return {status,rotate,authorized,heartbeat,code,link,linked};
}
