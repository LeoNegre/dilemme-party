# Dilemme Party — Guide de lancement (100 % hors-ligne)

Application de jeu de dilemmes multijoueur **zéro dépendance** (aucun `npm install`, aucune connexion Internet requise le jour J). Fonctionne à l’identique sur **Pixel 11 (Termux)** et sur **Mac**.

## Mode Soirée en 4 Manches (auto-adapté de 5 à 13 joueurs)

Appuyez sur **« Lancer la Soirée en 4 Manches »** dans `/host` : tout s’enchaîne automatiquement et le jeu ajuste le nombre de rôles selon le nombre de joueurs présents (5 à 13+), de sorte que chacun ait son moment sous les projecteurs :

- **Manche 1 — Échauffement (3 dilemmes)** : mode *Le Panel*, dilemmes pré-sélectionnables dans `/host`.
- **Manche 2 — Vos Dilemmes** : 2 à 5 joueurs tirés au sort écrivent secrètement leur propre dilemme directement sur leur téléphone, puis tout le groupe y joue en *Le Panel* (auteur révélé uniquement après le vote).
- **Manche 3 — La Cible** : 2 à 3 joueurs choisis en priorité parmi ceux qui n’ont pas encore eu de rôle passent à l’interrogatoire Oui/Non (*mode L’Interrogatoire*).
- **Manche 4 — Duels d’Influence** : 2 duels (dilemmes pré-sélectionnables dans `/host`). Le jury vote une 1re fois, puis 2 avocats (choisis en priorité parmi les joueurs sans rôle) défendent A et B à l’oral avant le vote final. On compare **Avant / Après** et chaque avocat marque des points par vote retourné (+ bonus victoire).

| Joueurs | M1 Échauffement | M2 Auteurs | M3 Cibles | M4 Duels (avocats) |
|---|---|---|---|---|
| 12–13 | 3 | 5 | 3 | 2 (4 avocats) |
| 11 | 3 | 4 | 3 | 2 (4 avocats) |
| 10 | 3 | 3 | 3 | 2 (4 avocats) |
| 9 | 3 | 3 | 2 | 2 (4 avocats) |
| 8 | 3 | 2 | 2 | 2 (4 avocats) |
| 5–7 | 3 | 2–3 | 2 | 2 (3–5 jurés/duel) |

## Les 4 modes de jeu (aussi jouables en Mode libre)

1. **Classique — Le Panel** : tout le monde vote secrètement A ou B, puis devine la répartition exacte avec le curseur miroir (`X pour A · Y pour B`). Barème par défaut : exact **+5 pts**, ±1 **+3 pts**, ±2 **+1 pt**. Votes anonymes par défaut + bouton hôte *« Révéler qui a voté quoi »*.
2. **L’Interrogatoire — La Cible** *(inspiré de la manche Oui/Non de Squeezie)* : un joueur est désigné **Cible** et verrouille son choix secret. Les autres l’interrogent à l’oral (**Oui / Non uniquement**) puis parient sur A ou B (option **Banco** : +5 / −2). La Cible marque **+1 pt par joueur piégé** (max +5).
3. **Démasque la Minorité** *(esprit « 100 personnes » × bluff)* : tout le monde vote secrètement, puis seul le score chiffré s’affiche. Les minoritaires bluffent à l’oral pendant que chacun désigne 1 suspect. Chasseur juste : **+3 pts** ; minoritaire à 0 soupçon : **+4 pts** (1 soupçon : **+2 pts**).
4. **Duel d’Influence** : vote initial du jury → plaidoyers oraux d’un avocat pour A et d’un avocat pour B → vote final. Barème par défaut : **+2 pts par vote retourné**, **+3 pts** pour la victoire (plafonné à 8 pts).

### Mettre à jour dans Termux

```bash
cd ~/dilemme-party && git pull && node server.js
```

---

## Option A — Lancer depuis le Pixel 11 seul (Termux + Hotspot)

1. **Installe Termux** (depuis [F-Droid](https://f-droid.org/) ou GitHub Releases — évite la version Play Store obsolète).
2. *(Une seule fois, avec Internet)* Ouvre Termux et installe Node.js :
   ```bash
   pkg update && pkg upgrade
   pkg install nodejs
   ```
3. Copie le dossier `dilemme-quiz` dans le stockage du Pixel (ex. `Download/dilemme-quiz`), autorise l’accès au stockage si besoin (`termux-setup-storage`), puis lance :
   ```bash
   cd ~/storage/downloads/dilemme-quiz
   node server.js
   ```
4. **Active le point d’accès Wi-Fi (Hotspot)** du Pixel 11 (sans données mobiles nécessaires).
   - *Astuce limite d’appareils* : Android limite souvent le hotspot à ~10 téléphones. Si vous êtes 13, jouez en binômes sur certains téléphones (1 téléphone = 1 vote).
5. Note l’URL affichée et le **code PIN Hôte à 4 chiffres** dans le terminal Termux.
6. Ouvre `http://<IP>:3000/host` dans Chrome sur le Pixel pour jouer et piloter la partie.

---

## Option B — Lancer depuis un Mac

1. Assure-toi d’avoir Node.js 18+ (`node -v`). Sinon installe la version LTS depuis nodejs.org (ou `brew install node`).
2. Connecte le Mac et les téléphones au même Wi-Fi local (mini-routeur, box sans Internet, ou hotspot du Pixel 11).
3. Lance le serveur :
   ```bash
   cd dilemme-quiz
   node server.js
   ```
4. Ouvre :
   - **Régie Hôte + Joueur** : `http://<IP>:3000/host` (avec le code PIN affiché dans le terminal).
   - **Écran géant optionnel (TV / vidéoprojecteur)** : `http://<IP>:3000/tv`.

> **Astuce port personnalisé / PIN fixe** :
> ```bash
> PORT=8080 HOST_PIN=1234 node server.js
> ```

---

## Astuce indispensable pour les joueurs (hors-ligne)

Demandez à chaque joueur de :
1. Activer le **Mode Avion**, puis réactiver uniquement le **Wi-Fi**.
2. Se connecter au réseau Wi-Fi de la partie (et cliquer sur **« Rester connecté sans Internet »** si demandé).
3. Scanner le **QR code** affiché sur `/host` ou `/tv` et entrer son pseudo / nom de binôme.

*(Sans le Mode Avion, certains téléphones basculent automatiquement sur une 4G faible et n’arrivent plus à joindre le serveur local.)*

---

## Importer vos propres dilemmes depuis Google Sheets

1. Créez une feuille Google Sheets avec **2 colonnes** (`Option A | Option B`) ou **3 colonnes** (`Question / Contexte | Option A | Option B`). Les en-têtes sont détectés et ignorés automatiquement.
2. Partagez la feuille : **Partager → Accès général → Tous les utilisateurs disposant du lien (Lecteur)**.
3. **Quand vous avez Internet** (avant de partir), ouvrez `/host`, collez l’URL de la Google Sheet dans **« Dilemmes (Google Sheet & CSV) »** et cliquez sur **Sync**.
4. Les dilemmes sont automatiquement sauvegardés dans `data/dilemmas.json` pour jouer **100 % hors-ligne** ensuite.
5. **Secours** : vous pouvez aussi télécharger la feuille au format `.csv` (*Fichier → Télécharger → Valeurs séparées par des virgules*) et utiliser le bouton **« Importer un .csv »** dans `/host`.

---

## Robustesse & sauvegarde automatique

- L’état de la partie (joueurs, scores, manche en cours, votes, code PIN) est sauvegardé automatiquement dans `data/state.json` après chaque action.
- Si un téléphone se verrouille ou perd le Wi-Fi, il se reconnecte automatiquement et retrouve son score et sa manche.
- Si le serveur redémarre en plein milieu de la soirée, relancez simplement `node server.js` : la partie reprend intacte.

## Lancer les tests automatisés

```bash
npm test
```
