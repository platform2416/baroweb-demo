# 바로웹 시연용 웹 (baroweb-demo)

「바로웹」 시연을 위해 만든 정적 데모입니다. 서버 없이 GitHub Pages에서 그대로 동작합니다.

## 역할별 앱(설치) 주소 — 4개 각각 독립 앱

| 역할 | 주소 | 앱 이름 |
|---|---|---|
| 본사 | `https://platform2416.github.io/baroweb-demo/hq/` | 바로웹 본사 |
| 파트너 | `https://platform2416.github.io/baroweb-demo/partner/` | 바로웹 파트너 |
| 가맹점(점주) | `https://platform2416.github.io/baroweb-demo/store/` | 바로웹 가맹점 |
| 고객(가게 홈페이지) | `https://platform2416.github.io/baroweb-demo/guest/` | 바로웹 고객 |
| 손님(가게 홈페이지, 기존 주소) | `https://platform2416.github.io/baroweb-demo/view.html?id=<가게번호>` | (예: `view.html?id=1` 청담분식) |

- 역할마다 하위 폴더(`hq/` · `partner/` · `store/` · `guest/`)에 `index.html` · `manifest.json` · `sw.js`를 따로 두어
  `scope`가 서로 겹치지 않습니다 (`/baroweb-demo/hq/` · `/baroweb-demo/partner/` · `/baroweb-demo/store/` · `/baroweb-demo/guest/`).
- 바탕화면에서 한눈에 구분되도록 역할별 색상·라벨 배지 아이콘을 따로 씁니다:
  - 본사(로얄블루 · `본사`) `icon-hq-192.png` / `icon-hq-512.png`
  - 파트너(에메랄드 · `파트너`) `icon-partner-192.png` / `icon-partner-512.png`
  - 가맹점(앰버 · `가맹점`) `icon-store-192.png` / `icon-store-512.png`
  - 고객(바이올렛/코랄 · `고객`) `icon-guest-192.png` / `icon-guest-512.png`
- 예전 루트 주소 `?role=hq|partner|store`도 계속 동작합니다(각 폴더 manifest로 연결).
- 본사 / 파트너 / 가맹점 화면 전환, 파트너·가맹점 생성(아이디·6자리 비밀번호 자동 발급), 가게 홈페이지 미리보기
- 로그인 아이디는 입력하는 즉시 `sessionStorage`에 임시 저장되어, 카톡 등 다른 앱에서 비밀번호를 확인하고 돌아와도 유지됩니다.
- 브라우저 안에서만 도는 가상 데이터 (실제 개인정보 없음, 전부 샘플)

## 시연용 로그인 계정

- 본사: `0000`
- 파트너: 한빛파트너 `pt1001` / `111111` · 새봄파트너 `pt1002` / `222222`
- 점주(가맹점): 청담분식 `st1001` / `111111` · 다온헤어 `st1002` / `222222` · 수도브라더스 설비 `st1003` / `333333` · 정성세차 `st1004` / `444444`
- 새로 만든 파트너·가맹점은 저장 직후 화면에 뜨는 아이디·6자리 비밀번호를 사용하세요.

- 데이터 초기화: 주소 뒤에 `?reset=1` 을 붙여 접속

※ 검색 노출 방지를 위해 `noindex` 를 넣어 두었습니다.
