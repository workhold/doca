<h1 align="center">Doca</h1>

<p align="center"><strong>Un espacio de trabajo autoalojado para documentos y conocimiento</strong></p>

<p align="center">Instala Doca en tu propio servidor y guarda los documentos y archivos en el almacenamiento que administras. Doca es de código abierto y se publica bajo la <a href="LICENSE"><strong>licencia MIT</strong></a>.</p>

<p align="center">
  <a href="#empezar-con-docker"><strong>Alojar con Docker</strong></a> ·
  <a href="#cinco-editores-colaborativos">Ver los editores</a> ·
  <a href="https://d.smartdoca.cc">Demostración</a> ·
  <a href="https://workhold.github.io/doca/#/es/">Documentación</a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.fr.md">Français</a> · <a href="README.ko.md">한국어</a> · Español · <a href="README.ru.md">Русский</a></p>

<p align="center">
  <img src="docs/images/es/connected-clients.webp" width="1280" alt="La web, las aplicaciones de escritorio y móvil y el complemento de DeepSeek Harness se conectan al mismo servidor Doca autoalojado">
</p>

<p align="center">
  Con tu cuenta de Doca puedes acceder a los mismos documentos y archivos desde el navegador, el escritorio, el móvil o DeepSeek Harness.<br>
  <a href="#aplicaciones-móvil-y-de-escritorio">Descargar las aplicaciones</a> ·
  <a href="integrations/dsh-doca/README.md">Instalar el complemento de DSH</a>
</p>

## Empezar con Docker

Necesitas Docker Engine, Docker Compose y una dirección HTTP(S) para el sitio. Descarga el archivo Compose, configura `DOCA_ORIGIN` y genera una clave maestra de credenciales exclusiva antes de arrancar.

```sh
curl -fL https://github.com/workhold/doca/releases/download/v0.3.39/doca-compose-v0.3.39.yaml -o compose.yaml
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

## Sponsor

[![Doca × Infistar (无限星河AI) sponsor banner](docs/images/sponsors/infistar-bilingual.jpg)](https://www.infistar.cc/register?aff=DOCA&ref_source=link)

**Doca × Infistar (无限星河AI)**｜低至官方 0.1 折 · Claude, GPT, Gemini, Grok, DeepSeek & more — one key, up to 99% off.

100% 官方纯血可验真 / 1,000+ redundant routes with auto failover / 200+ models from 16 brands under one key / Recommended by 100+ top OSS / AI assistant, browser extension & MCP ready

Sign up via [Doca’s referral link](https://www.infistar.cc/register?aff=DOCA&ref_source=link) for ¥5 free.

## Cinco editores colaborativos

Edita en equipo en tiempo real, deja comentarios y consulta el historial de versiones. Organiza los documentos en bibliotecas de conocimiento y conecta tus propios modelos de IA para trabajar con el material al que tienes acceso.

| Editor | Vista previa |
| --- | --- |
| **Editor de texto enriquecido**<br>Planes, guías y actas de reuniones | <a href="docs/images/es/rich-text.jpg"><img src="docs/images/es/rich-text.jpg" width="360" alt="Doca · Editor de texto enriquecido"></a> |
| **Editor de Markdown**<br>Notas técnicas y fragmentos de código | <a href="docs/images/es/markdown.jpg"><img src="docs/images/es/markdown.jpg" width="360" alt="Doca · Editor de Markdown"></a> |
| **Hoja de cálculo**<br>Presupuestos y seguimiento de proyectos | <a href="docs/images/es/spreadsheet.jpg"><img src="docs/images/es/spreadsheet.jpg" width="360" alt="Doca · Hoja de cálculo"></a> |
| **Diapositivas**<br>Presentaciones e informes de avance | <a href="docs/images/es/slides.jpg"><img src="docs/images/es/slides.jpg" width="360" alt="Doca · Diapositivas"></a> |
| **Lienzo infinito**<br>Diagramas de flujo y mapas mentales | <a href="docs/images/es/canvas.jpg"><img src="docs/images/es/canvas.jpg" width="360" alt="Doca · Lienzo infinito"></a> |

Capturas de una instalación aislada de Doca 0.3.0 con la interfaz y los documentos de ejemplo en español.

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

[Sitio oficial en chino](https://i.smartdoca.cc) · [Tienda de complementos](https://store.smartdoca.cc)
