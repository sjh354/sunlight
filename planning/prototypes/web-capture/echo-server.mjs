// 쿠키 확인용 서버. 브라우저 탭으로 / 를 열면 Sunlight 세션과 같은 속성(HttpOnly, SameSite=Lax)의 쿠키를 심고,
// 확장이 /check 를 요청하면 그 쿠키가 실려 왔는지와 Origin 헤더를 돌려준다.
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';

const port = Number(process.env.PORT) || 8787;
createServer((req, res) => {
  const cookie = /(?:^|;\s*)proto_session=([^;]+)/.exec(req.headers.cookie || '')?.[1] || null;
  if (req.url === '/check') {
    console.log(req.method, 'cookie:', Boolean(cookie), 'origin:', req.headers.origin || '-', 'sec-fetch-site:', req.headers['sec-fetch-site'] || '-');
    res.writeHead(200, {'content-type': 'application/json'});
    return res.end(JSON.stringify({cookieSent: Boolean(cookie), origin: req.headers.origin || null, secFetchSite: req.headers['sec-fetch-site'] || null}));
  }
  res.writeHead(200, {'content-type': 'text/html; charset=utf-8', 'set-cookie': `proto_session=${randomUUID()}; HttpOnly; SameSite=Lax; Path=/`});
  res.end('<p>쿠키를 설정했습니다. 확장 팝업에서 <b>쿠키 확인</b>을 누르세요.</p>');
}).listen(port, '127.0.0.1', () => console.log(`echo server: http://127.0.0.1:${port}`));
