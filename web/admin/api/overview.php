<?php

declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';
admin_security_headers();

admin_require_method(['GET']);
$user = admin_require_auth();

$users = DataStore::loadUsers();
$settings = DataStore::loadSettings();

// Real launcher-facing instance folders.
$instancesRoot = rtrim(DataStore::getInstancesRoot(), '/');
$folders = [];

if (is_dir($instancesRoot)) {
    $entries = scandir($instancesRoot);
    if (is_array($entries)) {
        foreach ($entries as $entry) {
            if ($entry === '.' || $entry === '..' || $entry[0] === '.') {
                continue;
            }
            if (is_dir($instancesRoot . '/' . $entry)) {
                $folders[] = $entry;
            }
        }
    }
}
sort($folders, SORT_NATURAL | SORT_FLAG_CASE);

// Registry (panel metadata), synced with folders.
$instances = DataStore::loadInstances();
$registryByName = [];
foreach ($instances as $instance) {
    $registryByName[(string) ($instance['name'] ?? '')] = $instance;
}

$visibleInstances = [];
foreach ($instances as $instance) {
    if (Permissions::canAccessInstance($user, $instance)) {
        $visibleInstances[] = $instance;
    }
}

$adminUsers = 0;
foreach ($users as $candidate) {
    if (in_array(($candidate['role'] ?? ''), [Permissions::ROLE_SUPER_ADMIN, Permissions::ROLE_INSTANCE_ADMIN], true)) {
        $adminUsers++;
    }
}

// Effective launcher payload for each folder (loader, whitelist, status server...).
$moduleLoaded = false;
if (function_exists('raph_launcher_effective_payload_for_name')) {
    $moduleLoaded = true;
} else {
    $candidates = [
        __DIR__ . '/../../instances/php/instance_config.php',
        dirname(__DIR__, 3) . '/instances/php/instance_config.php',
        dirname(__DIR__, 2) . '/instances/php/instance_config.php',
    ];
    foreach ($candidates as $candidate) {
        if (is_file($candidate)) {
            require_once $candidate;
            $moduleLoaded = function_exists('raph_launcher_effective_payload_for_name');
            break;
        }
    }
}

$launcherSummaries = [];
foreach ($folders as $folder) {
    $entry = [
        'name' => $folder,
        'configured' => false,
        'minecraft_version' => null,
        'loader_type' => null,
        'whitelist_active' => false,
        'whitelist_count' => 0,
        'status_server' => null,
        'accessible_to_panel' => true,
    ];

    if (isset($registryByName[$folder])) {
        $entry['accessible_to_panel'] = Permissions::canAccessInstance($user, $registryByName[$folder]);
    }

    if ($moduleLoaded) {
        try {
            $payload = raph_launcher_effective_payload_for_name($folder);
            $entry['configured'] = true;
            $entry['minecraft_version'] = (string) ($payload['loader']['minecraft_version'] ?? '');
            $entry['loader_type'] = (string) ($payload['loader']['loader_type'] ?? '');
            $entry['loader_version'] = (string) ($payload['loader']['loader_version'] ?? '');
            $entry['whitelist_active'] = (bool) ($payload['whitelistActive'] ?? false);
            $entry['whitelist_count'] = is_array($payload['whitelist'] ?? null) ? count($payload['whitelist']) : 0;
            $statusServer = is_array($payload['status'] ?? null) ? $payload['status'] : [];
            $entry['status_server'] = ($statusServer['ip'] ?? '') !== ''
                ? (($statusServer['ip'] ?? '') . ':' . (string) ($statusServer['port'] ?? ''))
                : null;
        } catch (Throwable $exception) {
            $entry['configured'] = false;
        }
    }

    $launcherSummaries[] = $entry;
}

// Global launcher content.
$webRoot = dirname(__DIR__, 2);
$readJsonFile = static function (string $path, $default) {
    if (!is_file($path)) {
        return $default;
    }

    $raw = (string) @file_get_contents($path);
    $decoded = json_decode($raw, true);

    return is_array($decoded) ? $decoded : $default;
};

$launcherConfig = $readJsonFile($webRoot . '/launcher/config-launcher/config.json', []);
$news = $readJsonFile($webRoot . '/launcher/news-launcher/news.json', []);

$diskRoot = $instancesRoot;
$diskTotal = @disk_total_space($diskRoot);
$diskFree = @disk_free_space($diskRoot);

$statusSummary = [
    'online' => 0,
    'offline' => 0,
    'maintenance' => 0,
    'unknown' => 0,
];

foreach ($visibleInstances as $instance) {
    $status = strtolower((string) ($instance['status'] ?? 'unknown'));
    if (!isset($statusSummary[$status])) {
        $status = 'unknown';
    }
    $statusSummary[$status]++;
}

admin_json_response([
    'success' => true,
    'overview' => [
        'instances_total' => count($instances),
        'instances_visible' => count($visibleInstances),
        'instance_folders' => count($folders),
        'users_total' => count($users),
        'admins_total' => $adminUsers,
        'news_total' => is_array($news) ? count($news) : 0,
        'status_summary' => $statusSummary,
        'disk' => [
            'root' => $diskRoot,
            'total_bytes' => is_numeric($diskTotal) ? (int) $diskTotal : null,
            'free_bytes' => is_numeric($diskFree) ? (int) $diskFree : null,
        ],
        'launcher' => [
            'maintenance' => (bool) ($launcherConfig['maintenance'] ?? false),
            'online_mode' => $launcherConfig['online'] ?? null,
            'data_directory' => $launcherConfig['dataDirectory'] ?? null,
            'config_module_available' => $moduleLoaded,
        ],
        'instance_details' => $launcherSummaries,
        'system_settings' => $settings,
    ],
]);
