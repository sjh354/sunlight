import {useState} from 'react';

const KEY='sunlight-theme';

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
