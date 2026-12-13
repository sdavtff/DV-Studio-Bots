import { PermissionFlagsBits, SlashCommandBuilder, type ChatInputCommandInteraction, type Client } from 'discord.js';
import type { DatabaseSync } from 'node:sqlite';

type Warning={id:number;user_id:string;moderator_id:string;reason:string;created_at:string;revoked_at:string|null;revoked_by:string|null};
export function createModeration(db:DatabaseSync,client:Client){
  db.exec(`CREATE TABLE IF NOT EXISTS moderation_config(guild_id TEXT PRIMARY KEY,moderator_role_id TEXT NOT NULL DEFAULT '',log_channel_id TEXT NOT NULL DEFAULT '');
  CREATE TABLE IF NOT EXISTS moderation_warnings(id INTEGER PRIMARY KEY AUTOINCREMENT,guild_id TEXT NOT NULL,user_id TEXT NOT NULL,moderator_id TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL,revoked_at TEXT,revoked_by TEXT);
  CREATE INDEX IF NOT EXISTS moderation_by_guild ON moderation_warnings(guild_id,id DESC);`);
  const config=(guildId:string)=>({moderator_role_id:'',log_channel_id:'',...db.prepare('SELECT moderator_role_id,log_channel_id FROM moderation_config WHERE guild_id=?').get(guildId) as Record<string,string>|undefined});
  const list=(guildId:string)=>db.prepare('SELECT id,user_id,moderator_id,reason,created_at,revoked_at,revoked_by FROM moderation_warnings WHERE guild_id=? ORDER BY id DESC LIMIT 100').all(guildId) as Warning[];
  const save=(guildId:string,input:Record<string,unknown>)=>{
    if(typeof input.moderator_role_id!=='string'||typeof input.log_channel_id!=='string'||![input.moderator_role_id,input.log_channel_id].every(v=>v===''||/^\d{15,22}$/.test(v as string)))throw new Error('IDs de cargo ou canal inválidos.');
    db.prepare('INSERT INTO moderation_config(guild_id,moderator_role_id,log_channel_id) VALUES(?,?,?) ON CONFLICT(guild_id) DO UPDATE SET moderator_role_id=excluded.moderator_role_id,log_channel_id=excluded.log_channel_id').run(guildId,input.moderator_role_id,input.log_channel_id);
  };
  const revoke=(guildId:string,id:number,by:string)=>{
    const result=db.prepare('UPDATE moderation_warnings SET revoked_at=?,revoked_by=? WHERE guild_id=? AND id=? AND revoked_at IS NULL').run(new Date().toISOString(),by,guildId,id);
    if(!result.changes)throw new Error('Advertência não encontrada ou já anulada.');
  };
  const commands=[new SlashCommandBuilder().setName('advertir').setDescription('Registra uma advertência em um membro.').addUserOption(o=>o.setName('usuario').setDescription('Membro a advertir').setRequired(true)).addStringOption(o=>o.setName('motivo').setDescription('Motivo da advertência').setMinLength(3).setMaxLength(500).setRequired(true)),new SlashCommandBuilder().setName('advertencias').setDescription('Consulta advertências próprias ou de outro membro.').addUserOption(o=>o.setName('usuario').setDescription('Outro membro (somente moderadores)'))];
  async function interaction(i:ChatInputCommandInteraction){
    const guildId=i.guildId!;
    const c=config(guildId);
    const member=await i.guild!.members.fetch(i.user.id);
    const moderator=member.permissions.has(PermissionFlagsBits.ManageMessages)||!!(c.moderator_role_id&&member.roles.cache.has(c.moderator_role_id));
    if(i.commandName==='advertir'){
      if(!moderator){await i.reply({content:'Você não tem permissão para advertir.',ephemeral:true});return;}
      const target=i.options.getUser('usuario',true),reason=i.options.getString('motivo',true).trim();
      if(target.bot||target.id===i.user.id||reason.length<3){await i.reply({content:'Escolha outro membro e informe um motivo válido.',ephemeral:true});return;}
      const targetMember=await i.guild!.members.fetch(target.id).catch(()=>null);
      if(!targetMember){await i.reply({content:'O usuário precisa estar neste servidor.',ephemeral:true});return;}
      await i.deferReply({ephemeral:true});
      const result=db.prepare('INSERT INTO moderation_warnings(guild_id,user_id,moderator_id,reason,created_at) VALUES(?,?,?,?,?)').run(guildId,target.id,i.user.id,reason,new Date().toISOString());
      await i.editReply(`Advertência #${result.lastInsertRowid} registrada para ${target.username}.`);
      await target.send(`Você recebeu uma advertência no servidor ${i.guild!.name}. Motivo: ${reason}`).catch(()=>{});
      if(c.log_channel_id){const channel=await i.guild!.channels.fetch(c.log_channel_id).catch(()=>null);if(channel?.isTextBased()&&'send' in channel)await channel.send({content:`Advertência #${result.lastInsertRowid}: <@${target.id}> por <@${i.user.id}>. Motivo: ${reason}`,allowedMentions:{parse:[]}}).catch(console.error);}
      return;
    }
    if(i.commandName==='advertencias'){
      const target=i.options.getUser('usuario')||i.user;
      if(target.id!==i.user.id&&!moderator){await i.reply({content:'Você só pode consultar suas próprias advertências.',ephemeral:true});return;}
      const rows=db.prepare('SELECT id,reason,created_at,revoked_at FROM moderation_warnings WHERE guild_id=? AND user_id=? ORDER BY id DESC LIMIT 10').all(guildId,target.id) as Pick<Warning,'id'|'reason'|'created_at'|'revoked_at'>[];
      await i.reply({content:rows.length?`Advertências de ${target.username}:\n${rows.map(r=>`#${r.id} · ${r.revoked_at?'Anulada':'Ativa'} · ${r.reason.replace(/[\r\n]/g,' ')} · ${new Date(r.created_at).toLocaleDateString('pt-BR')}`).join('\n').slice(0,1700)}`:'Nenhuma advertência registrada.',ephemeral:true});
    }
  }
  return {config,list,save,revoke,commands,interaction};
}
