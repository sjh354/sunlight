# Sunlight

논문 PDF를 읽고 선택 텍스트를 번역·설명하거나 논문에 대해 질문할 수 있는 연구용 리더입니다. 논문 PDF와 분석 결과는 서버의 공용 저장소에서 재사용하며, Google 계정별 서재와 폴더·태그, 메모·하이라이트·주석·대화는 개인 영역에 저장됩니다.

정책·아키텍처·화면 명세·흐름도·와이어프레임은 [planning/](planning/README.md)에 있습니다.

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

Google Cloud에서 OAuth 동의 화면을 설정하고 웹 애플리케이션 클라이언트를 생성한 뒤 승인된 리디렉션 URI에 `http://127.0.0.1:5173/api/auth/callback`을 등록합니다. 발급받은 값을 `.env`의 `GOOGLE_CLIENT_ID`와 `GOOGLE_CLIENT_SECRET`에 입력합니다. 테스트 상태의 OAuth 앱은 Google Cloud에서 테스트 사용자를 등록해야 합니다. `.env`의 `ALLOWED_EMAILS`에 이메일을 쉼표로 나열하면 Google이 확인한 해당 이메일만 로그인할 수 있습니다. 비워두면 OAuth 앱 설정이 허용하는 모든 Google 계정이 로그인하므로 공개 서비스에서는 설정하세요. 브라우저에서 http://127.0.0.1:5173 을 열고 Google로 로그인합니다.

공용 논문·판본·식별자와 공용 분석 결과, 계정별 서재·기록은 PostgreSQL에 보관합니다. PDF 원본은 데이터 디렉터리의 `shared/`에 저장하므로 운영 환경에서는 디렉터리를 영속 볼륨으로 연결해야 합니다.

 `.env`의 `OPENAI_MODEL` 기본값은 `gpt-6-luna`입니다. 논문을 처음 열면 3줄 요약과 상세 요약, AI 키워드가 자동으로 준비되고 공용 DB에 저장됩니다. 같은 분석 입력과 모델의 결과가 있으면 재사용하며 최초 생성에는 시간이 걸립니다. API 키가 설정되면 AI가 기본 활성화됩니다. 키가 없으면 데모 모드입니다. DOI·arXiv 식별에 필요한 메타데이터 조회는 데모 모드에서도 네트워크를 사용합니다. 그림 설명, 설명 및 질문은 데모 결과로 화면 흐름을 확인할 수 있습니다. `SUNLIGHT_AI=false`로 설정하면 API 호출을 끕니다. 데모 모드는 원문 발췌만 제공하며 번역이나 생성형 답변을 만들지 않습니다. 실제 AI를 켜면 논문을 처음 열 때 요약이 자동으로 요청되므로 별도 버튼을 누르지 않아도 비용이 발생할 수 있습니다. 문단과 초록·섹션 제목의 번역·설명 버튼으로 원하는 범위만 처리하며 결과는 오른쪽 패널에 표시합니다. 모바일에서는 `문단 선택`을 켠 뒤 문단을 누릅니다. 섹션은 여러 페이지에 걸쳐 처리하고 완료한 결과를 개인 영역에 저장하며, 중지·계속하기와 재열람 시 재사용을 지원합니다. 범위 분석은 자동으로 수행하지만 번역·설명 모델은 실행 버튼을 누를 때만 호출합니다. 기존 페이지 번역·스크롤 자동 번역은 제공하지 않습니다. 선택 번역·설명과 그림 설명도 동일한 요청의 결과를 재사용하고 자동 재시도는 하지 않습니다. 비용 없이 실행하려면 `SUNLIGHT_AI=false npm run server`를 사용하세요.

AI 이용 방식은 사용자 페이지(라이브러리 사이드바 아래쪽 사용자 버튼, 또는 `/me`)에서 정합니다. `ADMIN_EMAILS`의 계정은 서버 키로 제한 없이 쓰고, 그 밖의 계정은 요금제(운영자가 지급한 크레딧, 다 쓰면 무료 한도), 본인 OpenAI API 키, 하루 무료 한도(`SUNLIGHT_FREE_DAILY_CREDITS`, 기본 50 크레딧 = $0.05) 중 하나로 씁니다. 1 크레딧은 모델 API 비용 $0.001이며, 차감액은 `OPENAI_PRICE_INPUT`·`OPENAI_PRICE_CACHED_INPUT`·`OPENAI_PRICE_OUTPUT`(100만 토큰당 달러)로 계산하므로 `OPENAI_MODEL`의 실제 단가로 맞춰야 합니다. 사용자 키를 등록하려면 `SUNLIGHT_SECRET_KEY`에 긴 임의 문자열을 넣어야 합니다(키 암호화용, 바꾸면 등록된 키를 다시 받아야 함). 크레딧은 해당 계정이 한 번 로그인한 뒤 다음 명령으로 지급합니다.

```bash
npm run credits -- grant user@example.com 1000
```

운영자는 허용 목록에서 뺀 계정을 `npm run account -- delete user@example.com`으로 바로 지울 수 있습니다. 서버는 6시간마다 휴지통에 30일 넘게 있던 항목과, 허용 목록에서 빠진 뒤 90일 동안 로그인하지 않은 계정을 지웁니다(다른 서재가 쓰지 않는 업로드·웹 캡처 PDF 파일 포함). 로그인 세션은 DB에 저장되어 서버를 다시 시작해도 유지됩니다.

기존 DB에는 백업 후 `node server/db/migrate.js user-settings-migration.sql`로 사용자 페이지·세션 테이블을 추가합니다. 자동 배포는 백업 후 이관을 실행합니다(표식 `user-settings-v1`).

폴더 안에 폴더를 두고 논문을 폴더 하나에만 넣으려면 기존 DB에 백업 후 `node server/db/migrate.js folder-tree-migration.sql`를 실행합니다(다시 실행해도 안전). 한 논문이 두 폴더 이상에 들어 있으면 이관이 실패하고 아무것도 바뀌지 않습니다. 자동 배포는 백업 후 이관을 실행합니다(표식 `folder-tree-v1`).

폴더 없는 논문에 기존 폴더 하나를 제안하는 기능은 기존 DB에 백업 후 `node server/db/migrate.js folder-suggestion-migration.sql`로 테이블을 추가합니다(다시 실행해도 안전). 자동 배포는 백업 후 이관을 실행합니다(표식 `folder-suggestion-v1`). 기존 DB에는 백업 후 `node server/db/migrate.js folder-background-migration.sql`도 실행합니다(자동 배포 표식 `folder-background-v1`). 제안 기록의 상태 열(`folder_suggestions.status`)은 백업 후 `node server/db/migrate.js folder-suggestion-status-migration.sql`로 추가합니다(자동 배포 표식 `folder-suggestion-status-v1`). 상태 열로 옮긴 뒤에는 `node server/db/migrate.js folder-suggestion-dismissed-drop-migration.sql`로 예전 `dismissed` 열을 지웁니다(자동 배포 표식 `folder-suggestion-dismissed-drop-v1`). 서버는 하루 한 번 폴더 제안이 없는 미분류 논문을 사용자별로 최대 50편씩 묶어 서버 키로 제안을 받습니다(사용자 한도에서 빼지 않음). 자동 작업만 OpenAI Background `8h`(Standard 토큰 단가 대비 40% 할인)로 제출하고 1분마다 결과를 회수합니다. 작업·응답 ID는 DB에 저장하여 재시작 뒤에도 이어받습니다. 폴더별 기존 논문 최대 5편의 제목·초록 또는 3줄 요약도 분류 근거로 보냅니다. Background 처리에서는 `store:false`여도 OpenAI가 처리용 데이터를 임시 저장합니다. 수동 `제안 받기`와 운영자 명령은 즉시 처리합니다. 바로 돌리려면 `npm run organize`를 실행합니다. 서버 AI가 꺼져 있으면 돌지 않습니다. 한 번 제안 기록이 생긴 논문은 자동으로 다시 보내지 않으므로, 폴더를 나중에 만들었으면 `npm run organize -- --redo none,pending --user user@example.com`처럼 기록 상태(`none`: 맞는 폴더 없음, `pending`: 처리하지 않은 제안, `dismissed`: 거절, `all`)를 골라 다시 보냅니다. `--dry-run`을 붙이면 모델을 부르지 않고 보낼 편수만 출력합니다.

링크 모음은 기존 DB에 백업 후 `node server/db/migrate.js saved-link-migration.sql`로 테이블을 추가합니다(다시 실행해도 안전). 자동 배포는 백업 후 이관을 실행합니다(표식 `saved-link-v1`). 확장 프로그램은 `link-info.js`가 추가되었으므로 확장 관리 화면에서 다시 불러와야 합니다.

AI 기능을 사용하면 선택된 본문과 논문 텍스트 일부가 OpenAI API로 전송되며 사용량이 과금될 수 있습니다. 키는 서버에서만 읽고 `.env`는 Git에서 제외됩니다. 문서 데이터는 `.data/`에 저장됩니다.

## 웹 문서 캡처

Chrome 또는 Edge의 확장 프로그램 관리 화면에서 개발자 모드를 켜고 `extension/`을 압축 해제된 확장으로 로드합니다. 서버는 기본적으로 이 확장의 출처 `chrome-extension://ninlemiciglicpikfhikcdljbbckjopg`를 허용하며, `SUNLIGHT_EXTENSION_ORIGINS`로 허용 목록을 변경할 수 있습니다. 확장 설정의 서비스 주소는 기본적으로 운영 주소이며, 로컬 개발 서버를 사용하면 `http://127.0.0.1:5173`으로 바꿉니다. 주소 접근 권한을 허용하고 서비스에 로그인한 다음 웹 페이지에서 확장 아이콘의 `서재에 저장`을 누릅니다. PDF 없이 주소만 모아 두려면 `링크만 저장`을 누릅니다. 저장한 주소는 `나중에 볼 문서`의 `링크` 탭에 쌓이고, 앱에서 여러 줄로 붙여 넣어 추가할 수도 있습니다. 나중에 원본에서 `서재에 저장`을 누르면 그 링크에 체크 표시가 붙고, 누르면 그 문서를 엽니다. 본문 판별이 틀리면 `전체 페이지로 저장`을 사용합니다.

캡처 PDF와 요약·번역 결과는 개인 데이터입니다. 원본 페이지는 브라우저에서만 읽고 서버는 원본 주소에 접속하지 않습니다. 같은 주소를 다시 저장하면 본문·구조가 같을 때는 기존 항목으로 연결하고, 다르면 그 항목을 새 캡처로 바꿉니다(노트·태그 등은 유지, 하이라이트·주석·필기가 있으면 먼저 묻습니다). 캡처 중 페이지를 정리한 뒤 원상 복원하며 탭을 새로고침하지 않습니다. 페이지 준비·PDF 생성 중에는 팝업에서 취소할 수 있습니다.

`extension/Readability.js`는 `@mozilla/readability` 0.6.0의 `Readability.js`를 수정 없이 넣은 것입니다(Apache-2.0, `extension/Readability.LICENSE.md`).

읽을 목록의 독립 상태와 그림 설명 저장을 사용하려면 기존 DB에 백업 후 `node server/db/migrate-reading-list.js`를 실행합니다. 자동 배포는 백업 후 이관을 실행합니다.

PDF 필기 기능을 사용하려면 기존 DB에 백업 후 `node server/db/migrate.js ink-migration.sql`를 실행합니다. 필기 색·굵기 저장을 위해 `node server/db/migrate.js ink-style-migration.sql`도 실행합니다. 자동 배포는 백업 후 이관을 실행합니다.

기존 DB에는 백업 후 `node server/db/migrate.js web-capture-migration.sql`를 실행해야 합니다. 구조 정보 열(`web_captures.structure`)이 추가되어 이미 실행한 DB에도 한 번 더 실행합니다(다시 실행해도 안전). 자동 배포는 기존 이관과 마찬가지로 백업 후 일회성 이관을 실행합니다.

## 검증

`PLAYWRIGHT_SKIP_BROWSER_GC=1 npx playwright install chromium`으로 확장 로드가 가능한 Chromium을 준비한 뒤 `npm run build`, `npm test`(`test/` 폴더의 `*.test.js`만 실행)를 실행합니다. PostgreSQL 통합 검증은 데이터베이스 생성 권한이 있는 테스트 전용 인스턴스에서 `SUNLIGHT_TEST_POSTGRES=postgresql://... npm test`로 실행합니다. PDF는 최대 100MB입니다(Cloudflare 요청 본문 한도이며 multipart 오버헤드 포함). arXiv 가져오기는 PDF를 저장하고, 공개 LaTeX 원본이 제공되면 AI의 문서 맥락에 활용합니다.

DOI는 PDF 텍스트에서 후보를 찾아 논문 제목과 Crossref 메타데이터를 대조합니다. 후보가 없을 때 PDF의 제목·저자가 본문과 일치하면 Crossref에서 검색합니다. arXiv 가져오기와 확인된 arXiv ID도 논문 식별에 사용합니다. 외부 메타데이터가 없거나 대조에 실패한 파일은 임의로 다른 논문과 합치지 않습니다. PDF 바이트 해시는 동일 파일을 한 번만 저장하는 데 사용하고, 파일이 다른 판본은 별도로 보관합니다.

가져오기 메뉴의 공용 논문 검색은 OpenAlex 메타데이터가 있는 공용 논문만 보여줍니다. 검색 결과나 그래프의 논문은 PDF 없이 읽을 목록에 추가할 수 있고, arXiv 논문이면 PDF를 가져올 수 있습니다. 이전에 arXiv에서 받은 PDF는 다시 내려받지 않고 공유하며, 직접 업로드한 PDF는 다른 사용자에게 공유하지 않습니다. 서버가 자동으로 보내는 arXiv 요청(제목 확인 API, 백그라운드 원문 수집)은 한 줄로 서서 시작 간격을 3초 이상 둡니다. 가져오기의 PDF·원문 받기는 기다리지 않고, 제목 확인만 다른 자동 요청과 겹치면 최대 3초 늦어질 수 있습니다. arXiv에서 가져온 논문의 제목은 arXiv API에서 받고, 일시 오류면 3초 뒤 한 번 더 묻습니다. 그래도 받지 못하면 `arXiv {ID}`로 두었다가 공용 목록에 제목이 있거나 나중에 OpenAlex에서 확인되면 그 제목으로 바꿉니다. 읽을 목록 항목은 arXiv에서 가져오거나 같은 논문으로 확인되는 PDF를 업로드하면 같은 항목에 PDF가 연결됩니다. 인용 카드와 그래프의 관계는 OpenAlex에서 수집한 정보이며 관계 상대의 PDF는 자동으로 가져오지 않습니다.

업로드한 논문은 서버가 백그라운드에서 DOI 또는 arXiv DOI로 OpenAlex를 정확히 조회해 공용 인용 그래프에 연결합니다. 요청은 한 번에 하나씩 최소 1초 간격으로 보냅니다. 찾지 못했거나 식별자가 없는 논문은 그래프 화면에 이유와 함께 표시됩니다.

서버는 OpenAlex에 연결된 공용 논문의 서지 정보(연도·저자·소속·학회·분야·키워드·초록·연도별 피인용·FWCI·피인용 백분위 등)를 백그라운드에서 API 키 없이 모읍니다. 100편씩 묶어 3초 이상 간격으로 요청하고, 하루 400회까지만 쓰며 남은 키 없는 한도가 20% 아래면 그날은 멈춥니다. 처음 받은 논문은 15~45일 뒤, 그 뒤로는 30일마다 갱신합니다. 진행 상황은 로그인 없이 `/api/status/metadata`에서 숫자로 볼 수 있습니다. 환경 파일에 `OPENALEX_API_KEY`를 넣으면 모든 OpenAlex 요청에 키를 붙이고 메타데이터 수집 상한을 하루 2,000회로 올립니다. 없으면 키 없이 요청합니다. 개발 환경에서 수집을 끄려면 `SUNLIGHT_METADATA=false`를 설정합니다.

리더에서 본문의 인용 링크를 누르면 그 참고 문헌 항목 하나만 PDF에서 읽어 제목·저자·초록을 보여줍니다. 공용 목록에 초록이 있으면 그것을 쓰고, 없으면 arXiv ID는 arXiv API, DOI는 OpenAlex에 묻습니다. 식별자가 없으면 참고 문헌 제목 문자열 하나만 OpenAlex 제목 검색에 보내고 저자 대조는 서버 안에서 합니다. 결과는 서버 메모리에 하루 보관하며 웹 캡처는 외부에 묻지 않습니다. 목차·절·그림 번호 같은 다른 내부 링크는 그 위치로 이동합니다.

관리자는 서버에서 DB에 접근 가능한 계정으로 `DATABASE_URL=... node server/db/load-catalog.js 검증된-목록.jsonl`을 실행해 검증된 외부 목록을 적재할 수 있습니다. ID 또는 주소를 줄 단위로 나열한 파일은 `node scripts/collect-arxiv.mjs ids.txt output.jsonl`로 변환합니다. OpenAlex JSONL은 `scripts/prepare-openalex.mjs`로 정규화하고 `scripts/resolve-arxiv-identities.py`와 `scripts/resolve-arxiv-doi.py`로 arXiv 원본 제목과 DOI를 대조합니다. 확인되지 않거나 식별자가 중복된 항목도 인용 관계는 저장하고 arXiv 연결만 검토 대기로 보관합니다. 수집된 LaTeX 텍스트는 `DATABASE_URL=... node server/db/load-catalog-sources.js`로 별도 수집하며 재실행 시 처리되지 않은 항목부터 계속합니다. `--retry-unavailable`을 추가하면 이전에 추출하지 못한 항목도 재검사합니다. 수집 시 arXiv 정책과 호출량을 준수하세요. 명령에 DB 암호를 직접 적지 말고 서버의 보호된 환경 설정을 사용합니다.

API 키 없이 피인용 500회 이상의 arXiv 논문과 그중 5편 이상이 공통으로 인용한 대상의 메타데이터를 모으려면 DB 마이그레이션 후 `DATA_ROOT`와 `DATABASE_URL`이 설정된 환경에서 `node scripts/run-catalog-keyless.mjs`를 실행합니다. `--pilot=20`은 별도 작업 디렉터리에서 최대 20개 기준 논문만 시험합니다. 결과와 재개 지점은 `DATA_ROOT/catalog-keyless-full`에 보관하며 같은 DB에 대한 중복 실행은 차단합니다. 원문 요청은 한 번에 한 건씩, 요청 사이 최소 3초입니다. 429 또는 5xx에 Retry-After가 있으면 최대 1시간까지 기다린 뒤 한 번 재시도하며, 더 긴 대기나 재시도 후에도 제한이 지속되면 중단합니다. 429에 재시도 시간이 없어도 중단합니다. 연도별 결과가 바뀌거나 1만 건을 넘으면 불완전한 결과를 승인하지 않고 중단하므로 기존 작업 디렉터리를 보존한 채 새 수집을 시작해야 합니다. OpenAlex 데이터는 조회 도중 변할 수 있어 결과는 원자적 스냅샷이 아닙니다. 자동 배포로 앱 컨테이너가 교체되면 수집이 중단될 수 있으며 재실행 시 저장된 페이지와 검증 묶음을 재사용합니다.

## 로컬 CI와 자동 배포

코드를 커밋한 뒤 `./scripts/ci.sh run --publish`를 실행하면 커밋 스냅샷을 Docker와 Mac에서 검사하고, 격리된 PostgreSQL·샌드박스 브라우저 테스트 및 운영 이미지 검사를 마친 뒤 이미지와 서명된 완료 기록을 GHCR에 게시합니다. 검사는 기존 운영 데이터나 비밀을 사용하지 않습니다. Docker Buildx, Git, Python 3, OpenSSL 3, GitHub CLI와 GHCR 게시 권한이 필요합니다. DB 및 서버 검사는 PC의 CPU에 맞는 Linux Docker에서, 브라우저 검사는 Mac의 Chromium 샌드박스에서 실행합니다. 운영 이미지는 `linux/amd64`로 빌드합니다.

처음 설정할 때 `./scripts/ci.sh init-key`로 이 PC의 서명 키를 만들고 공개 키 파일을 커밋합니다. 개인 키는 `~/.config/sunlight/local-ci/`에만 보관합니다. 검사 컨테이너에는 개인 키와 GitHub 인증을 전달하지 않습니다. 기록은 PC의 실행 결과 선언이며 독립적인 실행 증명은 아닙니다.

GitHub Actions는 PR의 병합 결과와 서명된 기록을 비교합니다. `main`에서는 같은 이미지를 재빌드하지 않고 커밋 SHA 태그로 연결한 뒤 기존 infra에 배포를 요청합니다. 소스·권한·정책·이미지 digest가 다르면 검증이 실패합니다. main에 다른 변경이 들어와 PR의 병합 결과가 바뀌었다면 작업 브랜치에 반영하고 로컬 CI를 다시 실행합니다. 게시만 실패한 경우 `./scripts/ci.sh publish`로 재시도합니다. 검사 기록과 로그는 Git에서 제외된 `build/local-ci/`에 남습니다. `source_exclude`의 `planning/`는 기존 소스 해시 제외 설정입니다. CI 생략 여부는 아래 문서 전용 변경 규칙으로 판별합니다.

## Docker 배포

`docker build -t sunlight .`로 이미지를 빌드합니다. `/data`에 영속 디렉터리를 마운트하고 환경 파일에 `OPENAI_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PUBLIC_ORIGIN`, `PUBLIC_HOST`, `ALLOWED_EMAILS`를 설정합니다. Google OAuth의 승인된 리디렉션 URI에 `https://sunlight.sjh354.xyz/api/auth/callback`을 등록해야 합니다. 서비스는 프록시 뒤에서 HTTPS로 공개하며 컨테이너 포트는 3001입니다.

저장된 전체 수집 파일로 arXiv 대조나 원문 요청 없이 OpenAlex 인용 관계와 공통 인용 대상 메타데이터를 적재하려면 DB 마이그레이션 후 `node scripts/load-openalex-graph.mjs`를 실행합니다. 수집 파일의 DOI도 공용 식별자로 저장되어, DOI로 확인된 업로드 논문이 같은 OpenAlex 논문과 합쳐집니다.

기존 DB는 `node server/db/migrate.js catalog-migration.sql registry-migration.sql`로 공용 논문 레지스트리로 이관합니다. 자동 배포는 백업 후 이 명령을 한 번 실행합니다. 수집 작업이 실행 중이면 이관을 거부하므로 먼저 중지하세요. 이관은 한 트랜잭션으로 실행되며, 운영 규모의 합성 데이터(논문 약 6만 편, 인용 관계 약 148만 건)로 개발 환경에서 측정했을 때 약 30초가 걸렸습니다. 그동안 논문·서재 테이블이 잠겨 요청이 대기합니다. 이전 `catalog_*` 테이블은 이관 후 사용하지 않지만 삭제하지 않고 남겨 둡니다. 전체 기존 수집에서 원문만 생략하려면 `node scripts/run-catalog-keyless.mjs --skip-sources`를 사용합니다. 식별 확인 큐 테이블은 `node server/db/migrate.js identity-migration.sql`로 추가하며 자동 배포가 같은 백업 뒤 한 번 실행합니다. 이미 식별자 없이 저장된 업로드는 이때 큐에 들어갑니다.

## 문서만 변경한 경우의 CI

문서 전용 변경은 `.github/ci-docs.json`에 지정한 안내 파일과 문서 디렉터리의
`.md`, `.txt`, `.rst`, `.adoc` 파일만 바뀐 경우입니다. `scripts/ci_changes.py`가
변경 범위를 먼저 확인하며, 문서만 바뀌면 로컬 CI·이미지 게시·자동 배포를 생략합니다.
GitHub에서는 가벼운 변경 분류만 실행합니다. 코드와 섞인 변경, 실행 권한·심볼릭 링크 변경,
기준 커밋을 확인할 수 없는 변경은 전체 CI를 실행합니다. 정책 게시 원고·블로그 글·
`requirements.txt`·`robots.txt` 등 실행·게시 입력은 문서 제외 목록에 넣지 않습니다.
수동 workflow 실행과 정기 보안 검사는 그대로 실행합니다.
