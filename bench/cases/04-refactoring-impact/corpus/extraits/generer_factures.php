<?php
// cron/generer_factures.php — crontab : 0 2 1 * * php /srv/abonnix/cron/generer_factures.php
// À supprimer après la bascule vers la file facturation.demandes (ABX-418).
require __DIR__ . '/../bootstrap.php';

use Abonnix\Facturation\FactureService;

$debut = microtime(true);
$service = new FactureService($db, $logger);
$nb = $service->genererEcheances(new DateTimeImmutable('today'));
$logger->info(sprintf('%d factures générées en %.0f s', $nb, microtime(true) - $debut));
