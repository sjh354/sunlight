## Parity: 46.1 / 100

features 46.1  (15 counted, must-haves 1 of 10 done)

Not shippable yet: 9 must-have features are not done.

## By area, weakest first
- reader                        40.0  (6 features)
- AI                            45.0  (4 features)
- library                       53.8  (5 features)

## Missing, in build order
- [must] AI: 논문 요약 및 질의, partial  (API 및 데모 구현; 실제 모델 응답 미검증)
- [must] AI: 선택 번역 팝오버, partial  (키 설정 시 API 호출 구현; 실제 키로 검증 전)
- [must] AI: 선택 설명 팝오버, partial  (키 설정 시 API 호출 구현; 실제 키로 검증 전)
- [must] library: arXiv 가져오기, partial  (실제 PDF와 LaTeX 원본 가져오기 확인; 제목 메타데이터 및 예외 검증 필요)
- [must] library: 개인 라이브러리, partial  (단일 로컬 사용자; 검색 및 평점 제공)
- [must] reader: PDF 읽기 및 페이지 이동, partial  (단일 페이지 이동 및 확대 동작 확인; 연속 스크롤 미구현)
- [must] reader: PDF 텍스트 선택 메뉴, partial  (드래그 메뉴 확인; 단축키 및 주석 미구현)
- [must] reader: 인용 미리보기, partial  (PDF 내부 링크가 있는 arXiv 논문에서 참조 페이지 발췌 확인; 서지 항목 경계 보정 필요)
- [must] reader: 하이라이트 저장, partial  (생성 및 재시작 보존 확인; 색상 선택 미구현)
- [should] library: 폴더와 태그, no  (미구현)
- [should] reader: 페이지 번역, no  (미구현)
- [should] library: 논문 메모와 평점, partial  (노트와 평점 구현; 브라우저 전체 동작 검증 전)
- [could] AI: 이미지 설명, no  (미구현)
- [could] reader: 레이아웃 유지 번역, no  (미구현)

## Left out on purpose (not scored)
- Chrome 확장: 사용자가 제외함

## 화면 및 동작 비교

원본과 로컬 리더를 브라우저에서 직접 확인했다. 원본은 연속 페이지 스크롤, 자동 생성된 상세 AI 패널, 다수의 주석 도구를 제공한다. 로컬 구현은 단일 페이지를 표시하고 사용자가 요약을 요청하며 일부 도구가 미완성이다. 동일한 화면·데이터 상태의 스크린샷 쌍을 저장하지 못해 레이아웃 점수는 산출하지 않았다.
