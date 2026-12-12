<?php

declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';
admin_security_headers();

$currentUser = Auth::currentUser();
$authenticated = $currentUser !== null && Permissions::canAccessAdminPanel($currentUser);

$assetVersion = static function (string $file): string {
    $mtime = @filemtime(__DIR__ . '/' . $file);
    return $mtime !== false ? (string) $mtime : (string) time();
};
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="robots" content="noindex, nofollow">
    <title>RaphNetwork — Admin Panel</title>
    <link rel="stylesheet" href="assets/admin.css?v=<?php echo urlencode($assetVersion('assets/admin.css')); ?>">
</head>
<body>
<div id="app">

    <!-- ════════════════ Login view ════════════════ -->
    <section id="loginView" class="login-view<?php echo $authenticated ? ' hidden' : ''; ?>">
        <div class="login-backdrop" aria-hidden="true"></div>
        <div class="login-card">
            <div class="login-brand">
                <div class="login-logo">RN</div>
                <div>
                    <h1>RaphNetwork</h1>
                    <p>Administration Panel</p>
                </div>
            </div>
            <form id="loginForm" autocomplete="off">
                <label class="field">
                    <span>Username</span>
                    <input type="text" name="username" required minlength="3" maxlength="32"
                           autocomplete="username" placeholder="e.g. root" spellcheck="false">
                </label>
                <label class="field">
                    <span>Password</span>
                    <input type="password" name="password" required minlength="8"
                           autocomplete="current-password" placeholder="••••••••">
                </label>
                <button type="submit" class="btn btn-primary btn-block" id="loginSubmit">Sign in</button>
            </form>
            <div id="loginError" class="login-error" role="alert"></div>
        </div>
    </section>

    <!-- ════════════════ App shell ════════════════ -->
    <section id="adminView" class="admin-shell<?php echo $authenticated ? '' : ' hidden'; ?>">

        <aside class="sidebar" id="sidebar">
            <div class="sidebar-brand">
                <div class="sidebar-logo">RN</div>
                <div class="sidebar-title">
                    <strong>RaphNetwork</strong>
                    <span>Admin Panel</span>
                </div>
            </div>

            <nav class="sidebar-nav" id="sidebarNav" aria-label="Sections">
                <button class="nav-item" data-section="overview">
                    <span class="nav-icon icon-overview"></span><span class="nav-label">Overview</span>
                </button>
                <button class="nav-item" data-section="instances">
                    <span class="nav-icon icon-instances"></span><span class="nav-label">Instances</span>
                </button>
                <button class="nav-item" data-section="launcher">
                    <span class="nav-icon icon-rocket"></span><span class="nav-label">Launcher</span>
                </button>
                <button class="nav-item" data-section="users">
                    <span class="nav-icon icon-users"></span><span class="nav-label">Users</span>
                </button>
                <button class="nav-item" data-section="permissions">
                    <span class="nav-icon icon-shield"></span><span class="nav-label">Roles &amp; Permissions</span>
                </button>
                <button class="nav-item" data-section="files">
                    <span class="nav-icon icon-folder"></span><span class="nav-label">File Manager</span>
                </button>
                <button class="nav-item" data-section="settings">
                    <span class="nav-icon icon-settings"></span><span class="nav-label">Settings</span>
                </button>
            </nav>

            <div class="sidebar-foot">
                <div class="sidebar-user">
                    <div class="avatar" id="userAvatar">?</div>
                    <div class="sidebar-user-meta">
                        <strong id="currentUserName">—</strong>
                        <span id="currentUserRole">—</span>
                    </div>
                </div>
                <button class="btn btn-ghost btn-block" id="logoutBtn">Log out</button>
            </div>
        </aside>

        <div class="main-col">
            <header class="topbar">
                <button class="topbar-burger" id="sidebarToggle" aria-label="Toggle navigation">
                    <span></span><span></span><span></span>
                </button>
                <div class="topbar-title">
                    <h2 id="sectionTitle">Overview</h2>
                    <p id="sectionSubtitle">Dashboard</p>
                </div>
                <div class="topbar-actions">
                    <button class="btn btn-ghost btn-icon" id="refreshBtn" title="Refresh (R)">⟳</button>
                </div>
            </header>

            <main class="content" id="content">
                <section id="section-overview" class="panel active"></section>
                <section id="section-instances" class="panel"></section>
                <section id="section-launcher" class="panel"></section>
                <section id="section-users" class="panel"></section>
                <section id="section-permissions" class="panel"></section>
                <section id="section-files" class="panel"></section>
                <section id="section-settings" class="panel"></section>
            </main>
        </div>
    </section>

    <!-- ════════════════ Modal ════════════════ -->
    <div id="modalRoot" class="modal-root hidden" aria-hidden="true">
        <div class="modal-overlay" data-modal-close="1"></div>
        <div class="modal-card" role="dialog" aria-modal="true">
            <div class="modal-head">
                <h3 id="modalTitle">Dialog</h3>
                <button class="icon-btn" id="modalCloseBtn" type="button" aria-label="Close">✕</button>
            </div>
            <div id="modalBody" class="modal-body"></div>
            <div id="modalFoot" class="modal-foot"></div>
        </div>
    </div>

    <!-- ════════════════ Toasts ════════════════ -->
    <div id="toastStack" class="toast-stack" aria-live="polite"></div>

    <!-- ════════════════ Loading veil ════════════════ -->
    <div id="loadingVeil" class="loading-veil hidden"><div class="spinner"></div></div>
</div>

<script src="assets/admin.js?v=<?php echo urlencode($assetVersion('assets/admin.js')); ?>"></script>
</body>
</html>
