# DV Studio Bots — Fase 2

Site React/TypeScript e painel com login Discord, seleção de servidores, configuração de nome e descrição, permissões da equipe e histórico de alterações. Tickets, whitelist e FiveM ainda **não** estão conectados ao bot. A imagem de painel na página inicial é ilustrativa.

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
