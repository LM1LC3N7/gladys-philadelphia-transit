# Philadelphia Transit Times

Les **prochains trains du Regional Rail** à quatre gares au plus, les
**prochains bus et trams** à quatre arrêts au plus, avec leurs **retards**, et
les **alertes, déviations et avis** de leurs lignes, dans Gladys. Données de
l'API ouverte de SEPTA (sans clé ni compte).

Cette intégration n'est pas officielle : elle est sans lien avec la
Southeastern Pennsylvania Transportation Authority (SEPTA), ni parrainée ni
approuvée par elle, et ce n'est pas une source officielle. Les données sont
fournies telles quelles, sans garantie : vérifiez sur septa.org ou aux
panneaux des gares avant de partir. Elle n'a **jamais été testée sur un vrai
Gladys** par son auteur ; l'API de SEPTA elle-même a été lue en direct
pendant son écriture (décembre 2026).

SEPTA et son logo sont des marques de la Southeastern Pennsylvania Transportation Authority (SEPTA). Cette intégration est non officielle, sans lien avec SEPTA ni approuvée par SEPTA.

## Démarrer

1. **Choisir quoi suivre.**
   - Une gare du Regional Rail se tape par son nom, tel que SEPTA l'écrit :
     « Suburban Station », « Jefferson Station », « 30th Street Station »,
     « Ardmore »... Les deux directions sont montrées.
   - Un arrêt de bus ou de tram se tape par son identifiant (chiffres, ex. 359) : il est sur le panneau de l'arrêt et dans les listes d'arrêts de
     septa.org. Un arrêt dessert une direction.
2. **Installer l'intégration**, taper les gares et arrêts dans sa
   configuration, et enregistrer. Ouvrir l'onglet **Découverte** et appuyer
   sur **Ajouter** pour chacun. Le nom d'un arrêt devient le nom SEPTA
   (« Market St & 6th St (bus, tram) ») après la première lecture, sauf si
   vous en avez tapé un.

**Un appareil par gare ou arrêt.** Un appareil appartient à un emplacement et
à sa gare ou son arrêt : si vous en tapez un autre dans un emplacement,
l'intégration propose un nouvel appareil ; l'ancien n'est plus mis à jour et
garde ses dernières valeurs (la page de configuration le liste sous « Plus mis
à jour » : supprimez-le dans Gladys). Changer le filtre de lignes garde
l'appareil.

## Ce que montre chaque appareil

| Fonction                  | Type     | Contenu                                                                                                |
| ------------------------- | -------- | ------------------------------------------------------------------------------------------------------ |
| Prochain départ           | texte    | « Paoli/Thorndale → Malvern dans 6 min (15:57, 3 min de retard, voie 3) », « au départ » quand il part |
| Départ suivant            | texte    | la même chose pour le suivant                                                                          |
| Départs (30 min)          | compteur | pour les scènes, ex. « plus de 0 »                                                                     |
| Départs                   | texte    | « 15:50 · Paoli/Thorndale → Malvern 6, 11 min · 17 → 20th-Johnston 7 min »                             |
| Alertes, déviations, avis | compteur | les avis des lignes de la gare (ou des lignes de l'arrêt)                                              |
| Alerte                    | texte    | le premier avis (alertes, puis suspensions, déviations, avis) et combien d'autres                      |

Les heures sont celles de Philadelphie. Chaque lecture publie chaque valeur :
un départ disparu devient « Aucun départ suivant (lu à 15:51) », pas un nombre
laissé derrière. Une lecture en échec ou illisible ne publie **rien** (pas de 0) : la page de configuration dit pourquoi et depuis quand.

**Les trains** viennent des départs temps réel de la gare : SEPTA donne
l'heure prévue et le retard (« On Time », « 3 min »), le départ montré est
l'heure prévue plus le retard. Un train annulé est écarté ; un autre état (par
exemple « Suspended ») est montré tel que SEPTA l'écrit, son retard inconnu.

**Les bus et trams** viennent des horaires de l'arrêt. Un trajet dont le
véhicule est déjà en route prend son retard des positions des véhicules de sa
ligne (« 2 min de retard », « 1 min d'avance ») ; les autres trajets montrent
leur heure prévue, marquée « horaire théorique ». Une position de plus de 10
minutes, ou le retard « 998 »/« 999 » que SEPTA envoie quand il ne sait pas,
ne donne aucun retard.

**Alertes** : les avis des lignes du Regional Rail dont la gare a montré des
trains (ou des lignes de votre filtre), et des lignes de bus ou de tram des
horaires de l'arrêt (ou de votre filtre). La première lecture d'une gare ou
d'un arrêt les apprend seulement, de même que la première lecture d'une ligne
rencontrée plus tard (un train d'une autre ligne, une ligne nouvelle dans les
horaires) : une alerte en vigueur depuis des jours n'est jamais annoncée comme
nouvelle.

## Réglages

- **Langue des textes** : anglais ou français (les textes de SEPTA restent en
  anglais).
- **Intervalle de lecture** : 60 s par défaut, de 60 à 900 s. Les données
  temps réel de SEPTA bougent environ une fois par minute : l'intégration ne
  lit pas plus vite.
- **Lignes (gares)** : seulement ces lignes du Regional Rail, séparées par des
  virgules, comme SEPTA les nomme (« Paoli/Thorndale, Media/Wawa »). Vide :
  toutes les lignes.
- **Lignes (arrêts)** : seulement ces lignes, séparées par des virgules
  (« 17, 33 »).

## Rythme et politesse

SEPTA ne publie aucun quota pour son API ouverte ; l'intégration reste
modeste :

- une requête à la fois, 2 s d'écart au moins, avec son propre User-Agent
  (`gladys-philadelphia-transit/<version>`) ;
- par lecture : une requête par gare ; une par ligne de bus ou de tram ayant
  un passage dans l'heure (6 lignes au plus) ; les horaires d'un arrêt sont
  gardés et relus après 15 minutes, ou plus tôt quand moins de deux de leurs
  passages restent à venir ; les alertes de toutes les lignes en une requête
  toutes les 5 minutes ;
- un redémarrage, une reconnexion, une configuration enregistrée sans
  changement ou la Découverte ne lisent pas plus tôt que l'intervalle (l'heure
  de la dernière lecture est gardée dans /data) ; le bouton **Voir la dernière
  lecture** ne lit pas du tout ;
- une réponse « 429 Too Many Requests », une erreur du serveur ou une autre
  réponse inattendue met ce type de requête en pause (1 ou 2 minutes,
  doublées à chaque fois, jusqu'à 6 heures, plus longtemps si SEPTA le demande
  par `Retry-After`), gardée après un redémarrage ;
- une gare, un arrêt ou une ligne n'est jamais redemandé avant l'intervalle,
  même quand des réponses lentes ont retardé la lecture précédente ;
- des délais dépassés ou des erreurs réseau à la suite retiennent ce type de
  requête (2 minutes, doublées à chaque fois, jusqu'à 30 minutes) ; toute
  réponse y met fin ;
- quand plus de 6 lignes sont dues, leurs retards sont lus à tour de rôle ;
- une gare ou un arrêt que SEPTA ne connaît pas n'est redemandé qu'après 30
  minutes ; les autres sont lus comme d'habitude ;
- une réponse dont l'heure diffère de plus de 5 minutes de l'horloge de la
  machine n'est pas utilisée (réglez l'horloge de la machine).

## Scènes

Le déclencheur **Nouvelle alerte à une gare ou un arrêt** part quand une
alerte, une suspension, une déviation ou un avis d'une ligne suivie apparaît
pour la première fois (10 au plus par lecture). Ses variables : le texte, la
ligne, le type et un identifiant. Un avis est reconnu à son texte : un avis
dont le texte change est un nouvel avis. Les avis déjà vus sont gardés dans
/data 7 jours (500 au plus par gare ou arrêt). Le déclencheur ne part qu'une
fois l'avis écrit dans /data : si /data ne peut pas être écrit, il attend la
lecture suivante des alertes, et un redémarrage ne le relance jamais. Si /data
ne peut pas du tout être lu, l'intégration tourne en mémoire et le déclencheur
part depuis la mémoire.

Les compteurs servent aussi aux déclencheurs classiques : « Départs (30 min) »
égal à 0, « Alertes, déviations, avis » au-dessus de 0.

## Ce qui n'est pas fait

Pas de calcul d'itinéraire, pas de carte des véhicules, pas de pannes
d'ascenseur, pas d'horaires du Regional Rail au-delà des départs temps réel,
pas de départs du métro (le point de départs de l'API ne couvre que le Regional
Rail).

## Données et licence

Les données viennent de l'API ouverte de SEPTA (`www3.septa.org/api`), publiée
sans clé ni compte. La page développeurs de SEPTA ne donne pas de conditions
propres à cette API ; son accord écrit vise les données GTFS (gratuites, telles
quelles, révocables, sans usage des marques de SEPTA), et cette intégration en
suit les règles par prudence. SEPTA peut changer ou arrêter cette API à tout
moment.
