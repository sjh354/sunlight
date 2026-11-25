# Sunlight 기획

Sunlight의 정책·화면·흐름과 구현 방식·기술 선택을 정하는 기획 문서다. 준비·실행 방법은 [README.md](../README.md)에 둔다.

## 서비스 개요

- 대상: 영어 논문을 많이 읽는 연구자·학생. 운영자가 허용한 Google 계정만 사용한다.
- 해결할 문제: PDF 뷰어, 번역기, 챗봇, 서지 관리 도구를 오가며 읽느라 흐름이 끊긴다.
- 핵심 가치
  - 원본 지면을 그대로 둔 채 선택한 문장을 번역·설명하고 논문에 대해 질문한다.
  - 하이라이트·주석·노트·대화가 논문 단위로 쌓인다.
  - 인용 관계를 따라 다음에 읽을 논문을 찾는다.

## 기능 범위

| 영역 | 현재 제공 | 제공하지 않음 |
|---|---|---|
| 라이브러리 | PDF 업로드, arXiv 가져오기, 공용 논문 검색, 읽을 목록, 폴더·태그·레이팅·노트, 폴더 자동 제안, 링크 모음, 휴지통 복원·영구 삭제 | 다른 사용자와 서재 공유(공용 논문 공유 링크만 제공) |
| 리더 | PDF 보기·확대·문서 검색, 선택 메뉴(설명·하이라이트·주석·번역·질문), 문단·섹션 번역·설명, 이미지 설명, 요약·키워드, 대화, 인용 관계 | 다른 사용자와 주석 공유 |
| 그래프 | 내 라이브러리 기준 인용 그래프, 탐색 깊이·피인용수 하한, 미연결 논문과 이유 | 관계 상대 PDF 자동 가져오기, 제목 유사도로 논문 연결 |

## 문서 목록

| 문서 | 내용 |
|---|---|
| [architecture/system.md](architecture/system.md) | 아키텍처, 기술 선택과 구현 결정 |
| [policy/account-and-data.md](policy/account-and-data.md) | 로그인, 공용·개인 데이터 범위, 삭제, 입력 제한 |
| [policy/paper-identity.md](policy/paper-identity.md) | 논문 식별·병합, 외부 전송 범위, 공개 범위 |
| [policy/ai.md](policy/ai.md) | AI 모드, 기능별 동작, 비용·전송, 실패 처리 |
| [design.md](design.md) | 디자인 시스템: 색 토큰(라이트·다크), 글꼴, 형태, 로고 |
| [screens.md](screens.md) | 현재 화면별 구성과 동작 명세 |
| [paragraph-reading.md](paragraph-reading.md) | 문단·초록·섹션별 번역과 설명의 범위·저장 정책·검증 범위(구현) |
| [mobile.md](mobile.md) | 스마트폰·태블릿 UI·UX와 텍스트 읽기 화면 기획(일부 구현) |
| [user-page.md](user-page.md) | 사용자 페이지(프로필·AI 이용 방식·요금제·BYOK)와 사이드바 메뉴 이동, 2단계(사용 내역·내보내기·계정 삭제·프로필 항목·마지막 선택 기억)(구현). 시안: [prototypes/user-page/](prototypes/user-page/index.html) |
| [web-capture.md](web-capture.md) | 크롬 확장으로 웹 문서를 PDF로 저장해 읽는 기능(1·2차 구현·운영 배포, 실제 브라우저 확인 남음) |
| [auto-organize.md](auto-organize.md) | 폴더 없는 논문에 기존 폴더 하나를 제안하는 기능(하루 한 번 자동 + 운영자 명령)(구현) |
| [summary-format.md](summary-format.md) | 논문 유형별 요약 형식(3줄 요약·항목별 요약)과 키워드를 누르면 본문에서 처음 정의한 곳으로 이동(구현) |
| [link-collection.md](link-collection.md) | 웹 페이지 주소를 따로 모아 두고 나중에 원본을 열거나 PDF로 저장하는 `링크 모음`(구현) |
| [flows/user-flow.drawio](flows/user-flow.drawio) | 화면 흐름 |
| [flows/paper-identity.drawio](flows/paper-identity.drawio) | 업로드 논문 식별 흐름 |
| [wireframes/](wireframes/) | 라이브러리·그래프·리더 및 웹 캡처 기획 와이어프레임(`.excalidraw`) |

## 열어보는 방법

- VS Code: 저장소를 열면 추천 확장으로 Excalidraw(`pomdtr.excalidraw-editor`)와 Draw.io Integration(`hediet.vscode-drawio`)이 표시된다. 설치하면 `.excalidraw`, `.drawio` 파일을 편집기에서 바로 열고 고칠 수 있다.
- 웹: 확장 없이 [excalidraw.com](https://excalidraw.com), [app.diagrams.net](https://app.diagrams.net)에서 파일을 열 수 있다.
- Claude Code: 프로젝트 설정(`.claude/settings.json`)에 draw.io 플러그인이 등록되어 있어 흐름도를 `.drawio` 파일로 만들고 고칠 수 있다.

## 작성 규칙

- 정책이 바뀌면 `policy/`를 먼저 고친 뒤 구현한다. 구현 방식의 결정은 `architecture/`에 쓴다.
- 와이어프레임의 번호(①②…)는 screens.md의 항목 번호와 맞춘다.
- 정하지 않은 사항은 각 문서 끝의 `열린 질문`에 둔다. 결정하면 본문으로 옮기고 질문에서 지운다.
