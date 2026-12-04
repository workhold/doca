<p align="center">
  <a href="https://i.smartdoca.cc"><img src="docs/images/doca-logo.svg" alt="Doca" width="64" height="64"></a>
</p>

<h1 align="center">Doca</h1>

<p align="center">
  Doca — рабочее пространство с открытым исходным кодом для документов и базы знаний. Оно подходит для личной работы и небольших команд. Совместно редактируйте форматированный текст, Markdown, таблицы, слайды и бесконечные холсты. Организуйте материалы в библиотеках знаний и подключайте собственные модели ИИ для работы с доступными вам документами и файлами.
</p>

<p align="center">
  <a href="#быстрый-запуск-с-docker"><b>Установка через Docker</b></a> ·
  <a href="#мобильное-и-настольное-приложения">Скачать приложения</a> ·
  <a href="https://d.smartdoca.cc">Демо</a> ·
  <a href="https://workhold.github.io/doca/#/ru/">Документация</a>
</p>

<p align="center">
  <a href="https://github.com/workhold/doca/releases/latest"><img src="https://img.shields.io/github/v/release/workhold/doca?style=flat-square&amp;color=3370ff" alt="Последний выпуск"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3370ff?style=flat-square" alt="Лицензия MIT"></a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.fr.md">Français</a> · <a href="README.ko.md">한국어</a> · <a href="README.es.md">Español</a> · Русский</p>

![Doca · Рабочее пространство](docs/images/ru/workspace.jpg)

## Быстрый запуск с Docker

Подготовьте Docker Engine, Docker Compose и адрес сайта по HTTP(S). Скачайте файл Compose, задайте `DOCA_ORIGIN` и сгенерируйте отдельный мастер-ключ учётных данных. Затем запустите сервис.

```sh
curl -fL https://github.com/workhold/doca/releases/download/v0.3.10/doca-compose-v0.3.10.yaml -o compose.yaml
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

## Мобильное и настольное приложения

[Скачать APK для Android, DMG для macOS или установщик для Windows](https://github.com/workhold/doca/releases/latest) · [Руководство по настольному приложению](docs/desktop-client.ru.md)

<p align="center">
  <img src="docs/images/zh-cn/mobile-workspace.jpg" width="230" alt="Рабочая область Doca на телефоне с недавними документами, их расположением и правами доступа">
  <img src="docs/images/zh-cn/mobile-assistant.jpg" width="230" alt="ИИ-ассистент Doca на телефоне с полем ввода и управлением диалогом">
</p>

<p align="center"><sub>Недавние документы и ИИ-ассистент в мобильной версии Doca 0.3.8 с интерфейсом на упрощённом китайском</sub></p>

![Рабочая область настольной версии Doca с несколькими вкладками и выбором сервера](docs/images/ru/desktop-workspace.jpg)

<p align="center"><sub>Рабочая область настольной версии Doca 0.3.0</sub></p>

## Снимки экранов редакторов

<details>
<summary>Редактор форматированного текста</summary>

![Doca · Редактор форматированного текста](docs/images/ru/rich-text.jpg)

</details>

<details>
<summary>Редактор Markdown</summary>

![Doca · Редактор Markdown](docs/images/ru/markdown.jpg)

</details>

<details>
<summary>Электронная таблица</summary>

![Doca · Электронная таблица](docs/images/ru/spreadsheet.jpg)

</details>

<details>
<summary>Слайды</summary>

![Doca · Слайды](docs/images/ru/slides.jpg)

</details>

<details>
<summary>Бесконечный холст</summary>

![Doca · Бесконечный холст](docs/images/ru/canvas.jpg)

</details>

Снимки сделаны в изолированной среде Doca 0.3.0 с русским интерфейсом и демонстрационными документами.

## Разработка из исходного кода

Используйте Node.js 22 или новее и версию pnpm, указанную проектом.

```sh
git clone https://github.com/workhold/doca.git
cd doca
pnpm install --frozen-lockfile
pnpm dev
```

Приложение распространяется по лицензии MIT. Плагины поддерживают их авторы. [MIT](LICENSE)

[Каталог плагинов](https://store.smartdoca.cc)
