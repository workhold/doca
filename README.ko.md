<p align="center">
  <a href="https://i.smartdoca.cc"><img src="docs/images/doca-logo.svg" alt="Doca" width="64" height="64"></a>
</p>

<h1 align="center">Doca</h1>

<p align="center"><strong>직접 호스팅하는 오픈 소스 문서 및 지식 관리 작업 공간</strong></p>

<p align="center">
  서식 있는 텍스트 · Markdown · 스프레드시트 · 슬라이드 · 무한 캔버스<br>
  <a href="LICENSE">MIT 라이선스</a>로 배포됩니다.
</p>

<p align="center">
  <a href="#docker로-시작하기"><b>Docker로 설치</b></a> ·
  <a href="#모바일-앱과-데스크톱-앱">앱 다운로드</a> ·
  <a href="https://d.smartdoca.cc">데모</a> ·
  <a href="https://workhold.github.io/doca/#/ko/">문서</a>
</p>

<p align="center">
  <a href="https://github.com/workhold/doca/releases/latest"><img src="https://img.shields.io/github/v/release/workhold/doca?style=flat-square&amp;color=3370ff" alt="최신 릴리스"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3370ff?style=flat-square" alt="MIT 라이선스"></a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.fr.md">Français</a> · 한국어 · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a></p>

## 다섯 가지 공동 편집기

실시간으로 공동 편집하고 댓글과 변경 내역을 확인할 수 있습니다. 지식 라이브러리로 문서를 정리하고 자체 AI 모델을 연결해 접근 권한이 있는 자료를 활용하세요.

<details>
<summary><strong>서식 있는 텍스트 편집기</strong> · 계획서, 안내서, 회의록</summary>

![Doca · 서식 있는 텍스트 편집기](docs/images/ko/rich-text.jpg)

</details>

<details>
<summary><strong>Markdown 편집기</strong> · 기술 노트와 코드 조각</summary>

![Doca · Markdown 편집기](docs/images/ko/markdown.jpg)

</details>

<details>
<summary><strong>스프레드시트</strong> · 예산과 프로젝트 진행 상황 관리</summary>

![Doca · 스프레드시트](docs/images/ko/spreadsheet.jpg)

</details>

<details>
<summary><strong>슬라이드</strong> · 발표와 프로젝트 보고</summary>

![Doca · 슬라이드](docs/images/ko/slides.jpg)

</details>

<details>
<summary><strong>무한 캔버스</strong> · 순서도와 마인드맵</summary>

![Doca · 무한 캔버스](docs/images/ko/canvas.jpg)

</details>

별도 테스트 환경의 Doca 0.3.0에서 한국어 인터페이스와 예제 데이터를 사용해 캡처했습니다.

## Docker로 시작하기

Docker Engine, Docker Compose 및 사이트의 HTTP(S) 주소를 준비합니다. Compose 파일을 내려받고 `DOCA_ORIGIN`과 새로 생성한 자격 증명용 마스터 키를 설정한 뒤 실행합니다.

```sh
curl -fL https://github.com/workhold/doca/releases/download/v0.3.13/doca-compose-v0.3.13.yaml -o compose.yaml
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

[플러그인 스토어](https://store.smartdoca.cc)
