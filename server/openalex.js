// OPENALEX_API_KEY가 설정돼 있으면 모든 OpenAlex 요청에 키를 붙이고, 없으면 키 없이 보낸다.
// 키가 담긴 주소는 로그나 오류 메시지에 남기지 않는다.
export const openalexKey=()=>process.env.OPENALEX_API_KEY?.trim()||'';
// 받은 형태(문자열 또는 URL)를 그대로 돌려준다.
export function openalexUrl(address){
  const key=openalexKey();if(!key)return address;
  const url=new URL(address);url.searchParams.set('api_key',key);return typeof address==='string'?url.href:url;
}
