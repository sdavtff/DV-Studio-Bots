# DV Studio Bots — Fase 6

Site React/TypeScript e painel com login Discord, seleção de servidores, configuração de nome e descrição, permissões da equipe e histórico de alterações. Tickets e whitelist têm fluxos no bot. A fase 5 acrescenta uma ponte inicial com FiveM para status e vínculo de ID. A imagem de painel na página inicial é ilustrativa.

## Preparar o login

1. Crie uma aplicação no [Discord Developer Portal](https://discord.com/developers/applications), ou selecione uma aplicação que você controla.
2. Em **OAuth2 > Redirects**, adicione exatamente `https://www.dvstudiobots.com.br/auth/callback`.
3. Configure as variáveis `PUBLIC_ORIGIN=https://www.dvstudiobots.com.br`, `DISCORD_CLIENT_ID` (Application ID) e `DISCORD_CLIENT_SECRET` (Client Secret) na aplicação da Discloud. Use o editor de variáveis/segredos da hospedagem, se disponível. Se a plataforma exigir `.env`, crie esse arquivo **somente no seu ambiente privado**, na raiz do projeto. Nunca publique o Client Secret nem envie esse arquivo nesta conversa.
4. Atualize o aplicativo com o ZIP fornecido. Acesse `https://www.dvstudiobots.com.br/painel` e clique em **Entrar com Discord**.

O login solicita os escopos `identify` e `guilds`. O painel mostra somente servidores dos quais o usuário participa e onde é proprietário, possui permissão Gerenciar Servidor/Administrador ou recebeu acesso de um administrador no painel. O Discord pode exigir autorização da conta no primeiro acesso.

## Instalação local

Node.js com suporte a `node:sqlite` (recomendado Node.js 24 LTS). Execute `npm install`, copie `.env.example` para `.env` e preencha as variáveis; para teste OAuth local, registre também `http://localhost:8080/auth/callback` no Discord e use `PUBLIC_ORIGIN=http://localhost:8080`. Execute `npm run build` e `npm start`.

## Discloud e dados

O `discloud.config` já define `ID=dvstudiobots`, `MAIN=index.js`, build e porta 8080. O arquivo `index.js` existe no repositório para a validação inicial da Discloud; após o build, ele carrega `server-build/server.js`. Compacte o conteúdo desta pasta na raiz do ZIP, **sem** `node_modules`, `dist`, `server-build`, `data` ou `.env`. A Discloud instala dependências e executa o build.

O banco SQLite é salvo no diretório indicado por `DATA_DIR` (padrão `./data`). **Antes de usar com clientes, confirme que esse diretório persiste entre atualizações e reinícios da Discloud; faça backup do arquivo SQLite.** Se o armazenamento da aplicação for temporário, migre para um banco persistente gerenciado antes de usar configurações e permissões reais. Sessões de login ficam apenas na memória e exigem novo login após reiniciar o aplicativo.

## Controle de acesso

- Proprietário ou usuário com permissão Discord de Gerenciar Servidor/Administrador: configurações e concessão de acesso.
- Editor concedido no painel: visualiza e edita nome/descrição.
- Leitor concedido no painel: apenas visualiza.
- A pessoa com acesso concedido também precisa continuar participando do servidor Discord. Permissões são verificadas a cada pedido à API.

O histórico registra alterações de configurações e acessos, sem armazenar o token Discord no banco. O token de login permanece somente em memória até expirar ou até o usuário sair.

## Fase 3: tickets no Discord

1. No Discord Developer Portal da **mesma aplicação** usada no login, abra **Bot** e gere/copie o token. Configure-o como segredo `DISCORD_BOT_TOKEN` na Discloud. Nunca publique esse token no GitHub ou no chat. Reinicie/reimplante o aplicativo.
2. Em **OAuth2 > URL Generator**, escolha os escopos `bot` e `applications.commands`, e as permissões **Gerenciar Canais**, **Gerenciar Cargos**, **Ver Canais**, **Enviar Mensagens** e **Ler Histórico de Mensagens**. Use a URL gerada para adicionar o bot ao servidor. A posição do cargo do bot deve estar acima do cargo de aprovado que você configurar na whitelist.
   Depois de configurar `DISCORD_BOT_TOKEN`, o painel oferece esse convite automaticamente: ao selecionar um servidor administrado sem o bot, você será direcionado à tela de autorização do Discord com o servidor selecionado. Ao terminar, volte ao painel e atualize a página. Enquanto o bot estiver desconectado, o painel mantém o acesso às configurações sem redirecionar.
3. No painel, escolha o servidor e abra **Tickets**. Informe, se desejar, os IDs da categoria, do cargo da equipe e do canal de registros. Salve com **Habilitar tickets** marcado. Em seguida informe o ID do canal de atendimento e clique em **Publicar painel**. Para copiar IDs no Discord, habilite o modo de desenvolvedor.
4. A pessoa pode usar o botão publicado ou `/ticket`. O bot cria um canal privado para o solicitante e a equipe. O botão **Fechar ticket** retira o acesso do solicitante e mantém o canal para revisão da equipe; a equipe pode removê-lo manualmente depois. O painel exibe os últimos 30 tickets e o histórico administrativo registra alterações e publicação do painel.

**Permissões do painel:** editores e administradores podem salvar a configuração; apenas proprietários/administradores podem publicar o painel. **Dados:** as configurações e os tickets ficam no SQLite em `DATA_DIR`. Confirme a persistência desse diretório na Discloud e faça backups antes do uso real. A fase 3 ainda não inclui transcrição/exportação de conversas nem cobrança.

## Fase 4: whitelist

No painel de cada servidor, abra **Whitelist**, defina o cargo de aprovado e duas perguntas (máximo 45 caracteres por pergunta) e escolha **Manual** ou **Automática**. Habilite e salve. Publique o formulário em um canal de texto usando seu ID. O botão abre um formulário privado do Discord. No modo manual, a equipe com acesso de editor ou superior analisa candidaturas no painel; aprovar concede o cargo ao candidato, recusar registra a decisão. No modo automático, o cargo é concedido após o envio do formulário, sem avaliar as respostas. O bot precisa da permissão **Gerenciar Cargos** e seu cargo deve ficar acima do cargo de aprovado.

O módulo guarda as últimas 50 candidaturas exibidas, as respostas, status e quem analisou no SQLite. Uma candidatura pendente por usuário e servidor é permitida; usuários já aprovados não podem enviar outra candidatura. A whitelist desta etapa concede um **cargo no Discord**; ainda não altera bancos de dados ou IDs do FiveM. Verifique que `DATA_DIR` persiste após reinícios e deploys antes de usar com jogadores reais.

## Fase 5: ponte FiveM (vRP / Creative)

1. No painel, abra seu servidor e a aba **FiveM**. Clique em **Gerar chave**; copie a chave exibida uma única vez. Renovar a chave desconecta imediatamente a resource que usa a antiga.
2. Copie `fivem-resource/dv_studio_bridge` para a pasta `resources` da cidade. No `server.cfg` **privado**, adicione:

   ```cfg
   set dvstudio_guild_id "ID_DO_SERVIDOR_DISCORD"
   set dvstudio_secret "CHAVE_GERADA_NO_PAINEL"
   ensure dv_studio_bridge
   ```

3. No arquivo `config.lua` da resource, ajuste `Config.ResolveId(source)` à função de Passport/ID do seu fork vRP ou Creative. Há exemplos para `vRP.Passport` e `vRP.getUserId`, mas sua base pode exigir a importação própria do vRP. O valor retornado precisa ser o ID numérico permanente do personagem.
4. Reinicie a resource. O painel mostrará online e os jogadores atuais quando receber o primeiro sinal. O jogador entra no site com Discord, gera um código em **Vincular seu ID do FiveM** e executa `/dvlink CODIGO` dentro da cidade. O código expira em 10 minutos. Um ID não pode ser vinculado a duas contas Discord no mesmo servidor.

Esta ponte não executa SQL nem administra dinheiro, veículos, banimentos ou liberação de ID no vRP. Essas ações exigem o esquema e as funções exatas do seu fork; não as ative sem adaptar e testar no servidor de homologação. O status e os vínculos são salvos no mesmo SQLite do painel, portanto `DATA_DIR` precisa ser persistente na Discloud. A chave é armazenada no painel apenas como hash; jamais a inclua em um repositório público ou em capturas de tela.

## Fase 6: advertências de moderação

No painel do servidor, abra **Moderação**. Proprietários e administradores podem configurar um cargo de moderador e um canal de registros. No Discord, pessoas com **Gerenciar Mensagens** ou com o cargo configurado podem usar `/advertir usuario motivo`; o membro advertido recebe uma mensagem privada se aceitar DMs. `/advertencias` mostra suas próprias advertências ou, para moderadores, as de outro membro. O histórico das últimas 100 advertências aparece no painel, onde administradores podem anulá-las sem apagar o registro original.

Esta etapa registra advertências, mas não expulsa, bane nem restringe membros automaticamente. Comandos e histórico só ficam ativos após implantar a nova versão e conectar o bot. Dados permanecem no SQLite configurado por `DATA_DIR`.

## Status FiveM por IP e porta

Na aba FiveM, administradores podem informar o IPv4 público da VPS e a porta (padrão 30120). Salvar e testar consulta `players.json` e, quando disponível, `info.json`. O backend atualiza a cada 60 segundos, mesmo com o painel fechado; a tela também atualiza a cada minuto. O serviço requer acesso TCP ao endpoint HTTP do FiveM e status público habilitado. Falhas aparecem como Sem conexão, sem exibir zero jogadores como se fosse uma consulta bem-sucedida. Nenhuma chave ou resource é necessária para esse status. A resource de vínculo permanece opcional. A conexão direta MySQL ainda não está implementada.

## Fase 7: conexão direta MySQL / MariaDB

Administradores acessam **FiveM > Banco MySQL / MariaDB** e informam IPv4 público, porta (normalmente 3306), usuário, senha, nome do banco e base Creative/vRP. **Salvar conexão** guarda os dados criptografados. **Salvar e testar conexão** salva e executa somente `SELECT 1, DATABASE()`; não altera tabelas do cliente. O teste tem timeout e intervalo mínimo de 30 segundos por servidor. Endereços privados e reservados são bloqueados.

Antes de usar, o operador do site deve gerar uma chave uma única vez em ambiente privado:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Cadastre o resultado como `DATABASE_ENCRYPTION_KEY` nas variáveis privadas da Discloud. São 64 caracteres hexadecimais. Guarde uma cópia segura: trocar/perder a chave impede a leitura das credenciais existentes. Não publique o valor no GitHub nem o envie em mensagens. Essa chave pertence ao site; não é instalada no FiveM. Sem ela o restante do site funciona, mas salvar credenciais fica desabilitado.

As credenciais usam AES-256-GCM e ficam no SQLite persistente do site. A API nunca retorna a senha. Campo senha vazio mantém a senha já salva. Somente proprietário/administrador do servidor tem acesso à configuração e teste. Configure TLS no MySQL (ativado por padrão no formulário) e permita o acesso remoto apenas às origens necessárias da hospedagem; use um usuário específico com os privilégios necessários, não o usuário root. TLS exige certificado confiável para o IP configurado. A porta deve estar acessível por TCP a partir da Discloud. Este módulo ainda não mapeia as tabelas de dinheiro, veículos ou whitelist da base.
