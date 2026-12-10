import {setTimeout as delay} from 'node:timers/promises';

// arXiv는 프로그램이 자동으로 부르는 export.arxiv.org 요청 사이를 3초 이상 띄우라고 요구한다.
export const arxivPace={gapMs:3000};
let next=0,queue=Promise.resolve();
export function arxivFetch(url,options){
  const turn=queue.then(async()=>{const at=Math.max(Date.now(),next);next=at+arxivPace.gapMs;if(at>Date.now())await delay(at-Date.now())});
  queue=turn;
  return turn.then(()=>fetch(url,options));
}
