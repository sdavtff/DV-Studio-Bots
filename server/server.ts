import 'dotenv/config';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createTickets } from './tickets.js';
import { createFiveM } from './fivem.js';
import { createServerStatus } from './fivem-status.js';
import { createDatabaseConnections } from './database.js';

type DiscordUser = { id: string; username: string; global_name: string | null; avatar: string | null };
type Guild = { id: string; name: string; icon: string | null; owner: boolean; permissions: string };
type Session = { user: DiscordUser; accessToken: string; expires: number; csrf: string };
type Pending = { verifier: string; expires: number };
const origin = (process.env.PUBLIC_ORIGIN || 'http://localhost:8080').replace(/\/$/, '');
const clientId = process.env.DISCORD_CLIENT_ID || '';
const clientSecret = process.env.DISCORD_CLIENT_SECRET || '';
const redirectUri = `${origin}/auth/callback`;
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const dataDir = path.resolve(process.env.DATA_DIR || './data');
fs.mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'dvstudio.sqlite'));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS settings (guild_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, actor_id TEXT NOT NULL, actor_name TEXT NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS staff (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('viewer','editor')), PRIMARY KEY(guild_id,user_id));`);
const tickets = createTickets(db);
const fivem = createFiveM(db);
const serverStatus = createServerStatus(db);
const cityDatabase = createDatabaseConnections(db);

const sessions = new Map<string, Session>();
const pending = new Map<string, Pending>();
const token = () => crypto.randomBytes(32).toString('base64url');
const cookie = (key:string,value:string,maxAge:number) => `${key}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${origin.startsWith('https:') ? '; Secure' : ''}`;
const cookies = (req:IncomingMessage) => Object.fromEntries((req.headers.cookie || '').split(';').map(x=>x.trim().split('=')).filter(x=>x.length===2));
const json = (res:ServerResponse,status:number,body:unknown) => { res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}); res.end(JSON.stringify(body)); };
const go = (res:ServerResponse,where:string,extra?:string) => {res.writeHead(302,{'Location':where,...(extra?{'Set-Cookie':extra}:{}) ,'Cache-Control':'no-store'});res.end();};
const error = (res:ServerResponse,status:number,message:string) => json(res,status,{error:message});
const getSession = (req:IncomingMessage) => {const id=cookies(req).dv_session; const s=id && sessions.get(id); if(!s||s.expires<Date.now()){if(id)sessions.delete(id);return null;}return s;};
const managed = (g:Guild) => g.owner || (BigInt(g.permissions) & (8n|32n))!==0n;
const guildRole = (g:Guild,userId:string) => managed(g)?(g.owner?'owner':'admin'):(db.prepare('SELECT role FROM staff WHERE guild_id=? AND user_id=?').get(g.id,userId) as {role:string}|undefined)?.role||null;
const safeId = (id:string) => /^\d{15,22}$/.test(id);
const media = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'} as Record<string,string>;

async function discord<T>(endpoint:string,accessToken:string):Promise<T>{
  const response=await fetch(`https://discord.com/api/v10${endpoint}`,{headers:{Authorization:`Bearer ${accessToken}`},signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error(`Discord API ${response.status}`);
  return response.json() as Promise<T>;
}
async function guilds(s:Session){return discord<Guild[]>('/users/@me/guilds',s.accessToken);}
async function guildAccess(req:IncomingMessage,res:ServerResponse,id:string,minimum:'viewer'|'editor'|'admin'){
  const s=getSession(req);if(!s){error(res,401,'Entre com o Discord para continuar.');return null;}
  if(!safeId(id)){error(res,400,'Servidor inválido.');return null;}
  try{
    const g=(await guilds(s)).find(x=>x.id===id);
    if(!g){error(res,403,'Você não pertence a este servidor.');return null;}
    const role=guildRole(g,s.user.id);
    const levels:Record<string,number>={viewer:1,editor:2,admin:3,owner:4};
    if(!role||levels[role]<levels[minimum]){error(res,403,'Permissão insuficiente.');return null;}
    return {s,g,role};
  }catch{error(res,502,'Não foi possível confirmar sua permissão no Discord. Tente novamente.');return null;}
}
function verifyWrite(req:IncomingMessage,res:ServerResponse,s:Session){
  if(req.headers.origin!==origin || req.headers['x-csrf-token']!==s.csrf){error(res,403,'Requisição não autorizada.');return false;}return true;
}
async function body(req:IncomingMessage){
  let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>10000)throw new Error('Corpo muito grande');}return JSON.parse(raw) as Record<string,unknown>;
}
function audit(guildId:string,s:Session,action:string,details:string){db.prepare('INSERT INTO audit (guild_id,actor_id,actor_name,action,details,created_at) VALUES (?,?,?,?,?,?)').run(guildId,s.user.id,s.user.global_name||s.user.username,action,details,new Date().toISOString());}

const server=http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url||'/',origin);
    const pathname=url.pathname;
    // Keep OAuth cookies and API requests on the configured public origin.
    const configuredHost=new URL(origin).host;
    const alternateHost=configuredHost.startsWith('www.')?configuredHost.slice(4):`www.${configuredHost}`;
    if(req.headers.host===alternateHost&&(req.method==='GET'||req.method==='HEAD')){go(res,origin+url.pathname+url.search);return;}

    if(pathname==='/auth/login' && req.method==='GET'){
      if(!clientId||!clientSecret){go(res,'/painel?erro=configuracao');return;}
      const state=token(),verifier=token();pending.set(state,{verifier,expires:Date.now()+600000});
      const challenge=crypto.createHash('sha256').update(verifier).digest('base64url');
      const q=new URLSearchParams({client_id:clientId,response_type:'code',redirect_uri:redirectUri,scope:'identify guilds',state,code_challenge:challenge,code_challenge_method:'S256'});
      go(res,`https://discord.com/oauth2/authorize?${q}`,cookie('dv_state',state,600));return;
    }
    if(pathname==='/auth/callback' && req.method==='GET'){
      const state=url.searchParams.get('state')||'',record=pending.get(state);pending.delete(state);
      if(!state||cookies(req).dv_state!==state||!record||record.expires<Date.now()||!url.searchParams.get('code')||url.searchParams.get('iss') && url.searchParams.get('iss')!=='https://discord.com'){
        go(res,'/painel?erro=login',cookie('dv_state','',0));return;
      }
      const form=new URLSearchParams({client_id:clientId,client_secret:clientSecret,grant_type:'authorization_code',code:url.searchParams.get('code')!,redirect_uri:redirectUri,code_verifier:record.verifier});
      const response=await fetch('https://discord.com/api/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:form,signal:AbortSignal.timeout(10000)});
      if(!response.ok){go(res,'/painel?erro=login');return;}
      const t=await response.json() as {access_token:string;expires_in:number};
      const user=await discord<DiscordUser>('/users/@me',t.access_token);
      const sid=token();sessions.set(sid,{user,accessToken:t.access_token,expires:Date.now()+Math.min(t.expires_in*1000,86400000),csrf:token()});
      go(res,'/painel',cookie('dv_session',sid,Math.min(t.expires_in,86400)));return;
    }
    if(pathname==='/auth/logout' && req.method==='POST'){
      const s=getSession(req);if(!s||!verifyWrite(req,res,s))return;
      sessions.delete(cookies(req).dv_session);res.writeHead(204,{'Set-Cookie':cookie('dv_session','',0)});res.end();return;
    }
    if(pathname==='/api/session' && req.method==='GET'){
      const s=getSession(req);if(!s){json(res,200,{authenticated:false,configured:!!(clientId&&clientSecret)});return;}
      try{const all=await guilds(s);json(res,200,{authenticated:true,user:s.user,csrf:s.csrf,bot_connected:tickets.connected(),player_guilds:all.filter(g=>tickets.installed(g.id)).map(g=>({id:g.id,name:g.name,link:fivem.linked(g.id,s.user.id)})),guilds:all.map(g=>({...g,role:guildRole(g,s.user.id),bot_installed:tickets.installed(g.id),can_install:managed(g),install_url:managed(g)&&clientId?`https://discord.com/oauth2/authorize?${new URLSearchParams({client_id:clientId,scope:'bot applications.commands',permissions:'268504080',guild_id:g.id,disable_guild_select:'true'})}`:null})).filter(g=>g.role)});}
      catch(e){if(String(e).includes('Discord API 401')){sessions.delete(cookies(req).dv_session);json(res,200,{authenticated:false,configured:true});}else error(res,502,'Não foi possível carregar seus servidores. Tente novamente.');}return;
    }
    const bridgeRoute=pathname.match(/^\/api\/bridge\/(\d{15,22})\/(heartbeat|link)$/);
    if(bridgeRoute){
      const [,id,action]=bridgeRoute,secret=req.headers.authorization?.match(/^Bearer ([0-9a-f]{64})$/)?.[1]||'';
      if(req.method!=='POST'){error(res,405,'Método não permitido.');return;}
      if(!fivem.authorized(id,secret)){error(res,401,'Credencial inválida.');return;}
      try{const input=await body(req);if(action==='heartbeat'){fivem.heartbeat(id,input);json(res,200,{ok:true});}else{json(res,200,{ok:true,link:fivem.link(id,input)});} }
      catch(e){error(res,400,(e as Error).message);}return;
    }
    if(pathname==='/api/player/link-code'&&req.method==='POST'){
      const s=getSession(req);if(!s){error(res,401,'Entre com o Discord.');return;}
      if(!verifyWrite(req,res,s))return;
      try{const input=await body(req),id=input.guild_id;if(typeof id!=='string'||!safeId(id)||!(await guilds(s)).some(g=>g.id===id)||!tickets.installed(id)){error(res,403,'Servidor não disponível para vínculo.');return;}json(res,200,fivem.code(id,s.user.id));}
      catch{error(res,502,'Não foi possível criar o código.');}return;
    }
    const databaseRoute=pathname.match(/^\/api\/guilds\/(\d{15,22})\/database(?:\/(test))?$/);
    if(databaseRoute){
      const [,id,action]=databaseRoute;const access=await guildAccess(req,res,id,'admin');if(!access)return;
      try{
        if(req.method==='GET'&&!action){json(res,200,cityDatabase.get(id));return;}
        if(!verifyWrite(req,res,access.s))return;
        if(req.method==='PATCH'&&!action){cityDatabase.save(id,await body(req));audit(id,access.s,'Banco da cidade configurado','Credenciais de conexão atualizadas.');json(res,200,{ok:true});return;}
        if(req.method==='POST'&&action==='test'){const result=await cityDatabase.test(id);audit(id,access.s,'Conexão MySQL testada',result.ok?'Teste bem-sucedido.':'Conexão não confirmada.');json(res,200,result);return;}
        error(res,405,'Método não permitido.');
      }catch(e){error(res,400,(e as Error).message);}return;
    }
    const fivemRoute=pathname.match(/^\/api\/guilds\/(\d{15,22})\/fivem(?:\/(rotate|endpoint))?$/);
    if(fivemRoute){
      const [,id,action]=fivemRoute;
      const access=await guildAccess(req,res,id,action?'admin':'viewer');if(!access)return;
      if(req.method==='GET'&&!action){json(res,200,{...fivem.status(id),endpoint:serverStatus.get(id)});return;}
      if(req.method==='PATCH'&&action==='endpoint'){
        if(!verifyWrite(req,res,access.s))return;
        try{serverStatus.save(id,await body(req));await serverStatus.poll(id);audit(id,access.s,'Status FiveM configurado','IP e porta do servidor atualizados.');json(res,200,{ok:true,endpoint:serverStatus.get(id)});}catch(e){error(res,400,(e as Error).message);}return;
      }
      if(req.method==='POST'&&action==='rotate'){
        if(!verifyWrite(req,res,access.s))return;
        const secret=fivem.rotate(id);audit(id,access.s,'Chave FiveM gerada','Credencial da ponte FiveM renovada.');json(res,200,{secret});return;
      }
      error(res,405,'Método não permitido.');return;
    }
    const moderationRoute=pathname.match(/^\/api\/guilds\/(\d{15,22})\/moderation(?:\/(warnings))?$/);
    if(moderationRoute){
      const [,id,resource]=moderationRoute;
      const access=await guildAccess(req,res,id,req.method==='GET'?'viewer':'admin');if(!access)return;
      if(req.method==='GET'&&!resource){json(res,200,{config:tickets.moderation.config(id),warnings:tickets.moderation.list(id),bot_connected:tickets.connected()});return;}
      if(!verifyWrite(req,res,access.s))return;
      try{
        if(req.method==='PATCH'&&!resource){tickets.moderation.save(id,await body(req));audit(id,access.s,'Moderação configurada','Cargo da equipe e canal de registros atualizados.');json(res,200,{ok:true});return;}
        if(req.method==='POST'&&resource==='warnings'){
          const input=await body(req);if(!Number.isSafeInteger(input.id)||Number(input.id)<1)throw new Error('Advertência inválida.');
          tickets.moderation.revoke(id,input.id as number,access.s.user.id);audit(id,access.s,'Advertência anulada',`Advertência #${input.id}`);json(res,200,{ok:true});return;
        }
      }catch(e){error(res,400,(e as Error).message);return;}
      error(res,405,'Método não permitido.');return;
    }
    const whitelistRoute=pathname.match(/^\/api\/guilds\/(\d{15,22})\/whitelist(?:\/(panel|review))?$/);
    if(whitelistRoute){
      const [,id,action]=whitelistRoute;
      const access=await guildAccess(req,res,id,req.method==='GET'?'viewer':action==='panel'?'admin':'editor');if(!access)return;
      if(req.method==='GET'&&!action){json(res,200,{config:tickets.whitelist.config(id),applications:tickets.whitelist.list(id),bot_connected:tickets.connected()});return;}
      if(!verifyWrite(req,res,access.s))return;
      try{
        if(req.method==='PATCH'&&!action){tickets.whitelist.save(id,await body(req));audit(id,access.s,'Whitelist configurada','Configuração da whitelist alterada.');json(res,200,{ok:true});return;}
        if(req.method==='POST'&&action==='panel'){
          const input=await body(req);if(typeof input.channel_id!=='string'||!safeId(input.channel_id))throw new Error('Canal inválido.');
          const messageId=await tickets.whitelist.publish(id,input.channel_id);audit(id,access.s,'Painel de whitelist publicado',`Canal: ${input.channel_id}; mensagem: ${messageId}`);json(res,200,{ok:true,message_id:messageId});return;
        }
        if(req.method==='POST'&&action==='review'){
          const input=await body(req);if(!Number.isSafeInteger(input.id)||!['approved','rejected'].includes(String(input.action)))throw new Error('Revisão inválida.');
          await tickets.whitelist.review(id,input.id as number,input.action as 'approved'|'rejected',access.s.user.id);
          audit(id,access.s,'Whitelist analisada',`Candidatura #${input.id}: ${input.action}`);json(res,200,{ok:true});return;
        }
      }catch(e){error(res,400,(e as Error).message);return;}
      error(res,405,'Método não permitido.');return;
    }
    const ticketRoute=pathname.match(/^\/api\/guilds\/(\d{15,22})\/tickets(?:\/(panel))?$/);
    if(ticketRoute){
      const [,id,action]=ticketRoute;
      const access=await guildAccess(req,res,id,req.method==='GET'?'viewer':action?'admin':'editor');if(!access)return;
      if(req.method==='GET'&&!action){json(res,200,{config:tickets.config(id),recent:tickets.recent(id),bot_connected:tickets.connected()});return;}
      if(req.method==='PATCH'&&!action){
        if(!verifyWrite(req,res,access.s))return;
        try{tickets.save(id,await body(req));audit(id,access.s,'Tickets configurados','Configuração do módulo de tickets atualizada.');json(res,200,{ok:true});}
        catch(e){error(res,400,(e as Error).message);}return;
      }
      if(req.method==='POST'&&action==='panel'){
        if(!verifyWrite(req,res,access.s))return;
        try{const input=await body(req);if(typeof input.channel_id!=='string'||!safeId(input.channel_id))throw new Error('Canal inválido.');const messageId=await tickets.publish(id,input.channel_id);audit(id,access.s,'Painel de tickets publicado',`Canal: ${input.channel_id}; mensagem: ${messageId}`);json(res,200,{ok:true,message_id:messageId});}
        catch(e){error(res,400,(e as Error).message);}return;
      }
      error(res,405,'Método não permitido.');return;
    }
    const match=pathname.match(/^\/api\/guilds\/(\d{15,22})(?:\/(settings|staff))?$/);
    if(match){
      const [,id,resource]=match;
      const needed=req.method==='GET'?'viewer':resource==='staff'?'admin':'editor';
      const access=await guildAccess(req,res,id,needed);if(!access)return;
      const {s,g,role}=access;
      if(req.method==='GET'&&!resource){
        const settings=db.prepare('SELECT display_name,description,updated_at FROM settings WHERE guild_id=?').get(id) as Record<string,unknown>|undefined;
        const staff=db.prepare('SELECT user_id,role FROM staff WHERE guild_id=? ORDER BY user_id').all(id);
        const logs=db.prepare('SELECT actor_name,action,details,created_at FROM audit WHERE guild_id=? ORDER BY id DESC LIMIT 20').all(id);
        json(res,200,{guild:g,role,settings:settings||{display_name:g.name,description:'',updated_at:null},staff,logs});return;
      }
      if(req.method==='PATCH'&&resource==='settings'){
        if(!verifyWrite(req,res,s))return;
        const input=await body(req),name=input.display_name,description=input.description;
        if(typeof name!=='string'||name.trim().length<2||name.length>80||typeof description!=='string'||description.length>400){error(res,400,'Nome ou descrição inválidos.');return;}
        const old=db.prepare('SELECT display_name,description FROM settings WHERE guild_id=?').get(id) as {display_name:string;description:string}|undefined;
        db.prepare('INSERT INTO settings (guild_id,display_name,description,updated_at) VALUES (?,?,?,?) ON CONFLICT(guild_id) DO UPDATE SET display_name=excluded.display_name,description=excluded.description,updated_at=excluded.updated_at').run(id,name.trim(),description.trim(),new Date().toISOString());
        audit(id,s,'Configurações alteradas',`Nome: ${old?.display_name||g.name} → ${name.trim()}; descrição ${old?.description===description.trim()?'mantida':'alterada'}`);json(res,200,{ok:true});return;
      }
      if(req.method==='POST'&&resource==='staff'){
        if(!verifyWrite(req,res,s))return;
        const input=await body(req),userId=input.user_id,assigned=input.role;
        if(typeof userId!=='string'||!safeId(userId)||!['viewer','editor'].includes(String(assigned))||userId===s.user.id){error(res,400,'Informe um ID de usuário e uma função válidos.');return;}
        db.prepare('INSERT INTO staff (guild_id,user_id,role) VALUES (?,?,?) ON CONFLICT(guild_id,user_id) DO UPDATE SET role=excluded.role').run(id,userId,assigned as string);
        audit(id,s,'Acesso da equipe definido',`Usuário ${userId}: ${assigned}`);json(res,200,{ok:true});return;
      }
      if(req.method==='DELETE'&&resource==='staff'){
        if(!verifyWrite(req,res,s))return;
        const input=await body(req),userId=input.user_id;
        if(typeof userId!=='string'||!safeId(userId)){error(res,400,'ID inválido.');return;}
        db.prepare('DELETE FROM staff WHERE guild_id=? AND user_id=?').run(id,userId);audit(id,s,'Acesso da equipe removido',`Usuário ${userId}`);json(res,200,{ok:true});return;
      }
    }
    if(pathname.startsWith('/api/')){error(res,404,'Recurso não encontrado.');return;}
    if(req.method!=='GET'&&req.method!=='HEAD'){error(res,405,'Método não permitido.');return;}
    const wanted=path.resolve(dist,'.'+decodeURIComponent(pathname));
    if(wanted!==dist&&!wanted.startsWith(dist+path.sep)){error(res,404,'Página não encontrada.');return;}
    const file=fs.existsSync(wanted)&&fs.statSync(wanted).isFile()?wanted:path.join(dist,'index.html');
    if(pathname.startsWith('/assets/')&&file.endsWith('index.html')){error(res,404,'Arquivo não encontrado.');return;}
    if(!fs.existsSync(file)){error(res,503,'Build não encontrado.');return;}
    res.writeHead(200,{'Content-Type':media[path.extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin','Cache-Control':file.endsWith('index.html')?'no-store':'public, max-age=3600'});
    if(req.method==='HEAD'){res.end();return;}fs.createReadStream(file).pipe(res);
  }catch(err){console.error(err);error(res,500,'Não foi possível concluir a operação.');}
});
server.listen(Number(process.env.PORT||8080),'0.0.0.0',()=>console.log('DV Studio Bots pronto na porta 8080'));
