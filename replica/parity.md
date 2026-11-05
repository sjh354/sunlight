## Parity: 63.2 / 100

features 63.2  (15 counted, must-haves 2 of 10 done)

Not shippable yet: 8 must-have features are not done.

## By area, weakest first
- reader                        50.0  (6 features)
- AI                            50.0  (4 features)
- library                       88.5  (5 features)

## Missing, in build order
- [must] AI: 논문 요약 및 질의, partial  (최초 열람 시 3줄·상세 요약 자동 생성 및 저장; 데모는 원문 발췌이며 실제 AI 응답 미검증)
- [must] AI: 선택 번역 팝오버, partial  (모의 API와 데모로 동작 및 응답 캐시 확인; 실제 모델 품질 미검증)
- [must] AI: 선택 설명 팝오버, partial  (모의 API와 데모로 동작 및 응답 캐시 확인; 실제 모델 품질 미검증)
- [must] library: 개인 라이브러리, partial  (Google 로그인과 계정별 저장; localhost 전용으로 기기 간 접속 미구현)
- [must] reader: PDF 읽기 및 페이지 이동, partial  (연속 스크롤·페이지 이동·배율과 페이지 크기 대응; 다양한 PDF 예외 추가 검증 필요)
- [must] reader: PDF 텍스트 선택 메뉴, partial  (좌우 단 및 여러 페이지 선택과 바깥 클릭 닫힘 확인; 다양한 PDF 추가 검증 필요)
- [must] reader: 인용 미리보기, partial  (번호가 있는 참고문헌을 본문 인용과 연결; 다른 형식은 링크 대상 발췌)
- [must] reader: 하이라이트 저장, partial  (여러 페이지 선택을 페이지별로 원자적 저장; 다른 PDF 추가 검증 필요)
- [should] reader: 페이지 번역, partial  (페이지 텍스트 선택 및 데모 팝오버 구현; 실제 번역 미검증)
- [could] AI: 이미지 설명, partial  (영역 선택 및 모의 API와 데모 흐름; 실제 모델 이미지 설명 미검증)
- [could] reader: 레이아웃 유지 번역, partial  (현재 페이지의 텍스트 좌표 위 번역과 캐시를 모의 API로 확인; 복잡한 수식과 실제 모델 결과 미검증)

## Left out on purpose (not scored)
- Chrome 확장: 사용자가 제외함

## 동작 비교 및 검증 범위 (2026-11-06)

이전 비교에서 같은 논문과 1440×900 화면을 사용해 원본과 로컬의 PDF 선택 및 네 개 AI 패널 섹션을 비교했다. 이번 변경은 격리된 로컬 DB와 모의 API를 사용해 별도로 검사했다. 화면 이미지의 정량 차이는 측정하지 않았다.

| 항목 | 원본과 비교한 로컬 동작 |
| --- | --- |
| 텍스트 선택과 하이라이트 | 오른쪽 단과 페이지를 넘는 선택을 확인했고 여러 페이지의 위치를 각각 저장한다. |
| 요약 | 논문을 처음 열 때 자동 생성·저장한다. 데모 결과는 원문 발췌다. |
| 인용 | 번호가 있는 참고문헌을 연결한다. 번호가 없거나 추출이 어려운 문서는 PDF 링크 대상 발췌로 대체한다. |
| 레이아웃 유지 번역 | 현재 페이지의 텍스트 좌표에 번역을 표시하고 캐시한다. 복잡한 수식·도표와 글자 배치는 차이가 날 수 있고 선택되는 텍스트는 원문이다. |
| 개인 라이브러리 | Google 계정별로 분리해 저장하지만 현재 localhost 전용이므로 기기 간 동기화는 제공하지 않는다. |

AI 응답은 비용을 방지하기 위해 모두 모의 서버 또는 데모로 검증했다. 실제 모델의 번역 품질·응답 호환성은 확인하지 못했다. 점수는 기능별 상태에 따른 가중치이며 시각적 유사도나 실제 AI 품질의 점수가 아니다.
