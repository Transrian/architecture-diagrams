<?php
// src/Facturation/NumeroteurFacture.php
// Numérotation légale continue : FA-2026-000123. Aucun trou autorisé.
// ATTENTION : Paiements\AvoirService utilise la même table pour numéroter les avoirs (AV-…),
// avec le même verrou. Toute migration de cette séquence touche le module Paiements.
namespace Abonnix\Facturation;

final class NumeroteurFacture
{
    public function prochain(): string
    {
        $this->db->exec('SELECT valeur FROM sequence_factures WHERE nom = "facture" FOR UPDATE');
        $this->db->exec('UPDATE sequence_factures SET valeur = valeur + 1 WHERE nom = "facture"');
        $valeur = $this->db->query('SELECT valeur FROM sequence_factures WHERE nom = "facture"')->fetchColumn();
        return sprintf('FA-%s-%06d', date('Y'), $valeur);
    }
}
