export async function readApi<T>(response:Response):Promise<T>{
  const contentType=response.headers.get('content-type')||'';
  if(!contentType.includes('application/json'))throw new Error('O servidor respondeu com uma página em vez de dados. Abra https://www.dvstudiobots.com.br/painel e tente novamente. Se persistir, confira o deploy e o domínio na Discloud.');
  let data:unknown;
  try{data=await response.json();}catch{throw new Error('Resposta incompleta do servidor. Tente novamente.');}
  if(!response.ok){const message=(data as {error?:string})?.error;throw new Error(response.status===401?'Sua sessão expirou. Entre novamente com Discord.':message||`Não foi possível concluir a solicitação (${response.status}).`);}
  return data as T;
}
export async function apiRequest<T>(url:string,options?:RequestInit):Promise<T>{
  return readApi<T>(await fetch(url,{...options,credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...options?.headers}}));
}
