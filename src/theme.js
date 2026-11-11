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
