# Abonnix — arborescence du dépôt `abonnix` (monolithe)

Abonnix est l'application de facturation des abonnements de la Coopérative Ondine (fictive) :
abonnements aux paniers de légumes et à la location de matériel. PHP 7.4, sans framework,
une seule base MySQL 5.7 (`abonnix`). Déployée sur deux VM derrière un répartiteur.

```
abonnix/
├── public/
│   └── index.php                 # front controller (routes HTTP de l'espace adhérent et de l'admin)
├── src/
│   ├── Clients/                  # fiches adhérents, adresses, mandats SEPA
│   │   └── ClientRepository.php
│   ├── Abonnements/              # formules, abonnements, échéancier
│   │   ├── Abonnement.php
│   │   └── Echeancier.php        # calcule les abonnements arrivés à échéance
│   ├── Facturation/              # génération des factures (le module à extraire)
│   │   ├── FactureService.php
│   │   ├── NumeroteurFacture.php # numéros légaux FA-AAAA-NNNNNN
│   │   └── PdfFacture.php        # (supprimé par la PR 212, porté dans le service)
│   ├── Paiements/                # prélèvements SEPA via PayVerte, avoirs, remboursements
│   │   ├── PrelevementService.php
│   │   └── PayVerteClient.php
│   ├── Relances/                 # e-mails de relance des factures impayées
│   │   └── RelanceService.php
│   └── Export/
│       └── ExportComptable.php   # export mensuel des factures vers ComptaPlus
├── cron/
│   ├── generer_factures.php      # le 1er du mois à 02:00
│   └── envoyer_relances.php      # chaque jour à 07:30
├── config/
│   ├── database.php              # DSN MySQL abonnix
│   └── payverte.php
└── tests/                        # PHPUnit, couverture faible sur Facturation
```

Tables principales de la base `abonnix` : `clients`, `abonnements`, `factures`, `lignes_facture`,
`prelevements`, `avoirs`, `sequence_factures`.

Le nouveau dépôt `service-facturation` (PHP 8.3, Slim) a sa propre base MySQL 8 `factures`
sur une instance séparée. Il est créé par la PR 212.
