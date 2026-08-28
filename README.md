# AI 시험노트·모의문제 생성기

## 기능
- 학년 / 과목 / 교육과정 / 시험범위 입력
- OpenAI GPT 또는 Gemini 선택
- 인터넷에서 공개·공식 교육자료 탐색
- 요약노트 생성
- 객관식 비율 0~100 설정, 나머지는 자동 서술형
- 난이도: 쉬움 / 보통 / 어려움
- 코드 필터 + AI 검증으로 범위 이탈 문항 검출
- 탈락 문항 최대 3회 재생성
- PDF 다운로드(html2pdf.js)
- HWPX 다운로드(hwpx-js)

## 저작권 설계
상업 문제집(쎈, 일품, 수학의 정석 등)의 문제 본문을 수집·복제하지 않습니다.
교재명은 난이도 감각을 설명하는 기준으로만 사용합니다.
인터넷 검색은 교육청/KICE/공개 기출/공개 학습자료 중심으로 하고,
실제 모의문제는 AI가 새로 생성합니다.

## 실행
```bash
npm install
cp .env.example .env
# .env에 API 키 입력
npm start
```

브라우저에서 http://localhost:3000

## Render
- Build command: `npm install`
- Start command: `npm start`
- Environment Variables에 OPENAI_API_KEY 또는 GEMINI_API_KEY 등록
- Node 20+ 권장

## 주의
Gemini Interactions API와 HWPX 오픈소스 패키지는 업데이트가 빠릅니다.
API 버전 변경 시 `geminiCall()`과 `/api/export/hwpx` 부분을 최신 문서에 맞게 조정하세요.
HWPX는 HWP보다 웹 생성이 쉬운 개방형 표준 문서 포맷이며 한글에서 열 수 있습니다.


## BYOK 방식
- 사용자가 자신의 OpenAI 또는 Gemini API 키를 웹 화면에서 직접 입력합니다.
- 키는 localStorage, sessionStorage, 쿠키, DB, 파일, `.env`에 저장하지 않습니다.
- 서버는 해당 요청을 처리하는 동안 메모리에서만 키를 사용합니다.
- 요청 본문 전체를 로그로 출력하지 마세요.
- 실제 배포에서는 HTTPS를 사용하세요.
