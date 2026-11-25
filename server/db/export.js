// 데이터 내보내기: 휴지통 밖 서재 항목의 서지 정보(BibTeX), 노트·하이라이트(Markdown), 전체 개인 데이터(JSON).
// PDF 파일과 사용자 API 키는 넣지 않는다.

// 폴더 경로(상위/하위)를 만드는 WITH 절. $1은 사용자 id다.
const FOLDER_PATHS=`WITH RECURSIVE folder_paths AS (SELECT id,name::text AS path FROM folders WHERE user_id=$1 AND parent_id IS NULL
  UNION ALL SELECT f.id,fp.path||'/'||f.name FROM folders f JOIN folder_paths fp ON f.parent_id=fp.id)`;
async function libraryRows(pool,userId){
  return (await pool.query(`${FOLDER_PATHS} SELECT i.id,i.title,i.rating,i.note,i.created_at,i.last_opened_at,i.in_reading_list,i.arxiv_id,i.version_id IS NOT NULL AS has_pdf,
      v.origin,w.id AS work_id,w.title AS work_title,m.publication_year,m.venue,m.authors,m.author_count,
      (SELECT value FROM work_identifiers x WHERE x.work_id=w.id AND x.kind='doi' ORDER BY value LIMIT 1) AS doi,
      (SELECT value FROM work_identifiers x WHERE x.work_id=w.id AND x.kind='arxiv' ORDER BY value LIMIT 1) AS arxiv,
      wc.url AS web_url,wc.site_name AS web_site,wc.captured_at AS web_captured_at,
      fs.library_item_id IS NOT NULL AS has_folder_suggestion,(SELECT path FROM folder_paths WHERE id=fs.folder_id) AS suggested_folder,fs.reason AS suggestion_reason,fs.dismissed AS suggestion_dismissed,
      ARRAY(SELECT tag FROM paper_tags t WHERE t.library_item_id=i.id ORDER BY tag) AS tags,
      ARRAY(SELECT path FROM folder_paths fp JOIN paper_folders pf ON pf.folder_id=fp.id WHERE pf.library_item_id=i.id ORDER BY path) AS folders
    FROM library_items i LEFT JOIN versions v ON v.id=i.version_id LEFT JOIN works w ON w.id=COALESCE(v.work_id,i.work_id)
    LEFT JOIN work_metadata m ON m.work_id=w.id AND m.status='ok' LEFT JOIN web_captures wc ON wc.library_item_id=i.id LEFT JOIN folder_suggestions fs ON fs.library_item_id=i.id
    WHERE i.user_id=$1 AND i.deleted_at IS NULL ORDER BY i.created_at,i.id`,[userId])).rows;
}
const titleOf=r=>r.origin!=='web'&&r.work_title?r.work_title:r.title;
const byItem=(rows,key='library_item_id')=>rows.reduce((map,row)=>map.set(row[key],[...(map.get(row[key])||[]),row]),new Map());
async function itemRows(pool,userId,table,fields,order='page,created_at'){
  return byItem((await pool.query(`SELECT t.library_item_id,${fields} FROM ${table} t JOIN library_items i ON i.id=t.library_item_id WHERE i.user_id=$1 AND i.deleted_at IS NULL ORDER BY ${order}`,[userId])).rows);
}

// BibTeX 특수 문자를 이스케이프한다. 한글 등 유니코드는 그대로 둔다(biber·최신 bibtex가 읽는다).
const bib=value=>String(value??'').replace(/[\\{}]/g,c=>c==='\\'?'\\textbackslash{}':`\\${c}`).replace(/([&%$#_])/g,'\\$1').replace(/~/g,'\\textasciitilde{}').replace(/\^/g,'\\textasciicircum{}').replace(/\s+/g,' ').trim();
const ascii=value=>String(value||'').normalize('NFKD').replace(/[^A-Za-z0-9 ]/g,'').toLowerCase();
export function toBibtex(rows){
  const used=new Map();
  return rows.map(r=>{
    const authors=(r.authors||[]).map(a=>a.name).filter(Boolean),year=r.publication_year||(r.web_captured_at?new Date(r.web_captured_at).getFullYear():null),title=titleOf(r);
    const surname=ascii(authors[0]?.split(' ').at(-1))||'paper',word=ascii(title).split(' ').find(w=>w.length>2)||'untitled';
    let key=`${surname}${year||'nd'}${word}`;const seen=used.get(key)||0;used.set(key,seen+1);if(seen)key+=String.fromCharCode(96+seen);
    const arxiv=r.arxiv||r.arxiv_id,web=r.origin==='web',type=web||(!r.venue&&arxiv)||!r.venue?'misc':'article';
    const fields=[['title',`{${bib(title)}}`],authors.length&&['author',bib([...authors,...(r.author_count>authors.length?['others']:[])].join(' and '))],year&&['year',year],
      !web&&r.venue&&['journal',bib(r.venue)],r.doi&&['doi',bib(r.doi)],arxiv&&['eprint',bib(arxiv)],arxiv&&['archivePrefix','arXiv'],
      web&&['url',bib(r.web_url)],web&&r.web_site&&['howpublished',bib(r.web_site)],web&&['urldate',new Date(r.web_captured_at).toISOString().slice(0,10)]].filter(Boolean);
    return `@${type}{${key},\n${fields.map(([k,v])=>`  ${k} = {${v}}`).join(',\n')}\n}`;
  }).join('\n\n')+'\n';
}

const COLORS={yellow:'노랑',green:'초록',blue:'파랑',pink:'분홍',purple:'보라'};
const quote=text=>String(text||'').replace(/\s+/g,' ').trim();
export function toMarkdown(rows,highlights,annotations,exportedAt=new Date()){
  const out=[`# Sunlight 노트·하이라이트`,``,`내보낸 날짜: ${exportedAt.toISOString().slice(0,10)} · 논문 ${rows.length}편`];
  for(const r of rows){
    out.push('',`## ${titleOf(r)}`,'');
    const meta=[r.rating?`별점 ${'★'.repeat(r.rating)}${'☆'.repeat(5-r.rating)}`:null,r.tags.length?`태그: ${r.tags.join(', ')}`:null,r.folders.length?`폴더: ${r.folders.join(', ')}`:null,r.web_url?`원본: ${r.web_url}`:null].filter(Boolean);
    if(meta.length)out.push(...meta.map(x=>`- ${x}`),'');
    if(r.note.trim())out.push('### 노트','',r.note.trim(),'');
    const h=highlights.get(r.id)||[],a=annotations.get(r.id)||[];
    if(h.length)out.push('### 하이라이트','',...h.map(x=>`- ${x.page}쪽 (${COLORS[x.color]||x.color}) "${quote(x.selected_text)}"`),'');
    if(a.length)out.push('### 주석','',...a.map(x=>`- ${x.page}쪽 "${quote(x.selected_text)}"\n  - ${quote(x.body)}`),'');
  }
  return out.join('\n').replace(/\n{3,}/g,'\n\n')+'\n';
}

export async function exportData(pool,userId,format){
  const rows=await libraryRows(pool,userId);
  if(format==='bib')return {filename:'sunlight-library.bib',type:'application/x-bibtex; charset=utf-8',body:toBibtex(rows)};
  const highlights=await itemRows(pool,userId,'highlights','t.page,t.selected_text,t.color,t.created_at'),annotations=await itemRows(pool,userId,'annotations','t.page,t.selected_text,t.body,t.created_at');
  if(format==='md')return {filename:'sunlight-notes.md',type:'text/markdown; charset=utf-8',body:toMarkdown(rows,highlights,annotations)};
  const messages=await itemRows(pool,userId,'messages','t.role,t.content,t.created_at','t.sequence'),ink=await itemRows(pool,userId,'ink_strokes','t.page,t.points,t.color,t.width,t.tool,t.created_at','t.created_at'),figures=await itemRows(pool,userId,'figure_explanations','t.figure_key,t.response','t.figure_key');
  const profile=(await pool.query('SELECT display_name,birth_year,bio,current_work,research_field,career_stage,answer_level,interests,system_prompt FROM user_profiles WHERE user_id=$1',[userId])).rows[0]||null;
  const ai=(await pool.query('SELECT plan_enabled,credit_balance FROM user_ai_settings WHERE user_id=$1',[userId])).rows[0]||null;
  const ledger=(await pool.query('SELECT created_at,kind,delta,feature,balance_after FROM credit_ledger WHERE user_id=$1 ORDER BY created_at',[userId])).rows;
  const usage=(await pool.query('SELECT created_at,mode,feature,credits,input_tokens,cached_input_tokens,output_tokens FROM ai_usage_log WHERE user_id=$1 ORDER BY created_at',[userId])).rows;
  const links=(await pool.query('SELECT url,title,site_name AS "siteName",created_at AS "createdAt" FROM saved_links WHERE user_id=$1 ORDER BY created_at,id',[userId])).rows;
  const folders=(await pool.query(`${FOLDER_PATHS} SELECT f.name,fp.path,f.created_at FROM folders f JOIN folder_paths fp ON fp.id=f.id ORDER BY fp.path`,[userId])).rows;
  const reading=await itemRows(pool,userId,'ai_responses','t.cache_key,t.response,t.created_at','t.created_at');
  const strip=list=>(list||[]).map(({library_item_id,...rest})=>rest);
  const data={exportedAt:new Date().toISOString(),profile,ai:ai&&{planEnabled:ai.plan_enabled,credits:Number(ai.credit_balance)},folders,
    items:rows.map(r=>({title:r.title,publicTitle:r.work_title||null,rating:r.rating,note:r.note,tags:r.tags,folders:r.folders,inReadingList:r.in_reading_list,hasPdf:r.has_pdf,origin:r.origin||null,
      doi:r.doi,arxiv:r.arxiv||r.arxiv_id,year:r.publication_year,venue:r.venue,authors:(r.authors||[]).map(a=>a.name),webCapture:r.web_url?{url:r.web_url,siteName:r.web_site,capturedAt:r.web_captured_at}:null,folderSuggestion:r.has_folder_suggestion?{folder:r.suggested_folder,reason:r.suggestion_reason,dismissed:r.suggestion_dismissed}:null,
      createdAt:r.created_at,lastOpenedAt:r.last_opened_at,highlights:strip(highlights.get(r.id)),annotations:strip(annotations.get(r.id)),messages:strip(messages.get(r.id)),ink:strip(ink.get(r.id)),figureExplanations:strip(figures.get(r.id)),readingResults:strip(reading.get(r.id)).filter(x=>x.cache_key.startsWith('reading:'))})),
    links,creditLedger:ledger,aiUsage:usage};
  return {filename:'sunlight-data.json',type:'application/json; charset=utf-8',body:JSON.stringify(data,null,2)};
}
