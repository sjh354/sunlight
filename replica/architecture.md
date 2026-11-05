# 아키텍처

로컬 단일 사용자 서비스. React + Vite, Express, Node 내장 SQLite, PDF.js. 파일은 `.data/`에 보관하며 서버는 기본적으로 loopback에만 바인딩한다. 네트워크 공개나 다중 사용자 인증은 이 로컬 범위에 포함하지 않는다.

## 모델
- papers: id, title, source, arxiv_id, file_path, rating, note, created_at, updated_at, last_opened_at
- highlights: id, paper_id, page, text, rects JSON, color, created_at; 논문에 종속
- messages: id, paper_id, role, content, created_at; 논문에 종속
- folders: id, name, created_at
- paper_folders: paper_id, folder_id

SQLite 외래 키와 인덱스를 사용한다. 단일 사용자 로컬 경계에서는 모든 요청을 동일 로컬 사용자로 취급한다.

## API
GET/POST /api/papers, GET/PATCH /api/papers/:id, GET /api/papers/:id/file, POST /api/import/arxiv, GET/POST /api/papers/:id/highlights, GET/POST /api/papers/:id/messages, POST /api/ai. 파일 크기 및 arXiv ID를 제한하고 임의 URL을 서버가 가져오지 않는다.

## 구축 순서
1. 라이브러리에서 PDF 추가 → 읽기 → 영속 저장 수직 슬라이스.
2. 선택 및 하이라이트, AI 결과와 대화, 인용.
3. arXiv 가져오기, 검색·메타데이터·폴더.
4. 사용자 흐름 및 반응형 검증, 원본 비교.

## AI
arXiv 원본이 제공되면 압축 해제 크기 제한 후 메모리에서 LaTeX만 읽어 AI 문맥으로 사용한다. SUNLIGHT_AI=1과 OPENAI_API_KEY가 함께 설정되면 OpenAI Responses API의 gpt-6-luna를 사용하며 기본값은 데모다. 키 없는 데모는 외부 호출 없이 문서에서 추출한 문장을 표시하며 실제 생성 결과로 표시하지 않는다.
