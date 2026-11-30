<?php
// src/Abonnements/Echeancier.php (extrait, version de la PR 212, en cours)
namespace Abonnix\Abonnements;

use PhpAmqpLib\Message\AMQPMessage;

final class Echeancier
{
    /** Ancien usage : appelé par FactureService (cron mensuel). */
    public function abonnementsEchus(\DateTimeImmutable $jour): iterable
    {
        return $this->db->query('SELECT * FROM abonnements WHERE prochaine_echeance <= ? AND statut = "actif"', [$jour]);
    }

    /** Nouvel usage : publie un message par abonnement échu dans facturation.demandes. */
    public function publierEcheances(\DateTimeImmutable $jour): void
    {
        foreach ($this->abonnementsEchus($jour) as $a) {
            $msg = new AMQPMessage(json_encode(['type' => 'abonnement.echu', 'abonnement' => $a['id'], 'jour' => $jour->format('Y-m-d')]),
                ['delivery_mode' => AMQPMessage::DELIVERY_MODE_PERSISTENT]);
            $this->channel->basic_publish($msg, '', 'facturation.demandes');
        }
        // TODO(PR 212) : abonnements suspendus, tests
    }
}
