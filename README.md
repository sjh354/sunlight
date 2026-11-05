# Sunlight

로컬에서 논문 PDF를 읽고 선택 텍스트를 번역·설명하거나 논문에 대해 질문할 수 있는 연구용 리더입니다. 라이브러리와 하이라이트는 로컬 SQLite에 저장됩니다.

## 준비와 실행

Node.js 24 이상과 `pdftotext`(Poppler)가 필요합니다.

```sh
npm install
cp .env.example .env
# .env의 OPENAI_API_KEY에 키 입력
npm run server
# 다른 터미널에서
npm run dev
```

브라우저에서 http://127.0.0.1:5173 을 엽니다. `.env`의 `OPENAI_MODEL` 기본값은 `gpt-6-luna`입니다. API 키가 없으면 원문 발췌만 제공하는 제한된 데모 모드로 실행됩니다. AI 기능을 사용하면 선택된 본문과 논문 텍스트 일부가 OpenAI API로 전송되며 사용량이 과금될 수 있습니다. 키는 서버에서만 읽고 `.env`는 Git에서 제외됩니다. 문서 데이터는 `.data/`에 저장됩니다.

## 검증

`npm run build`, `npm test`. PDF는 최대 30MB입니다. arXiv 가져오기는 PDF를 저장하고, 공개 LaTeX 원본이 제공되면 AI의 문서 맥락에 활용합니다.
