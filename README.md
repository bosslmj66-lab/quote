# 하늘정원더파티 10초 견적서 · 예약 장부

https://bosslmj66-lab.github.io/quote/

## 구성

- `index.html` — 견적서 · 홀 예약 장부 · D-day 카톡 생성기 · 📊 리뷰·브리핑 (GitHub Pages)
- `Code.gs` — 예약 장부를 Google 시트에 저장하고 브리핑 JSON 을 읽고 쓰는 Apps Script 웹앱 코드 (Apps Script 프로젝트 `하늘정원더파티 예약장부 연동`에 들어 있는 코드와 같은 내용)

## 예약 장부 연동 (Google 시트)

| 항목 | 값 |
| --- | --- |
| 스프레드시트 | 하늘정원더파티 예약장부 (`1ERFgI80v6SsKMEvpryNofzG1TTw9u-Ne72zi6cKuRUA`) |
| 시트 탭 | `예약장부` |
| Apps Script 프로젝트 | 하늘정원더파티 예약장부 연동 (`1ltIuS3JnH1LdZIjgM7ydgYRybrhrfxBmd-g9U3WYzdsw0JJ2cMURPcBC`) |
| 웹앱 URL (index.html의 `SHEET_API_URL`) | https://script.google.com/macros/s/AKfycbwMUgoEqKv0dVJNqXoBdA59Nn16CC3oPcFsLCOTNGJZGN9Y68w_VjmO-_RTI8K1aAdyQw/exec |

- 폰·PC·직원 기기에서 같은 예약 장부를 보고, 등록·상태 변경·삭제가 시트에 바로 저장됩니다.
- 시트 열: 관리ID · 등록일시 · 행사날짜 · 시간(부) · 단독홀 · 행사종류 · 고객명 · 연락처 · 보증인원 · 상차림 · 상태 · 메모 · 최종견적(원) · 수정일시
- 시트에서 직접 고친 내용은 페이지의 **시트 새로고침** 버튼(또는 예약 장부 탭을 다시 열 때)으로 불러옵니다.
- 시트 맨 아래에 새 줄을 직접 입력해도 페이지 장부에 나옵니다(관리ID는 자동으로 붙습니다).
- 시트 시간대는 Asia/Seoul 로 맞춰 둡니다(등록일시·수정일시 표기).
- 인터넷이 끊기면 이 기기에 임시 저장되고, 상태 표시가 `오프라인 · 이 기기에만 저장`으로 바뀝니다.

### 코드를 고칠 때

1. 스프레드시트 → 확장 프로그램 → Apps Script 에서 `Code.gs` 내용을 붙여넣고 저장
2. 배포 → 배포 관리 → 수정 → 버전 `새 버전` → 배포
3. 웹앱 URL은 그대로 유지됩니다.

## 📊 리뷰·브리핑 탭 연동

예약실 데스크탑에서도 리뷰·경쟁사·행사 브리핑을 한 화면으로 보기 위한 탭입니다. 데이터는 위와 같은 Apps Script 웹앱을 거쳐 같은 스프레드시트에 저장됩니다(새 인증·토큰 없음).

| 항목 | 값 |
| --- | --- |
| 저장 위치 | 같은 스프레드시트의 `브리핑` 시트 (섹션별 JSON 한 줄: `calendar`, `daily`) |
| 읽기 | `GET {웹앱 URL}?action=briefing` |
| 쓰기 | `POST {웹앱 URL}` `{"action":"saveBriefing","section":"calendar\|daily","data":{...}}` |
| 생성·발행 | 비공개 저장소 `bosslmj66-lab/_-_` 의 `scripts/publish_briefing.py` |
| 자동 갱신 | `main.yml`(매일 09:00 KST) → `--sections daily` / `calendar_brief.yml`(09:05) → `--sections calendar` |

- `daily` 섹션: 우리 매장 리뷰(최근 14일)와 2톤(격식형·친근형) 답글 초안, 경쟁사 3곳 반응·공략 문구, 블로그·뉴스 언급 레이더, 주간 리뷰 키워드 TOP 3.
- `calendar` 섹션: 구글 캘린더 `GCAL_ICS_URL` 의 오늘~D+7 행사와 D-7 인원 확정 연락 대상.
- 섹션을 나눠 저장하므로 두 워크플로가 서로의 내용을 덮어쓰지 않습니다.
- 수동 발행: `python scripts/publish_briefing.py --sections all --out output/briefing.json`(저장까지) / `--dry-run`(저장 없이 확인)
