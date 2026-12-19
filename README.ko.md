<h1 align="center">Doca</h1>

<p align="center"><strong>직접 호스팅하는 문서 및 지식 관리 작업 공간</strong></p>

<p align="center">자체 서버에 Doca를 배포하고 직접 관리하는 저장소에 문서와 파일을 보관하세요. Doca는 <a href="LICENSE"><strong>MIT 라이선스</strong></a>로 공개된 오픈 소스입니다.</p>

<p align="center">
  <a href="#docker로-시작하기"><strong>Docker로 직접 호스팅</strong></a> ·
  <a href="#다섯-가지-공동-편집기">편집기 살펴보기</a> ·
  <a href="https://d.smartdoca.cc">데모</a> ·
  <a href="https://workhold.github.io/doca/#/ko/">문서</a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.fr.md">Français</a> · 한국어 · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a></p>

<p align="center">
  <img src="docs/images/ko/connected-clients.webp" width="1280" alt="웹, 데스크톱, 모바일, DeepSeek Harness 플러그인이 하나의 자체 호스팅 Doca 서버에 연결됨">
</p>

<p align="center">
  같은 Doca 계정으로 웹, 데스크톱, 모바일, DeepSeek Harness에서 동일한 사이트의 문서와 파일에 접근할 수 있습니다.<br>
  <a href="#모바일-앱과-데스크톱-앱">데스크톱 및 모바일 앱 다운로드</a> ·
  <a href="integrations/dsh-doca/README.md">DSH 플러그인 설치</a>
</p>

## Docker로 시작하기

Docker Engine, Docker Compose 및 사이트의 HTTP(S) 주소를 준비합니다. Compose 파일을 내려받고 `DOCA_ORIGIN`과 새로 생성한 자격 증명용 마스터 키를 설정한 뒤 실행합니다.

```sh
curl -fL https://github.com/workhold/doca/releases/download/v0.3.27/doca-compose-v0.3.27.yaml -o compose.yaml
```

```sh
docker compose up -d
docker compose ps
```

서비스가 시작되면 터미널에서 아래 명령으로 관리자 계정을 초기화합니다.

```sh
docker compose exec doca bash docker/admin.sh bootstrap
```

[배포 가이드](https://workhold.github.io/doca/#/ko/operations/deployment) · [Docker Hub](https://hub.docker.com/r/smartdoca/doca)

![Doca · 작업 공간](docs/images/ko/workspace.jpg)

## Sponsor

[![Doca × Infistar (无限星河AI) sponsor banner](docs/images/sponsors/infistar-bilingual.jpg)](https://www.infistar.cc/register?aff=DOCA&ref_source=link)

**Doca × Infistar (无限星河AI)**｜低至官方 0.1 折 · Claude, GPT, Gemini, Grok, DeepSeek & more — one key, up to 99% off.

100% 官方纯血可验真 / 1,000+ redundant routes with auto failover / 200+ models from 16 brands under one key / Recommended by 100+ top OSS / AI assistant, browser extension & MCP ready

Sign up via [Doca’s referral link](https://www.infistar.cc/register?aff=DOCA&ref_source=link) for ¥5 free.

## 다섯 가지 공동 편집기

실시간으로 공동 편집하고 댓글과 변경 내역을 확인할 수 있습니다. 지식 라이브러리로 문서를 정리하고 자체 AI 모델을 연결해 접근 권한이 있는 자료를 활용하세요.

| 편집기 | 미리 보기 |
| --- | --- |
| **서식 있는 텍스트 편집기**<br>계획서, 안내서, 회의록 | <a href="docs/images/ko/rich-text.jpg"><img src="docs/images/ko/rich-text.jpg" width="360" alt="Doca · 서식 있는 텍스트 편집기"></a> |
| **Markdown 편집기**<br>기술 노트와 코드 조각 | <a href="docs/images/ko/markdown.jpg"><img src="docs/images/ko/markdown.jpg" width="360" alt="Doca · Markdown 편집기"></a> |
| **스프레드시트**<br>예산과 프로젝트 진행 상황 관리 | <a href="docs/images/ko/spreadsheet.jpg"><img src="docs/images/ko/spreadsheet.jpg" width="360" alt="Doca · 스프레드시트"></a> |
| **슬라이드**<br>발표와 프로젝트 보고 | <a href="docs/images/ko/slides.jpg"><img src="docs/images/ko/slides.jpg" width="360" alt="Doca · 슬라이드"></a> |
| **무한 캔버스**<br>순서도와 마인드맵 | <a href="docs/images/ko/canvas.jpg"><img src="docs/images/ko/canvas.jpg" width="360" alt="Doca · 무한 캔버스"></a> |

별도 테스트 환경의 Doca 0.3.0에서 한국어 인터페이스와 예제 데이터를 사용해 캡처했습니다.

## 모바일 앱과 데스크톱 앱

[Android APK, macOS DMG 또는 Windows 설치 프로그램 다운로드](https://github.com/workhold/doca/releases/latest) · [데스크톱 앱 안내](docs/desktop-client.ko.md)

<p align="center">
  <img src="docs/images/zh-cn/mobile-workspace.jpg" width="230" alt="최근 본 문서의 위치와 접근 권한을 표시하는 Doca 모바일 작업 공간">
  <img src="docs/images/zh-cn/mobile-assistant.jpg" width="230" alt="입력란과 대화 도구가 있는 Doca 모바일 AI 어시스턴트">
</p>

<p align="center"><sub>Doca 0.3.8 모바일의 최근 문서와 AI 어시스턴트 화면(중국어 간체)</sub></p>

![여러 탭과 서버 전환 메뉴가 있는 Doca 데스크톱 작업 공간](docs/images/ko/desktop-workspace.jpg)

<p align="center"><sub>Doca 0.3.0 데스크톱 작업 공간</sub></p>

## 소스 코드로 개발하기

Node.js 22 이상과 프로젝트에 명시된 pnpm 버전을 사용합니다.

```sh
git clone https://github.com/workhold/doca.git
cd doca
pnpm install --frozen-lockfile
pnpm dev
```

본체는 MIT 라이선스로 배포됩니다. 플러그인은 각 제작자가 관리합니다. [MIT](LICENSE)

[공식 웹사이트(중국어)](https://i.smartdoca.cc) · [플러그인 스토어](https://store.smartdoca.cc)
