import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, Client, GatewayIntentBits, PermissionFlagsBits, REST, Routes, SlashCommandBuilder, type ButtonInteraction, type ChatInputCommandInteraction } from 'discord.js';
import type { DatabaseSync } from 'node:sqlite';
import { createWhitelist } from './whitelist.js';
import { createModeration } from './moderation.js';

export type TicketConfig = { enabled: number; category_id: string; staff_role_id: string; log_channel_id: string; panel_channel_id: string; welcome_message: string };
const blank: TicketConfig = { enabled: 0, category_id: '', staff_role_id: '', log_channel_id: '', panel_channel_id: '', welcome_message: 'Descreva sua solicitação. Nossa equipe responderá em breve.' };
const snowflake = (value: string) => value === '' || /^\d{15,22}$/.test(value);
const clean = (value: string) => value.replace(/[<>@]/g, '').slice(0, 80);

export function createTickets(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS ticket_config (guild_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0, category_id TEXT NOT NULL DEFAULT '', staff_role_id TEXT NOT NULL DEFAULT '', log_channel_id TEXT NOT NULL DEFAULT '', panel_channel_id TEXT NOT NULL DEFAULT '', welcome_message TEXT NOT NULL DEFAULT 'Descreva sua solicitação. Nossa equipe responderá em breve.');
  CREATE TABLE IF NOT EXISTS tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, channel_id TEXT NOT NULL UNIQUE, status TEXT NOT NULL CHECK(status IN ('open','closed')), created_at TEXT NOT NULL, closed_at TEXT, closed_by TEXT);
  CREATE UNIQUE INDEX IF NOT EXISTS ticket_one_open ON tickets(guild_id,user_id) WHERE status='open';`);
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  const whitelist = createWhitelist(db,client);
  const moderation = createModeration(db,client);
  const token = process.env.DISCORD_BOT_TOKEN || '';
  const applicationId = process.env.DISCORD_CLIENT_ID || '';
  const config = (guildId: string): TicketConfig => ({ ...blank, ...(db.prepare('SELECT enabled,category_id,staff_role_id,log_channel_id,panel_channel_id,welcome_message FROM ticket_config WHERE guild_id=?').get(guildId) as Partial<TicketConfig> | undefined) });
  const connected = () => client.isReady();
  const recent = (guildId: string) => db.prepare('SELECT id,user_id,channel_id,status,created_at,closed_at,closed_by FROM tickets WHERE guild_id=? ORDER BY id DESC LIMIT 30').all(guildId);
  const save = (guildId: string, input: Record<string, unknown>) => {
    const values = ['category_id','staff_role_id','log_channel_id','welcome_message'] as const;
    if (typeof input.enabled !== 'boolean' || values.some(k => typeof input[k] !== 'string') || values.slice(0,3).some(k => !snowflake(input[k] as string)) || (input.welcome_message as string).length > 1000) throw new Error('Configuração de tickets inválida.');
    db.prepare(`INSERT INTO ticket_config(guild_id,enabled,category_id,staff_role_id,log_channel_id,welcome_message) VALUES (?,?,?,?,?,?) ON CONFLICT(guild_id) DO UPDATE SET enabled=excluded.enabled,category_id=excluded.category_id,staff_role_id=excluded.staff_role_id,log_channel_id=excluded.log_channel_id,welcome_message=excluded.welcome_message`).run(guildId, input.enabled ? 1 : 0, input.category_id as string, input.staff_role_id as string, input.log_channel_id as string, input.welcome_message as string);
  };
  const panelButton = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId('dv_ticket_open').setLabel('Abrir ticket').setEmoji('🎫').setStyle(ButtonStyle.Primary));
  const closeButton = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId('dv_ticket_close').setLabel('Fechar ticket').setStyle(ButtonStyle.Danger));
  async function publish(guildId: string, channelId: string) {
    if (!connected()) throw new Error('Bot desconectado. Verifique DISCORD_BOT_TOKEN e reinicie o aplicativo.');
    const guild = await client.guilds.fetch(guildId);
    const channel = await guild.channels.fetch(channelId);
    if (!channel || channel.type !== ChannelType.GuildText) throw new Error('Escolha um canal de texto do servidor.');
    const message = await channel.send({ embeds: [{ title: 'Central de atendimento', description: 'Precisa de ajuda? Clique no botão para abrir um canal privado com nossa equipe.', color: 0x8a42f5 }], components: [panelButton] });
    db.prepare('UPDATE ticket_config SET panel_channel_id=? WHERE guild_id=?').run(channelId, guildId);
    return message.id;
  }
  async function open(interaction: ButtonInteraction | ChatInputCommandInteraction) {
    const guildId = interaction.guildId!;
    const c = config(guildId);
    if (!c.enabled) { await interaction.reply({ content: 'Os tickets estão desativados neste servidor.', ephemeral: true }); return; }
    await interaction.deferReply({ ephemeral: true });
    const existing = db.prepare("SELECT channel_id FROM tickets WHERE guild_id=? AND user_id=? AND status='open'").get(guildId, interaction.user.id) as { channel_id: string } | undefined;
    if (existing) { await interaction.editReply(`Você já possui um ticket aberto: <#${existing.channel_id}>`); return; }
    const guild = interaction.guild!;
    const me = await guild.members.fetchMe();
    if (!me.permissions.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) { await interaction.editReply('O bot precisa das permissões Gerenciar Canais, Ver Canais e Enviar Mensagens.'); return; }
    const parent = c.category_id ? await guild.channels.fetch(c.category_id).catch(() => null) : null;
    if (c.category_id && parent?.type !== ChannelType.GuildCategory) { await interaction.editReply('A categoria configurada não foi encontrada.'); return; }
    const channel = await guild.channels.create({ name: `ticket-${clean(interaction.user.username).toLowerCase()}`, type: ChannelType.GuildText, parent: parent?.id, permissionOverwrites: [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
      { id: client.user!.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ReadMessageHistory] },
      ...(c.staff_role_id ? [{ id: c.staff_role_id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] }] : [])
    ] });
    try { db.prepare("INSERT INTO tickets(guild_id,user_id,channel_id,status,created_at) VALUES (?,?,?,'open',?)").run(guildId, interaction.user.id, channel.id, new Date().toISOString()); }
    catch (error) { await channel.delete().catch(() => {}); throw error; }
    await channel.send({ content: `<@${interaction.user.id}>${c.staff_role_id ? ` <@&${c.staff_role_id}>` : ''}\n${c.welcome_message || blank.welcome_message}`, allowedMentions: { users: [interaction.user.id], roles: c.staff_role_id ? [c.staff_role_id] : [] }, components: [closeButton] });
    await interaction.editReply(`Ticket criado: <#${channel.id}>`);
  }
  async function close(interaction: ButtonInteraction) {
    const row = db.prepare("SELECT id,user_id FROM tickets WHERE guild_id=? AND channel_id=? AND status='open'").get(interaction.guildId!, interaction.channelId) as { id: number; user_id: string } | undefined;
    if (!row) { await interaction.reply({ content: 'Este ticket já foi fechado.', ephemeral: true }); return; }
    const c = config(interaction.guildId!);
    const member = await interaction.guild!.members.fetch(interaction.user.id);
    if (interaction.user.id !== row.user_id && !member.permissions.has(PermissionFlagsBits.ManageGuild) && !(c.staff_role_id && member.roles.cache.has(c.staff_role_id))) { await interaction.reply({ content: 'Somente o autor ou a equipe pode fechar este ticket.', ephemeral: true }); return; }
    await interaction.deferReply({ ephemeral: true });
    const channel = interaction.channel;
    if (!channel || channel.type !== ChannelType.GuildText) throw new Error('Canal do ticket não encontrado.');
    await channel.permissionOverwrites.edit(row.user_id, { ViewChannel: false, SendMessages: false });
    db.prepare("UPDATE tickets SET status='closed',closed_at=?,closed_by=? WHERE id=?").run(new Date().toISOString(), interaction.user.id, row.id);
    await channel.send({ content: `Ticket #${row.id} fechado por <@${interaction.user.id}>. O histórico permanece neste canal até a equipe removê-lo.`, allowedMentions: { parse: [] }, components: [] });
    if (c.log_channel_id) {
      const log = await interaction.guild!.channels.fetch(c.log_channel_id).catch(() => null);
      if (log?.type === ChannelType.GuildText) await log.send({ content: `Ticket #${row.id} fechado • autor <@${row.user_id}> • responsável <@${interaction.user.id}> • canal <#${interaction.channelId}>`, allowedMentions: { parse: [] } }).catch(console.error);
    }
    await interaction.editReply('Ticket fechado.');
  }
  client.on('interactionCreate', async interaction => {
    if (!interaction.guildId) return;
    try {
      if ((interaction.isButton()&&interaction.customId==='dv_whitelist_apply')||(interaction.isModalSubmit()&&interaction.customId==='dv_whitelist_submit')) {await whitelist.interaction(interaction);return;}
      if(interaction.isChatInputCommand()&&['advertir','advertencias'].includes(interaction.commandName)){await moderation.interaction(interaction);return;}
      if (interaction.isChatInputCommand() && interaction.commandName === 'ticket') await open(interaction);
      if (interaction.isButton() && interaction.customId === 'dv_ticket_open') await open(interaction);
      if (interaction.isButton() && interaction.customId === 'dv_ticket_close') await close(interaction);
    } catch (error) {
      console.error('Falha na interação do bot', error);
      const content = 'Não foi possível concluir a ação. Verifique as permissões do bot e tente novamente.';
      if (interaction.isRepliable()) {
        if (interaction.deferred || interaction.replied) await interaction.editReply(content).catch(console.error);
        else await interaction.reply({ content, ephemeral: true }).catch(console.error);
      }
    }
  });
  if (token && applicationId) {
    client.once('ready', async () => {
      console.log(`Bot de tickets conectado: ${client.user!.username}`);
      const command = new SlashCommandBuilder().setName('ticket').setDescription('Abra um atendimento privado com a equipe.');
      const rest = new REST({ version: '10' }).setToken(token);
      for (const guild of client.guilds.cache.values()) await rest.post(Routes.applicationGuildCommands(applicationId, guild.id), { body: command.toJSON() }).catch(error => console.error(`Comando ticket em ${guild.id}`, error));
      for (const guild of client.guilds.cache.values()) for(const moderationCommand of moderation.commands) await rest.post(Routes.applicationGuildCommands(applicationId,guild.id),{body:moderationCommand.toJSON()}).catch(error=>console.error(`Comando de moderação em ${guild.id}`,error));
    });
    client.on('guildCreate', async guild => { const rest = new REST({ version: '10' }).setToken(token); await rest.post(Routes.applicationGuildCommands(applicationId, guild.id), { body: new SlashCommandBuilder().setName('ticket').setDescription('Abra um atendimento privado com a equipe.').toJSON() }).catch(console.error);for(const command of moderation.commands)await rest.post(Routes.applicationGuildCommands(applicationId,guild.id),{body:command.toJSON()}).catch(console.error); });
    client.login(token).catch(error => console.error('Falha ao conectar o bot Discord:', error));
  }
  const installed = (guildId: string) => connected() && client.guilds.cache.has(guildId);
  return { config, recent, save, publish, connected, installed, whitelist, moderation };
}
