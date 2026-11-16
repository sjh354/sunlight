import {setTimeout as delay} from 'node:timers/promises';

// arXiv는 요청 사이를 3초 이상 띄우라고 요구한다. 이 프로세스의 arXiv 요청(가져오기, 식별 확인, 원문 수집, 인용 미리보기)은
// 모두 arxivFetch로 보내 한 줄로 세운다. 요청이 시작되는 시각을 gapMs 이상 띄우고, 응답을 기다리는 동안 다음 요청을 막지는 않는다.
// gapMs는 테스트가 기다림 없이 돌 수 있도록 바꿀 수 있게 내보낸다.
export const arxivPace={gapMs:3000};
let next=0,queue=Promise.resolve();
export function arxivFetch(url,options){
  const turn=queue.then(async()=>{const at=Math.max(Date.now(),next);next=at+arxivPace.gapMs;if(at>Date.now())await delay(at-Date.now())});
  queue=turn;
  return turn.then(()=>fetch(url,options));
}
