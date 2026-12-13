import { useEffect, useState, type FormEvent } from 'react';

type Config={enabled:number;mode:'manual'|'automatic';approved_role_id:string;review_channel_id:string;panel_channel_id:string;question_one:string;question_two:string};
type Application={id:number;user_id:string;answer_one:string;answer_two:string;status:'pending'|'approved'|'rejected';submitted_at:string;reviewed_at:string|null};
type Data={config:Config;applications:Application[];bot_connected:boolean};
type Props={guildId:string;csrf:string;role:string};
async function api<T>(url:string,options?:RequestInit):Promise<T>{const response=await fetch(url,{credentials:'same-origin',...options});const data=await response.json();if(!response.ok)throw new Error(data.error||'Não foi possível concluir.');return data as T;}

export default function WhitelistPanel({guildId,csrf,role}:Props){
  const [data,setData]=useState<Data|null>(null),[form,setForm]=useState<Config|null>(null),[channel,setChannel]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const base=`/api/guilds/${guildId}/whitelist`;
  const load=async()=>{const result=await api<Data>(base);setData(result);setForm(result.config);setChannel(result.config.panel_channel_id);};
  useEffect(()=>{setData(null);load().catch(e=>setError(e.message));},[guildId]);
  const patch=(key:keyof Config,value:string|number)=>setForm(current=>current?{...current,[key]:value}:current);
  const send=async(path:string,payload:unknown,success:string,method='POST')=>{setBusy(true);setError('');setMessage('');try{await api(base+path,{method,headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(payload)});await load();setMessage(success);}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
  if(!data||!form)return <div className="dash-panel">{error?<p className="dash-error">{error}</p>:<p>Carregando whitelist...</p>}</div>;
  return <div className="dash-panel whitelist-panel"><h2>Whitelist da cidade</h2><p>Receba candidaturas pelo Discord e decida quem poderá entrar. A aprovação adiciona o cargo configurado ao membro.</p>
    {error&&<div className="dash-error" role="alert">{error}</div>}{message&&<div className="dash-success" role="status">{message}</div>}
    <div className="dash-system"><b>Bot Discord</b><span>{data.bot_connected?'Conectado':'Desconectado — configure DISCORD_BOT_TOKEN'}</span></div>
    <form onSubmit={(e:FormEvent)=>{e.preventDefault();void send('',{...form,enabled:!!form.enabled},'Whitelist configurada.','PATCH');}}>
      <label className="dash-check"><input type="checkbox" checked={!!form.enabled} onChange={e=>patch('enabled',e.target.checked?1:0)} disabled={busy||role==='viewer'}/> Habilitar whitelist</label>
      <label>Modo de aprovação<select value={form.mode} onChange={e=>patch('mode',e.target.value)} disabled={busy||role==='viewer'}><option value="manual">Manual — equipe analisa no painel</option><option value="automatic">Automática — concede o cargo após o formulário</option></select></label>
      <label>ID do cargo de aprovado<input value={form.approved_role_id} onChange={e=>patch('approved_role_id',e.target.value)} placeholder="ID do cargo no Discord" pattern="[0-9]{0,22}" disabled={busy||role==='viewer'}/></label>
      <label>ID do canal de registros<input value={form.review_channel_id} onChange={e=>patch('review_channel_id',e.target.value)} placeholder="Opcional" pattern="[0-9]{0,22}" disabled={busy||role==='viewer'}/></label>
      <label>Primeira pergunta<input value={form.question_one} maxLength={45} minLength={5} onChange={e=>patch('question_one',e.target.value)} disabled={busy||role==='viewer'}/></label>
      <label>Segunda pergunta<input value={form.question_two} maxLength={45} minLength={5} onChange={e=>patch('question_two',e.target.value)} disabled={busy||role==='viewer'}/></label>
      <button className="dash-primary" disabled={busy||role==='viewer'}>Salvar whitelist</button>
    </form>
    <div className="dash-ticket-publish"><h3>Publicar formulário</h3><p>O bot enviará um botão de candidatura no canal indicado. Salve as configurações antes de publicar.</p><form onSubmit={e=>{e.preventDefault();void send('/panel',{channel_id:channel},'Formulário publicado no Discord.');}}><label>ID do canal de texto<input value={channel} onChange={e=>setChannel(e.target.value)} pattern="[0-9]{15,22}" required disabled={busy||!['owner','admin'].includes(role)}/></label><button className="dash-primary" disabled={busy||!data.bot_connected||!['owner','admin'].includes(role)}>Publicar formulário</button></form></div>
    <h3>Candidaturas recentes</h3>{data.applications.length?<div className="whitelist-list">{data.applications.map(a=><article key={a.id}><div className="whitelist-head"><b>#{a.id} · Usuário {a.user_id}</b><span>{a.status==='pending'?'Em análise':a.status==='approved'?'Aprovada':'Recusada'}</span></div><p><strong>{form.question_one}</strong><br/>{a.answer_one}</p><p><strong>{form.question_two}</strong><br/>{a.answer_two}</p><small>Enviada em {new Date(a.submitted_at).toLocaleString('pt-BR')}</small>{a.status==='pending'&&role!=='viewer'&&<div className="whitelist-actions"><button className="dash-primary" disabled={busy||!data.bot_connected} onClick={()=>void send('/review',{id:a.id,action:'approved'},'Candidatura aprovada e cargo concedido.')}>Aprovar</button><button disabled={busy||!data.bot_connected} onClick={()=>void send('/review',{id:a.id,action:'rejected'},'Candidatura recusada.')}>Recusar</button></div>}</article>)}</div>:<div className="dash-empty">Ainda não há candidaturas.</div>}
  </div>;
}
