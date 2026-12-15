<p align="center"><img src="build/logo.svg" width="120" alt=""></p>

# Saudade

Lecture incrémentale + répétition espacée FSRS. 100 % local, **aucune IA, aucune clé API**.
Vos données sont stockées dans des fichiers JSON du dossier de l'application :
- Linux : `~/.config/Saudade/data/`
- Windows : `%APPDATA%\Saudade\data\`

Le texte de chaque document est dans son propre fichier, `data/contents/<id>.md` ; `documents.json` ne garde que le reste (titre, priorité, position de lecture…), si bien qu'enregistrer la position de lecture ne réécrit jamais les textes. Chaque écriture est atomique et garde la version précédente (`*.json.bak`). Une sauvegarde complète est créée chaque jour dans `data/backups/` (7 dernières conservées), ainsi qu'avant chaque restauration ou réinitialisation. Les images importées sont dans `data/media/` : pour une sauvegarde complète, copiez tout le dossier `data`. Ces fichiers ne sont pas supprimés à la désinstallation.
En mode navigateur (`npm run dev`), les données restent dans le localStorage du navigateur. Seule fonction réseau : la capture d'une page web (l'adresse que vous saisissez) et le téléchargement de ses images.

## Import
- **Page web** : l'article est extrait (Readability), nettoyé et converti en Markdown ; les images sont copiées dans `data/media/` pour être lisibles hors ligne.
- **EPUB** : un document par chapitre, dans le dossier `Livres/<titre>` ; un chapitre par jour arrive dans la file.
- **PDF** : le texte est extrait et remis en paragraphes (les PDF scannés, sans texte, ne sont pas pris en charge).
- **HTML, Markdown, texte**.

## Développement
    npm install
    npm run dev            # http://127.0.0.1:3000
    npm run electron:dev   # fenêtre desktop

## File de lecture du jour
- La file ne contient que ce qui est à faire aujourd'hui (documents, extraits et cartes dus, avec la même limite quotidienne de cartes que la révision). Chaque élément la quitte une fois lu ou révisé ; quand tout est fait, elle est vide et indique la date du prochain élément. Les réponses des cartes y restent masquées ; priorité et historique s'affichent au survol. Le badge, la file et les Statistiques donnent le même compte.
- Un document ou un extrait déjà programmé pour plus tard n'est jamais reprogrammé une seconde fois : « Lu » / « Suivant » passe simplement à la suite (« déjà prévu dans N j »).

### Ordre de la file

- Réglages › « Mélanger légèrement l'ordre de la file » (désactivé par défaut) : comme dans SuperMemo, chaque élément gagne ou perd jusqu'à 10 points de priorité, différemment chaque jour (mais le même toute la journée, et sur tous les ordinateurs). Deux éléments à plus de 20 points d'écart ne s'inversent jamais ; les limites du jour gardent toujours les plus importants.

### Surcharge

- Limites par jour (Réglages) : cartes à trou différentes (50 par défaut) et documents + extraits (20 par défaut). La file ne montre que les plus prioritaires ; une ligne indique ce qui attend au-delà.
- Chaque matin, si « Reporter automatiquement le surplus » est coché (par défaut), les documents et extraits en trop sont reprogrammés plus tard : 1 jour pour les plus prioritaires, jusqu'à la moitié de leur intervalle (16 jours au plus) pour les moins prioritaires. Un message permet d'annuler ; « Reporter maintenant » fait la même chose à la demande (après un gros import, par exemple). Les cartes ne sont jamais reportées : celles au-delà de la limite attendent le lendemain.

## Calendrier des cartes (FSRS-7)
- Les cartes suivent **FSRS-7** (bibliothèque ts-fsrs 6) : deux traces de mémoire, une rapide et une lente, ce qui rend compte des révisions rapprochées. Étapes courtes inchangées : 1 puis 10 minutes pour une nouvelle carte, 10 minutes après un oubli ; ensuite des intervalles en jours, légèrement dispersés.
- Les cartes apprises avec FSRS-6 passent à FSRS-7 au démarrage quand tout leur historique de révision est connu : leur mémoire est recalculée à partir de cet historique, leur date de révision ne change pas. Celles dont l'historique est incomplet (exemples, versions anciennes) restent sur FSRS-6, comme le recommande ts-fsrs.
- Avec la synchronisation, mettez à jour tous les appareils (ordinateurs et téléphone) : chacun recalcule le calendrier des cartes à partir des révisions, avec sa propre version.

## Modifier un extrait ou une carte
- Bouton « Modifier » dans la file, la révision (touche E) et la bibliothèque.
- Modifier un extrait modifie aussi le passage dans le document d'origine (et dans l'extrait parent) ; seule la partie changée est remplacée, la mise en forme autour est conservée. Si le passage n'est plus retrouvé tel quel, seul l'extrait change (un message le signale). Annulable (Ctrl+Z).
- « Carte à trou » (Alt+C) ouvre toujours l'éditeur : les mots sélectionnés y sont déjà masqués (ou, pour une phrase entière, rien n'est masqué et vous choisissez). Seuls les blocs réellement sélectionnés servent de contexte : un titre voisin effleuré par la sélection n'entre pas dans la carte. Syntaxe : `{{c1::réponse}}` ou `{{c1::réponse::indice}}`.
- Une carte garde la phrase d'origine dont elle vient : même reformulée ensuite, elle reste surlignée sur cette phrase dans le document.
- **Modifier un passage du texte** : sélectionnez-le dans le lecteur, puis « Modifier » (dans la barre qui apparaît sur la sélection, ou en haut du lecteur). Seul ce passage est modifiable, le reste du texte ne bouge pas : les mots sélectionnés s'ils figurent tels quels dans le Markdown, sinon les paragraphes entiers qui les contiennent (mise en forme, formules). « Modifier tout le texte » repasse à l'éditeur complet.
- **Rechercher dans l'éditeur** : Ctrl+F (les mots sélectionnés deviennent la recherche) ; résultats surlignés, Entrée / Maj+Entrée pour passer de l'un à l'autre, « Remplacer » et « Tout remplacer », Échap pour fermer. Les majuscules sont ignorées.
- Bouton « Cartes (N) » du lecteur : les cartes du document ; un clic relit la carte et surligne sa phrase dans le texte, puis « Voir la carte » ou « Modifier ».
- **Une carte par numéro de trou** (comme Anki) : `{{c1::Paris}} est une ville de {{c2::France}}` donne 2 cartes d'un trou chacune ; `{{c1::Paris}} est une ville et {{c1::la capitale}} de {{c2::France}}` donne une carte à 2 trous (c1) et une à 1 trou (c2). Dans l'éditeur : « Masquer · nouvelle carte » (Alt+C) ou « Masquer · même carte » (Alt+Maj+C). Les cartes d'une même note partagent le texte ; chacune a sa propre planification, et elles ne passent pas le même jour. Les anciennes cartes à plusieurs numéros sont découpées automatiquement (la première garde son historique).

## Cartes question/réponse

- Dans le lecteur ou en relisant un extrait : sélectionnez un passage puis « Question » (Alt+Q). Le passage pré-remplit la réponse ; écrivez la question et raccourcissez la réponse à l'essentiel.
- En révision, la question s'affiche seule ; Espace montre la réponse sous un trait, puis 1 à 4 comme pour les cartes à trou (même calendrier FSRS, même file, même synchronisation).
- La carte garde le passage d'où elle vient : elle y est surlignée dans le lecteur (panneau « Cartes »). Modifiable depuis la file, la bibliothèque ou la révision (E), avec annulation.

## Cartes image (zones masquées, comme Anki)

- Dans le lecteur, cliquez sur une image du texte puis « Masquer des zones » ; ou Bibliothèque › Par type › Cartes › « Nouvelle carte image… » pour partir d'un fichier.
- Tracez un rectangle sur chaque zone à masquer : chaque rectangle donne une carte (c1, c2…). Pour masquer plusieurs zones sur la même carte, choisissez son numéro dans la liste des zones. Consigne facultative.
- « Tout masquer, en deviner une » (par défaut) : toutes les zones sont cachées, celle à deviner en orange. « Masquer seulement la zone à deviner » : les autres restent visibles.
- Modifier la carte rouvre l'éditeur : une zone ajoutée crée une carte, une zone effacée supprime la sienne ; les autres gardent leur calendrier. Les images voyagent avec la synchronisation.

## Sangsues

- Une carte oubliée 8 fois (réglable) devient une « sangsue » : un message propose aussitôt de la reformuler. Elle est marquée dans la révision, la file et la bibliothèque (Cartes › « Seulement les sangsues »). Elle redevient sangsue tous les 4 oublis de plus.
- Réglages : le seuil, et « Retirer les sangsues de la file » (sinon elles restent, signalées). « Ce n'est plus une sangsue » dans la fenêtre de la carte ; remettre la carte à zéro l'efface aussi.

## Écriture incrémentale

- « Ajouter une source » › « Écrire » : un texte que vous rédigez petit à petit (synthèse, article, chapitre…), avec un titre et une priorité. Il s'ouvre aussitôt dans le lecteur.
- Le lecteur devient un éditeur : vous écrivez directement (Markdown et LaTeX), c'est enregistré au fil de la frappe ; « Aperçu » montre le rendu (on peut y extraire et faire des cartes comme ailleurs). Le nombre de mots est affiché.
- Le texte revient dans la file selon sa priorité (« Écriture », bouton « Écrire ») : « Pas fini · demain » (P), « Continuer · dans N j » (L), « Texte terminé » (T).
- Depuis un extrait (révision ou fenêtre de l'extrait), « Ajouter à un texte… » le verse à la fin d'un texte en cours, en citation avec sa source.

## Consulter les extraits et les cartes
- Bibliothèque (arborescence ou fiches) : cliquer sur un extrait ou une carte l'ouvre en entier (formules, réponse avec Espace, prochaine révision, cartes tirées de l'extrait), avec « Modifier » et « Voir dans le document ».
- Lecteur, volet « Extraits » : cliquer sur un extrait l'affiche en entier, fait défiler le texte jusqu'au passage et le surligne.
- **Lire un extrait comme un document** : double-clic sur un extrait (bibliothèque, volet « Extraits » du lecteur) ou bouton « Lire et extraire » de sa fenêtre. Il s'affiche en grand, avec ses sous-extraits (doré) et ses cartes (vert) surlignés ; une sélection en fait un sous-extrait (Alt+X), une carte à trou (Alt+C) ou une question (Alt+Q). Échap ferme.
- Volet « Extraits » du lecteur : la corbeille d'un extrait le supprime (« Annuler » le remet).
- Comme dans SuperMemo, le texte d'origine montre ce qui en a été tiré : passages extraits en doré, phrases transformées en cartes en vert (bouton « Surlignage » pour les masquer). Les marques suivent les modifications et disparaissent quand l'extrait ou la carte est supprimé (« Annuler » les remet). Dans un extrait, seuls ses sous-extraits sont surlignés.
- Réinitialiser une carte (fenêtre de la carte) ou toutes les cartes (Réglages, icône ⚙ en haut) : comme si elles n'avaient jamais été révisées, historique compris. Annulable ; une sauvegarde est créée avant la réinitialisation globale.

## Fin de lecture d'un texte
La question n'est pas « m'en souviendrai-je ? » (ce sont les cartes qui servent à retenir) mais « reste-t-il quelque chose à extraire ? » :
- **Pas fini · demain** (P) : revient demain, à la même position ; ne compte pas comme une lecture.
- **Il reste à extraire** (L) : revient selon la priorité, avec un intervalle qui grandit.
- **Tout est extrait · terminer** (T) : le texte quitte la file. Si rien n'en a été extrait, Saudade propose d'écrire une carte de résumé.
- **Moins important** : baisse la priorité (retours plus espacés).
- La lecture reprend là où elle s'était arrêtée.

## Formules mathématiques (LaTeX)
- `$E=mc^2$` dans le texte, `$$\int_0^1 f(x)\,dx$$` sur sa propre ligne (aussi `\(…\)` et `\[…\]`, ou un bloc de code ` ```latex ` / ` ```math `, comme l'écrivent ChatGPT et d'autres). Pour écrire un symbole dollar : `\$`.
- Fonctionne dans le lecteur, l'éditeur, les extraits et les cartes à trou. Une carte peut masquer une formule entière (`{{c1::$E=mc^2$}}`) ou une partie (`$E={{c1::mc^2}}$`).
- En sélectionnant une formule dans le lecteur, l'extrait ou la carte garde son code LaTeX.
- Les formules des pages web (Wikipédia…) et des EPUB sont importées en LaTeX. Celles des PDF ne peuvent pas être récupérées.

## Synchronisation entre ordinateurs

Réglages (icône ⚙) → Synchronisation, deux façons de partager le dossier, à choisir sur chaque appareil (elles se mélangent sans problème) :

- **Nextcloud (WebDAV)**, sans rien installer : l'adresse WebDAV de Nextcloud (Fichiers › Paramètres, en bas à gauche), par exemple `nuage04.apps.education.fr/remote.php/dav/files/jean%20dupont` (`https://` est ajouté, et un dossier `Saudade-sync` est utilisé quand l'adresse est celle de la racine de vos fichiers ; « Dossier utilisé » l'affiche), l'identifiant (repris de l'adresse) et un mot de passe d'application (Paramètres personnels › Sécurité). Tous les appareils doivent utiliser le même dossier.
- **Dossier de l'ordinateur** : un dossier que vos ordinateurs partagent déjà grâce à un client de synchronisation (client Nextcloud, Syncthing, Dropbox…), par exemple `Nextcloud/Saudade-sync`.

1. Sur le premier ordinateur : choisir ce dossier, choisir une phrase de passe (deux fois), activer. La bibliothèque y est envoyée.
2. Sur le deuxième : choisir le même dossier (une fois que le client l'a reçu), garder « Prendre la bibliothèque du dossier », saisir la même phrase de passe. Sa propre bibliothèque est sauvegardée dans `data/backups/` avant d'être remplacée.

Ensuite tout est automatique : au démarrage, quand la fenêtre revient au premier plan et toutes les 2 minutes (ou « Synchroniser maintenant »).

- Chaque ordinateur n'écrit que dans son propre fichier du dossier (`<appareil>.log`, en ajout seulement) : jamais de copie en conflit.
- Tout ce qui est écrit dans le dossier (modifications, images) est chiffré (AES-256-GCM, clé tirée de la phrase de passe par scrypt). La phrase de passe n'est pas enregistrée ; la clé l'est, protégée par le trousseau du système quand il y en a un.
- Fusion : pour les documents, extraits et cartes, champ par champ, la modification la plus récente gagne ; une suppression l'emporte sur les modifications (sauf si l'élément est recréé ensuite, par exemple par une restauration). Les révisions de cartes faites sur les deux ordinateurs sont toutes gardées : le calendrier de la carte est recalculé en les rejouant dans l'ordre.
- Les réglages (limite par jour, taux visé, thème…) sont synchronisés aussi, réglage par réglage : le plus récent gagne. Le deuxième ordinateur prend ceux du dossier en le rejoignant.
- Attendez que le client indique que tout est synchronisé avant de passer d'un ordinateur à l'autre.
- Le journal de chaque ordinateur est compacté quand il dépasse 4 Mo : il est réécrit sous forme d'état (chaque modification garde sa date d'origine), sous un nouveau nom. L'autre ordinateur le relit sans rien perdre, y compris ses propres modifications pas encore synchronisées.

## Application Android (lire et réviser)

L'application Android reprend la file du jour, le lecteur (extraits, cartes à trou, questions) et les révisions ; l'import de sources, les cartes image et les sauvegardes restent sur l'ordinateur. Elle se synchronise directement avec Nextcloud par WebDAV, sans client à installer, ou par un dossier du téléphone que Syncthing tient à jour.

1. Installer l'APK : onglet *Actions* du dépôt → dernière exécution de « Build installers » → artefact `saudade-android` (ou fichier joint à une release). Sur le téléphone, autoriser l'installation depuis cette source.
2. Dans Nextcloud : Paramètres personnels › Sécurité → créer un mot de passe d'application ; Fichiers › Paramètres (en bas à gauche) → copier l'adresse WebDAV.
3. Dans Saudade sur le téléphone : ⚙ → Synchronisation → adresse WebDAV suivie du nom du dossier (`…/remote.php/dav/files/vous/Saudade-sync`), identifiant, mot de passe d'application → « Se connecter », puis la phrase de passe du dossier.

**Avec Syncthing plutôt que Nextcloud** : installez Syncthing-Fork (F-Droid) sur le téléphone, partagez-y le dossier de synchronisation depuis un ordinateur (par exemple dans `Documents/Saudade-sync`), puis dans Saudade : ⚙ → Synchronisation → « Dossier du téléphone (Syncthing…) » → « Choisir le dossier… » → autoriser l'accès → phrase de passe du dossier. Les échanges ont lieu quand Syncthing tourne en même temps sur le téléphone et sur un ordinateur.

Les données du téléphone sont gardées dans le stockage de l'application ; le téléphone écrit son propre journal chiffré dans le dossier, comme un ordinateur.

Construire : `npm run build:mobile && npx cap sync android`, puis `cd android && ./gradlew assembleRelease` (SDK Android requis). La CI signe l'APK si les secrets `ANDROID_KEYSTORE_B64` (keystore encodé en base64) et `ANDROID_KEYSTORE_PASSWORD` existent ; sinon elle produit un APK de débogage, signé chaque fois par une clé différente : pour le mettre à jour il faut désinstaller l'ancien (la synchronisation redonne ensuite la bibliothèque). Gardez toujours la même clé : Android refuse une mise à jour signée par une autre.

## Installation
- **Linux Mint / Ubuntu / Debian (recommandé)** : `sudo apt install ./Saudade-<version>-linux-amd64.deb`, puis lancez Saudade depuis le menu (ou la commande `saudade`).
- **AppImage** (autres distributions) : `chmod +x Saudade-*.AppImage && ./Saudade-*.AppImage`. Sur Ubuntu 24.04+ et dérivés, où AppArmor bloque le bac à sable de Chromium pour les AppImage, Saudade démarre automatiquement sans ce bac à sable ; le .deb, lui, le conserve.
- **Windows** : lancez `Saudade-<version>-win-x64.exe` (installateur, se met à jour seul) ou `Saudade-<version>-win-x64-portable.exe` (version portable, sans mise à jour automatique). Tant qu'aucun certificat n'est configuré (voir plus bas), l'application n'est pas signée : au premier lancement, Windows SmartScreen affiche un avertissement → « Informations complémentaires » → « Exécuter quand même ».

### Mises à jour automatiques

Les versions publiées sur GitHub (« Releases ») sont téléchargées en arrière-plan et installées au redémarrage ; un message propose « Redémarrer ». Réglages › Mises à jour : version actuelle, interrupteur, « Vérifier maintenant ». Fonctionne pour l'installateur Windows, l'AppImage et le .deb (qui demande le mot de passe administrateur pour s'installer) ; pas pour la version portable. Le dépôt GitHub doit être public.

Publier une version : changer `version` dans `package.json`, puis `git tag v1.2.0 && git push origin v1.2.0` ; la CI construit et publie la release avec les fichiers de mise à jour.

### Signature Windows

La CI signe les installateurs Windows dès que deux secrets existent dans le dépôt (Settings › Secrets and variables › Actions) : `WIN_CSC_LINK` (le certificat .pfx encodé en base64) et `WIN_CSC_KEY_PASSWORD` (son mot de passe). Sans eux, les installateurs sont construits non signés.

Les données (Linux : `~/.config/Saudade/data/`, Windows : `%APPDATA%\Saudade\data\`) sont conservées lors d'une mise à jour ou d'une désinstallation.
Sauvegarde / restauration : Réglages (icône ⚙ en haut) → « Exporter une sauvegarde » et « Restaurer une sauvegarde… » (accepte aussi les fichiers de `data/backups/`).

## Logo et icônes

Le logo est dessiné en vectoriel dans `build/logo.svg` (repris dans l'en-tête par `src/components/Logo.tsx`). Après une modification, `node scripts/gen-icons.cjs` régénère l'icône Windows/Linux (`build/icon.png`) et les icônes et l'écran de démarrage Android.

## Construire les installateurs
    npm run dist:linux     # release/*.deb et *.AppImage
    npm run dist:win       # release/*.exe (installateur NSIS + portable) — à lancer sous Windows

Avec GitHub : l'action « Build installers » vérifie le code (types + tests) puis construit les installateurs Linux et Windows. Poussez une étiquette (`git tag v1.0.1 && git push --tags`) pour publier automatiquement une « Release » avec les fichiers. Pensez à remplacer `homepage` dans `package.json` par l'adresse de votre dépôt.

## Tests
    npm run lint           # vérification des types
    npm test               # stockage, cartes à trou, planification
    npm run test:e2e       # parcours complets dans l'application Electron (sous Linux sans écran : xvfb-run -a npm run test:e2e)

## Licence
Apache License 2.0 — voir [LICENSE](LICENSE).
