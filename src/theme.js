import {useState} from 'react';

const KEY='sunlight-theme';

// A saved choice wins; otherwise follow the system setting.
export function initialTheme(){
  try{const saved=localStorage.getItem(KEY);if(saved==='light'||saved==='dark')return saved}catch{}
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches?'dark':'light';
}

export function useTheme(){
  const [theme,setTheme]=useState(()=>document.documentElement.dataset.theme||initialTheme());
  function toggle(){
    const next=theme==='dark'?'light':'dark';
    document.documentElement.dataset.theme=next;
    try{localStorage.setItem(KEY,next)}catch{}
    setTheme(next);
  }
  return [theme,toggle];
}

// 사용자 페이지의 라이트·다크·시스템 설정 선택. 시스템 설정은 저장한 선택을 지운다.
export function useThemeChoice(){
  const read=()=>{try{const saved=localStorage.getItem(KEY);if(saved==='light'||saved==='dark')return saved}catch{}return 'system'};
  const [choice,setChoice]=useState(read);
  function choose(next){
    try{if(next==='system')localStorage.removeItem(KEY);else localStorage.setItem(KEY,next)}catch{}
    document.documentElement.dataset.theme=initialTheme();
    setChoice(next);
  }
  return [choice,choose];
}
