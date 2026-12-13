-- Esta resource nao executa SQL nem altera dinheiro, veiculos ou banimentos.
local function configured()
    return Config.Site ~= '' and Config.GuildId:match('^%d+$') and Config.Secret:match('^[0-9a-f]+$') and #Config.Secret == 64
end

local function send(action, payload, callback)
    if not configured() then
        print('[DV Studio] Configure Site, GuildId e Secret em config.lua')
        return
    end
    PerformHttpRequest(Config.Site .. '/api/bridge/' .. Config.GuildId .. '/' .. action, function(status, body)
        if status ~= 200 then print(('[DV Studio] %s falhou: HTTP %s %s'):format(action, tostring(status), tostring(body):sub(1, 200))) end
        if callback then callback(status, body) end
    end, 'POST', json.encode(payload), { ['Content-Type'] = 'application/json', ['Authorization'] = 'Bearer ' .. Config.Secret })
end

CreateThread(function()
    while true do
        if configured() then
            send('heartbeat', { players = #GetPlayers(), max_players = GetConvarInt('sv_maxclients', 64), server_name = Config.ServerName })
        end
        Wait(30000)
    end
end)

RegisterCommand('dvlink', function(source, args)
    if source == 0 then return end
    if not configured() then TriggerClientEvent('chat:addMessage', source, { args = { 'DV Studio', 'Conexao indisponivel.' } }); return end
    local code = tostring(args[1] or ''):upper()
    if not code:match('^[0-9A-F]+$') or #code ~= 12 then
        TriggerClientEvent('chat:addMessage', source, { args = { 'DV Studio', 'Use /dvlink CODIGO do painel.' } })
        return
    end
    local gameId = Config.ResolveId(source)
    if not gameId or not tostring(gameId):match('^%d+$') then
        TriggerClientEvent('chat:addMessage', source, { args = { 'DV Studio', 'Seu ID nao foi encontrado. Ajuste Config.ResolveId para sua base.' } })
        return
    end
    local player = source
    send('link', { code = code, game_id = tostring(gameId) }, function(status)
        if GetPlayerName(player) then TriggerClientEvent('chat:addMessage', player, { args = { 'DV Studio', status == 200 and 'Seu Discord foi vinculado ao ID da cidade.' or 'Codigo invalido, expirado ou ID ja vinculado.' } }) end
    end)
end, false)
