# ABX-418 — Extraire la facturation du monolithe et remplacer le cron par une file

**Type :** chantier technique · **Priorité :** haute · **Équipe :** Facturation
**Lié à :** ABX-377 (factures en retard de 2 jours en janvier), ABX-402 (audit PayVerte)

## Contexte

Aujourd'hui, `cron/generer_factures.php` tourne le 1er du mois à 02:00 et appelle
`Facturation\FactureService::genererEcheances()`. Ce service lit les abonnements échus dans
MySQL, numérote chaque facture, écrit `factures` et `lignes_facture`, produit le PDF, puis
appelle `Paiements\PrelevementService` pour créer le prélèvement SEPA chez PayVerte.

Problèmes : le cron met plus de 5 heures depuis que nous avons dépassé 40 000 abonnements,
un plantage au milieu oblige à relancer à la main (ABX-377), et toute évolution de la
facturation demande de redéployer tout le monolithe.

## Cible

1. Un **service facturation** autonome (dépôt `service-facturation`) avec sa propre base
   `factures` et une API REST (`POST /factures`, `GET /factures/{id}`, `GET /factures?client=`).
2. Le cron `generer_factures.php` est **supprimé**. À la place, l'`Echeancier` du module
   Abonnements publie chaque jour un message `abonnement.echu` par abonnement arrivé à échéance
   dans une file RabbitMQ `facturation.demandes`.
3. Un **consumer** dans le service facturation lit la file, numérote la facture, l'enregistre
   dans la base `factures`, génère le PDF, puis demande le prélèvement au monolithe via
   l'endpoint interne existant `POST /interne/prelevements` (module Paiements).
4. Le module `src/Facturation/` du monolithe disparaît à la fin du chantier.

## Impacts identifiés

- **Abonnements** : l'`Echeancier` doit publier dans la file au lieu d'être appelé par le cron.
- **Relances** : lit aujourd'hui la table `factures` en SQL ; devra appeler
  `GET /factures` sur le service facturation (étape 2, après la bascule).
- **Export comptable** : lit aussi la table `factures` en SQL et dépose un CSV sur le SFTP de
  ComptaPlus. La DAF doit décider si l'on garde le CSV ou si l'on passe à l'API de ComptaPlus ;
  rien ne sera fait sur l'export avant cette décision.
- **Paiements** : **gelé**. Aucune modification du module tant que l'audit PayVerte (ABX-402)
  n'est pas terminé (fin T1). On n'utilise que l'endpoint interne existant.
- **Clients** : non impacté.
- `cron/envoyer_relances.php` : non impacté, il continue d'appeler `RelanceService`.

## Hors périmètre

Pas de changement de prestataire de paiement, pas de nouvelle interface admin, pas de
migration de MySQL vers un autre moteur.
