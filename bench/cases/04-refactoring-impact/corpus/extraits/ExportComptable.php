<?php
// src/Export/ExportComptable.php (extrait) — inchangé, en attente de la décision DAF (ABX-418)
namespace Abonnix\Export;

final class ExportComptable
{
    public function exporterMois(string $mois): void
    {
        $lignes = $this->db->query('SELECT f.numero, f.date, f.total_ttc, c.code_compta
                                    FROM factures f JOIN clients c ON c.id = f.client_id
                                    WHERE DATE_FORMAT(f.date, "%Y-%m") = ?', [$mois]);
        $csv = $this->versCsv($lignes);
        $this->sftp->put("/depot/abonnix-$mois.csv", $csv);   // sftp.comptaplus.example
    }
}
