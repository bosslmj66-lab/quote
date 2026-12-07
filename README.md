# 하늘정원더파티 10초 견적서 · 예약 장부

https://bosslmj66-lab.github.io/quote/

## 구성

- `index.html` — 견적서 · 홀 예약 장부 · D-day 카톡 생성기 (GitHub Pages)
- `Code.gs` — 예약 장부를 Google 시트에 저장하는 Apps Script 웹앱 코드 (Apps Script 프로젝트 `하늘정원더파티 예약장부 연동`에 들어 있는 코드와 같은 내용)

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
