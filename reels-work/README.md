# 릴스 모션그래픽 작업 폴더

토킹헤드 영상에 모션그래픽을 얹어 1080x1920 24fps H.264 MP4로 렌더하는 작업 폴더입니다.

## 폴더
- `input/` — 원본 영상의 작업용 사본 (원본은 건드리지 않음)
- `data/` — 받아쓰기, 단어 시간표, 장면표
- `frames/` — 24fps 원본 프레임 / 사람 PNG (용량이 커서 git 제외)
- `src/` — 장면 HTML (`window.seek(t)`), 렌더·검사 스크립트
- `checks/` — 확인용 정지 화면(가림 구역 빨간 표시), 시험 MP4
- `out/` — 최종 MP4 (원본 화질 + 압축본)
- `assets/fonts/` — 로컬 서체 (렌더 결과가 매번 같도록 네트워크 서체 대신 파일로 둠)

## 준비된 환경 (기존 프로젝트와 분리)
- 가상환경: `/home/user/reels-env` (Python 3, Pillow, rembg 2.0.x + onnxruntime CPU, openai-whisper)
- 사람 분리 모델: `~/.u2net/u2net_human_seg.onnx` (rembg 공식 GitHub 릴리스, sha256 `01eb6a29…c73c`)
- 받아쓰기 모델: Whisper `large-v3` (한국어 지원), `~/.cache/whisper/large-v3.pt`
- ffmpeg (시스템), Node 22 + Playwright Chromium (사전 설치본)
- 모든 처리는 로컬에서 실행. 유료 API·외부 업로드 없음.

> 컨테이너가 새로 만들어지면 가상환경과 모델은 다시 받아야 합니다(약 6GB + 3GB).

## 라이선스 확인
| 자료 | 라이선스 | 상업 이용 |
|---|---|---|
| rembg (코드) | MIT | 가능 |
| U²-Net human seg 모델 (xuebinqin/U-2-Net) | Apache-2.0 | 가능 |
| OpenAI Whisper (코드·가중치) | MIT | 가능 |
| Pretendard | SIL Open Font License 1.1 (`assets/fonts/Pretendard-OFL.txt`) | 가능 (서체 파일 단독 판매 금지) |
| Noto Serif KR (Google Fonts) | SIL Open Font License 1.1 | 가능 |
