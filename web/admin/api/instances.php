<?php

declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';
admin_security_headers();

$method = admin_require_method(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
$currentUser = admin_require_auth();
$body = admin_parse_body();

/**
 * Instance model used by this API:
 *
 *  - The launcher consumes folders under web/instances/instances/<FolderName>.
 *    The folder name IS the instance name seen by players.
 *  - Extra launcher configuration (loader, whitelist, status server, ...)
 *    lives in web/instances/php/instances.php (legacy file) and is merged by
 *    the public instances endpoint through instance_config.php helpers.
 *  - The admin registry (instances.json in the admin data dir) only stores
 *    panel metadata (owner, admins, assigned users, notes) keyed by folder.
 *
 * Everything in this file is therefore driven by the real folders so the
 * panel can never drift from what the launcher actually serves.
 */

$loadLauncherConfigModule = static function (): bool {
    static $loaded = null;

    if ($loaded !== null) {
        return $loaded;
    }

    if (function_exists('raph_launcher_effective_payload_for_name')) {
        $loaded = true;
        return true;
    }

    $candidates = [
        __DIR__ . '/../../instances/php/instance_config.php',
        dirname(__DIR__, 3) . '/instances/php/instance_config.php',
        dirname(__DIR__, 2) . '/instances/php/instance_config.php',
    ];

    foreach ($candidates as $candidate) {
        if (is_file($candidate)) {
            require_once $candidate;
            $loaded = function_exists('raph_launcher_effective_payload_for_name');
            return $loaded;
        }
    }

    $loaded = false;
    return false;
};

$instancesRoot = static function (): string {
    return rtrim(DataStore::getInstancesRoot(), '/');
};

$folderExists = static function (string $name): bool {
    if ($name === '' || strpos($name, '..') !== false || strpos($name, '/') !== false || strpos($name, '\\') !== false) {
        return false;
    }

    return is_dir(rtrim(DataStore::getInstancesRoot(), '/') . '/' . $name);
};

$folderStats = static function (string $path): array {
    $files = 0;
    $bytes = 0;

    $iterator = @scandir($path);
    if (!is_array($iterator)) {
        return ['files' => 0, 'bytes' => 0];
    }

    $stack = [$path];
    while ($stack !== []) {
        $current = array_pop($stack);
        $entries = @scandir($current);
        if (!is_array($entries)) {
            continue;
        }

        foreach ($entries as $entry) {
            if ($entry === '.' || $entry === '..') {
                continue;
            }

            $full = $current . '/' . $entry;
            if (is_dir($full)) {
                $stack[] = $full;
                continue;
            }

            $files++;
            $size = @filesize($full);
            if (is_int($size)) {
                $bytes += $size;
            }
        }
    }

    return ['files' => $files, 'bytes' => $bytes];
};

$effectiveLauncher = static function (string $instanceName) use ($loadLauncherConfigModule): ?array {
    if (!$loadLauncherConfigModule()) {
        return null;
    }

    try {
        return raph_launcher_effective_payload_for_name($instanceName);
    } catch (Throwable $exception) {
        return null;
    }
};

/**
 * Sync the admin registry with the real instance folders:
 *  - every folder gets a registry entry (created if missing),
 *  - registry entries whose folder disappeared are flagged (has_folder=false)
 *    but kept so assignments/notes are not silently destroyed.
 */
$syncRegistry = static function (array $instances) use ($folderExists, $instancesRoot): array {
    $folders = [];

    $root = $instancesRoot();
    if (is_dir($root)) {
        $entries = scandir($root);
        if (is_array($entries)) {
            foreach ($entries as $entry) {
                if ($entry === '.' || $entry === '..' || $entry[0] === '.') {
                    continue;
                }
                if (!is_dir($root . '/' . $entry)) {
                    continue;
                }
                $folders[$entry] = true;
            }
        }
    }

    $changed = false;
    $knownByFolder = [];

    foreach ($instances as $index => $instance) {
        $name = (string) ($instance['name'] ?? '');
        if ($name !== '') {
            $knownByFolder[$name] = $index;
        }
    }

    foreach (array_keys($folders) as $folder) {
        if (!isset($knownByFolder[$folder])) {
            $instances[] = [
                'id' => DataStore::generateId('inst'),
                'name' => $folder,
                'owner' => 'root',
                'admins' => ['root'],
                'filesystem_path' => str_replace('\\', '/', $instancesRoot() . '/' . $folder),
                'created_at' => DataStore::nowIso(),
                'permissions' => [
                    'read' => true,
                    'write' => true,
                    'delete' => true,
                    'manage' => true,
                ],
                'status' => 'online',
                'settings' => [
                    'maintenance' => false,
                    'notes' => '',
                ],
            ];
            $changed = true;
        } else {
            $index = $knownByFolder[$folder];
            $expectedPath = str_replace('\\', '/', $instancesRoot() . '/' . $folder);
            if (($instances[$index]['filesystem_path'] ?? '') !== $expectedPath) {
                $instances[$index]['filesystem_path'] = $expectedPath;
                $changed = true;
            }
        }
    }

    foreach ($instances as $index => $instance) {
        $name = (string) ($instance['name'] ?? '');
        $hasFolder = $name !== '' && isset($folders[$name]);
        if ((bool) ($instance['has_folder'] ?? false) !== $hasFolder) {
            $instances[$index]['has_folder'] = $hasFolder;
            $changed = true;
        }
    }

    if ($changed) {
        DataStore::saveInstances($instances);
    }

    return $instances;
};

$findIndexById = static function (array $all, string $id): ?int {
    foreach ($all as $index => $instance) {
        if (($instance['id'] ?? '') === $id) {
            return $index;
        }
    }

    return null;
};

$normalizeAdmins = static function (array $adminIds): array {
    $admins = [];
    foreach ($adminIds as $adminId) {
        if (is_string($adminId) && preg_match('/^[A-Za-z0-9_-]+$/', $adminId)) {
            $admins[] = $adminId;
        }
    }

    if (!in_array('root', $admins, true)) {
        $admins[] = 'root';
    }

    return array_values(array_unique($admins));
};

$ensureUserAssignments = static function (string $instanceId, array $assignedUserIds, array $adminUserIds, array &$users): void {
    $assignedUserIds = array_values(array_unique(array_merge($assignedUserIds, $adminUserIds)));

    foreach ($users as &$user) {
        $userId = (string) ($user['id'] ?? '');
        $instancesList = is_array($user['instances'] ?? null) ? $user['instances'] : [];
        $instancesList = array_values(array_unique(array_filter($instancesList, 'is_string')));

        if (in_array($userId, $assignedUserIds, true) || $userId === 'root') {
            if (!in_array($instanceId, $instancesList, true)) {
                $instancesList[] = $instanceId;
            }
        } else {
            $instancesList = array_values(array_filter($instancesList, static function ($candidate) use ($instanceId): bool {
                return $candidate !== $instanceId;
            }));
        }

        $user['instances'] = $instancesList;
    }
    unset($user);
};

$applyLauncherPatch = static function (string $instanceName, array $launcherPatch) use ($loadLauncherConfigModule): array {
    if (!$loadLauncherConfigModule() || !function_exists('raph_launcher_update_json_payload')) {
        throw new RuntimeException('Launcher configuration module (instances/php/instance_config.php) is unavailable');
    }

    return raph_launcher_update_json_payload($instanceName, $launcherPatch);
};

if ($method === 'GET') {

    $instanceId = (string) ($_GET['id'] ?? '');
    $instances = $syncRegistry(DataStore::loadInstances());

    if ($instanceId !== '') {
        $index = $findIndexById($instances, $instanceId);
        if ($index === null) {
            admin_json_response(['success' => false, 'error' => 'Instance not found'], 404);
        }

        $instance = $instances[$index];

        if (!Permissions::canAccessInstance($currentUser, $instance)) {
            admin_json_response(['success' => false, 'error' => 'Forbidden'], 403);
        }

        admin_require_permission($currentUser, 'instance.view', $instanceId);

        $name = (string) ($instance['name'] ?? '');
        $instance['folder'] = $name;
        $instance['has_folder'] = $folderExists($name);
        $instance['launcher'] = $effectiveLauncher($name);
        if ($instance['has_folder']) {
            $instance['folder_stats'] = $folderStats(rtrim(DataStore::getInstancesRoot(), '/') . '/' . $name);
        }

        admin_json_response(['success' => true, 'instance' => $instance]);
    }

    $visible = [];
    foreach ($instances as $instance) {
        if (!Permissions::canAccessInstance($currentUser, $instance)) {
            continue;
        }

        $name = (string) ($instance['name'] ?? '');
        $instance['folder'] = $name;
        $instance['has_folder'] = $folderExists($name);
        $instance['launcher'] = $effectiveLauncher($name);
        $visible[] = $instance;
    }

    admin_json_response(['success' => true, 'instances' => $visible]);
}

if ($method === 'POST') {
    admin_require_permission($currentUser, 'instance.create');
    admin_require_csrf_for_mutation($method);

    try {
        $name = Validator::instanceName(Validator::requireString($body, 'name', 2, 64));
    } catch (InvalidArgumentException $exception) {
        admin_json_response(['success' => false, 'error' => $exception->getMessage()], 422);
    }

    $instances = $syncRegistry(DataStore::loadInstances());

    foreach ($instances as $existingInstance) {
        if (strtolower((string) ($existingInstance['name'] ?? '')) === strtolower($name)) {
            admin_json_response(['success' => false, 'error' => 'Instance name already exists'], 409);
        }
    }

    $users = DataStore::loadUsers();

    $owner = (string) ($body['owner'] ?? $currentUser['id']);
    if (DataStore::findUserById($users, $owner) === null) {
        admin_json_response(['success' => false, 'error' => 'Owner user does not exist'], 422);
    }

    $createFolder = Validator::boolValue($body['create_folder'] ?? true);
    $folderPath = rtrim(DataStore::getInstancesRoot(), '/') . '/' . $name;

    if ($createFolder && !is_dir($folderPath) && !@mkdir($folderPath, 0750, true) && !is_dir($folderPath)) {
        admin_json_response(['success' => false, 'error' => 'Failed to create instance directory'], 500);
    }

    $instanceId = DataStore::generateId('inst');

    $admins = is_array($body['admins'] ?? null) ? $body['admins'] : [];
    $admins[] = $owner;
    $admins = $normalizeAdmins($admins);

    $assignedUsers = is_array($body['assigned_users'] ?? null) ? $body['assigned_users'] : [];
    $assignedUsers[] = $owner;
    $assignedUsers[] = 'root';

    $newInstance = [
        'id' => $instanceId,
        'name' => $name,
        'owner' => $owner,
        'admins' => $admins,
        'filesystem_path' => str_replace('\\', '/', $folderPath),
        'created_at' => DataStore::nowIso(),
        'permissions' => [
            'read' => true,
            'write' => true,
            'delete' => true,
            'manage' => true,
        ],
        'status' => 'online',
        'settings' => [
            'maintenance' => false,
            'notes' => (string) ($body['notes'] ?? ''),
        ],
        'has_folder' => is_dir($folderPath),
    ];

    $instances[] = $newInstance;
    $ensureUserAssignments($instanceId, $assignedUsers, $admins, $users);

    DataStore::saveInstances($instances);
    DataStore::saveUsers($users);

    // Seed a minimal launcher payload so the instance shows up pre-configured.
    if (is_array($body['launcher'] ?? null)) {
        try {
            $newInstance['launcher'] = $applyLauncherPatch($name, $body['launcher']);
        } catch (Throwable $exception) {
            $newInstance['launcher'] = null;
            $newInstance['launcher_warning'] = $exception->getMessage();
        }
    } else {
        $newInstance['launcher'] = $effectiveLauncher($name);
    }

    admin_json_response(['success' => true, 'instance' => $newInstance], 201);
}

if ($method === 'PUT' || $method === 'PATCH') {
    admin_require_csrf_for_mutation($method);

    $instanceId = (string) ($body['id'] ?? ($_GET['id'] ?? ''));
    if ($instanceId === '') {
        admin_json_response(['success' => false, 'error' => 'Instance id is required'], 422);
    }

    $instances = $syncRegistry(DataStore::loadInstances());
    $index = $findIndexById($instances, $instanceId);
    if ($index === null) {
        admin_json_response(['success' => false, 'error' => 'Instance not found'], 404);
    }

    $instance = $instances[$index];
    $originalInstanceName = (string) ($instance['name'] ?? '');

    if (!Permissions::canAccessInstance($currentUser, $instance)) {
        admin_json_response(['success' => false, 'error' => 'Forbidden'], 403);
    }

    admin_require_permission($currentUser, 'instance.manage', $instanceId);

    $users = DataStore::loadUsers();

    try {
        if (array_key_exists('name', $body)) {
            $newName = Validator::instanceName(Validator::requireString($body, 'name', 2, 64));
            foreach ($instances as $candidateIndex => $candidateInstance) {
                if ($candidateIndex === $index) {
                    continue;
                }

                if (strtolower((string) ($candidateInstance['name'] ?? '')) === strtolower($newName)) {
                    admin_json_response(['success' => false, 'error' => 'Instance name already exists'], 409);
                }
            }

            $instance['name'] = $newName;
        }

        if (array_key_exists('owner', $body)) {
            $owner = Validator::userId($body, 'owner');
            if (DataStore::findUserById($users, $owner) === null) {
                admin_json_response(['success' => false, 'error' => 'Owner user does not exist'], 422);
            }
            $instance['owner'] = $owner;
        }

        if (array_key_exists('status', $body)) {
            $status = strtolower(Validator::requireString($body, 'status', 3, 32));
            if (!in_array($status, ['online', 'offline', 'maintenance', 'unknown'], true)) {
                admin_json_response(['success' => false, 'error' => 'Invalid status value'], 422);
            }
            $instance['status'] = $status;
        }

        if (array_key_exists('permissions', $body) && is_array($body['permissions'])) {
            $instance['permissions'] = [
                'read' => Validator::boolValue($body['permissions']['read'] ?? true),
                'write' => Validator::boolValue($body['permissions']['write'] ?? true),
                'delete' => Validator::boolValue($body['permissions']['delete'] ?? true),
                'manage' => Validator::boolValue($body['permissions']['manage'] ?? true),
            ];
        }

        if (array_key_exists('settings', $body) && is_array($body['settings'])) {
            $currentSettings = is_array($instance['settings'] ?? null) ? $instance['settings'] : [];
            $instance['settings'] = array_merge($currentSettings, $body['settings']);
        }

        $admins = is_array($body['admins'] ?? null) ? $normalizeAdmins($body['admins']) : (is_array($instance['admins'] ?? null) ? $normalizeAdmins($instance['admins']) : ['root']);
        if (($instance['owner'] ?? '') !== '' && !in_array($instance['owner'], $admins, true)) {
            $admins[] = (string) $instance['owner'];
        }
        $instance['admins'] = $normalizeAdmins($admins);

        $assignedUsers = is_array($body['assigned_users'] ?? null) ? $body['assigned_users'] : [];
        $assignedUsers[] = (string) ($instance['owner'] ?? 'root');
        $assignedUsers[] = 'root';

        $ensureUserAssignments($instanceId, $assignedUsers, $instance['admins'], $users);
    } catch (InvalidArgumentException $exception) {
        admin_json_response(['success' => false, 'error' => $exception->getMessage()], 422);
    }

    $instances[$index] = $instance;

    // Rename handling: move the folder (if present) and the legacy payload key.
    $updatedInstanceName = (string) ($instance['name'] ?? '');
    $renameWarnings = [];

    if ($originalInstanceName !== '' && $updatedInstanceName !== '' && $updatedInstanceName !== $originalInstanceName) {
        $oldPath = rtrim(DataStore::getInstancesRoot(), '/') . '/' . $originalInstanceName;
        $newPath = rtrim(DataStore::getInstancesRoot(), '/') . '/' . $updatedInstanceName;

        if (is_dir($oldPath)) {
            if (is_dir($newPath)) {
                $renameWarnings[] = 'A folder named "' . $updatedInstanceName . '" already exists; the old folder was kept untouched.';
            } elseif (!@rename($oldPath, $newPath)) {
                $renameWarnings[] = 'Failed to rename the instance folder on disk. The panel name was updated but the launcher will keep using "' . $originalInstanceName . '".';
            } else {
                $instance['filesystem_path'] = str_replace('\\', '/', $newPath);
                $instances[$index] = $instance;
            }
        }

        try {
            if ($loadLauncherConfigModule() && function_exists('raph_launcher_move_json_key')) {
                raph_launcher_move_json_key($originalInstanceName, $updatedInstanceName);
            }
        } catch (Throwable $exception) {
            $renameWarnings[] = 'Launcher metadata rename failed: ' . $exception->getMessage();
        }
    }

    DataStore::saveInstances($instances);
    DataStore::saveUsers($users);

    // Optional launcher payload patch in the same request.
    $response = ['success' => true, 'instance' => $instance];

    if (is_array($body['launcher'] ?? null)) {
        try {
            $launcher = $applyLauncherPatch($updatedInstanceName, $body['launcher']);
            $response['launcher'] = $launcher;
        } catch (Throwable $exception) {
            $response['launcher_warning'] = $exception->getMessage();
        }
    }

    if ($renameWarnings !== []) {
        $response['warnings'] = $renameWarnings;
    }

    admin_json_response($response);
}

if ($method === 'DELETE') {
    admin_require_csrf_for_mutation($method);

    $settings = DataStore::loadSettings();
    if (($settings['allow_instance_delete'] ?? true) !== true) {
        admin_json_response(['success' => false, 'error' => 'Instance deletion is disabled by system policy'], 403);
    }

    $instanceId = (string) ($body['id'] ?? ($_GET['id'] ?? ''));
    if ($instanceId === '') {
        admin_json_response(['success' => false, 'error' => 'Instance id is required'], 422);
    }

    $instances = DataStore::loadInstances();
    $index = $findIndexById($instances, $instanceId);
    if ($index === null) {
        admin_json_response(['success' => false, 'error' => 'Instance not found'], 404);
    }

    $instance = $instances[$index];

    if (!Permissions::canAccessInstance($currentUser, $instance)) {
        admin_json_response(['success' => false, 'error' => 'Forbidden'], 403);
    }

    admin_require_permission($currentUser, 'instance.delete', $instanceId);

    $users = DataStore::loadUsers();
    $instanceName = (string) ($instance['name'] ?? '');
    $removeFiles = Validator::boolValue($body['remove_files'] ?? false);

    if ($removeFiles) {
        $folderPath = rtrim(DataStore::getInstancesRoot(), '/') . '/' . $instanceName;
        if (is_dir($folderPath)) {
            try {
                FileManager::deleteDirectoryRecursively($folderPath);
            } catch (RuntimeException $exception) {
                admin_json_response(['success' => false, 'error' => 'Failed to remove instance files: ' . $exception->getMessage()], 500);
            }
        }
    }

    array_splice($instances, $index, 1);

    foreach ($users as &$user) {
        $assignedInstances = is_array($user['instances'] ?? null) ? $user['instances'] : [];
        $user['instances'] = array_values(array_filter($assignedInstances, static function ($candidate) use ($instanceId): bool {
            return $candidate !== $instanceId;
        }));

        $instancePermissions = is_array($user['instance_permissions'] ?? null) ? $user['instance_permissions'] : [];
        unset($instancePermissions[$instanceId]);
        $user['instance_permissions'] = $instancePermissions;
    }
    unset($user);

    DataStore::saveInstances($instances);
    DataStore::saveUsers($users);

    // Clean the launcher payload entry so the public list stops advertising it.
    // Only rewrites the legacy file when a dedicated entry exists, using the
    // exact same helpers the save path uses (format stays consistent).
    if ($instanceName !== '' && $loadLauncherConfigModule() && function_exists('raph_launcher_scan_instance_names')) {
        try {
            $legacyMap = raph_launcher_load_legacy_custom_map(raph_launcher_scan_instance_names());
            if (array_key_exists($instanceName, $legacyMap)) {
                unset($legacyMap[$instanceName]);
                raph_launcher_write_legacy_map($legacyMap);
            }
        } catch (Throwable $exception) {
            // Non-fatal: a leftover payload entry without its folder is ignored
            // by the public endpoint because it iterates over real folders.
        }
    }

    admin_json_response(['success' => true, 'removed_files' => $removeFiles]);
}

admin_json_response(['success' => false, 'error' => 'Unsupported request'], 400);
