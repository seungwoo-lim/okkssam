# CLAUDE.md

학원 관리 프로그램 (옥쌤교실 학원관리). 학원 PC 한 대에서 돌리고 같은 와이파이의 기기에서 접속하는 **로컬 네트워크 전용 웹앱**이다.
핵심 기능은 세 가지다: **원생 관리**, **교재 관리**, **학부모에게 보내는 주간 한줄평(AI 연동)**.

사용자는 원장님과 선생님이고 개발자가 아니다. 화면 글, 오류 메시지, 문서는 모두 **쉬운 한국어**로 쓴다 (전문 용어, 영어 약어 피하기).

## 실행

```bash
cd dev/app && node server.js        # http://localhost:8080  (PORT 환경변수로 변경 가능)
```
- 원장님 PC에서는 `dev/실행.bat`을 더블클릭해서 실행한다 (Node 확인, 브라우저 열기, 서버 시작).
- Node.js 18 이상. **외부 npm 패키지 없음, 빌드 없음, 테스트 없음, git 저장소 아님.** `npm install`을 할 필요가 없고, 의존성을 새로 넣지 않는 것이 원칙이다 (Node 기본 모듈과 내장 `fetch`만 사용).
- 초기 암호: 원장님 `0000`, 선생님 `1111` (`data/config.json`이 없을 때 새로 만들어짐).
- 변경 확인은 서버를 다시 켜고 브라우저에서 직접 해본다. 정적 파일(`public/`)은 `no-cache`라 새로고침만 하면 되지만, `server.js`를 고치면 서버를 재시작해야 한다.

## 폴더 구조

```
dev/
  app/
    server.js          서버 전체 (HTTP, API, 저장, AI 호출) — 한 파일
    package.json
    public/            화면 (프레임워크 없는 단일 페이지)
      index.html       모든 화면(view-*)과 대화상자(dialog)
      app.js           화면 로직 전체
      style.css        옥쌤교실 디자인
      okssam.svg       캐릭터
      fonts/           Gaegu-Bold, NotoSansKR-Black (오프라인용 로컬 글꼴)
  data/                실제 운영 데이터 (자동 생성)
    backup/            날마다 자동 백업 <이름>-YYYY-MM-DD.json
  docs/
    계획.md            단계별 계획과 완료 버전 (v0.1~v0.4)
    사용법.md          원장님·선생님용 사용 설명서
  실행.bat
```

실제 경로는 `D:\dev_academy\dev\...`이다. `docs/`에 경로를 적을 때 이 기준으로 쓴다 (예: `D:\dev_academy\dev\실행.bat`).

## 데이터 (`dev/data/*.json`)

서버는 시작할 때 JSON 파일을 모두 메모리로 읽고, 바뀔 때마다 파일 전체를 다시 쓴다 (`writeJson`: `.tmp`에 쓰고 이름 바꾸기). 저장 전에 그날 첫 저장이면 `dailyBackup`으로 백업한다.
- **서버가 켜진 동안 JSON 파일을 직접 고치면 다음 저장 때 덮어써진다.** 데이터를 손으로 고칠 때는 서버를 끄고 한다.
- 세션도 메모리에만 있어서 서버를 재시작하면 모두 로그아웃된다.

| 파일 | 내용 | 키 |
|---|---|---|
| `students.json` | 원생 (이름, 학교, 학년, 연락처, 학부모, 반, 담당 선생님, 상태 재원/휴원/퇴원/상담 등) | `id` (UUID) |
| `records.json` | 수업 기록: 교재, 진도, 숙제, 태도(1~5), 태그, 메모, `items`(목차 단원 체크) | 원생 1명 × 날짜 1일 = 1건 |
| `books.json` | 교재와 목차 `units: [{id, no, name, page}]` | `id` |
| `assignments.json` | 월별 교재 배정 | 원생 × 월(`YYYY-MM`) × 교재 |
| `comments.json` | 주간 한줄평 최종본 | 원생 × 주 시작일(`from`, 월요일) |
| `ai_logs.json` | AI 호출 1회마다 보낸 지시문·프롬프트·받은 원문·시간·토큰·오류 (최근 5000건) | `id` |
| `config.json` | 암호 해시(scrypt+salt), AI 설정(API 키, 모델, 지시문, 익명화) | — |

**개인정보 주의**: `data/`에는 실제 원생·학부모 정보와 API 키가 들어 있다. `config.json`의 키나 원생 정보를 출력·복사·외부 전송하지 않는다. 테스트는 가짜 원생으로 한다.

지켜야 할 데이터 규칙:
- 교재 목차를 수정해도 **기존 단원 `id`를 유지**해야 지난 진도 체크가 살아 있다 (`cleanBook`의 `keep` 로직).
- 수업 기록 저장(`PUT /api/records`)은 여러 원생을 한 번에 upsert하며, 내용이 모두 빈 기록은 삭제로 처리한다.
- 교재 체크로 저장할 때 화면(`recordPayload`)이 `book`/`progress`를 글로도 만들어 저장한다. 기록 조회와 AI 프롬프트는 이 글을 쓴다.
- 원생은 삭제 대신 상태를 '퇴원'으로 바꾸는 것이 기본이다. 수업 기록 입력·교재 배정 복사는 '재원'만 대상이다.

## 서버 (`dev/app/server.js`)

- `http.createServer` 하나에 `/api/*`는 `handleApi`, 나머지는 `public/` 정적 파일. 라우팅은 `if (pathname === ... && req.method === ...)` 나열 방식이다. 새 API도 같은 방식으로 해당 섹션 근처에 추가한다.
- 입력 정리는 `clean*` 함수(`cleanStudent`, `cleanRecord`, `cleanBook`, `cleanItems`)와 `str(v, 최대길이)`로 한다. 길이 제한과 허용값 검사를 서버에서 반드시 한다.
- 오류는 `throw new Error('한국어 메시지')` 하면 바깥에서 400으로 응답된다. 응답 형식은 `{ error: '...' }`.
- 본문 크기 제한: 기본 1MB, 교재 2MB, 목차 사진 25MB.

### 권한

로그인은 아이디 없이 암호만으로 역할을 구분한다 (`director` 원장님 / `teacher` 선생님). 쿠키 `sid`, 12시간, IP별 5회 실패 시 1분 잠금.
원장님만 가능한 것: 원생 삭제, 수업 기록 삭제, 교재 삭제, AI 설정, 모델 목록 조회, 암호 변경. **권한은 반드시 서버에서 `s.role !== 'director'`로 막는다.** 화면에서 버튼을 숨기는 것만으로는 안 된다. 권한 표는 `docs/사용법.md`에 있으니 바뀌면 같이 고친다.

### AI 연동

- `callAI(provider, model, system, user, images, maxTokens)` 하나로 Claude와 OpenAI를 모두 호출한다.
  - Claude: Messages API, `anthropic-version: 2026-10-21`, `output_config.effort: 'low'`, 기본 모델 `claude-opus-5-5`. `CLAUDE_FALLBACK_MODELS`에 있는 모델은 거절 시 서버 측 대체 모델 재시도(beta 헤더)를 켠다.
  - OpenAI: Responses API, 기본 모델 `gpt-6.2-sol`.
  - 이미지는 base64로 보내고, 로그에는 이미지 대신 크기만 남긴다.
- **주간 한줄평**: `buildPrompt`가 그 주(월~일) 수업 기록을 줄 단위로 정리해 보낸다. 시스템 지시문은 `DEFAULT_SYSTEM_PROMPT`(원장님이 AI 설정에서 바꿀 수 있음): 1~2문장, 120자 이내, 학부모용 존댓말, 기록에 없는 내용 지어내지 않기.
- **익명화**(기본 켜짐): 이름 대신 `{이름}`을 보내고, 받은 뒤 `putName`이 실제 이름으로 바꾸면서 받침에 따라 `지민이는 / 유나는`처럼 조사를 맞춘다. 메모 속 원생 이름도 `{이름}`으로 바꾼다. 새 AI 기능에서도 원생 실명이 외부로 나가지 않게 한다.
- **목차 사진 읽기**: `TOC_PROMPT`로 사진 최대 4장(화면에서 긴 변 1800px JPEG로 줄임)을 보내 JSON 배열 `[{no,name,page}]`을 받고 `parseUnitsJson`으로 파싱한다.
- 모든 AI 호출은 성공이든 실패든 `ai_logs.json`에 남기고 화면의 'AI 호출 기록'에서 볼 수 있다. 새 AI 기능도 같은 로그 형식(`kind`로 구분)을 따른다.
- API 키는 화면에 `maskKey`로 가려서만 보낸다. 키 입력값 `-`는 삭제를 뜻한다.

## 화면 (`dev/app/public/`)

- 바닐라 JS 단일 페이지. 해시 라우팅: `#students` 원생 관리, `#lesson` 수업 기록 입력, `#history` 기록 조회, `#weekly` 주간 코멘트, `#books` 교재 관리. 각 화면은 `index.html`의 `<main id="view-…">`, 열 때 `open*()` 함수가 불린다.
- 서버 호출은 `api(url, { method, body })`를 쓴다 (JSON 변환, 401이면 로그인 화면, 오류 시 `Error(메시지)`).
- HTML은 템플릿 문자열로 `innerHTML`에 넣는다. **사용자 입력은 항상 `esc()`로 감싼다.**
- 수업 기록 입력 화면은 바뀐 카드를 추적(`isDirty`)하고, 저장 안 하고 나가면 확인을 묻는다.
- 대화상자는 `<dialog>` + `showModal()`.
- 서버와 화면이 같은 상수를 따로 갖고 있다 (`STATUSES` 등). 태그·숙제 값은 `/api/meta`로 받아 쓴다. 상수를 바꿀 때 양쪽을 확인한다.

### 디자인 (옥쌤교실 스타일)

방안지 배경, 주황·노랑·하늘색, 빨간 손글씨(Gaegu) 강조, 제목은 Noto Sans KR Black, 옥쌤 캐릭터. 색과 글꼴은 `style.css`의 `:root` CSS 변수(`--orange`, `--yellow`, `--sky`, `--red`, `--hand`, `--black` 등)를 쓴다. 인터넷 없이도 보여야 하므로 외부 CDN·웹폰트·외부 라이브러리를 쓰지 않는다.

## 코드 스타일

- `'use strict'`, 2칸 들여쓰기, 작은따옴표, 세미콜론. 짧은 화살표 함수와 한 줄 처리를 많이 쓰는 촘촘한 스타일이다. 기존 코드에 맞춘다.
- 주석은 한국어로, '왜'가 필요한 곳에만 짧게 단다.
- 날짜는 `YYYY-MM-DD` 문자열(`toLocaleDateString('sv-SE')`), 월은 `YYYY-MM`. 한 주는 월요일부터 일요일까지.
- ID는 `crypto.randomUUID()` (교재 단원은 앞 8자리).

## 기능 추가·변경할 때

1. 서버 API, 권한 검사, 입력 정리(`clean*`)를 먼저 만든다.
2. `index.html`(화면·대화상자), `app.js`(로직), `style.css`(필요한 경우)를 고친다.
3. 새 데이터 파일이 생기면 `save*()` + `dailyBackup`을 붙이고 위 데이터 표와 `docs/계획.md` 폴더 구조에 적는다.
4. `docs/계획.md`에 단계와 버전을, `docs/사용법.md`에 원장님·선생님이 따라 할 수 있는 순서와 권한 표를 쉬운 말로 적는다.
