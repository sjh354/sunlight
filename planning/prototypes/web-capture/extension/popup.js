const $ = id => document.getElementById(id);
const show = (id, value) => { $(id).hidden = false; $(id).textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2); };

// 디버거 안내 띠가 뜨면 팝업이 닫힐 수 있다. 캡처는 백그라운드에서 계속되고 다시 열면 마지막 기록을 보여준다.
chrome.storage.local.get('captures').then(({captures = []}) => { if (captures.length) show('last', summary(captures.at(-1))); });

function summary(r) {
  return {
    제목: r.title, 주소: r.canonical, 범위: r.scopeUsed, 본문요소: r.target, 제목포함: r.titleIncluded,
    해시: r.hash.slice(0, 16), 본문글자수: r.textLength, 이전캡처와해시같음: r.sameHashAsPrevious,
    용지: `${r.paperWidthIn} × ${r.paperHeightIn} in (레이아웃 ${r.layoutPx}px)`, 크기KB: Math.round(r.bytes / 1024), 소요ms: r.ms,
    숨긴고정요소: r.hiddenFixed, 숨긴형제요소: r.hiddenSiblings, 파일: r.filename,
  };
}

$('capture').onclick = async () => {
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  $('status').textContent = '캡처 중… (끝나면 탭이 새로고침됩니다)';
  const options = {scope: $('scope').value, width: $('width').value, ratio: $('ratio').value};
  const response = await chrome.runtime.sendMessage({type: 'capture', tabId: tab.id, options});
  $('status').textContent = response.ok ? '저장했습니다.' : `실패: ${response.error}`;
  if (response.ok) show('last', summary(response.result.record));
};

$('cookie').onclick = async () => {
  const response = await chrome.runtime.sendMessage({type: 'cookie', base: $('base').value.replace(/\/$/, '')});
  show('cookieResult', response.ok ? response.result : response.error);
};

$('export').onclick = async () => {
  const {captures = []} = await chrome.storage.local.get('captures');
  const url = URL.createObjectURL(new Blob([JSON.stringify(captures, null, 2)], {type: 'application/json'}));
  await chrome.downloads.download({url, filename: 'sunlight-capture/captures.json', conflictAction: 'uniquify'});
};
