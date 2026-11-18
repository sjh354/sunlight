import React,{useEffect,useState} from 'react';
import {Link,useNavigate,useParams} from 'react-router-dom';
import {BookOpen} from 'lucide-react';

// 공유 링크(/shared/:versionId)를 연 사람이 보는 화면. 공용 DB의 arXiv 판본 제목을 보여 주고 자기 서재에 추가한다.
// 추가하면 PDF와 공용 요약·번역을 그 판본에서 그대로 쓰며, 공유한 사람의 필기·하이라이트·메모·대화는 따라오지 않는다.
export default function SharedPaper({api}){
  const {versionId}=useParams(),navigate=useNavigate();
  const [info,setInfo]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{let active=true;api(`/api/shared/${versionId}`).then(value=>{if(active)setInfo(value)}).catch(()=>{if(active)setError('공유된 논문을 찾지 못했습니다. 공용 논문(arXiv에서 가져온 논문)만 공유할 수 있습니다.')});return()=>{active=false}},[versionId]);
  async function add(){setBusy(true);setError('');try{const paper=await api(`/api/shared/${versionId}`,{method:'POST'});navigate(`/paper/${paper.id}`,{replace:true,state:{imported:true}})}catch(e){setError(e.message);setBusy(false)}}
  return <main className="shared-paper">
    <p className="muted">공유받은 논문</p>
    {info?<><h1>{info.title||(info.arxivId?`arXiv ${info.arxivId}`:'제목 없음')}</h1>
      {info.arxivId&&<p className="muted">arXiv {info.arxivId}</p>}
      <p className="muted">PDF와 AI 요약·키워드는 공용 자료를 그대로 씁니다. 공유한 사람의 필기·하이라이트·메모·대화는 포함되지 않습니다.</p>
      {info.itemId?<Link className="primary" to={`/paper/${info.itemId}`}><BookOpen size={15}/>내 서재에서 열기</Link>
        :<button className="primary" disabled={busy} onClick={add}>{busy&&<span className="spinner"/>}내 서재에 추가하고 열기</button>}</>
      :!error&&<p role="status">불러오는 중…</p>}
    {error&&<p role="alert" className="error">{error}</p>}
    <Link to="/">서재로 가기</Link>
  </main>;
}
