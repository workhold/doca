<h1 align="center">Doca</h1>

<p align="center"><strong>Un espace de travail auto-hébergé pour vos documents et vos connaissances</strong></p>

<p align="center">Déployez Doca sur votre propre serveur et gardez vos documents et fichiers sur un espace de stockage que vous gérez. Doca est open source sous <a href="LICENSE"><strong>licence MIT</strong></a>.</p>

<p align="center">
  <a href="#démarrer-avec-docker"><strong>Auto-héberger avec Docker</strong></a> ·
  <a href="#cinq-éditeurs-collaboratifs">Découvrir les éditeurs</a> ·
  <a href="https://d.smartdoca.cc">Démo</a> ·
  <a href="https://workhold.github.io/doca/#/fr/">Documentation</a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · Français · <a href="README.ko.md">한국어</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a></p>

<p align="center">
  <img src="docs/images/fr/connected-clients.webp" width="1280" alt="Le navigateur, les applications de bureau et mobile et l’extension DeepSeek Harness se connectent au même serveur Doca auto-hébergé">
</p>

<p align="center">
  Avec votre compte Doca, retrouvez les mêmes documents et fichiers dans le navigateur, sur ordinateur, sur mobile ou dans DeepSeek Harness.<br>
  <a href="#applications-mobile-et-de-bureau">Télécharger les applications</a> ·
  <a href="integrations/dsh-doca/README.md">Installer l’extension DSH</a>
</p>

## Démarrer avec Docker

Prévoyez Docker Engine, Docker Compose et une URL HTTP(S) pour le site. Téléchargez le fichier Compose, renseignez `DOCA_ORIGIN` et générez une clé maîtresse dédiée pour les identifiants avant de démarrer.

```sh
curl -fL https://github.com/workhold/doca/releases/download/v0.3.38/doca-compose-v0.3.38.yaml -o compose.yaml
```

```sh
docker compose up -d
docker compose ps
```

Après le démarrage, initialisez le compte administrateur dans le terminal avec la commande ci-dessous.

```sh
docker compose exec doca bash docker/admin.sh bootstrap
```

[Guide de déploiement](https://workhold.github.io/doca/#/fr/operations/deployment) · [Docker Hub](https://hub.docker.com/r/smartdoca/doca)

![Doca · Espace de travail](docs/images/fr/workspace.jpg)

## Sponsor

[![Doca × Infistar (无限星河AI) sponsor banner](docs/images/sponsors/infistar-bilingual.jpg)](https://www.infistar.cc/register?aff=DOCA&ref_source=link)

**Doca × Infistar (无限星河AI)**｜低至官方 0.1 折 · Claude, GPT, Gemini, Grok, DeepSeek & more — one key, up to 99% off.

100% 官方纯血可验真 / 1,000+ redundant routes with auto failover / 200+ models from 16 brands under one key / Recommended by 100+ top OSS / AI assistant, browser extension & MCP ready

Sign up via [Doca’s referral link](https://www.infistar.cc/register?aff=DOCA&ref_source=link) for ¥5 free.

## Cinq éditeurs collaboratifs

Modifiez les documents à plusieurs en temps réel, laissez des commentaires et consultez l’historique des versions. Organisez vos documents dans des bibliothèques de connaissances et connectez vos propres modèles d’IA pour travailler avec les contenus auxquels vous avez accès.

| Éditeur | Aperçu |
| --- | --- |
| **Éditeur de texte enrichi**<br>Plans, guides et comptes rendus | <a href="docs/images/fr/rich-text.jpg"><img src="docs/images/fr/rich-text.jpg" width="360" alt="Doca · Éditeur de texte enrichi"></a> |
| **Éditeur Markdown**<br>Notes techniques et extraits de code | <a href="docs/images/fr/markdown.jpg"><img src="docs/images/fr/markdown.jpg" width="360" alt="Doca · Éditeur Markdown"></a> |
| **Feuille de calcul**<br>Budgets et suivi de projet | <a href="docs/images/fr/spreadsheet.jpg"><img src="docs/images/fr/spreadsheet.jpg" width="360" alt="Doca · Feuille de calcul"></a> |
| **Diapositives**<br>Présentations et points d’avancement | <a href="docs/images/fr/slides.jpg"><img src="docs/images/fr/slides.jpg" width="360" alt="Doca · Diapositives"></a> |
| **Canevas infini**<br>Organigrammes et cartes mentales | <a href="docs/images/fr/canvas.jpg"><img src="docs/images/fr/canvas.jpg" width="360" alt="Doca · Canevas infini"></a> |

Captures réalisées dans une instance isolée de Doca 0.3.0. L’interface et les exemples sont en français.

## Applications mobile et de bureau

[Télécharger l’APK Android, le DMG macOS ou le programme d’installation Windows](https://github.com/workhold/doca/releases/latest) · [Guide de l’application de bureau](docs/desktop-client.fr.md)

<p align="center">
  <img src="docs/images/zh-cn/mobile-workspace.jpg" width="230" alt="Espace mobile Doca avec les documents récents, leur emplacement et leurs autorisations">
  <img src="docs/images/zh-cn/mobile-assistant.jpg" width="230" alt="Assistant IA de Doca sur mobile avec sa zone de saisie et ses commandes">
</p>

<p align="center"><sub>Documents récents et assistant IA sur Doca 0.3.8 pour mobile, avec une interface en chinois simplifié</sub></p>

![Espace de travail de bureau de Doca avec plusieurs onglets et le sélecteur de serveur](docs/images/fr/desktop-workspace.jpg)

<p align="center"><sub>Espace de travail de bureau de Doca 0.3.0</sub></p>

## Développer à partir des sources

Utilisez Node.js 22 ou une version ultérieure ainsi que la version de pnpm indiquée par le projet.

```sh
git clone https://github.com/workhold/doca.git
cd doca
pnpm install --frozen-lockfile
pnpm dev
```

L’application est distribuée sous licence MIT. Les extensions sont maintenues par leurs auteurs. [MIT](LICENSE)

[Site officiel en chinois](https://i.smartdoca.cc) · [Catalogue d’extensions](https://store.smartdoca.cc)
