export const openalexKey=()=>process.env.OPENALEX_API_KEY?.trim()||'';
export function openalexUrl(address){
  const key=openalexKey();if(!key)return address;
  const url=new URL(address);url.searchParams.set('api_key',key);return typeof address==='string'?url.href:url;
}
