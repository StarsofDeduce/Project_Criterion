<div align="center">

# Project Criterion

**Moteur adaptatif, léger et sophistiqué de standards d'ingénierie pour agents de code IA**

<sub>Déclenchement déterministe · Économie de tokens par phase &amp; risque · 6 niveaux d'intensité · Règles par chemin · Multi-hôtes</sub>

<p>
  <a href="./README.md">简体中文</a>
  &nbsp;·&nbsp;
  <a href="./README.en.md">English</a>
  &nbsp;·&nbsp;
  <a href="./README.ja.md">日本語</a>
  &nbsp;·&nbsp;
  <strong>Français</strong>
</p>

<p>
  <a href="#capacités-clés">Capacités</a>
  &nbsp;·&nbsp;
  <a href="#installation">Installation</a>
  &nbsp;·&nbsp;
  <a href="#commandes-du-quotidien">Commandes</a>
  &nbsp;·&nbsp;
  <a href="#6-domaines-intégrés-21-règles">Règles</a>
  &nbsp;·&nbsp;
  <a href="#documentation">Documentation</a>
</p>

<p>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D20-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js >= 20">
  <img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.x">
  <img src="https://img.shields.io/badge/Execution-0--Token%20Fast--Path-10b981?style=flat-square" alt="0-Token Fast-Path">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-2EA44F?style=flat-square" alt="MIT License"></a>
</p>

</div>

---

## Pourquoi Criterion ?

Les garde-fous classiques échouent dans le développement quotidien assisté par agents IA (Claude Code, Antigravity, Cursor…) :

- **Tout empiler dans `AGENTS.md` / System Prompt** consomme des tokens à chaque tour et finit oublié dans les sessions longues ;
- **Skills ou MCP seuls** dépendent du bon vouloir du modèle et ne bloquent pas de manière déterministe `git push`, `git commit` ou les commandes destructrices ;
- **Blocage uniforme** ralentit le prototypage rapide avec des audits lourds inutiles.

**Criterion repose sur une architecture hybride « Noyau léger + Multi-coques »** :

- **Noyau local CLI** : détection de stack, synchronisation distante Git, score de rayon d'impact, scan multi-langages de secrets et sinks dangereux en **<50 ms et 0 token** ;
- **Couche auto-déclenchée (Hooks)** : Antigravity Hooks, Claude Code Hooks et Git Hooks universels ;
- **Couche sémantique progressive (Micro-Skills)** : 0 token au repos, réveil ciblé d'une micro-compétence uniquement lorsque la phase et le risque le justifient ;
- **Plan de contrôle minimal (Stdio MCP)** : zéro SDK externe, 3 méta-outils pour inspecter, ajuster le niveau ou accorder une dérogation.

```mermaid
flowchart LR
    A["Coques Hôtes<br/>Hooks · Git · MCP"] --> B["Noyau Local 0-Token<br/>Stack · Phase · Risque"]
    B --> C["Voie Rapide L0 / L1<br/>Skip ou Scan 0-Token"]
    B --> D["Progressif L2 / L3<br/>Rappel ou Micro-Skill"]
    B --> E["Porte Stricte L4<br/>Secrets · Force-Push"]
```

---

## Capacités clés

- **6 niveaux d'intensité + bascule adaptative** : `off` / `chill` / `standard` / `strict` / `paranoid` / `auto` (`prototype → implement → deliver → release`).
- **6 domaines intégrés · 21 règles** : synchronisation distante, branches protégées, artefacts interdits, détection de boucles & arrêt des processus bloqués, commandes destructrices, dérive de portée, découpage des gros diffs, lockfiles, hygiène multi-langages, preuve de vérification avant fin de tâche, secrets/sinks, auth Git, conventions Commit/PR et synchronisation documentaire.
- **Politiques par chemin (`pathPolicies` / `ignorePaths`)** : durcissement `paranoid` sur `src/payments/**` et souplesse `chill` sur `experiments/**`.
- **Détection automatique de stack** : JS/TS, Python, Go, Rust et Java avec commandes de vérification exactes.
- **Zéro pollution de dépôt** : toute la configuration vit dans `~/.criterion/`.
- **Extensions doubles** : règles déclaratives YAML (`~/.criterion/custom-rules.yaml`) et plugins ESM isolés (`~/.criterion/plugins/*.mjs`).

---

## Installation

> [!TIP]
> Guide complet d'installation, vérification en 4 étapes et désinstallation : [docs/INSTALL.md](./docs/INSTALL.md).

```bash
git clone https://github.com/StarsofDeduce/Project_Criterion.git Project_Criterion
cd Project_Criterion
npm install && npm run build && npm test

# Installation idempotente sans écraser les hooks existants
node packages/cli/dist/bin.js install all --global-git
```

Enregistrement CLI / MCP optionnel et désinstallation sans perte :

```bash
npm link -w @criterion/cli
claude mcp add criterion -- node "<chemin-absolu-Project_Criterion>/packages/cli/dist/bin.js" mcp

# Désinstallation / contournement ponctuel d'urgence
node packages/cli/dist/bin.js uninstall all --global-git
CRITERION_TIER=off git commit -m "hotfix: emergency bypass"
```

---

## Commandes du quotidien

```bash
criterion status
criterion rules
criterion tier auto
criterion tier chill --project
criterion stage deliver --project
criterion style --convention conventional --lang en --pr-lang en --require-scope on
criterion toggle docs-sync off
criterion waive verification/verify-before-stop --reason "docs only" --scope once
criterion init-rule no-prod-curl --declarative
criterion trace --limit 20
criterion ps && criterion kill-bad
```

---

## 6 domaines intégrés (21 règles)

| Domaine | Règles | Stratégie & économie de tokens |
| :--- | :--- | :--- |
| `git-sync` | `remote-sync`, `protected-branch`, `forbidden-artifacts` | Fetch avec cache TTL ; rappel en début de session, blocage `git push` en retard ; blocage `.env`/clés privées |
| `scope-guard` | `loop-detector`, `destructive-command`, `scope-drift`, `large-diff-chunking`, `dependency-change`, `orphan-lockfile-edit` | Disjoncteur anti-boucle 0-Token & nettoyage de processus figés ; garde commandes destructrices et dérive |
| `verification` | `verify-before-stop`, `code-hygiene`, `test-coverage-nudge` | Suivi `PostToolUse` 0-Token et suggestions exactes par stack ; scan multi-langages des résidus debug |
| `security` | `secrets-scan`, `dangerous-patterns`, `targeted-audit-skill` | Scan L1 instantané ; L3 réveille `criterion-security-audit` uniquement en `deliver/release` + haut risque |
| `delivery` | `git-auth-and-upload`, `commit-message-spec`, `branch-naming`, `push-readiness-gate`, `pr-craft-guide` | Contrôle d'authentification Git, conventions Commit/PR configurables et porte de publication |
| `docs-sync` | `contract-docs-sync` | Rappel léger en `strict+` lors d'un changement d'API/CLI/schéma sans mise à jour doc |

---

## Documentation

- Architecture & matrice de politiques 3D : [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
- Spécification d'installation & dépannage : [docs/INSTALL.md](./docs/INSTALL.md)
- Prompts d'adaptation vers d'autres agents (Cursor / Codex / Windsurf / Cline) : [docs/AGENT_ADAPTATION_PROMPT.md](./docs/AGENT_ADAPTATION_PROMPT.md)
- Contribution : [CONTRIBUTING.md](./CONTRIBUTING.md) · Changelog : [CHANGELOG.md](./CHANGELOG.md) · Sécurité : [SECURITY.md](./SECURITY.md) · Licence : [MIT](./LICENSE)
