# Sunlight

논문 PDF를 읽고 선택 텍스트를 번역·설명하거나 논문에 대해 질문할 수 있는 연구용 리더입니다. 논문 PDF와 분석 결과는 서버의 공용 저장소에서 재사용하며, Google 계정별 서재와 폴더·태그, 메모·하이라이트·주석·대화는 개인 영역에 저장됩니다.

## 준비와 실행

Node.js 24 이상, PostgreSQL 17, `pdftotext`(Poppler)가 필요합니다. Sunlight 전용 빈 PostgreSQL 데이터베이스와 마이그레이션 권한을 준비하세요.

```sh
npm install
test -f .env || cp .env.example .env
# .env에 Google OAuth client ID와 secret 입력
# AI API를 사용하려면 키를 입력 (끄려면 SUNLIGHT_AI=false)
# DATABASE_URL에 PostgreSQL 연결 문자열 입력
node server/db/init.js  # 빈 데이터베이스에 한 번만 실행
npm run server
# 다른 터미널에서
npm run dev
```

Google Cloud에서 OAuth 동의 화면을 설정하고 웹 애플리케이션 클라이언트를 생성한 뒤 승인된 리디렉션 URI에 `http://127.0.0.1:5173/api/auth/callback`을 등록합니다. 발급받은 값을 `.env`의 `GOOGLE_CLIENT_ID`와 `GOOGLE_CLIENT_SECRET`에 입력합니다. 테스트 상태의 OAuth 앱은 Google Cloud에서 테스트 사용자를 등록해야 합니다. 브라우저에서 http://127.0.0.1:5173 을 열고 Google로 로그인합니다. 서버를 재시작하면 다시 로그인해야 합니다.

공용 논문·판본·식별자와 공용 분석 결과, 계정별 서재·기록은 PostgreSQL에 보관합니다. PDF 원본은 데이터 디렉터리의 `shared/`에 저장하므로 운영 환경에서는 디렉터리를 영속 볼륨으로 연결해야 합니다. 기존 SQLite 데이터는 서비스를 중단하고 백업한 뒤 `DATABASE_URL=... node server/db/import-sqlite.js DATA_ROOT`로 빈 DB에 이전합니다. 오류가 발생하면 DB 변경은 롤백되며 원본 파일은 변경하지 않습니다. 공용 판본 연결이 없거나 PDF가 없거나 무결성이 맞지 않는 기존 항목은 자동으로 건너뛰지 않고 이전을 중단합니다.

 `.env`의 `OPENAI_MODEL` 기본값은 `gpt-6-luna`입니다. 논문을 처음 열면 3줄 요약과 상세 요약, AI 키워드가 자동으로 준비되고 공용 DB에 저장됩니다. 같은 분석 입력과 모델의 결과가 있으면 재사용하며 최초 생성에는 시간이 걸립니다. API 키가 설정되면 AI가 기본 활성화됩니다. 키가 없으면 데모 모드입니다. DOI·arXiv 식별에 필요한 메타데이터 조회는 데모 모드에서도 네트워크를 사용합니다. 그림 영역 선택, 페이지 번역, 설명 및 질문은 데모 결과로 화면 흐름을 확인할 수 있습니다. `SUNLIGHT_AI=false`로 설정하면 API 호출을 끕니다. 데모 모드는 원문 발췌만 제공하며 번역이나 생성형 답변을 만들지 않습니다. 실제 AI를 켜면 논문을 처음 열 때 요약이 자동으로 요청되므로 별도 버튼을 누르지 않아도 비용이 발생할 수 있습니다. 레이아웃 유지 번역은 현재 페이지에서 직접 실행하며, 같은 PDF 판본·모델·내용의 공용 캐시를 재사용합니다. 선택 번역·설명과 그림 설명도 동일한 요청의 결과를 재사용하고 자동 재시도는 하지 않습니다. 비용 없이 실행하려면 `SUNLIGHT_AI=false npm run server`를 사용하세요.

AI 기능을 사용하면 선택된 본문과 논문 텍스트 일부가 OpenAI API로 전송되며 사용량이 과금될 수 있습니다. 키는 서버에서만 읽고 `.env`는 Git에서 제외됩니다. 문서 데이터는 `.data/`에 저장됩니다.

## 검증

`npm run build`, `npm test`. PostgreSQL 통합 검증은 데이터베이스 생성 권한이 있는 테스트 전용 인스턴스에서 `SUNLIGHT_TEST_POSTGRES=postgresql://... npm test`로 실행합니다. PDF는 최대 30MB입니다. arXiv 가져오기는 PDF를 저장하고, 공개 LaTeX 원본이 제공되면 AI의 문서 맥락에 활용합니다.

DOI는 PDF 텍스트에서 후보를 찾아 논문 제목과 Crossref 메타데이터를 대조합니다. 후보가 없을 때 PDF의 제목·저자가 본문과 일치하면 Crossref에서 검색합니다. arXiv 가져오기와 확인된 arXiv ID도 논문 식별에 사용합니다. 외부 메타데이터가 없거나 대조에 실패한 파일은 임의로 다른 논문과 합치지 않습니다. PDF 바이트 해시는 동일 파일을 한 번만 저장하는 데 사용하고, 파일이 다른 판본은 별도로 보관합니다.

## Docker 배포

`docker build -t sunlight .`로 이미지를 빌드합니다. `/data`에 영속 디렉터리를 마운트하고 환경 파일에 `OPENAI_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PUBLIC_ORIGIN`, `PUBLIC_HOST`를 설정합니다. Google OAuth의 승인된 리디렉션 URI에 `https://sunlight.sjh354.xyz/api/auth/callback`을 등록해야 합니다. 서비스는 프록시 뒤에서 HTTPS로 공개하며 컨테이너 포트는 3001입니다.
