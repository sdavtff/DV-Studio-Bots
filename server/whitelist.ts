import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, type Client, ModalBuilder, TextInputBuilder, TextInputStyle, type Interaction } from 'discord.js';
import type { DatabaseSync } from 'node:sqlite';

type Config = {enabled:number; mode:'manual'|'automatic'; approved_role_id:string; review_channel_id:string; panel_channel_id:string; question_one:string; question_two:string};
const defaults:Config = {enabled:0,mode:'manual',approved_role_id:'',review_channel_id:'',panel_channel_id:'',question_one:'Qual é o seu nome e ID na cidade?',question_two:'Por que deseja participar da nossa comunidade?'};
const validId=(s:string)=>s===''||/^\d{15,22}$/.test(s);
export function createWhitelist(db:DatabaseSync,client:Client){
  db.exec(`CREATE TABLE IF NOT EXISTS whitelist_config (guild_id TEXT PRIMARY KEY,enabled INTEGER NOT NULL DEFAULT 0,mode TEXT NOT NULL DEFAULT 'manual',approved_role_id TEXT NOT NULL DEFAULT '',review_channel_id TEXT NOT NULL DEFAULT '',panel_channel_id TEXT NOT NULL DEFAULT '',question_one TEXT NOT NULL,question_two TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS whitelist_applications (id INTEGER PRIMARY KEY AUTOINCREMENT,guild_id TEXT NOT NULL,user_id TEXT NOT NULL,answer_one TEXT NOT NULL,answer_two TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')),submitted_at TEXT NOT NULL,reviewed_at TEXT,reviewed_by TEXT);
    CREATE INDEX IF NOT EXISTS whitelist_by_guild ON whitelist_applications(guild_id,id DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS whitelist_one_pending ON whitelist_applications(guild_id,user_id) WHERE status='pending';`);
  const config=(id:string):Config=>({...defaults,...db.prepare('SELECT * FROM whitelist_config WHERE guild_id=?').get(id) as Partial<Config>|undefined});
  const list=(id:string)=>db.prepare('SELECT id,user_id,answer_one,answer_two,status,submitted_at,reviewed_at,reviewed_by FROM whitelist_applications WHERE guild_id=? ORDER BY id DESC LIMIT 50').all(id);
  const save=(id:string,input:Record<string,unknown>)=>{
    if(typeof input.enabled!=='boolean'||!['manual','automatic'].includes(String(input.mode))||typeof input.approved_role_id!=='string'||!validId(input.approved_role_id)||typeof input.review_channel_id!=='string'||!validId(input.review_channel_id)||typeof input.question_one!=='string'||typeof input.question_two!=='string'||![input.question_one,input.question_two].every(q=>(q as string).trim().length>=5&&(q as string).length<=45))throw new Error('Confira os campos da whitelist. Perguntas devem ter entre 5 e 45 caracteres.');
    if(input.mode==='automatic'&&!input.approved_role_id)throw new Error('A aprovação automática exige um cargo de aprovado.');
    db.prepare('INSERT INTO whitelist_config(guild_id,enabled,mode,approved_role_id,review_channel_id,question_one,question_two) VALUES(?,?,?,?,?,?,?) ON CONFLICT(guild_id) DO UPDATE SET enabled=excluded.enabled,mode=excluded.mode,approved_role_id=excluded.approved_role_id,review_channel_id=excluded.review_channel_id,question_one=excluded.question_one,question_two=excluded.question_two').run(id,input.enabled?1:0,input.mode as string,input.approved_role_id,input.review_channel_id,input.question_one,input.question_two);
  };
  const button=new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId('dv_whitelist_apply').setLabel('Fazer whitelist').setStyle(ButtonStyle.Primary));
  async function publish(id:string,channelId:string){
    if(!client.isReady())throw new Error('Bot desconectado.');
    const guild=await client.guilds.fetch(id),channel=await guild.channels.fetch(channelId);
    if(channel?.type!==ChannelType.GuildText)throw new Error('Escolha um canal de texto válido.');
    const message=await channel.send({embeds:[{title:'Whitelist da cidade',description:'Clique no botão para enviar sua candidatura.',color:0x934cff}],components:[button]});
    db.prepare('INSERT INTO whitelist_config(guild_id,question_one,question_two,panel_channel_id) VALUES(?,?,?,?) ON CONFLICT(guild_id) DO UPDATE SET panel_channel_id=excluded.panel_channel_id').run(id,defaults.question_one,defaults.question_two,channelId);
    return message.id;
  }
  async function review(guildId:string,applicationId:number,action:'approved'|'rejected',reviewer:string){
    const row=db.prepare('SELECT id,user_id,status FROM whitelist_applications WHERE id=? AND guild_id=?').get(applicationId,guildId) as {id:number;user_id:string;status:string}|undefined;
    if(!row||row.status!=='pending')throw new Error('Candidatura não está pendente.');
    if(!client.isReady())throw new Error('Bot desconectado; tente novamente quando voltar.');
    const c=config(guildId);
    if(action==='approved'){
      if(!c.approved_role_id)throw new Error('Configure o cargo de aprovado antes de aprovar.');
      const guild=await client.guilds.fetch(guildId),member=await guild.members.fetch(row.user_id).catch(()=>null);
      if(!member)throw new Error('Candidato não está no servidor.');
      await member.roles.add(c.approved_role_id,'Whitelist aprovada no painel DV Studio Bots');
    }
    const result=db.prepare("UPDATE whitelist_applications SET status=?,reviewed_at=?,reviewed_by=? WHERE id=? AND status='pending'").run(action,new Date().toISOString(),reviewer,applicationId);
    if(!result.changes)throw new Error('Candidatura já analisada.');
    const guild=await client.guilds.fetch(guildId),channel=c.review_channel_id?await guild.channels.fetch(c.review_channel_id).catch(()=>null):null;
    if(channel?.type===ChannelType.GuildText)await channel.send({content:`Candidatura #${applicationId} ${action==='approved'?'aprovada':'recusada'} por <@${reviewer}>.`,allowedMentions:{parse:[]}}).catch(console.error);
  }
  async function interaction(i:Interaction){
    if(!i.guildId)return;
    if(i.isButton()&&i.customId==='dv_whitelist_apply'){
      const c=config(i.guildId);
      if(!c.enabled){await i.reply({content:'Whitelist desativada.',ephemeral:true});return;}
      const existing=db.prepare("SELECT id FROM whitelist_applications WHERE guild_id=? AND user_id=? AND status='pending'").get(i.guildId,i.user.id);
      if(existing){await i.reply({content:'Você já possui uma candidatura em análise.',ephemeral:true});return;}
      const modal=new ModalBuilder().setCustomId('dv_whitelist_submit').setTitle('Candidatura à whitelist');
      modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId('answer_one').setLabel(c.question_one).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(200)),new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId('answer_two').setLabel(c.question_two).setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000)));
      await i.showModal(modal);return;
    }
    if(i.isModalSubmit()&&i.customId==='dv_whitelist_submit'){
      const c=config(i.guildId);if(!c.enabled){await i.reply({content:'Whitelist desativada.',ephemeral:true});return;}
      await i.deferReply({ephemeral:true});
      const a=i.fields.getTextInputValue('answer_one').trim(),b=i.fields.getTextInputValue('answer_two').trim();
      if(!a||!b){await i.editReply('Preencha as respostas.');return;}
      const pending=db.prepare("SELECT id FROM whitelist_applications WHERE guild_id=? AND user_id=? AND status='pending'").get(i.guildId,i.user.id);
      if(pending){await i.editReply('Você já possui uma candidatura em análise.');return;}
      const previous=db.prepare("SELECT id FROM whitelist_applications WHERE guild_id=? AND user_id=? AND status='approved' LIMIT 1").get(i.guildId,i.user.id);
      if(previous){await i.editReply('Você já foi aprovado na whitelist.');return;}
      let status:'pending'|'approved'='pending';
      if(c.mode==='automatic'){
        if(!c.approved_role_id)throw new Error('Cargo de aprovado não configurado.');
        const member=await i.guild!.members.fetch(i.user.id);
        await member.roles.add(c.approved_role_id,'Whitelist automática DV Studio Bots');status='approved';
      }
      const now=new Date().toISOString();
      const result=db.prepare('INSERT INTO whitelist_applications(guild_id,user_id,answer_one,answer_two,status,submitted_at,reviewed_at,reviewed_by) VALUES(?,?,?,?,?,?,?,?)').run(i.guildId,i.user.id,a,b,status,now,status==='approved'?now:null,status==='approved'?'automatic':null);
      if(c.review_channel_id){const channel=await i.guild!.channels.fetch(c.review_channel_id).catch(()=>null);if(channel?.type===ChannelType.GuildText)await channel.send({content:`Candidatura #${result.lastInsertRowid} de <@${i.user.id}> — ${status==='approved'?'aprovada automaticamente':'aguardando análise no painel'}.`,allowedMentions:{parse:[]}}).catch(console.error);}
      await i.editReply(status==='approved'?'Whitelist aprovada automaticamente. Bem-vindo!':'Candidatura enviada. Aguarde a análise da equipe.');
    }
  }
  return {config,list,save,publish,review,interaction};
}
