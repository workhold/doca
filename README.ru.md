<h1 align="center">Doca</h1>

<p align="center"><strong>Рабочее пространство для документов и знаний на вашем сервере</strong></p>

<p align="center">Разверните Doca на своём сервере и храните документы и файлы в хранилище, которым управляете сами. Исходный код Doca открыт и распространяется по <a href="LICENSE"><strong>лицензии MIT</strong></a>.</p>

<p align="center">
  <a href="#быстрый-запуск-с-docker"><strong>Развернуть через Docker</strong></a> ·
  <a href="#пять-редакторов-для-совместной-работы">Посмотреть редакторы</a> ·
  <a href="https://d.smartdoca.cc">Демо</a> ·
  <a href="https://workhold.github.io/doca/#/ru/">Документация</a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.fr.md">Français</a> · <a href="README.ko.md">한국어</a> · <a href="README.es.md">Español</a> · Русский</p>

<p align="center">
  <img src="docs/images/ru/connected-clients.webp" width="1280" alt="Веб-версия, настольное и мобильное приложения и плагин DeepSeek Harness подключаются к одному серверу Doca">
</p>

<p align="center">
  Одна учётная запись Doca даёт доступ к тем же документам и файлам из браузера, настольного или мобильного приложения и DeepSeek Harness.<br>
  <a href="#мобильное-и-настольное-приложения">Скачать приложения для компьютера и телефона</a> ·
  <a href="integrations/dsh-doca/README.md">Установить плагин DSH</a>
</p>

## Быстрый запуск с Docker

Подготовьте Docker Engine, Docker Compose и адрес сайта по HTTP(S). Скачайте файл Compose, задайте `DOCA_ORIGIN` и сгенерируйте отдельный мастер-ключ учётных данных. Затем запустите сервис.

```sh
curl -fL https://github.com/workhold/doca/releases/download/v0.3.32/doca-compose-v0.3.32.yaml -o compose.yaml
```

```sh
docker compose up -d
docker compose ps
```

После запуска сервиса создайте учётную запись администратора командой ниже.

```sh
docker compose exec doca bash docker/admin.sh bootstrap
```

[Руководство по развёртыванию](https://workhold.github.io/doca/#/ru/operations/deployment) · [Docker Hub](https://hub.docker.com/r/smartdoca/doca)

![Doca · Рабочее пространство](docs/images/ru/workspace.jpg)

## Sponsor

[![Doca × Infistar (无限星河AI) sponsor banner](docs/images/sponsors/infistar-bilingual.jpg)](https://www.infistar.cc/register?aff=DOCA&ref_source=link)

**Doca × Infistar (无限星河AI)**｜低至官方 0.1 折 · Claude, GPT, Gemini, Grok, DeepSeek & more — one key, up to 99% off.

100% 官方纯血可验真 / 1,000+ redundant routes with auto failover / 200+ models from 16 brands under one key / Recommended by 100+ top OSS / AI assistant, browser extension & MCP ready

Sign up via [Doca’s referral link](https://www.infistar.cc/register?aff=DOCA&ref_source=link) for ¥5 free.

## Пять редакторов для совместной работы

Редактируйте документы вместе в реальном времени, оставляйте комментарии и просматривайте историю версий. Собирайте материалы в библиотеках знаний и подключайте собственные модели ИИ для работы с доступными вам документами.

| Редактор | Снимок экрана |
| --- | --- |
| **Редактор форматированного текста**<br>Планы, инструкции и протоколы встреч | <a href="docs/images/ru/rich-text.jpg"><img src="docs/images/ru/rich-text.jpg" width="360" alt="Doca · Редактор форматированного текста"></a> |
| **Редактор Markdown**<br>Технические заметки и фрагменты кода | <a href="docs/images/ru/markdown.jpg"><img src="docs/images/ru/markdown.jpg" width="360" alt="Doca · Редактор Markdown"></a> |
| **Электронная таблица**<br>Бюджеты и отслеживание проектов | <a href="docs/images/ru/spreadsheet.jpg"><img src="docs/images/ru/spreadsheet.jpg" width="360" alt="Doca · Электронная таблица"></a> |
| **Слайды**<br>Презентации и отчёты о ходе работ | <a href="docs/images/ru/slides.jpg"><img src="docs/images/ru/slides.jpg" width="360" alt="Doca · Слайды"></a> |
| **Бесконечный холст**<br>Блок-схемы и карты идей | <a href="docs/images/ru/canvas.jpg"><img src="docs/images/ru/canvas.jpg" width="360" alt="Doca · Бесконечный холст"></a> |

Снимки сделаны в изолированной среде Doca 0.3.0 с русским интерфейсом и демонстрационными документами.

## Мобильное и настольное приложения

[Скачать APK для Android, DMG для macOS или установщик для Windows](https://github.com/workhold/doca/releases/latest) · [Руководство по настольному приложению](docs/desktop-client.ru.md)

<p align="center">
  <img src="docs/images/zh-cn/mobile-workspace.jpg" width="230" alt="Рабочая область Doca на телефоне с недавними документами, их расположением и правами доступа">
  <img src="docs/images/zh-cn/mobile-assistant.jpg" width="230" alt="ИИ-ассистент Doca на телефоне с полем ввода и управлением диалогом">
</p>

<p align="center"><sub>Недавние документы и ИИ-ассистент в мобильной версии Doca 0.3.8 с интерфейсом на упрощённом китайском</sub></p>

![Рабочая область настольной версии Doca с несколькими вкладками и выбором сервера](docs/images/ru/desktop-workspace.jpg)

<p align="center"><sub>Рабочая область настольной версии Doca 0.3.0</sub></p>

## Разработка из исходного кода

Используйте Node.js 22 или новее и версию pnpm, указанную проектом.

```sh
git clone https://github.com/workhold/doca.git
cd doca
pnpm install --frozen-lockfile
pnpm dev
```

Приложение распространяется по лицензии MIT. Плагины поддерживают их авторы. [MIT](LICENSE)

[Официальный сайт на китайском](https://i.smartdoca.cc) · [Каталог плагинов](https://store.smartdoca.cc)
