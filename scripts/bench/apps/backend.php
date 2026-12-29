<?php
// The benchmark's PHP backend: the same requests and the same rows as backend.ts.
$db = new PDO('sqlite:ledger.db');
$db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$in = json_decode(file_get_contents('php://input'), true) ?? [];
$out = ['ok' => true];

if ($path === '/api/seed') {
    $db->beginTransaction();
    $customer = $db->prepare('INSERT INTO customers (id, name, city) VALUES (?, ?, ?)');
    $invoice = $db->prepare('INSERT INTO invoices (id, customer_id, cents, note) VALUES (?, ?, ?, ?)');
    $paper = $db->prepare('INSERT INTO papers (id, body) VALUES (?, ?)');
    $cities = ['Hobart', 'Perth', 'Cairns', 'Darwin', 'Geelong'];
    for ($i = $in['from']; $i < $in['to']; $i++) {
        if ($in['table'] === 'customers') $customer->execute([$i, 'Customer ' . $i, $cities[$i % 5]]);
        elseif ($in['table'] === 'invoices') $invoice->execute([$i, ($i * 7919) % $in['customers'] + 1, ($i * 104729) % 99900 + 100, 'Work done, job ' . $i]);
        else $paper->execute([$i, str_repeat('Paper ' . $i . ' ', 6000)]);
    }
    $db->commit();
} elseif ($path === '/api/summary') {
    $out = $db->query('SELECT (SELECT count(*) FROM customers) AS customers, (SELECT count(*) FROM invoices) AS invoices, (SELECT sum(cents) FROM invoices) AS cents, (SELECT sum(paid) FROM invoices) AS paid, (SELECT count(*) FROM papers) AS papers')->fetch(PDO::FETCH_ASSOC);
} elseif ($path === '/api/invoice') {
    $read = $db->prepare('SELECT i.id, i.cents, i.paid, c.name FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.id = ?');
    $read->execute([(int) $_GET['id']]);
    $out = $read->fetch(PDO::FETCH_ASSOC) ?: ['id' => 0];
} elseif ($path === '/api/list') {
    $out = ['rows' => $db->query('SELECT i.id, i.cents, c.name FROM invoices i JOIN customers c ON c.id = i.customer_id ORDER BY i.id LIMIT 50')->fetchAll(PDO::FETCH_ASSOC)];
} elseif ($path === '/api/pay') {
    $db->beginTransaction();
    $pay = $db->prepare('UPDATE invoices SET paid = paid + 1 WHERE id = ?');
    foreach ($in['ids'] as $id) $pay->execute([$id]);
    $db->commit();
    header('X-SoftN-Flush: sqlite');
}
header('Content-Type: application/json');
echo json_encode($out);
