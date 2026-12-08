<p align="center">
  <a href="https://i.smartdoca.cc"><img src="docs/images/doca-logo.svg" alt="Doca" width="64" height="64"></a>
</p>

<h1 align="center">Doca</h1>

<p align="center"><strong>Espacio de trabajo de código abierto y autoalojado para documentos y conocimiento</strong></p>

<p align="center">
  Texto enriquecido · Markdown · Hojas de cálculo · Diapositivas · Lienzo infinito<br>
  Publicado bajo la <a href="LICENSE">licencia MIT</a>.
</p>

<p align="center">
  <a href="#empezar-con-docker"><b>Instalar con Docker</b></a> ·
  <a href="#aplicaciones-móvil-y-de-escritorio">Descargar aplicaciones</a> ·
  <a href="https://d.smartdoca.cc">Demostración</a> ·
  <a href="https://workhold.github.io/doca/#/es/">Documentación</a>
</p>

<p align="center">
  <a href="https://github.com/workhold/doca/releases/latest"><img src="https://img.shields.io/github/v/release/workhold/doca?style=flat-square&amp;color=3370ff" alt="Última versión"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3370ff?style=flat-square" alt="Licencia MIT"></a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.fr.md">Français</a> · <a href="README.ko.md">한국어</a> · Español · <a href="README.ru.md">Русский</a></p>

## Cinco editores colaborativos

Edita en equipo en tiempo real, deja comentarios y consulta el historial de versiones. Organiza los documentos en bibliotecas de conocimiento y conecta tus propios modelos de IA para trabajar con el material al que tienes acceso.

<details>
<summary><strong>Editor de texto enriquecido</strong> · Planes, guías y actas de reuniones</summary>

![Doca · Editor de texto enriquecido](docs/images/es/rich-text.jpg)

</details>

<details>
<summary><strong>Editor de Markdown</strong> · Notas técnicas y fragmentos de código</summary>

![Doca · Editor de Markdown](docs/images/es/markdown.jpg)

</details>

<details>
<summary><strong>Hoja de cálculo</strong> · Presupuestos y seguimiento de proyectos</summary>

![Doca · Hoja de cálculo](docs/images/es/spreadsheet.jpg)

</details>

<details>
<summary><strong>Diapositivas</strong> · Presentaciones e informes de avance</summary>

![Doca · Diapositivas](docs/images/es/slides.jpg)

</details>

<details>
<summary><strong>Lienzo infinito</strong> · Diagramas de flujo y mapas mentales</summary>

![Doca · Lienzo infinito](docs/images/es/canvas.jpg)

</details>

Capturas de una instalación aislada de Doca 0.3.0 con la interfaz y los documentos de ejemplo en español.

## Empezar con Docker

Necesitas Docker Engine, Docker Compose y una dirección HTTP(S) para el sitio. Descarga el archivo Compose, configura `DOCA_ORIGIN` y genera una clave maestra de credenciales exclusiva antes de arrancar.

```sh
curl -fL https://github.com/workhold/doca/releases/download/v0.3.16/doca-compose-v0.3.16.yaml -o compose.yaml
```

```sh
docker compose up -d
docker compose ps
```

Después de iniciar el servicio, inicializa la cuenta de administración en la terminal con el comando de abajo.

```sh
docker compose exec doca bash docker/admin.sh bootstrap
```

[Guía de despliegue](https://workhold.github.io/doca/#/es/operations/deployment) · [Docker Hub](https://hub.docker.com/r/smartdoca/doca)

![Doca · Espacio de trabajo](docs/images/es/workspace.jpg)

## Aplicaciones móvil y de escritorio

[Descargar el APK de Android, el DMG de macOS o el instalador de Windows](https://github.com/workhold/doca/releases/latest) · [Guía de la aplicación de escritorio](docs/desktop-client.es.md)

<p align="center">
  <img src="docs/images/zh-cn/mobile-workspace.jpg" width="230" alt="Espacio móvil de Doca con los documentos recientes, su ubicación y sus permisos">
  <img src="docs/images/zh-cn/mobile-assistant.jpg" width="230" alt="Asistente de IA de Doca en el móvil con el cuadro de entrada y los controles de conversación">
</p>

<p align="center"><sub>Documentos recientes y asistente de IA en Doca 0.3.8 para móviles, con interfaz en chino simplificado</sub></p>

![Espacio de trabajo de escritorio de Doca con varias pestañas y el selector de servidor](docs/images/es/desktop-workspace.jpg)

<p align="center"><sub>Espacio de trabajo de escritorio de Doca 0.3.0</sub></p>

## Desarrollo desde el código fuente

Usa Node.js 22 o posterior y la versión de pnpm indicada por el proyecto.

```sh
git clone https://github.com/workhold/doca.git
cd doca
pnpm install --frozen-lockfile
pnpm dev
```

La aplicación se distribuye bajo licencia MIT. Los complementos los mantienen sus respectivos autores. [MIT](LICENSE)

[Tienda de complementos](https://store.smartdoca.cc)
