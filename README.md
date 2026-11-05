# Sunlight

논문 PDF를 읽고 선택 텍스트를 번역·설명하거나 논문에 대해 질문할 수 있는 연구용 리더입니다. Google 계정별 라이브러리, 폴더·태그, 하이라이트와 주석은 서버의 SQLite와 파일에 저장됩니다.

## 준비와 실행

Node.js 24 이상과 `pdftotext`(Poppler)가 필요합니다.

```sh
npm install
test -f .env || cp .env.example .env
# .env에 Google OAuth client ID와 secret 입력
# AI API를 사용하려면 키를 입력하고 SUNLIGHT_AI=1로 설정
npm run server
# 다른 터미널에서
npm run dev
```

Google Cloud에서 OAuth 동의 화면을 설정하고 웹 애플리케이션 클라이언트를 생성한 뒤 승인된 리디렉션 URI에 `http://127.0.0.1:5173/api/auth/callback`을 등록합니다. 발급받은 값을 `.env`의 `GOOGLE_CLIENT_ID`와 `GOOGLE_CLIENT_SECRET`에 입력합니다. 테스트 상태의 OAuth 앱은 Google Cloud에서 테스트 사용자를 등록해야 합니다. 브라우저에서 http://127.0.0.1:5173 을 열고 Google로 로그인합니다. 서버를 재시작하면 다시 로그인해야 합니다.

계정별 데이터는 `.data/users/`에 보관됩니다. 기존 단일 사용자 데이터는 `.data/library.sqlite`와 PDF 파일에 그대로 남으며 자동으로 계정에 귀속되지 않습니다. 현재 서버는 이 컴퓨터의 localhost에서만 동작하므로 다른 기기와 동기화하려면 별도의 안전한 서버 배포가 필요합니다.

 `.env`의 `OPENAI_MODEL` 기본값은 `gpt-6-luna`입니다. 논문을 처음 열면 3줄 요약과 상세 요약이 자동으로 준비되고 로컬 DB에 저장됩니다. 기본값은 API를 호출하지 않는 데모 모드입니다. 그림 영역 선택, 페이지 번역, 설명 및 질문은 데모 결과로 화면 흐름을 확인할 수 있습니다. `SUNLIGHT_AI=1`과 API 키를 함께 설정할 때만 실제 OpenAI API를 호출합니다. 데모 모드는 원문 발췌만 제공하며 번역이나 생성형 답변을 만들지 않습니다. 실제 AI를 켜면 논문을 처음 열 때 요약이 자동으로 요청되므로 별도 버튼을 누르지 않아도 비용이 발생할 수 있습니다. 레이아웃 유지 번역은 현재 페이지에서 직접 실행하며, 같은 모델과 내용의 결과는 로컬 캐시를 재사용합니다. 선택 번역·설명과 그림 설명도 동일한 요청의 결과를 재사용하고 자동 재시도는 하지 않습니다. 비용 없이 실행하려면 `SUNLIGHT_DEMO=1 npm run server`를 사용하세요.

AI 기능을 사용하면 선택된 본문과 논문 텍스트 일부가 OpenAI API로 전송되며 사용량이 과금될 수 있습니다. 키는 서버에서만 읽고 `.env`는 Git에서 제외됩니다. 문서 데이터는 `.data/`에 저장됩니다.

## 검증

`npm run build`, `npm test`. PDF는 최대 30MB입니다. arXiv 가져오기는 PDF를 저장하고, 공개 LaTeX 원본이 제공되면 AI의 문서 맥락에 활용합니다.
