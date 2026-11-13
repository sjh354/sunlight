import {test} from 'node:test';
import assert from 'node:assert/strict';
import {entryFromRows,parseReference,textRows} from '../src/references.js';

// PDF 좌표(pt, 아래가 0)의 글자 조각. 실제 arXiv 논문(내어쓰기 참고 문헌)의 배치를 본떴다.
const item=(str,x,y,width=200,size=9)=>({str,transform:[size,0,0,size,x,y],width});
const page=[
  item('Yufeng Cui, Honghao Chen, Haoge Deng, Xu Huang, Xinghang Li, Jirong Liu, Yang Liu, Zhuoyan Luo, Jinsheng',71,496,470),
  item('Wang, et al.',80,485,52),item('Emu3.5:',140,485,34),item('Native multimodal models are world learners.',179,485,192),item('arXiv preprint arXiv:2510.26583',379,485,136),item(', 2025.',515,485,28),
  item('https://arxiv.org/abs/2510.26583',81,474,138),item('.',218,474,3),
  item('Grégoire Delétang, Anian Ruoss, Paul-Ambroise Duquenne, Elliot Catt, Tim Genewein, Christopher Mattern, Jordi',71,457,470),
  item('Grau-Moya, Li Kevin Wenliang, Matthew Aitchison, Laurent Orseau, Marcus Hutter, and Joel Veness. Language',81,446,460),
  item('modeling is compression.',81,435,100),item('arXiv preprint arXiv:2309.10668',185,435,130),item(', 2023.',315,435,27),
  item('Chaorui Deng, Deyao Zhu, Kunchang Li, Chenhui Gou, Feng Li, Zeyu Wang, Shu Zhong, Weihao Yu, Xiaonan Nie,',71,418,470),
  item('Ziang Song, Guang Shi, and Haoqi Fan. Emerging properties in unified multimodal pretraining.',81,407,430),
];

test('a citation destination reads only its own hanging-indent reference entry',()=>{
  const rows=textRows(page);
  // hyperref 목적지는 항목 첫 줄 바로 위를 가리킨다. 앞 항목의 꼬리 줄(주소)과 다음 항목은 섞이지 않는다.
  const entry=entryFromRows(rows,{x:46,y:468});
  assert.equal(entry.text,'Grégoire Delétang, Anian Ruoss, Paul-Ambroise Duquenne, Elliot Catt, Tim Genewein, Christopher Mattern, Jordi Grau-Moya, Li Kevin Wenliang, Matthew Aitchison, Laurent Orseau, Marcus Hutter, and Joel Veness. Language modeling is compression. arXiv preprint arXiv:2309.10668, 2023.');
  assert.ok(entry.ended);
  // 다음 항목 목적지를 알면 그 위에서 끝난다.
  assert.match(entryFromRows(rows,{x:46,y:507},{starts:[{x:46,y:468}]}).text,/^Yufeng Cui.*arxiv\.org\/abs\/2510\.26583\.$/);
});

test('two-column reference lists keep each column apart',()=>{
  const rows=textRows([item('[1] A. Author and B. Writer. First left title. In Proc. Conf., 2020.',50,700,240),item('[7] C. Person. Right column title. Journal, 2019.',320,700,240),
    item('continued left line of the same entry',62,689,200),item('[2] D. Next. Another title. 2021.',50,678,240)]);
  const left=entryFromRows(rows,{x:46,y:710},{starts:[{x:316,y:710},{x:46,y:688}]});
  assert.equal(left.text,'[1] A. Author and B. Writer. First left title. In Proc. Conf., 2020. continued left line of the same entry');
});

test('reference text is split into title, authors and identifiers',()=>{
  const r=parseReference('Grégoire Delétang, Anian Ruoss, and Joel Veness. Language modeling is compression. arXiv preprint arXiv:2309.10668, 2023. https://arxiv.org/abs/2309.10668.');
  assert.deepEqual({title:r.title,authors:r.authors,etAl:r.etAl,arxiv:r.arxiv,year:r.year,url:r.url},{title:'Language modeling is compression',authors:['Grégoire Delétang','Anian Ruoss','Joel Veness'],etAl:false,arxiv:'2309.10668',year:'2023',url:'https://arxiv.org/abs/2309.10668'});
  const etAl=parseReference('Jang Hyun Cho, Andrea Madotto, Tengyu Ma, et al. PerceptionLM: Open-access data and models for detailed visual understanding. arXiv preprint arXiv:2504.13180, 2025.');
  assert.equal(etAl.title,'PerceptionLM: Open-access data and models for detailed visual understanding');assert.equal(etAl.etAl,true);assert.equal(etAl.authors.length,3);
  // 머리글자 이름(J. Smith)은 문장 경계가 아니다. 물음표로 끝나는 제목도 그대로 둔다.
  const initials=parseReference('[12] J. Smith and K. L. Doe. Are we on the right way for evaluating models? Advances in Neural Information Processing Systems, 37, 2024. doi:10.1000/xyz123.');
  assert.equal(initials.title,'Are we on the right way for evaluating models?');assert.deepEqual(initials.authors,['J. Smith','K. L. Doe']);assert.equal(initials.doi,'10.1000/xyz123');
  assert.equal(parseReference('A. Vaswani et al., “Attention is all you need,” in NeurIPS, 2017.').title,'Attention is all you need');
  assert.equal(parseReference('Kakaobrain. COYO-700M: Image-text pair dataset. https://github.com/kakaobrain/coyo-dataset, 2022.').title,'COYO-700M: Image-text pair dataset');
  assert.equal(parseReference('ByteDance Seed. Seedream 4.5, 2026. https://seed.bytedance.com/seedream4_5.').title,'Seedream 4.5');
});
