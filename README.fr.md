<p align="center">
  <a href="https://i.smartdoca.cc"><img src="docs/images/doca-logo.svg" alt="Doca" width="64" height="64"></a>
</p>

<h1 align="center">Doca</h1>

<p align="center">
  Doca est un espace de travail open source pour la gestion de documents et de connaissances, conçu pour les particuliers et les petites équipes. Collaborez en temps réel dans cinq éditeurs, organisez les documents dans des bibliothèques de connaissances et retrouvez les commentaires et l’historique. Connectez vos propres modèles d’IA pour travailler avec les contenus auxquels vous avez accès.
</p>

<p align="center">
  <a href="#démarrer-avec-docker"><b>Installer avec Docker</b></a> ·
  <a href="#applications-mobile-et-de-bureau">Télécharger les applications</a> ·
  <a href="https://d.smartdoca.cc">Démo</a> ·
  <a href="https://workhold.github.io/doca/#/fr/">Documentation</a>
</p>

<p align="center">
  <a href="https://github.com/workhold/doca/releases/latest"><img src="https://img.shields.io/github/v/release/workhold/doca?style=flat-square&amp;color=3370ff" alt="Dernière version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3370ff?style=flat-square" alt="Licence MIT"></a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · Français · <a href="README.ko.md">한국어</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a></p>

![Doca · Espace de travail](docs/images/fr/workspace.jpg)

## Démarrer avec Docker

Prévoyez Docker Engine, Docker Compose et une URL HTTP(S) pour le site. Téléchargez le fichier Compose, renseignez `DOCA_ORIGIN` et générez une clé maîtresse dédiée pour les identifiants avant de démarrer.

```sh
curl -fL https://github.com/workhold/doca/releases/download/v0.3.10/doca-compose-v0.3.10.yaml -o compose.yaml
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

## Applications mobile et de bureau

[Télécharger l’APK Android, le DMG macOS ou le programme d’installation Windows](https://github.com/workhold/doca/releases/latest) · [Guide de l’application de bureau](docs/desktop-client.fr.md)

<p align="center">
  <img src="docs/images/zh-cn/mobile-workspace.jpg" width="230" alt="Espace mobile Doca avec les documents récents, leur emplacement et leurs autorisations">
  <img src="docs/images/zh-cn/mobile-assistant.jpg" width="230" alt="Assistant IA de Doca sur mobile avec sa zone de saisie et ses commandes">
</p>

<p align="center"><sub>Documents récents et assistant IA sur Doca 0.3.8 pour mobile, avec une interface en chinois simplifié</sub></p>

![Espace de travail de bureau de Doca avec plusieurs onglets et le sélecteur de serveur](docs/images/fr/desktop-workspace.jpg)

<p align="center"><sub>Espace de travail de bureau de Doca 0.3.0</sub></p>

## Aperçus des éditeurs

<details>
<summary>Éditeur de texte enrichi</summary>

![Doca · Éditeur de texte enrichi](docs/images/fr/rich-text.jpg)

</details>

<details>
<summary>Éditeur Markdown</summary>

![Doca · Éditeur Markdown](docs/images/fr/markdown.jpg)

</details>

<details>
<summary>Feuille de calcul</summary>

![Doca · Feuille de calcul](docs/images/fr/spreadsheet.jpg)

</details>

<details>
<summary>Diapositives</summary>

![Doca · Diapositives](docs/images/fr/slides.jpg)

</details>

<details>
<summary>Canevas infini</summary>

![Doca · Canevas infini](docs/images/fr/canvas.jpg)

</details>

Captures réalisées dans une instance isolée de Doca 0.3.0. L’interface et les exemples sont en français.

## Développer à partir des sources

Utilisez Node.js 22 ou une version ultérieure ainsi que la version de pnpm indiquée par le projet.

```sh
git clone https://github.com/workhold/doca.git
cd doca
pnpm install --frozen-lockfile
pnpm dev
```

L’application est distribuée sous licence MIT. Les extensions sont maintenues par leurs auteurs. [MIT](LICENSE)

[Catalogue d’extensions](https://store.smartdoca.cc)
