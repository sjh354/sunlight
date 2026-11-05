## Parity: 61.8 / 100

features 61.8  (15 counted, must-haves 2 of 10 done)

Not shippable yet: 8 must-have features are not done.

## By area, weakest first
- reader                        46.7  (6 features)
- AI                            50.0  (4 features)
- library                       88.5  (5 features)

## Missing, in build order
- [must] AI: 논문 요약 및 질의, partial  (데모 흐름과 메시지 저장; 실제 생성 결과는 미검증)
- [must] AI: 선택 번역 팝오버, partial  (데모 흐름 확인; 실제 번역은 명시적 API 활성화와 별도 검증 필요)
- [must] AI: 선택 설명 팝오버, partial  (데모 흐름 구현; 실제 설명은 명시적 API 활성화와 별도 검증 필요)
- [must] library: 개인 라이브러리, partial  (로컬 단일 사용자, 검색·분류·휴지통 복원; 계정 동기화 없음)
- [must] reader: PDF 읽기 및 페이지 이동, partial  (연속 스크롤·페이지 이동·확대 및 좁은 화면 맞춤 확인; 다양한 PDF 예외 검증 필요)
- [must] reader: PDF 텍스트 선택 메뉴, partial  (선택 메뉴·단축키·색상·주석 구현; 여러 페이지에 걸친 선택은 미지원)
- [must] reader: 인용 미리보기, partial  (PDF 링크 대상 및 추출 참고문헌 표시; 서지 항목 경계는 PDF에 따라 다름)
- [must] reader: 하이라이트 저장, partial  (색상 선택과 변경·저장 구현; 일반 PDF 예외 추가 검증 필요)
- [should] reader: 페이지 번역, partial  (페이지 텍스트 선택 및 데모 팝오버 구현; 실제 번역 미검증)
- [could] reader: 레이아웃 유지 번역, no  (원문 레이아웃에 대응하는 번역 오버레이 미구현)
- [could] AI: 이미지 설명, partial  (PDF 영역 선택과 데모 흐름 확인; 실제 모델 이미지 설명 미검증)

## Left out on purpose (not scored)
- Chrome 확장: 사용자가 제외함

## 화면 및 동작 비교

원본과 로컬 리더를 브라우저에서 확인했다. 로컬은 연속 페이지, 분류 및 주석을 제공하고 그림 선택의 데모 흐름을 제공하지만 원본의 레이아웃 유지 번역은 없다. 동일 상태의 참조 스크린샷을 확보하지 못해 레이아웃 점수는 산출하지 않았다. 실제 AI 출력은 데모 모드에서 검증할 수 없다.
