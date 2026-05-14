# 🚜 Gestion Parcelles — Le Méchet (Farming Simulator 25)

Application web pour gérer collectivement les parcelles achetées sur la map **Le Méchet** dans Farming Simulator 25.

- 🗺️ Carte interactive avec marqueurs colorés par ferme
- 📋 Tableau de toutes les parcelles avec recherche / filtre
- 🏠 Gestion des fermes et assignation des joueurs
- 🔑 Clé admin (que toi seul connais) pour les actions sensibles
- ☁️ Données partagées en temps réel entre toi et tes amis

---

## 🚀 Installation rapide

### 1. Créer un projet Firebase (gratuit, 5 minutes)

1. Va sur https://console.firebase.google.com/
2. Clique sur **Ajouter un projet** → donne-lui un nom (ex: `fs25-mechet`)
3. Désactive Google Analytics (pas utile ici) → **Créer le projet**
4. Dans le menu de gauche : **Build → Firestore Database**
5. Clique **Créer une base de données** → choisis le mode **Test** → choisis une région (europe-west)
6. Une fois la base créée, retourne dans **Paramètres du projet** (icône engrenage en haut à gauche)
7. Descends jusqu'à **Tes apps** → clique sur l'icône `</>` (Web)
8. Donne un surnom à l'app (ex: `fs25-app`) → **Enregistrer**
9. Copie le bloc `firebaseConfig` qui s'affiche

### 2. Configurer l'app

Ouvre le fichier **`firebase-config.js`** et :
- Remplace l'objet `firebaseConfig` par celui que tu viens de copier
- Change la valeur de `DEFAULT_ADMIN_KEY` par **une clé admin secrète** (ex: `motDePasseSecret123`)

```js
export const firebaseConfig = {
  apiKey: "AIzaSyXXXXXXXXXXXXX",
  authDomain: "fs25-mechet.firebaseapp.com",
  projectId: "fs25-mechet",
  // ...
};

export const DEFAULT_ADMIN_KEY = "ma-cle-super-secrete";
```

⚠️ **IMPORTANT** : N'utilise pas une clé que tu utilises ailleurs. Cette clé sera connue de toi seul.

### 3. Ajouter l'image de la map (optionnel)

Pour afficher la map Le Méchet en fond, ajoute une image dans :
```
assets/map.jpg
```

Tu peux utiliser un screenshot de la map en jeu (vue PDA) ou une image officielle du modder.

### 4. Tester en local

Double-clique sur `index.html` ou lance un petit serveur local :

```powershell
# Avec Python (déjà installé sur la plupart des PC)
python -m http.server 8000

# Puis ouvre http://localhost:8000
```

### 5. Mettre sur GitHub + GitHub Pages

```bash
git init
git add .
git commit -m "Init gestion parcelles FS25"
git branch -M main
git remote add origin https://github.com/TON-USER/TON-REPO.git
git push -u origin main
```

Ensuite sur GitHub :
1. Va dans **Settings → Pages**
2. Source : `Deploy from a branch`
3. Branch : `main` / dossier `/ (root)` → **Save**
4. Au bout de quelques minutes, ton site sera dispo sur `https://TON-USER.github.io/TON-REPO/`

Partage ce lien à tes amis. 🎉

---

## 🎮 Utilisation

### Connexion
- **Toi (admin)** : entre ton pseudo + ta clé admin → mode admin (👑)
- **Tes amis** : entrent leur pseudo, laissent la clé vide → mode invité (👤)

### Mode admin (toi uniquement)
- Créer / modifier / supprimer des **fermes**
- Assigner un ami (par pseudo) à chaque ferme
- Supprimer n'importe quelle parcelle
- Changer la clé admin
- Tout réinitialiser

### Mode invité (tes amis)
- Voir la carte et toutes les parcelles
- **Ajouter une parcelle** quand ils en achètent une (clic sur la carte ou bouton "+ Ajouter parcelle")
- Modifier les infos d'une parcelle existante
- Filtrer / rechercher

### Ajouter une parcelle
1. Va dans l'onglet **🗺️ Carte**
2. Clique sur l'emplacement de la parcelle sur la carte
3. Remplis : numéro, hectares, prix, ferme propriétaire
4. **Enregistrer** → tout le monde la voit en temps réel

---

## 🔒 Sécurité

Cette app est conçue pour un usage entre amis, pas pour un système critique.
- La clé admin est stockée **hashée (SHA-256)** dans Firestore, jamais en clair
- Les règles Firestore sont en mode "test" par défaut (lecture/écriture publique)
- N'expose pas de données sensibles dans cette app

Pour durcir les règles plus tard, va dans Firestore → Règles et adapte-les si besoin.

---

## 📂 Structure des fichiers

```
.
├── index.html           # Structure de la page
├── style.css            # Styles
├── app.js               # Logique de l'app
├── firebase-config.js   # Config Firebase + clé admin par défaut
├── assets/
│   └── map.jpg          # (à ajouter) Image de la map Le Méchet
└── README.md
```

---

## 🛠️ Dépannage

- **"Firebase n'est pas configuré"** → tu n'as pas remplacé la config dans `firebase-config.js`
- **Pas de carte affichée** → ajoute une image `assets/map.jpg`
- **Erreur de permission** → vérifie que Firestore est bien en mode Test, ou ajuste les règles
- **La clé admin ne marche pas** → si tu l'as déjà changée dans l'app, c'est la nouvelle qui compte, pas `DEFAULT_ADMIN_KEY`

Bonne récolte ! 🌾
