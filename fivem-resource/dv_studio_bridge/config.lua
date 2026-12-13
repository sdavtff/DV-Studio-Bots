Config = {}
Config.Site = 'https://www.dvstudiobots.com.br'
Config.GuildId = GetConvar('dvstudio_guild_id', '') -- Definido em server.cfg
Config.Secret = GetConvar('dvstudio_secret', '') -- Nunca publique a chave no repositorio
Config.ServerName = GetConvar('sv_hostname', 'Minha cidade')

-- Ajuste este adaptador ao seu fork de vRP/Creative. Deve retornar o Passport/ID numerico do jogador.
Config.ResolveId = function(source)
    if vRP and type(vRP.Passport) == 'function' then return vRP.Passport(source) end
    if vRP and type(vRP.getUserId) == 'function' then return vRP.getUserId(source) end
    return nil
end
