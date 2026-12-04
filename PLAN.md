# Plan — Audit de sécurité pass 2 (reste à faire)

## Vue d'ensemble

Audit de sécurité mené le 2026-12-04 (CVEs OSV + revue de code + gitleaks).
Le gros des findings a été corrigé par les 16 PRs mergées dans le worktree
`../nc-cal-audit-pass2` (branche `audit/integration-pass2`) — vérifiés de bonne qualité :
XSS WebView carte, redirections/credentials, tailles de réponse DAV, permissions Android,
gitleaks, import ICS, parsing XML.

Ce plan couvre **ce qui reste** : 5 quick wins actionnables + le suivi de 3 décisions
de design en attente d'arbitrage maintainer.

⚠️ **Ne pas démarrer la Phase 1 avant que l'autre session ait terminé** l'intégration
dans `../nc-cal-audit-pass2` (risque de conflit, fichiers chauds partagés).

## Références

- Worktree d'intégration : `../nc-cal-audit-pass2` (branche `audit/integration-pass2`)
- Issue cleartext local : upstream **#483** (+ discussion #484 avec maquettes)
- Issue backup Google : upstream **#479** (+ discussion #476)
- Issue TLS hardening (user-CA/ATS) : upstream **#490** (créée par cet audit)
- Rappel workflow : PRs depuis le fork `nonofr91`, branches `fix/<nom>`, pas de feature
  non arbitrée — bug fixes et hardening restent actifs.

## État des lieux déjà vérifié (ne pas refaire)

- Scan OSV de tout le lockfile : une seule CVE runtime (`decode-uri-component`),
  le reste = outillage build/dev (impact poste de dev/CI seulement).
- Gitleaks sur tout l'historique : 0 secret. `.env` ignoré. Config réparée par PR.
- Credentials : dans expo-secure-store depuis le premier commit, jamais dans MMKV.
- Fixes des 16 PRs relus et validés (qualité correcte, pas de régression évidente).

## Phases

### Phase 0 — Attente et synchronisation ⏳

- [ ] L'autre session termine `audit/integration-pass2` (merge dev + 16 PRs, tests, build)
- [ ] Vérifier l'état final : `yarn install && yarn test` passe sur la branche mergée
- [ ] Vérifier que les 5 quick wins ne sont pas déjà traités par une PR de l'autre session
      (re-grep les fichiers concernés avant de commencer — la liste ci-dessous date du 2026-12-04)

### Phase 1 — Quick wins sécurité (5 PRs indépendantes)

Chaque item = une branche `fix/…` + une PR vers upstream. Ordre conseillé (risque croissant
de conflit avec les fichiers chauds) : 5 → 2 → 4 → 1 → 3.

- [ ] **QW5 — Validation du paramètre `uri` de `/event/import`** (XS)
  - `app/event/import.tsx` + `src/features/event/utils/icsImport.ts` (`readIcsUri`)
  - Un deep link direct `nextcloud-calendar://event/import?uri=file:///…` contourne les
    restrictions schéma/extension de `+native-intent.ts`
  - Fix : imposer schéma ∈ {content, file} + extension `.ics` pour file, dans `readIcsUri`
  - Tests : deep links craftés rejetés ; import légitime (content:// + file://.ics) OK

- [ ] **QW2 — Avatars non bornés** (XS)
  - `src/features/account/hooks/useAvatar.ts` + `src/features/event/hooks/useContactAvatar.ts`
  - Ajouter `maxBodyBytes: 2 * 1024 * 1024` aux deux `trustedFetch` ; ne pas cacher en cas
    d'échec ou de `RESPONSE_TOO_LARGE`
  - Tests : mock serveur renvoyant un corps énorme → pas de crash, pas de cache

- [ ] **QW4 — CertTrustSheet : « Trust » ne doit pas être le bouton primaire** (XS)
  - `src/features/account/components/CertTrustSheet.tsx`
  - Inverser les variants (Cancel primaire) ; ajouter copie de l'empreinte au presse-papier
    pour vérification hors-bande (expo-clipboard déjà en deps)
  - Tests : snapshot/RTL ; vérifier l'accessibilité

- [ ] **QW1 — `decode-uri-component` ≥ 0.5.1** (S) — seule CVE runtime du bundle
  - Chaîne : `query-string@7.1.3` (runtime expo-router) → `decode-uri-component@^0.2.2` (locké 0.2.2)
  - GHSA-qr28-fpjm-wq7f (HIGH) + GHSA-vcc3-ghjq-m6fr (MODERATE) — DoS CPU via deep link malveillant
  - Fix : `"resolutions": { "decode-uri-component": "npm:^0.5.1" }` dans package.json
  - Vérifier : compat API (export unique inchangé a priori), tests deep link
    (`+native-intent.ts`, `useLocalSearchParams`), `yarn install` propre
  - Re-scan OSV après coup pour confirmer 0 CVE runtime

- [ ] **QW3 — `btoa` → `utf8ToBase64` + centralisation basicAuth** (XS, fiabilité/sécurité)
  - `src/services/nextcloud/caldav.ts:17`, `nextcloud.ts:6`, `nextcloud.ts:17` —
    `btoa` throw sur mot de passe non-Latin1 (é, ü, …) → login impossible
  - Fix : utiliser `utf8ToBase64` existant (`src/services/shared/base64.ts`) ;
    centraliser les 3 copies du helper `basicAuth` en une seule
  - Attention : `caldav.ts`/`nextcloud.ts` sont des fichiers chauds — d'où le passage en dernier
  - Tests : credentials avec caractères non-Latin1 → login OK

### Phase 2 — Vérification post-quick-wins

- [ ] `yarn npm audit` + scan OSV : confirmer 0 avis runtime
- [ ] Tests émulateur Android (skill `android-emulator-testing`) sur les flux touchés :
      import ICS, cert trust sheet, login avec mot de passe unicode
- [ ] Vérifier que gitleaks tourne bien en CI maintenant que la config est réparée
      (la cassure rendait le scan muet — vérifier un run effectif)

### Phase 3 — Décisions design (bloqué : arbitrage maintainer)

Suivre les réponses des maintainers (RambokDev / KillianLarcher) sur :

- [ ] **#483** — cleartext local : le consentement doit-il s'appliquer aussi aux hôtes
      locaux ? Les maquettes UX sont déjà dans la discussion #484
- [ ] **#479** — backup : exclure la base WatermelonDB/MMKV des backups Google (option A)
      ou documenter ? Plans d'implémentation déjà dans l'issue
- [ ] **#490** — TLS hardening : retirer `certificates src="user"` (option A, quasi gratuite) ;
      décision ATS iOS à prendre conjointement avec #483
- [ ] Une fois arbitré : implémenter selon les dev plans déjà écrits dans les issues

### Phase 4 — Process / durcissement continu (optionnel)

- [ ] Scan OSV ou `yarn npm audit` en CI (le scan manuel ne scale pas)
- [ ] Envisager un `SECURITY.md` (politique de divulgation) — le repo est public
- [ ] Évaluer si l'astuce « redirect suivie en JS avec strip credentials » mérite
      un skill global (pattern transposable — skill `universal-skills`)

## Problèmes connus / décisions

- `android/` est **généré** (expo prebuild, non tracké) — la config native se modifie
  dans `app.config.ts` et `plugins/`, jamais dans `android/` directement.
- Le pinning de certificats self-signed bypass expiration/chaîne par design (TOFU) — assumé.
- `fast-xml-parser` : config sûre vérifiée (`processEntities: false`).
- L'audit initial complet est dans la session Devin du 2026-12-04 ; cette fiche
  ne couvre que le reste à faire.

## Prochaine étape

**Attendre la fin de l'autre session**, puis Phase 0 : vérifier l'état de
`audit/integration-pass2` et re-grep les 5 quick wins avant de commencer QW5.
