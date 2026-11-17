import {useEffect,useRef} from 'react';

// 펼친 메뉴를 메뉴 바깥을 누르면 닫는다. 돌려준 ref를 메뉴를 감싼 요소에 붙인다.
// 포커스가 옮겨 갈 때 닫는 onBlur만으로는 부족하다. 터치 기기(iPhone Safari 등)는 버튼을 눌러도 포커스가 옮겨 가지 않아 바깥을 눌러도 닫히지 않는다.
export default function useOutsideClose(open,close){
  const box=useRef(null);
  useEffect(()=>{
    if(!open)return;
    const down=e=>{if(box.current&&!box.current.contains(e.target))close()};
    document.addEventListener('pointerdown',down,true);
    return()=>document.removeEventListener('pointerdown',down,true);
  },[open]);
  return box;
}
