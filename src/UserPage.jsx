import React,{useEffect,useState} from 'react';
import {ArrowRight,Download,LogOut,Monitor,Moon,ShieldCheck,Sparkles,Sun,Trash2,User} from 'lucide-react';
import {TagInput} from './fields.jsx';
import {useThemeChoice} from './theme.js';
import {resetPreferences} from './preferences.js';

const EMPTY={displayName:'',birthYear:null,researchField:'',careerStage:null,answerLevel:null,bio:'',currentWork:'',interests:[],systemPrompt:''};
const CAREER=[['','지정 안 함'],['undergraduate','학부생'],['masters','석사과정'],['phd','박사과정'],['postdoc','박사후연구원'],['researcher','연구원'],['professor','교수'],['industry','산업계'],['other','기타']];
const LEVEL=[[null,'지정 안 함'],['basic','입문'],['major','전공'],['expert','전문가']];
const FEATURES={ask:'질문',translate:'선택 번역',explain:'설명',summary:'요약',image:'그림 설명','layout-translation':'페이지 번역'};
const MODES={admin:'운영자',plan:'크레딧',free:'무료',byok:'본인 키'};
const when=at=>new Date(at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
const signed=n=>n>0?`+${number(n)}`:n<0?`−${number(-n)}`:'0';
const EXPORTS=[['bib','서지 정보','BibTeX(.bib). 참고문헌 관리 도구나 LaTeX에 바로 넣을 수 있습니다.'],['md','노트·하이라이트','Markdown(.md). 논문마다 노트, 하이라이트 문장, 주석을 모읍니다.'],['json','전체 데이터','JSON(.json). AI 대화·필기·프로필·크레딧 내역까지 담습니다. API 키는 넣지 않습니다.']];
const number=n=>Number(n||0).toLocaleString('ko-KR');

// 사용자 페이지: 프로필(저장만), AI 이용 방식, 테마, 휴지통, 계정. 기획은 planning/user-page.md.
export default function UserPage({api,json,onOpenTrash,onProfile}){
  const [me,setMe]=useState(null),[draft,setDraft]=useState(EMPTY),[saved,setSaved]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [key,setKey]=useState(''),[editingKey,setEditingKey]=useState(false),[trashCount,setTrashCount]=useState(null),[theme,chooseTheme]=useThemeChoice();
  const [usage,setUsage]=useState(null),[deleting,setDeleting]=useState(false),[confirmEmail,setConfirmEmail]=useState(''),[notice,setNotice]=useState('');
  useEffect(()=>{
    api('/api/me').then(data=>{setMe(data);setDraft(data.profile)}).catch(err=>setError(err.message));
    // 휴지통 개수만 쓰므로 목록 대신 라이브러리 목록의 전체 수를 받는다.
    api('/api/library?view=trash&pageSize=10').then(r=>setTrashCount(r.total)).catch(()=>{});
  },[]);
  if(!me)return error?<div className="error" role="alert">{error}</div>:<p className="muted">불러오는 중…</p>;
  const dirty=JSON.stringify(draft)!==JSON.stringify(me.profile);
  const set=(field,value)=>{setDraft({...draft,[field]:value});setSaved(false)};
  async function run(action){setBusy(true);setError('');try{await action()}catch(err){setError(err.message)}finally{setBusy(false)}}
  const saveProfile=()=>run(async()=>{const profile=await api('/api/me/profile',json('PUT',draft));setMe({...me,profile});setDraft(profile);setSaved(true);onProfile?.(profile)});
  const setAi=ai=>setMe(current=>({...current,ai}));
  const togglePlan=()=>run(async()=>setAi(await api('/api/me/ai',json('PUT',{planEnabled:!me.ai.planEnabled}))));
  const saveKey=()=>run(async()=>{setAi(await api('/api/me/ai/key',json('PUT',{key})));setKey('');setEditingKey(false)});
  const deleteKey=()=>{if(window.confirm('등록한 OpenAI API 키를 삭제할까요?'))run(async()=>setAi(await api('/api/me/ai/key',{method:'DELETE'})))};
  const toggleUsage=()=>usage?setUsage(null):run(async()=>setUsage(await api('/api/me/usage')));
  const resetView=()=>{if(window.confirm('기억한 화면 설정(정렬·시작 화면·패널 폭·그래프 설정·펜 색 등)을 기본값으로 되돌릴까요?'))run(async()=>{await resetPreferences();setNotice('화면 설정을 기본값으로 되돌렸습니다. 다른 화면은 다시 열 때 기본값으로 보입니다.')})};
  const removeAccount=()=>run(async()=>{await api('/api/me',json('DELETE',{confirmEmail}));window.location.href='/'});
  const field=(label,name,limit,input)=><label className="me-field"><span>{label}{limit&&<small>{(draft[name]||'').length}/{number(limit)}</small>}</span>{input}</label>;
  const freeUsage=ai=><><div className="me-sub" style={{marginTop:10}}>{ai.planEnabled?'크레딧이 없어 무료 한도로 씁니다. ':'키가 없으면 '}하루 {number(ai.freeLimit)} 크레딧(${(ai.freeLimit/1000).toFixed(2)})까지 무료로 쓸 수 있습니다. 오늘 사용: <b>{number(Math.min(ai.freeUsed,ai.freeLimit))}/{number(ai.freeLimit)}</b> (한국 시간 자정에 초기화)</div>
    <div className="meter" role="meter" aria-label="오늘 무료 사용량" aria-valuemin={0} aria-valuemax={ai.freeLimit} aria-valuenow={Math.min(ai.freeUsed,ai.freeLimit)}><i style={{width:`${Math.min(100,ai.freeUsed/Math.max(ai.freeLimit,1)*100)}%`}}/></div></>;
  const ai=me.ai,keyForm=<div className="key-row"><input className="me-input" type="password" autoComplete="off" aria-label="OpenAI API 키" placeholder="sk-로 시작하는 키" value={key} onChange={e=>setKey(e.target.value)}/><button className="primary" disabled={busy||!key.trim()} onClick={saveKey}>저장</button>{editingKey&&<button className="outline" onClick={()=>{setEditingKey(false);setKey('')}}>취소</button>}</div>;
  return <div className="me-page">
    {error&&<div className="error" role="alert">{error}<button onClick={()=>setError('')}>닫기</button></div>}
    <section className="me-section" aria-labelledby="me-profile">
      <h2 id="me-profile"><User/>프로필</h2>
      <p className="me-desc">모두 비워 둘 수 있습니다. 아직 AI 요청에는 적용하지 않습니다.</p>
      <div className="me-grid">
        {field('표시 이름','displayName',50,<input className="me-input" maxLength={50} value={draft.displayName} placeholder={me.name} onChange={e=>set('displayName',e.target.value)}/>)}
        {field('출생 연도','birthYear',null,<input className="me-input" type="number" inputMode="numeric" min={1900} max={new Date().getFullYear()} placeholder="예: 1999" value={draft.birthYear??''} onChange={e=>set('birthYear',e.target.value===''?null:Number(e.target.value))}/>)}
        <div className="wide">{field('소개','bio',1000,<textarea className="me-input" rows={2} maxLength={1000} value={draft.bio} onChange={e=>set('bio',e.target.value)}/>)}</div>
        <div className="wide">{field('지금 하는 일','currentWork',500,<input className="me-input" maxLength={500} value={draft.currentWork} onChange={e=>set('currentWork',e.target.value)}/>)}</div>
        <div className="wide me-pair">{field('연구 분야','researchField',100,<input className="me-input" maxLength={100} value={draft.researchField} placeholder="예: 자연어처리" onChange={e=>set('researchField',e.target.value)}/>)}
          {field('학위·경력 단계','careerStage',null,<select className="me-input" value={draft.careerStage||''} onChange={e=>set('careerStage',e.target.value||null)}>{CAREER.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>)}</div>
        <div className="me-field wide"><span>답변 수준</span><div className="segmented answer-level" role="group" aria-label="답변 수준">{LEVEL.map(([value,label])=><button key={label} type="button" aria-pressed={draft.answerLevel===value} onClick={()=>set('answerLevel',value)}>{label}</button>)}</div>
          <span className="me-hint">질문·대화에 프로필을 적용할 때 가장 먼저 쓸 항목입니다.</span></div>
        <div className="me-field wide"><span>관심 분야<small>{draft.interests.length}/20</small></span><TagInput tags={draft.interests} placeholder="관심 분야 입력 후 Enter" onChange={tags=>set('interests',tags.slice(0,20).map(t=>t.slice(0,50)))}/></div>
        <div className="wide">{field('사용자 지정 시스템 프롬프트','systemPrompt',2000,<textarea className="me-input" rows={3} maxLength={2000} value={draft.systemPrompt} placeholder="예: 수식은 직관부터 설명하고, 관련 선행 연구를 함께 짚어 주세요." onChange={e=>set('systemPrompt',e.target.value)}/>)}
          <span className="me-hint">저장만 하고 아직 어떤 AI 요청에도 넣지 않습니다.</span></div>
      </div>
      <div className="me-actions">{dirty?<span className="me-hint">바뀐 내용이 있습니다</span>:saved&&<span className="me-hint" role="status">저장됨</span>}<button className="primary" disabled={busy||!dirty} onClick={saveProfile}>저장</button></div>
    </section>
    <section className="me-section" aria-labelledby="me-ai">
      <h2 id="me-ai"><Sparkles/>AI 이용</h2>
      <p className="me-desc">논문을 열 때 만드는 요약·키워드는 공용으로 저장되므로 아래 한도와 크레딧에서 빠집니다.</p>
      {ai.mode==='admin'?<div className="admin-note"><ShieldCheck/><span>운영자 계정: 서버 키로 제한 없이 사용합니다.</span></div>:<>
        <div className="me-row"><div><b>요금제</b><div className="me-sub">{ai.planEnabled?'켜면 운영자가 지급한 크레딧으로 AI를 씁니다.':ai.keyHint?'꺼져 있습니다. 등록한 API 키로 AI를 씁니다.':'꺼져 있습니다. API 키를 넣으면 제한 없이 본인 키로 씁니다.'}</div></div>
          <button className="switch" role="switch" aria-checked={ai.planEnabled} aria-label="요금제" disabled={busy} onClick={togglePlan}/></div>
        <div className="plan-panel">{ai.planEnabled?<>
          <div className="me-sub">잔여 크레딧</div><div className="credit">{number(ai.credits)}<small>약 ${(Math.max(ai.credits,0)/1000).toFixed(2)}</small></div>
          <div className="me-sub" style={{marginTop:8}}>이번 달 사용 {number(ai.monthCredits)} 크레딧 · 1 크레딧 = 모델 API 비용 $0.001</div>
          {ai.credits<=0&&freeUsage(ai)}
        </>:<>
          <div className="me-field"><span>OpenAI API 키</span>{ai.keyHint&&!editingKey?<div className="key-row"><input className="me-input" readOnly aria-label="등록한 키 끝 4자리" value={`sk-…${ai.keyHint}`}/><button className="outline" onClick={()=>setEditingKey(true)}>변경</button><button className="outline danger" disabled={busy} onClick={deleteKey}>삭제</button></div>:keyForm}</div>
          {!ai.canStoreKeys&&<div className="me-sub" style={{marginTop:8}}>서버에 키 암호화 설정이 없어 지금은 키를 등록할 수 없습니다.</div>}
          {ai.keyHint?<div className="me-sub" style={{marginTop:8}}>본인 OpenAI 계정으로 요금이 청구됩니다. 키는 암호화해 저장하고 화면에는 끝 4자리만 보여줍니다.</div>:freeUsage(ai)}
        </>}</div></>}
      <div className="me-row" style={{marginTop:12}}><span className="me-sub">최근 AI 사용 기록</span><button className="outline" aria-expanded={Boolean(usage)} disabled={busy} onClick={toggleUsage}>사용 내역</button></div>
      {usage&&<div className="usage">
        <h3>사용 내역 (최근 100건)</h3>
        {usage.entries.length?<table><thead><tr><th>날짜</th><th>내용</th><th>방식</th><th className="num">크레딧</th><th className="num">잔액</th></tr></thead><tbody>
          {usage.entries.map((e,i)=><tr key={i}><td>{when(e.at)}</td><td>{e.kind==='usage'?FEATURES[e.feature]||e.feature:e.kind==='grant'?'운영자 지급':'운영자 조정'}</td><td>{e.kind==='usage'?MODES[e.mode]:'크레딧'}</td>
            <td className={'num'+(e.credits>0?' plus':'')}>{e.credits===null?'—':signed(e.credits)}</td><td className="num">{e.balanceAfter===null?'':number(e.balanceAfter)}</td></tr>)}</tbody></table>:<p className="me-sub usage-empty">아직 기록이 없습니다.</p>}
        <h3>무료 사용 (최근 30일)</h3>
        {usage.freeDays.length?<table><tbody>{usage.freeDays.map(d=><tr key={d.day}><td>{d.day.slice(5)}</td><td className="num">{number(d.credits)} / {number(usage.freeLimit)}</td></tr>)}</tbody></table>:<p className="me-sub usage-empty">무료로 쓴 기록이 없습니다.</p>}
        <p className="me-sub usage-empty">본인 키로 쓴 요청은 비용을 서버가 알 수 없어 크레딧을 비워 둡니다. 비용은 OpenAI 사용량 화면에서 확인하세요.</p>
      </div>}
    </section>
    <section className="me-section" aria-labelledby="me-view">
      <h2 id="me-view"><Sun/>화면</h2>
      <div className="me-row stack"><div><b>테마</b><div className="me-sub">이 브라우저에만 저장됩니다.</div></div>
        <div className="segmented" role="group" aria-label="테마">{[['light','라이트',<Sun/>],['dark','다크',<Moon/>],['system','시스템 설정',<Monitor/>]].map(([value,label,icon])=><button key={value} aria-pressed={theme===value} onClick={()=>chooseTheme(value)}>{icon}{label}</button>)}</div></div>
      <div className="me-row" style={{marginTop:14}}><div><b>기억한 화면 설정</b><div className="me-sub">정렬·시작 화면·패널 폭·그래프 설정·펜 색 등 마지막 선택을 계정에 저장해 다른 기기에서도 이어 씁니다.</div></div><button className="outline" disabled={busy} onClick={resetView}>기본값으로 되돌리기</button></div>
      {notice&&<p className="me-sub" role="status" style={{marginTop:8}}>{notice}</p>}
    </section>
    <section className="me-section" aria-labelledby="me-data">
      <h2 id="me-data"><Download/>데이터</h2>
      <p className="me-desc">휴지통 밖의 논문만 담습니다. PDF 파일은 넣지 않습니다.</p>
      <div className="export-list">{EXPORTS.map(([format,label,desc])=><div className="me-row" key={format}><div><b>{label}</b><div className="me-sub">{desc}</div></div><a className="outline" href={`/api/me/export?format=${format}`} download><Download/>내려받기</a></div>)}</div>
    </section>
    <section className="me-section" aria-labelledby="me-trash">
      <h2 id="me-trash"><Trash2/>휴지통</h2>
      <div className="me-row"><div><b>{trashCount===null?'…':`${number(trashCount)}편`}</b><div className="me-sub">복원하거나 영구 삭제할 수 있습니다.</div></div><button className="outline" onClick={onOpenTrash}>휴지통 열기<ArrowRight/></button></div>
    </section>
    <section className="me-section" aria-labelledby="me-account">
      <h2 id="me-account"><LogOut/>계정</h2>
      <div className="me-row"><div><b>{me.email||me.name}</b><div className="me-sub">Google 계정으로 로그인했습니다.</div></div><button className="outline" onClick={async()=>{await api('/api/auth/logout',{method:'POST'});window.location.href='/'}}>로그아웃</button></div>
      <div className="me-row" style={{marginTop:14}}><div><b>계정 삭제</b><div className="me-sub">서재와 모든 개인 데이터를 지웁니다. 되돌릴 수 없습니다.</div></div><button className="outline danger" onClick={()=>{setConfirmEmail('');setDeleting(true)}}>계정 삭제</button></div>
    </section>
    {deleting&&<div className="dialog-backdrop" onClick={e=>{if(e.target===e.currentTarget)setDeleting(false)}}><div className="dialog delete-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-title" onKeyDown={e=>{if(e.key==='Escape')setDeleting(false)}}>
      <h2 id="delete-title">계정을 삭제할까요?</h2>
      <p className="me-sub">먼저 위의 <b>데이터</b>에서 필요한 자료를 내려받아 두세요.</p>
      <b className="delete-heading">지우는 것</b>
      <ul><li>서재 논문 전부(휴지통 포함)와 노트·태그·폴더·하이라이트·주석·필기·AI 대화</li><li>직접 올린 PDF와 웹 캡처 중 다른 계정이 쓰지 않는 파일</li><li>프로필, 등록한 API 키{ai.credits>0?`, 크레딧 ${number(ai.credits)}`:''}과 사용 내역</li></ul>
      <b className="delete-heading">남는 것</b>
      <ul><li>공용 논문 정보와 공용 요약·번역, arXiv에서 받은 PDF (개인을 알아볼 정보 없음)</li></ul>
      <label className="me-field"><span>확인을 위해 이메일({me.email})을 입력하세요</span><input className="me-input" autoFocus autoComplete="off" value={confirmEmail} onChange={e=>setConfirmEmail(e.target.value)} placeholder={me.email}/></label>
      {error&&<div className="error" role="alert">{error}</div>}
      <div className="dialog-actions"><button className="outline" onClick={()=>setDeleting(false)}>취소</button><button className="danger-fill" disabled={busy||confirmEmail.trim().toLowerCase()!==String(me.email||'').toLowerCase()} onClick={removeAccount}>영구 삭제</button></div>
    </div></div>}
  </div>;
}
