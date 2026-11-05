## Parity: 61.8 / 100

features 61.8  (15 counted, must-haves 2 of 10 done)

Not shippable yet: 8 must-have features are not done.

## By area, weakest first
- reader                        46.7  (6 features)
- AI                            50.0  (4 features)
- library                       88.5  (5 features)

## Missing, in build order
- [must] AI: 논문 요약 및 질의, partial  (최초 열람 시 3줄·상세 요약 자동 생성 및 저장; 데모는 원문 발췌이며 실제 AI 응답 미검증)
- [must] AI: 선택 번역 팝오버, partial  (데모 흐름 확인; 실제 번역은 명시적 API 활성화와 별도 검증 필요)
- [must] AI: 선택 설명 팝오버, partial  (데모 흐름 구현; 실제 설명은 명시적 API 활성화와 별도 검증 필요)
- [must] library: 개인 라이브러리, partial  (로컬 단일 사용자, 검색·분류·휴지통 복원; 계정 동기화 없음)
- [must] reader: PDF 읽기 및 페이지 이동, partial  (연속 스크롤·페이지 이동·확대 및 좁은 화면 맞춤 확인; 다양한 PDF 예외 검증 필요)
- [must] reader: PDF 텍스트 선택 메뉴, partial  (PDF 배율 정렬과 오른쪽 단 선택·선택 해제 시 메뉴 닫힘 확인; 여러 페이지 선택 미지원)
- [must] reader: 인용 미리보기, partial  (PDF 링크 대상 및 추출 참고문헌 표시; 서지 항목 경계는 PDF에 따라 다름)
- [must] reader: 하이라이트 저장, partial  (두 단 PDF에서 오른쪽 텍스트 선택·색상 저장 및 축소 후 정렬 확인; 다른 PDF 추가 검증 필요)
- [should] reader: 페이지 번역, partial  (페이지 텍스트 선택 및 데모 팝오버 구현; 실제 번역 미검증)
- [could] reader: 레이아웃 유지 번역, no  (원문 레이아웃에 대응하는 번역 오버레이 미구현)
- [could] AI: 이미지 설명, partial  (PDF 영역 선택과 데모 흐름 확인; 실제 모델 이미지 설명 미검증)

## Left out on purpose (not scored)
- Chrome 확장: 사용자가 제외함

## 동작 및 화면 비교 (2026-11-06)

1440×900에서 같은 공개 USENIX 논문의 2페이지를 원본과 로컬에서 직접 열었다. 수치화된 레이아웃 차이는 측정하지 않았다.

| 기능 | 원본 | 로컬 관찰 결과 |
| --- | --- | --- |
| PDF 텍스트 선택 | 본문 좌우 단 선택, 선택 해제 시 메뉴 닫힘 | 배율 수정 후 오른쪽 단 끝까지 선택 및 바깥 클릭 닫힘 확인. 페이지 간 선택은 미지원 |
| AI 패널 | 키워드 사전, 3줄 요약, 요약, 토론 순서 | 같은 네 섹션과 자동 표시; 키워드는 제목 기반이고 요약은 데모 원문 발췌 |
| 요약 생성과 저장 | 논문을 열면 생성된 결과 제공 | 첫 열람 때 자동 생성해 로컬 DB에 모드별 저장. 실제 모델 활성화 상태는 모의 서버만 검증 |
| 인용 미리보기 | 인용 세부 정보 | PDF 링크 대상 발췌; 문서별 경계가 부정확할 수 있음 |
| 레이아웃 유지 번역 | 원본에서 제공 | 미구현; 관련 번역 스킬 구조만 조사 |

기능 점수는 위 매트릭스의 가중치 결과이며 시각적 유사도 점수가 아니다. 비교 이미지 파일을 보존하지 않았으므로 스크린샷 수치 점수는 제공하지 않는다.
