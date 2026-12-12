# eBay AI Assistant (개인용)

상품 사진 몇 장을 찍으면 AI가 eBay 판매글을 쓰고, 검토한 뒤 버튼 하나로 실제 eBay에 등록하는 개인용 웹앱입니다.

```
📸 사진 촬영/선택 ─▶ ✨ Claude가 사진 분석
                    (제목·설명·상태·브랜드·모델·상세 항목·가격 추천·확인할 점)
                 ─▶ 🔎 eBay 카테고리 추천 + 현재 시세(비슷한 매물 가격 분포)
                 ─▶ 🏷 카테고리 필수 항목 채우기 + 시세 기반 가격 조정
                 ─▶ ✍️ 직접 검토·수정
                 ─▶ 🚀 eBay 등록 (사진 업로드 → 상품 → 오퍼 → 게시)
```

## 주요 기능

- **모바일 카메라 촬영** 지원 (휴대폰 브라우저에서 바로 촬영), 브라우저에서 1600px로 자동 리사이즈
- **한국어 메모 입력 OK** – "2년 사용, 박스 있음, 모서리 흠집" 같은 메모를 반영해 영어(마켓 언어) 판매글 작성
- **eBay 카테고리 자동 추천** (Taxonomy API)과 **필수 상세 항목(Item specifics)** 자동 채우기
- **시세 조회** (Browse API) – 현재 판매 중인 비슷한 상품의 하위 10%/중간값/상위 10% 가격
- **등록 전 확인 리스트** – AI가 사진만으로 확신할 수 없는 부분(모델 번호, 구성품 등)을 알려줌
- **eBay 임시저장**(게시하지 않은 오퍼) 또는 **즉시 등록**
- 초안은 내 컴퓨터의 `data/` 폴더에만 저장 (토큰 포함, git에 올라가지 않음)

## 1. 준비물

- Node.js 22 이상
- [Claude API 키](https://platform.claude.com) – 판매글 생성용
- [eBay Developers Program](https://developer.ebay.com) 계정

## 2. eBay 개발자 설정

1. **가입**: developer.ebay.com 에서 가입 (승인까지 최대 1영업일)
2. **API Key 발급**: *Hi, 이름 > Application Keysets* 에서 키셋 생성
   - 먼저 **Sandbox** 키로 테스트하고, 익숙해지면 **Production** 키를 만드세요.
   - Production 키를 쓰려면 *Marketplace Account Deletion* 알림 설정(또는 면제 신청)이 필요합니다.
   - `App ID (Client ID)` 와 `Cert ID (Client Secret)` 를 복사
3. **OAuth 리다이렉트(RuName) 만들기**: *User Tokens > Get a Token from eBay via Your Application > Add eBay Redirect URL*
   - **Your auth accepted URL**: `http://localhost:3000/auth/ebay/callback`
   - **Your auth declined URL**: `http://localhost:3000/auth/ebay/declined`
   - 저장 후 표시되는 **RuName** 값(예: `Hong_Gildong-MyApp-SBX-abcdefg`)을 복사
   - ⚠️ eBay가 http 주소를 받지 않으면 https 아무 주소(예: 본인 사이트)를 넣어도 됩니다. 로그인 후 그 페이지 주소창의 URL을 앱의 *설정 > "localhost로 돌아오지 않나요?"* 칸에 붙여넣으면 연결됩니다.
4. **판매 계정 준비** (Sandbox는 [sandbox 테스트 사용자](https://developer.ebay.com/my/auth/?env=sandbox)로)
   - Seller Hub에서 **배송 / 결제 / 반품 정책**(Business policies)을 만들어 두세요.
   - 정책 메뉴가 안 보이면 앱 설정의 "비즈니스 정책 사용 신청" 버튼을 누르세요.

## 3. 설치 & 실행

```bash
cd ebay-assistant
npm install
cp .env.example .env    # 열어서 키 값 입력
npm start
```

브라우저에서 http://localhost:3000 접속 →

1. **⚙️ 설정 > eBay 연결** → eBay 로그인/동의
2. 배송·결제·반품 정책과 **상품 위치**를 선택 (위치가 없으면 아래 폼으로 생성) → **설정 저장**
3. **📸 새 상품**에서 사진을 올리고 **AI로 판매글 만들기**
4. 내용을 검토·수정 → **🚀 eBay에 등록**

### 휴대폰으로 촬영하며 쓰기

같은 와이파이에서 휴대폰으로 접속하려면 `.env`에:

```
HOST=0.0.0.0
APP_PASSWORD=원하는-비밀번호
```

그리고 휴대폰에서 `http://<컴퓨터 IP>:3000` 접속 (아이디는 아무거나, 비밀번호는 APP_PASSWORD).
※ 이 경우 eBay 연결(OAuth)은 컴퓨터 브라우저에서 한 번만 해두면 됩니다.

## 4. 운영 팁

| 항목 | 설명 |
|---|---|
| `EBAY_ENV` | `sandbox`(테스트) → 충분히 확인 후 `production` |
| `EBAY_MARKETPLACE_ID` | 판매할 마켓 (기본 `EBAY_AU`, AUD · en-AU). `EBAY_US`, `EBAY_AU`, `EBAY_GB`, `EBAY_CA`, `EBAY_DE` (통화·언어 자동 적용) |
| 비용 | Claude API: 상품당 2회 호출 (사진 분석 + 다듬기). eBay API는 무료 (일일 호출 한도 있음) |
| 데이터 | `data/drafts.json`, `data/uploads/`, `data/ebay_token.json` – 지우면 초기화 |
| 등록 실패 | 오류 메시지가 화면에 그대로 표시됩니다. 대부분 필수 상세 항목 누락, 카테고리별 허용되지 않는 상태(Condition), 정책 미설정입니다. |

## 구조

```
ebay-assistant/
├── server.js        # Express 서버 & API 라우트
├── lib/ai.js        # Claude 비전: 사진 → 판매글 초안, 필수 항목/가격 다듬기 (구조화 출력)
├── lib/ebay.js      # eBay OAuth, Media, Taxonomy, Browse, Account, Inventory API
├── lib/store.js     # JSON 파일 저장소
└── public/          # 모바일 친화 웹 UI (index.html, app.js, style.css)
```

사용하는 eBay API: OAuth (Authorization Code + Refresh), Commerce Media API(사진 업로드), Taxonomy API(카테고리·항목), Browse API(시세), Account API(정책), Inventory API(상품·오퍼·게시).
