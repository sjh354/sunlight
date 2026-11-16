import React,{useEffect,useState} from 'react';
import {ArrowRight,LogOut,Monitor,Moon,ShieldCheck,Sparkles,Sun,Trash2,User} from 'lucide-react';
import {TagInput} from './fields.jsx';
import {useThemeChoice} from './theme.js';

const EMPTY={displayName:'',birthYear:null,bio:'',currentWork:'',interests:[],systemPrompt:''};
const number=n=>Number(n||0).toLocaleString('ko-KR');

// 사용자 페이지: 프로필(저장만), AI 이용 방식, 테마, 휴지통, 계정. 기획은 planning/user-page.md.
export default function UserPage({api,json,onOpenTrash,onProfile}){
  const [me,setMe]=useState(null),[draft,setDraft]=useState(EMPTY),[saved,setSaved]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [key,setKey]=useState(''),[editingKey,setEditingKey]=useState(false),[trashCount,setTrashCount]=useState(null),[theme,chooseTheme]=useThemeChoice();
  useEffect(()=>{
    api('/api/me').then(data=>{setMe(data);setDraft(data.profile)}).catch(err=>setError(err.message));
    api('/api/papers?trash=1').then(rows=>setTrashCount(rows.length)).catch(()=>{});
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
    </section>
    <section className="me-section" aria-labelledby="me-view">
      <h2 id="me-view"><Sun/>화면</h2>
      <div className="me-row stack"><div><b>테마</b><div className="me-sub">이 브라우저에만 저장됩니다.</div></div>
        <div className="segmented" role="group" aria-label="테마">{[['light','라이트',<Sun/>],['dark','다크',<Moon/>],['system','시스템 설정',<Monitor/>]].map(([value,label,icon])=><button key={value} aria-pressed={theme===value} onClick={()=>chooseTheme(value)}>{icon}{label}</button>)}</div></div>
    </section>
    <section className="me-section" aria-labelledby="me-trash">
      <h2 id="me-trash"><Trash2/>휴지통</h2>
      <div className="me-row"><div><b>{trashCount===null?'…':`${number(trashCount)}편`}</b><div className="me-sub">복원하거나 영구 삭제할 수 있습니다.</div></div><button className="outline" onClick={onOpenTrash}>휴지통 열기<ArrowRight/></button></div>
    </section>
    <section className="me-section" aria-labelledby="me-account">
      <h2 id="me-account"><LogOut/>계정</h2>
      <div className="me-row"><div><b>{me.email||me.name}</b><div className="me-sub">Google 계정으로 로그인했습니다.</div></div><button className="outline" onClick={async()=>{await api('/api/auth/logout',{method:'POST'});window.location.href='/'}}>로그아웃</button></div>
    </section>
  </div>;
}
