<?php
// src/Facturation/FactureService.php (extrait) — en cours de démontage (PR 212)
namespace Abonnix\Facturation;

use Abonnix\Abonnements\Echeancier;
use Abonnix\Paiements\PrelevementService;

final class FactureService
{
    public function genererEcheances(\DateTimeImmutable $jour): int
    {
        $nb = 0;
        foreach ((new Echeancier($this->db))->abonnementsEchus($jour) as $abonnement) {
            $this->db->beginTransaction();
            $numero = (new NumeroteurFacture($this->db))->prochain();      // table sequence_factures
            $factureId = $this->enregistrer($abonnement, $numero);           // tables factures, lignes_facture
            // PDF : désormais généré par service-facturation (PdfFacture.php supprimé)
            (new PrelevementService($this->db))->creerPourFacture($factureId); // module Paiements
            $this->db->commit();
            $nb++;
        }
        return $nb;
    }
}
