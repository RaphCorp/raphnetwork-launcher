/* ═══════════════════════════════════════════════════════════
   RaphNetwork Admin Panel — application
   Single-file SPA. All dynamic content is escaped (esc()).
   ═══════════════════════════════════════════════════════════ */
(() => {
    'use strict';

    /* ────────────────────────────────────────────
       State
       ──────────────────────────────────────────── */
    const state = {
        user: null,
        csrf: null,
        section: 'overview',
        overview: null,
        instances: [],
        currentInstanceId: null,
        users: [],
        rolesPayload: null,
        settings: {},
        launcher: { config: null, news: [] },
        fm: { instanceId: null, path: '', writable: false, editorPath: null },
    };

    const SECTION_META = {
        overview: { title: 'Overview', subtitle: 'Launcher & panel dashboard' },
        instances: { title: 'Instances', subtitle: 'What your players download and join' },
        launcher: { title: 'Launcher', subtitle: 'Global configuration & news' },
        users: { title: 'Users', subtitle: 'Panel accounts' },
        permissions: { title: 'Roles & Permissions', subtitle: 'Access control' },
        files: { title: 'File Manager', subtitle: 'Instance files' },
        settings: { title: 'Settings', subtitle: 'System preferences' },
    };

    const $ = (sel, root = document) => root.querySelector(sel);
    const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

    /* ────────────────────────────────────────────
       Small helpers
       ──────────────────────────────────────────── */
    const esc = (value) => String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    const fmtBytes = (bytes) => {
        if (typeof bytes !== 'number' || Number.isNaN(bytes) || bytes < 0) return '—';
        if (bytes === 0) return '0 B';
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
        const value = bytes / (1024 ** i);
        return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
    };

    const fmtDate = (iso) => {
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString(undefined, {
            year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
        });
    };

    const roleLabel = (role) => String(role || 'USER').replace(/_/g, ' ');

    const badge = (kind, text) => `<span class="badge ${esc(kind)}">${esc(text)}</span>`;

    const isRootish = () => {
        const u = state.user;
        if (!u) return false;
        if (Array.isArray(u.permissions) && u.permissions.includes('*')) return true;
        if (u.role === 'SUPER_ADMIN') return true;
        return u.username === 'root' && u.protected === true;
    };

    /* ────────────────────────────────────────────
       API layer
       ──────────────────────────────────────────── */
    async function api(path, options = {}) {
        const opts = { method: options.method || 'GET', headers: {}, credentials: 'same-origin' };

        if (options.body !== undefined) {
            if (options.form) {
                opts.body = options.form;
            } else {
                opts.headers['Content-Type'] = 'application/json';
                opts.body = JSON.stringify(options.body);
            }
        }

        if (opts.method !== 'GET' && state.csrf) {
            opts.headers['X-CSRF-Token'] = state.csrf;
        }

        let response;
        try {
            response = await fetch(path, opts);
        } catch (networkError) {
            throw new Error('Network error — check your connection');
        }

        let payload = null;
        try { payload = await response.json(); } catch (_) { /* non-JSON */ }

        if (response.status === 401) {
            resetToLogin();
            throw new Error(payload?.error || 'Session expired — please sign in again');
        }

        if (!response.ok || payload?.success === false) {
            throw new Error(payload?.error || `Request failed (${response.status})`);
        }

        return payload;
    }

    /* ────────────────────────────────────────────
       Toasts & modals
       ──────────────────────────────────────────── */
    function toast(message, kind = 'info', timeout = 3800) {
        const stack = $('#toastStack');
        if (!stack) return;

        const el = document.createElement('div');
        el.className = `toast ${kind}`;
        el.innerHTML = `<div class="toast-dot"></div><div>${esc(message)}</div>`;
        stack.appendChild(el);

        setTimeout(() => {
            el.classList.add('toast-leaving');
            setTimeout(() => el.remove(), 240);
        }, timeout);
    }

    function openModal({ title, body, footer = '', wide = false }) {
        $('#modalTitle').textContent = title;
        $('#modalBody').innerHTML = body;
        $('#modalFoot').innerHTML = footer;
        $('#modalFoot').style.display = footer ? '' : 'none';
        $('.modal-card').classList.toggle('wide', Boolean(wide));
        $('#modalRoot').classList.remove('hidden');
        $('#modalRoot').setAttribute('aria-hidden', 'false');
    }

    function closeModal() {
        $('#modalRoot').classList.add('hidden');
        $('#modalRoot').setAttribute('aria-hidden', 'true');
        $('#modalBody').innerHTML = '';
        $('#modalFoot').innerHTML = '';
    }

    function confirmDialog({ title = 'Are you sure?', message = '', confirmLabel = 'Confirm', danger = true, wide = false }) {
        return new Promise((resolve) => {
            openModal({
                title,
                wide,
                body: `<p class="muted" style="margin:0 0 6px">${message}</p>`,
                footer: `
                    <button class="btn btn-ghost" data-cancel>Cancel</button>
                    <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-confirm>${esc(confirmLabel)}</button>
                `,
            });

            const root = $('#modalRoot');
            const onDone = (result) => { root.removeEventListener('click', handler); closeModal(); resolve(result); };
            const handler = (e) => {
                if (e.target.closest('[data-confirm]')) onDone(true);
                else if (e.target.closest('[data-cancel]') || e.target.closest('.modal-overlay') || e.target.closest('#modalCloseBtn')) onDone(false);
            };
            root.addEventListener('click', handler);
        });
    }

    /* ────────────────────────────────────────────
       Loading veil
       ──────────────────────────────────────────── */
    let veilCount = 0;
    function veil(show) {
        veilCount = Math.max(0, veilCount + (show ? 1 : -1));
        $('#loadingVeil').classList.toggle('hidden', veilCount === 0);
    }

    /* ────────────────────────────────────────────
       Auth
       ──────────────────────────────────────────── */
    function resetToLogin() {
        state.user = null;
        state.csrf = null;
        $('#adminView').classList.add('hidden');
        $('#loginView').classList.remove('hidden');
        $('#loginError').textContent = '';
    }

    function enterApp(user, csrf) {
        state.user = user;
        state.csrf = csrf;
        $('#loginView').classList.add('hidden');
        $('#adminView').classList.remove('hidden');

        $('#currentUserName').textContent = user.username || 'user';
        $('#currentUserRole').textContent = roleLabel(user.role);
        $('#userAvatar').textContent = (user.username || '?').slice(0, 2);

        applySectionVisibility();
        switchSection(state.section || 'overview');
    }

    async function bootstrapSession() {
        try {
            const me = await api('api/auth.php?action=me');
            if (me.authenticated) {
                enterApp(me.user, me.csrf_token);
            } else {
                resetToLogin();
            }
        } catch (err) {
            resetToLogin();
            if (err.message && !/session expired/i.test(err.message)) toast(err.message, 'error');
        }
    }

    function initLogin() {
        $('#loginForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const form = e.target;
            const errorBox = $('#loginError');
            const submitBtn = $('#loginSubmit');
            errorBox.textContent = '';

            submitBtn.disabled = true;
            submitBtn.textContent = 'Signing in…';
            try {
                const res = await api('api/auth.php?action=login', {
                    method: 'POST',
                    body: {
                        username: form.username.value.trim(),
                        password: form.password.value,
                    },
                });
                form.reset();
                enterApp(res.user, res.csrf_token);
            } catch (err) {
                errorBox.textContent = err.message || 'Sign in failed';
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = 'Sign in';
            }
        });
    }

    function initLogout() {
        $('#logoutBtn').addEventListener('click', async () => {
            try { await api('api/auth.php?action=logout', { method: 'POST' }); } catch (_) { /* ignore */ }
            resetToLogin();
        });
    }

    /* ────────────────────────────────────────────
       Router
       ──────────────────────────────────────────── */
    function hasPermission(permission) {
        const perms = state.user?.permissions || [];
        return perms.includes('*') || perms.includes(permission) || perms.includes(`${permission.split('.')[0]}.*`);
    }

    function applySectionVisibility() {
        const access = {
            overview: true,
            instances: hasPermission('instance.view') || hasPermission('instance.manage') || hasPermission('files.read'),
            launcher: hasPermission('admin.access'),
            users: hasPermission('users.manage'),
            permissions: hasPermission('admin.access'),
            files: hasPermission('files.read') || hasPermission('instance.manage'),
            settings: hasPermission('admin.access'),
        };

        $$('#sidebarNav .nav-item').forEach((btn) => {
            const allowed = access[btn.dataset.section] !== false;
            btn.style.display = allowed ? '' : 'none';
        });

        state.sectionAccess = access;
    }

    function switchSection(section) {
        if (!state.sectionAccess) state.sectionAccess = {};
        if (state.sectionAccess[section] === false) section = 'overview';

        state.section = section;
        $$('#sidebarNav .nav-item').forEach((btn) => btn.classList.toggle('active', btn.dataset.section === section));
        $$('#content .panel').forEach((p) => p.classList.toggle('active', p.id === `section-${section}`));

        const meta = SECTION_META[section] || SECTION_META.overview;
        $('#sectionTitle').textContent = meta.title;
        $('#sectionSubtitle').textContent = meta.subtitle;

        $('#sidebar').classList.remove('open');
        loadSection(section).catch((err) => {
            const panel = $(`#section-${section}`);
            if (panel) panel.innerHTML = `<div class="card empty-state"><div class="big">⚠️</div>${esc(err.message)}</div>`;
        });
    }

    async function loadSection(section) {
        switch (section) {
            case 'overview': await renderOverview(); break;
            case 'instances': await renderInstances(); break;
            case 'launcher': await renderLauncher(); break;
            case 'users': await renderUsers(); break;
            case 'permissions': await renderPermissions(); break;
            case 'files': await renderFilesSection(); break;
            case 'settings': await renderSettings(); break;
        }
    }

    function initRouter() {
        $('#sidebarNav').addEventListener('click', (e) => {
            const btn = e.target.closest('.nav-item');
            if (btn) switchSection(btn.dataset.section);
        });

        $('#sidebarToggle').addEventListener('click', () => $('#sidebar').classList.toggle('open'));

        $('#refreshBtn').addEventListener('click', () => switchSection(state.section));

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') closeModal();
            if (e.key.toLowerCase() === 'r' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                switchSection(state.section);
            }
        });

        // Modal default close wiring
        $('#modalCloseBtn').addEventListener('click', closeModal);
    }

    /* ────────────────────────────────────────────
       Shared components
       ──────────────────────────────────────────── */
    function toggleHtml(id, checked, label) {
        return `
            <label class="toggle">
                <input type="checkbox" id="${esc(id)}" ${checked ? 'checked' : ''}>
                <span class="track"></span>
                <span class="toggle-label">${esc(label)}</span>
            </label>`;
    }

    /**
     * Chip-list editor. Renders into `container`; calls onChange(items) after
     * every add/remove. Controlled re-render keeps source of truth outside.
     */
    function renderChips(container, items, { placeholder = 'Add…', onChange, mono = true, pattern = null, invalidMessage = 'Invalid value' }) {
        const current = Array.isArray(items) ? items.slice() : [];
        container.innerHTML = '';

        const list = document.createElement('div');
        list.className = 'chips';
        if (current.length === 0) {
            list.innerHTML = `<span class="chips-empty">Nothing yet — add an entry below.</span>`;
        }
        current.forEach((item, index) => {
            const chip = document.createElement('span');
            chip.className = 'chip';
            chip.innerHTML = `<span class="${mono ? 'mono' : ''}">${esc(item)}</span>`;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = '✕';
            remove.title = 'Remove';
            remove.addEventListener('click', () => {
                const next = current.slice();
                next.splice(index, 1);
                onChange(next);
            });
            chip.appendChild(remove);
            list.appendChild(chip);
        });
        container.appendChild(list);

        const addRow = document.createElement('div');
        addRow.className = 'chips-add';
        const input = document.createElement('input');
        input.type = 'text';
        input.placeholder = placeholder;
        const add = document.createElement('button');
        add.type = 'button';
        add.className = 'btn btn-sm btn-ghost';
        add.textContent = 'Add';
        addRow.append(input, add);
        container.appendChild(addRow);

        const commit = () => {
            const value = input.value.trim();
            if (!value) return;
            if (pattern && !pattern.test(value)) { toast(invalidMessage, 'error'); return; }
            if (current.includes(value)) { input.value = ''; return; }
            current.push(value);
            onChange(current);
        };

        add.addEventListener('click', commit);
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(); }
        });
    }

    /* ────────────────────────────────────────────
       Section: Overview
       ──────────────────────────────────────────── */
    async function renderOverview() {
        const panel = $('#section-overview');
        panel.innerHTML = '<div class="card empty-state">Loading…</div>';

        const data = await api('api/overview.php');
        state.overview = data.overview;
        const o = data.overview;

        const used = (typeof o.disk.total_bytes === 'number' && typeof o.disk.free_bytes === 'number')
            ? o.disk.total_bytes - o.disk.free_bytes : null;

        const instanceRows = (o.instance_details || []).map((inst) => `
            <tr class="row-click" data-open-instance="${esc(inst.name)}">
                <td><strong>${esc(inst.name)}</strong></td>
                <td>${inst.configured ? badge('success', 'configured') : badge('warning', 'default only')}</td>
                <td>${inst.minecraft_version ? esc(inst.minecraft_version) : '<span class="faint">—</span>'}</td>
                <td>${inst.loader_type ? badge('info', esc(inst.loader_type)) : '<span class="faint">—</span>'}</td>
                <td>${inst.whitelist_active ? badge('neutral', `${inst.whitelist_count} players`) : badge('neutral', 'open')}</td>
                <td>${inst.status_server ? `<span class="mono">${esc(inst.status_server)}</span>` : '<span class="faint">not set</span>'}</td>
            </tr>`).join('');

        panel.innerHTML = `
            ${(o.launcher?.maintenance) ? `<div class="maint-banner">🚧 Launcher maintenance mode is <strong>ON</strong> — players see the maintenance screen. <button class="btn btn-sm btn-ghost" data-goto="launcher" style="margin-left:auto">Change</button></div>` : ''}

            <div class="stat-grid">
                <div class="stat-card accent">
                    <span class="stat-label">Instance folders</span>
                    <span class="stat-value">${o.instance_folders}</span>
                    <span class="stat-sub">${o.instances_visible} visible to you in panel</span>
                </div>
                <div class="stat-card">
                    <span class="stat-label">Panel users</span>
                    <span class="stat-value">${o.users_total}</span>
                    <span class="stat-sub">${o.admins_total} admin${o.admins_total === 1 ? '' : 's'}</span>
                </div>
                <div class="stat-card">
                    <span class="stat-label">Instance storage</span>
                    <span class="stat-value">${fmtBytes(used)}</span>
                    <span class="stat-sub">${fmtBytes(o.disk.free_bytes)} free of ${fmtBytes(o.disk.total_bytes)}</span>
                </div>
                <div class="stat-card">
                    <span class="stat-label">News articles</span>
                    <span class="stat-value">${o.news_total}</span>
                    <span class="stat-sub">${o.launcher?.maintenance ? 'Maintenance ON' : 'Launcher online'}</span>
                </div>
            </div>

            <div class="card">
                <h3 class="card-title">Launcher identity
                    <span class="hint">served from /launcher/config-launcher/config.json</span>
                </h3>
                <div class="form-grid">
                    <div class="field"><span>Online mode</span><input type="text" value="${esc(o.launcher?.online_mode ?? '—')}" disabled></div>
                    <div class="field"><span>Data directory</span><input type="text" value="${esc(o.launcher?.data_directory ?? '—')}" disabled></div>
                    <div class="field"><span>Config module</span>
                        <input type="text" value="${o.launcher?.config_module_available ? 'available' : 'missing (instances/php/instance_config.php)'}" disabled>
                    </div>
                </div>
                <div class="actions-row" style="margin-top:14px">
                    <button class="btn btn-primary btn-sm" data-goto="launcher">Edit launcher config</button>
                    <button class="btn btn-ghost btn-sm" data-goto="instances">Manage instances</button>
                </div>
            </div>

            <div class="card">
                <h3 class="card-title">Instances on the launcher</h3>
                ${o.instance_details.length ? `
                <div class="table-wrap"><table>
                    <thead><tr><th>Name</th><th>Config</th><th>MC version</th><th>Loader</th><th>Access</th><th>Status server</th></tr></thead>
                    <tbody>${instanceRows}</tbody>
                </table></div>` : `<div class="empty-state"><div class="big">📦</div>No instance folders yet.<br>Create your first one in the Instances section.</div>`}
            </div>`;

        panel.querySelectorAll('[data-goto]').forEach((btn) => btn.addEventListener('click', () => switchSection(btn.dataset.goto)));
        panel.querySelectorAll('[data-open-instance]').forEach((row) => {
            row.addEventListener('click', () => {
                state.pendingInstanceName = row.dataset.openInstance;
                switchSection('instances');
            });
        });
    }

    /* ────────────────────────────────────────────
       Section: Instances
       ──────────────────────────────────────────── */
    async function renderInstances() {
        const panel = $('#section-instances');
        panel.innerHTML = '<div class="card empty-state">Loading…</div>';

        const data = await api('api/instances.php');
        state.instances = data.instances || [];

        const canCreate = hasPermission('instance.create');
        const canManage = hasPermission('instance.manage');

        // Resolve which instance to open
        let targetId = state.currentInstanceId;
        if (state.pendingInstanceName) {
            const found = state.instances.find((i) => i.name === state.pendingInstanceName);
            if (found) targetId = found.id;
            state.pendingInstanceName = null;
        }
        if (!targetId || !state.instances.some((i) => i.id === targetId)) {
            targetId = state.instances[0]?.id || null;
        }
        state.currentInstanceId = targetId;

        const listHtml = state.instances.map((inst) => `
            <div class="instance-card ${inst.id === targetId ? 'active' : ''}" data-select="${esc(inst.id)}">
                <div class="name">${esc(inst.name)} ${inst.has_folder ? '' : badge('danger', 'no folder')}</div>
                <div class="meta">
                    ${badge(inst.status === 'online' ? 'success' : inst.status === 'maintenance' ? 'warning' : 'neutral', esc(inst.status || 'unknown'))}
                    <span>${esc(inst.launcher?.loader?.minecraft_version || '—')} ${esc(inst.launcher?.loader?.loader_type || '')}</span>
                </div>
            </div>`).join('');

        panel.innerHTML = `
            <div class="instance-layout">
                <div>
                    <div class="actions-row" style="margin-bottom:12px">
                        <button class="btn btn-primary btn-sm" id="newInstanceBtn" ${canCreate ? '' : 'disabled title="Missing permission: instance.create"'}>+ New instance</button>
                        <button class="btn btn-ghost btn-sm" id="rescanBtn" title="Re-scan instance folders">⟳ Rescan</button>
                    </div>
                    <div class="instance-list">${listHtml || '<div class="empty-state">No instances yet.</div>'}</div>
                </div>
                <div id="instanceDetail"></div>
            </div>`;

        $('#newInstanceBtn')?.addEventListener('click', openCreateInstanceModal);
        $('#rescanBtn')?.addEventListener('click', () => renderInstances());

        panel.querySelectorAll('[data-select]').forEach((card) => {
            card.addEventListener('click', () => {
                state.currentInstanceId = card.dataset.select;
                panel.querySelectorAll('.instance-card').forEach((c) => c.classList.toggle('active', c.dataset.select === state.currentInstanceId));
                renderInstanceDetail();
            });
        });

        await renderInstanceDetail();
    }

    async function renderInstanceDetail() {
        const host = $('#instanceDetail');
        if (!host) return;

        const id = state.currentInstanceId;
        const meta = state.instances.find((i) => i.id === id);

        if (!meta) {
            host.innerHTML = `<div class="card empty-state"><div class="big">📦</div>Select or create an instance.</div>`;
            return;
        }

        veil(true);
        try {
            const detail = await api(`api/instances.php?id=${encodeURIComponent(id)}`);
            const inst = detail.instance;
            state.instances = state.instances.map((i) => (i.id === id ? inst : i));
            drawInstanceDetail(inst);
        } finally {
            veil(false);
        }
    }

    function drawInstanceDetail(inst) {
        const host = $('#instanceDetail');
        if (!host) return;

        const canManage = hasPermission('instance.manage');
        const canDelete = hasPermission('instance.delete');

        host.innerHTML = `
            <div class="card">
                <h3 class="card-title" style="margin-bottom:4px">
                    ${esc(inst.name)} ${inst.has_folder ? badge('success', 'folder') : badge('danger', 'no folder')}
                    <span class="hint">folder: instances/${esc(inst.name)}</span>
                </h3>
                <p class="muted" style="margin:0 0 14px;font-size:12.5px">
                    Everything below is what the launcher downloads and shows for this instance.
                    Saving writes to <span class="mono">instances/php/instances.php</span> — the exact file players' launchers read.
                </p>

                <div class="tabs" data-tabs="instTabs">
                    <button class="tab-btn active" data-tab="launcher">Launcher</button>
                    <button class="tab-btn" data-tab="access">Access</button>
                    <button class="tab-btn" data-tab="files" ${inst.has_folder ? '' : 'disabled'}>Files</button>
                </div>

                <div class="tab-panel active" data-tab-panel="launcher">
                    <div id="instLauncherEditor"></div>
                </div>

                <div class="tab-panel" data-tab-panel="access">
                    <div id="instAccessEditor"></div>
                </div>

                <div class="tab-panel" data-tab-panel="files">
                    <div id="instFileManager"></div>
                </div>
            </div>`;

        // Tabs
        host.querySelectorAll('.tab-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                if (btn.disabled) return;
                host.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
                host.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.dataset.tabPanel === btn.dataset.tab));
                if (btn.dataset.tab === 'files') mountFileManager($('#instFileManager'), inst, { compact: true });
            });
        });

        mountInstanceLauncherEditor($('#instLauncherEditor'), inst, canManage);
        mountInstanceAccessEditor($('#instAccessEditor'), inst, canManage, canDelete);
    }

    /* ── Instance launcher payload editor ── */
    function mountInstanceLauncherEditor(host, inst, canManage) {
        if (!host) return;
        const launcher = inst.launcher;

        if (!launcher) {
            host.innerHTML = `
                <div class="empty-state">
                    <div class="big">⚠️</div>
                    <p>Launcher configuration module unavailable — cannot read or edit this instance's
                    launcher payload (<span class="mono">instances/php/instance_config.php</span> not found).</p>
                    <p class="faint">Instance files can still be managed in the Files tab.</p>
                </div>`;
            return;
        }

        const draft = JSON.parse(JSON.stringify(launcher));
        const named = (key) => `il-${key}`;

        host.innerHTML = `
            <div class="form-grid">
                <label class="field"><span>Minecraft version</span>
                    <input type="text" id="${named('mcv')}" value="${esc(draft.loader.minecraft_version)}" ${canManage ? '' : 'disabled'} class="mono">
                </label>
                <label class="field"><span>Loader type</span>
                    <select id="${named('type')}" ${canManage ? '' : 'disabled'}>
                        ${['vanilla', 'forge', 'fabric', 'quilt', 'neoforge'].map((t) =>
                            `<option value="${t}" ${draft.loader.loader_type === t ? 'selected' : ''}>${t}</option>`).join('')}
                    </select>
                </label>
                <label class="field"><span>Loader version</span>
                    <input type="text" id="${named('lv')}" value="${esc(draft.loader.loader_version)}" ${canManage ? '' : 'disabled'} class="mono"
                        placeholder="latest / specific build">
                    <div class="field-note">Use <span class="mono">latest</span> or an exact build number.</div>
                </label>
            </div>

            <div class="form-grid" style="margin-top:14px">
                <div class="field"><span>File verification</span>
                    ${toggleHtml(named('verify'), draft.verify, 'Verify every file on startup')}
                </div>
                <div class="field"><span>Whitelist</span>
                    ${toggleHtml(named('wlActive'), draft.whitelistActive, 'Only whitelisted players can select this instance')}
                </div>
            </div>

            <div class="field" style="margin-top:14px">
                <span>Ignored paths <span class="faint">(kept on the player's disk when updating)</span></span>
                <div id="${named('ignored')}"></div>
            </div>

            <div class="field">
                <span>Whitelisted players <span class="faint">(exact Minecraft usernames)</span></span>
                <div id="${named('whitelist')}"></div>
            </div>

            <div class="card-title" style="margin:18px 0 10px">Status server <span class="hint">shown in the launcher home</span></div>
            <div class="form-grid">
                <label class="field"><span>Display name</span>
                    <input type="text" id="${named('nsName')}" value="${esc(draft.status.nameServer)}" ${canManage ? '' : 'disabled'}>
                </label>
                <label class="field"><span>Server IP / host</span>
                    <input type="text" id="${named('nsIp')}" value="${esc(draft.status.ip)}" ${canManage ? '' : 'disabled'} class="mono" placeholder="e.g. node1.raphhosting.com">
                </label>
                <label class="field"><span>Port</span>
                    <input type="number" id="${named('nsPort')}" value="${esc(draft.status.port)}" min="1" max="65535" ${canManage ? '' : 'disabled'} class="mono">
                </label>
            </div>

            <div class="card-title" style="margin:18px 0 10px">JVM &amp; game arguments</div>
            <div class="field"><span>JVM arguments</span><div id="${named('jvm')}"></div></div>
            <div class="field"><span>Game arguments</span><div id="${named('game')}"></div></div>

            <div class="actions-row" style="margin-top:18px">
                <button class="btn btn-primary" id="${named('save')}" ${canManage ? '' : 'disabled'}>Save launcher config</button>
                <button class="btn btn-ghost" id="${named('reload')}">Reset</button>
                <span class="faint" style="font-size:12px">Writes go live immediately for every player.</span>
            </div>`;

        const hostIgnored = host.querySelector(`#${named('ignored')}`);
        const hostWhitelist = host.querySelector(`#${named('whitelist')}`);
        const hostJvm = host.querySelector(`#${named('jvm')}`);
        const hostGame = host.querySelector(`#${named('game')}`);

        const drawChips = () => {
            renderChips(hostIgnored, draft.ignored, {
                placeholder: 'e.g. logs, options.txt',
                onChange: (items) => { draft.ignored = items; drawChips(); },
            });
            renderChips(hostWhitelist, draft.whitelist, {
                placeholder: 'e.g. raph_rapide100',
                pattern: /^[A-Za-z0-9_]{1,32}$/,
                invalidMessage: 'Usernames may only contain letters, numbers and underscores (max 32)',
                onChange: (items) => { draft.whitelist = items; drawChips(); },
            });
            renderChips(hostJvm, draft.jvm_args, {
                placeholder: 'e.g. -XX:+UseG1GC',
                onChange: (items) => { draft.jvm_args = items; drawChips(); },
            });
            renderChips(hostGame, draft.game_args, {
                placeholder: 'e.g. --fullscreen',
                onChange: (items) => { draft.game_args = items; drawChips(); },
            });
        };
        drawChips();

        host.querySelector(`#${named('reload')}`).addEventListener('click', () => renderInstanceDetail());

        host.querySelector(`#${named('save')}`).addEventListener('click', async () => {
            const payload = {
                loader: {
                    minecraft_version: host.querySelector(`#${named('mcv')}`).value.trim(),
                    loader_type: host.querySelector(`#${named('type')}`).value,
                    loader_version: host.querySelector(`#${named('lv')}`).value.trim(),
                },
                verify: host.querySelector(`#${named('verify')}`).checked,
                whitelistActive: host.querySelector(`#${named('wlActive')}`).checked,
                ignored: draft.ignored,
                whitelist: draft.whitelist,
                status: {
                    nameServer: host.querySelector(`#${named('nsName')}`).value.trim(),
                    ip: host.querySelector(`#${named('nsIp')}`).value.trim(),
                    port: Number(host.querySelector(`#${named('nsPort')}`).value) || 0,
                },
                jvm_args: draft.jvm_args,
                game_args: draft.game_args,
            };

            veil(true);
            try {
                const res = await api('api/instance_launcher.php', {
                    method: 'PATCH',
                    body: { instance_id: inst.id, launcher: payload },
                });
                toast('Launcher configuration saved — live for players', 'success');
                const refreshed = state.instances.map((i) => (i.id === inst.id ? { ...i, launcher: res.launcher } : i));
                state.instances = refreshed;
                mountInstanceLauncherEditor(host, { ...inst, launcher: res.launcher }, canManage);
            } catch (err) {
                toast(err.message, 'error', 5200);
            } finally {
                veil(false);
            }
        });
    }

    /* ── Instance access editor ── */
    function mountInstanceAccessEditor(host, inst, canManage, canDelete) {
        if (!host) return;

        let users = [];
        let usersLoaded = api('api/users.php').then((res) => { users = res.users || []; }).catch(() => {});

        host.innerHTML = `
            <div class="form-grid">
                <label class="field"><span>Panel status badge</span>
                    <select id="ia-status" ${canManage ? '' : 'disabled'}>
                        ${['online', 'offline', 'maintenance', 'unknown'].map((s) =>
                            `<option value="${s}" ${(inst.status || 'online') === s ? 'selected' : ''}>${s}</option>`).join('')}
                    </select>
                    <div class="field-note">Panel-side label only; it does not change what players see.</div>
                </label>
                <label class="field"><span>Notes</span>
                    <input type="text" id="ia-notes" value="${esc(inst.settings?.notes || '')}" ${canManage ? '' : 'disabled'}>
                </label>
            </div>

            <div class="form-grid" style="margin-top:14px">
                <label class="field"><span>Owner</span>
                    <select id="ia-owner" ${canManage ? '' : 'disabled'}></select>
                </label>
                <label class="field"><span>Instance folder</span>
                    <input type="text" value="${esc(inst.filesystem_path || '')}" disabled class="mono">
                </label>
            </div>

            <div class="field" style="margin-top:14px"><span>Instance administrators</span>
                <div id="ia-admins"></div>
                <div class="field-note">Panel users allowed to manage this instance and its files.</div>
            </div>

            <div class="field"><span>Assigned users</span>
                <div id="ia-assigned"></div>
                <div class="field-note">Panel users with read access to this instance.</div>
            </div>

            ${canManage ? `
            <div class="field" style="margin-top:14px">
                <span>Rename instance <span class="faint">(moves the folder and updates the launcher config)</span></span>
                <div class="chips-add">
                    <input type="text" id="ia-newname" value="${esc(inst.name)}">
                    <button class="btn btn-sm btn-ghost" id="ia-rename">Rename</button>
                </div>
            </div>` : ''}

            <div class="actions-row" style="margin-top:18px">
                <button class="btn btn-primary" id="ia-save" ${canManage ? '' : 'disabled'}>Save access &amp; metadata</button>
                ${canDelete ? `<button class="btn btn-danger" id="ia-delete">Delete instance…</button>` : ''}
            </div>`;

        const ownerSelect = host.querySelector('#ia-owner');
        const adminsHost = host.querySelector('#ia-admins');
        const assignedHost = host.querySelector('#ia-assigned');

        const draft = {
            admins: (inst.admins || []).slice(),
            assigned: [], // filled below with union of users having this instance
            owner: inst.owner || 'root',
        };

        usersLoaded.then(() => {
            if (!host.isConnected) return;

            ownerSelect.innerHTML = users.map((u) =>
                `<option value="${esc(u.id)}" ${u.id === draft.owner ? 'selected' : ''}>${esc(u.username)} (${roleLabel(u.role)})</option>`).join('');

            draft.assigned = users.filter((u) => (u.instances || []).includes(inst.id)).map((u) => u.id);

            const drawPickers = () => {
                renderChips(adminsHost, draft.admins, {
                    placeholder: 'user id or pick below',
                    mono: false,
                    onChange: (items) => { draft.admins = items; drawPickers(); },
                });
                renderChips(assignedHost, draft.assigned, {
                    placeholder: 'user id or pick below',
                    mono: false,
                    onChange: (items) => { draft.assigned = items; drawPickers(); },
                });

                const quick = document.createElement('div');
                quick.style.cssText = 'display:flex;gap:8px;margin-top:8px;flex-wrap:wrap';
                users.forEach((u) => {
                    const chip = document.createElement('button');
                    chip.type = 'button';
                    chip.className = 'role-chip';
                    chip.textContent = `${u.username} → ${draft.admins.includes(u.id) ? 'admin' : draft.assigned.includes(u.id) ? 'assigned' : 'none'}`;
                    chip.addEventListener('click', () => {
                        const nextAdmins = new Set(draft.admins);
                        const nextAssigned = new Set(draft.assigned);
                        if (nextAdmins.has(u.id)) { nextAdmins.delete(u.id); }
                        else if (nextAssigned.has(u.id)) { nextAssigned.delete(u.id); nextAdmins.add(u.id); }
                        else { nextAssigned.add(u.id); }
                        draft.admins = [...nextAdmins];
                        draft.assigned = [...nextAssigned];
                        drawPickers();
                    });
                    quick.appendChild(chip);
                });
                assignedHost.after(quick);
            };
            drawPickers();
        });

        host.querySelector('#ia-rename')?.addEventListener('click', async () => {
            const newName = host.querySelector('#ia-newname').value.trim();
            if (!newName || newName === inst.name) return;
            if (!await confirmDialog({
                title: 'Rename instance',
                message: `Rename <strong>${esc(inst.name)}</strong> to <strong>${esc(newName)}</strong>?<br>
                    The folder <span class="mono">instances/${esc(inst.name)}</span> will be moved and the launcher config updated.`,
                confirmLabel: 'Rename',
                danger: false,
            })) return;

            veil(true);
            try {
                const res = await api('api/instances.php', { method: 'PATCH', body: { id: inst.id, name: newName } });
                (res.warnings || []).forEach((w) => toast(w, 'error', 6000));
                toast('Instance renamed', 'success');
                state.currentInstanceId = inst.id;
                await renderInstances();
            } catch (err) {
                toast(err.message, 'error', 5200);
            } finally {
                veil(false);
            }
        });

        host.querySelector('#ia-save').addEventListener('click', async () => {
            const owner = ownerSelect.value;
            const admins = Array.from(new Set([...draft.admins, owner]));
            veil(true);
            try {
                const res = await api('api/instances.php', {
                    method: 'PATCH',
                    body: {
                        id: inst.id,
                        owner,
                        admins,
                        assigned_users: draft.assigned,
                        status: host.querySelector('#ia-status').value,
                        settings: { notes: host.querySelector('#ia-notes').value },
                    },
                });
                toast('Access settings saved', 'success');
                state.instances = state.instances.map((i) => (i.id === inst.id ? { ...i, ...res.instance } : i));
                await renderInstanceDetail();
            } catch (err) {
                toast(err.message, 'error', 5200);
            } finally {
                veil(false);
            }
        });

        host.querySelector('#ia-delete').addEventListener('click', async () => {
            openDeleteInstanceModal(inst);
        });
    }

    function openCreateInstanceModal() {
        openModal({
            title: 'Create instance',
            body: `
                <label class="field"><span>Instance name</span>
                    <input type="text" id="ci-name" maxlength="64" placeholder="e.g. RaphNetwork Modded">
                    <div class="field-note">Becomes the folder name under <span class="mono">instances/</span> and the name players see.</div>
                </label>
                <label class="toggle" style="margin-bottom:14px">
                    <input type="checkbox" id="ci-folder" checked>
                    <span class="track"></span>
                    <span class="toggle-label">Create the folder on disk</span>
                </label>
                <div class="field"><span>Optional launcher seed</span>
                    <div class="form-grid">
                        <input type="text" id="ci-mcv" placeholder="Minecraft version, e.g. 1.21.1" class="mono">
                        <select id="ci-type">
                            ${['vanilla', 'forge', 'fabric', 'quilt', 'neoforge'].map((t) => `<option value="${t}">${t}</option>`).join('')}
                        </select>
                    </div>
                    <div class="field-note">You can leave this empty and configure it after creation.</div>
                </div>
            `,
            footer: `
                <button class="btn btn-ghost" data-modal-close-btn>Cancel</button>
                <button class="btn btn-primary" id="ci-create">Create instance</button>
            `,
        });

        $('#modalFoot [data-modal-close-btn]').addEventListener('click', closeModal);

        $('#ci-create').addEventListener('click', async () => {
            const instanceName = $('#ci-name').value.trim();
            if (instanceName.length < 2) { toast('Name must be at least 2 characters', 'error'); return; }

            const body = { name: instanceName, create_folder: $('#ci-folder').checked };
            const mcv = $('#ci-mcv').value.trim();
            if (mcv) {
                body.launcher = {
                    loader: { minecraft_version: mcv, loader_type: $('#ci-type').value, loader_version: 'latest' },
                };
            }

            veil(true);
            try {
                const res = await api('api/instances.php', { method: 'POST', body });
                closeModal();
                toast(`Instance "${res.instance.name}" created`, 'success');
                state.currentInstanceId = res.instance.id;
                await renderInstances();
            } catch (err) {
                toast(err.message, 'error', 5200);
            } finally {
                veil(false);
            }
        });

        setTimeout(() => $('#ci-name')?.focus(), 30);
    }

    function openDeleteInstanceModal(inst) {
        openModal({
            title: 'Delete instance',
            body: `
                <p class="muted">This removes <strong>${esc(inst.name)}</strong> from the panel registry and the launcher configuration.
                Player downloads of this instance stop immediately.</p>
                <label class="toggle" style="margin-top:12px">
                    <input type="checkbox" id="di-files">
                    <span class="track"></span>
                    <span class="toggle-label">Also delete the instance folder and all its files</span>
                </label>
                <p class="faint" style="font-size:12px;margin-top:10px">
                    Keep this off if you only want to hide the instance temporarily — the folder will remain on disk.
                </p>
            `,
            footer: `
                <button class="btn btn-ghost" data-modal-close-btn>Cancel</button>
                <button class="btn btn-danger" id="di-confirm">Delete instance</button>
            `,
        });

        $('#modalFoot [data-modal-close-btn]').addEventListener('click', closeModal);

        $('#di-confirm').addEventListener('click', async () => {
            const removeFiles = $('#di-files').checked;
            veil(true);
            try {
                await api('api/instances.php', { method: 'DELETE', body: { id: inst.id, remove_files: removeFiles } });
                closeModal();
                toast('Instance deleted', 'success');
                state.currentInstanceId = null;
                await renderInstances();
            } catch (err) {
                toast(err.message, 'error', 5200);
            } finally {
                veil(false);
            }
        });
    }

    /* ────────────────────────────────────────────
       File manager component
       ──────────────────────────────────────────── */
    async function mountFileManager(host, inst, { compact = false } = {}) {
        if (!host) return;

        state.fm = { instanceId: inst.id, path: '', writable: false, editorPath: null };

        const canWrite = hasPermission('files.write', inst.id) || hasPermission('instance.manage', inst.id);
        const canDelete = hasPermission('files.delete', inst.id) || hasPermission('instance.manage', inst.id);

        host.innerHTML = `
            <div class="fm-toolbar">
                <button class="btn btn-sm btn-ghost" data-fm="up">⬆ Up</button>
                <button class="btn btn-sm btn-ghost" data-fm="reload">⟳ Reload</button>
                ${canWrite ? `
                    <button class="btn btn-sm btn-ghost" data-fm="mkdir">+ Folder</button>
                    <button class="btn btn-sm btn-ghost" data-fm="upload">⬆ Upload files</button>
                ` : ''}
                ${canDelete ? `<button class="btn btn-sm btn-danger" data-fm="delete">🗑 Delete selected</button>` : ''}
                <span class="faint" style="font-size:12px">${esc(inst.name)}</span>
            </div>
            <div class="fm-breadcrumbs" id="fmCrumbs"></div>
            <div class="table-wrap"><table class="fm-table">
                <thead><tr>
                    <th style="width:26px"><input type="checkbox" id="fmSelAll" style="accent-color:var(--accent)"></th>
                    <th>Name</th><th style="width:110px">Size</th><th style="width:170px">Modified</th><th style="width:150px">Actions</th>
                </tr></thead>
                <tbody id="fmRows"><tr><td colspan="5" class="empty-state">Loading…</td></tr></tbody>
            </table></div>
            <input type="file" id="fmFileInput" multiple style="display:none">`;

        const isTextFile = (name) => /\.(txt|json|cfg|conf|ini|yml|yaml|toml|properties|md|log|js|py|sh|bat|css|html|xml|csv|mcmeta|mcmeta\.json)$/i.test(name) || !/\.[a-z0-9]{1,5}$/i.test(name);

        async function refresh() {
            const rows = $('#fmRows', host);
            if (!rows) return;

            veil(true);
            try {
                const res = await api(`api/files.php?action=list&instance_id=${encodeURIComponent(state.fm.instanceId)}&path=${encodeURIComponent(state.fm.path)}`);
                state.fm.writable = res.writable;

                const crumbs = $('#fmCrumbs', host);
                const parts = state.fm.path ? state.fm.path.split('/') : [];
                crumbs.innerHTML = `<a data-goto="">${esc(inst.name)}</a>` + parts.map((p, i) =>
                    `<span class="sep">/</span><a data-goto="${esc(parts.slice(0, i + 1).join('/'))}">${esc(p)}</a>`).join('');

                crumbs.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => {
                    state.fm.path = a.dataset.goto;
                    refresh();
                }));

                if (!res.items.length) {
                    rows.innerHTML = `<tr><td colspan="5" class="empty-state">Empty folder</td></tr>`;
                    return;
                }

                rows.innerHTML = res.items.map((item) => `
                    <tr data-path="${esc(item.path)}" data-type="${item.type}">
                        <td>${canDelete ? `<input type="checkbox" class="fmSel" value="${esc(item.path)}" style="accent-color:var(--accent)">` : ''}</td>
                        <td>
                            <div class="fm-name ${item.type === 'directory' ? 'clickable' : ''}" ${item.type === 'directory' ? `data-goto="${esc(item.path)}"` : ''}>
                                <span class="fm-icon">${item.type === 'directory' ? '📁' : '📄'}</span>${esc(item.name)}
                            </div>
                        </td>
                        <td class="mono">${item.size === null ? '—' : fmtBytes(item.size)}</td>
                        <td class="faint">${fmtDate(item.modified_at)}</td>
                        <td>
                            <div style="display:flex;gap:6px">
                                ${item.type === 'file' && canWrite ? `<button class="btn btn-sm btn-ghost" data-edit="${esc(item.path)}">Edit</button>` : ''}
                                ${/\.zip$/i.test(item.name) && canWrite ? `<button class="btn btn-sm btn-ghost" data-extract="${esc(item.path)}">Extract</button>` : ''}
                                ${canDelete ? `<button class="btn btn-sm btn-ghost" data-del="${esc(item.path)}">🗑</button>` : ''}
                            </div>
                        </td>
                    </tr>`).join('');

                rows.querySelectorAll('[data-goto]').forEach((el) => el.addEventListener('click', () => {
                    state.fm.path = el.dataset.goto;
                    state.fm.editorPath = null;
                    refresh();
                }));

                rows.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => openFileEditor(btn.dataset.edit, refresh)));
                rows.querySelectorAll('[data-extract]').forEach((btn) => btn.addEventListener('click', () => extractArchive(btn.dataset.extract, refresh)));
                rows.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', async () => {
                    if (!await confirmDialog({ title: 'Delete', message: `Delete <strong>${esc(btn.dataset.del)}</strong>? This cannot be undone.`, confirmLabel: 'Delete' })) return;
                    veil(true);
                    try {
                        await api('api/files.php?action=delete', {
                            method: 'DELETE',
                            body: { instance_id: state.fm.instanceId, path: btn.dataset.del },
                        });
                        toast('Deleted', 'success');
                        refresh();
                    } catch (err) { toast(err.message, 'error', 5200); } finally { veil(false); }
                }));
            } catch (err) {
                rows.innerHTML = `<tr><td colspan="5" class="empty-state">${esc(err.message)}</td></tr>`;
            } finally {
                veil(false);
            }
        }

        async function extractArchive(path, done) {
            const destination = path.replace(/\.zip$/i, '');
            if (!await confirmDialog({
                title: 'Extract archive',
                message: `Extract <span class="mono">${esc(path)}</span> into <span class="mono">${esc(destination)}/</span>?`,
                confirmLabel: 'Extract',
                danger: false,
            })) return;

            veil(true);
            try {
                const res = await api('api/files.php?action=extract', {
                    method: 'POST',
                    body: { instance_id: state.fm.instanceId, path, destination },
                });
                toast(`Extracted ${res.extracted} file(s)`, 'success');
                done();
            } catch (err) { toast(err.message, 'error', 5200); } finally { veil(false); }
        }

        async function openFileEditor(path, done) {
            veil(true);
            try {
                const res = await api(`api/files.php?action=read&instance_id=${encodeURIComponent(state.fm.instanceId)}&path=${encodeURIComponent(path)}`);
                openModal({
                    title: `Edit — ${path}`,
                    wide: true,
                    body: `<div class="fm-editor"><textarea id="fmEditorText" spellcheck="false"></textarea></div>`,
                    footer: `
                        <button class="btn btn-ghost" data-modal-close-btn>Cancel</button>
                        <button class="btn btn-primary" id="fmEditorSave">Save file</button>
                    `,
                });
                $('#modalFoot [data-modal-close-btn]').addEventListener('click', closeModal);
                const ta = $('#fmEditorText');
                ta.value = res.content;

                $('#fmEditorSave').addEventListener('click', async () => {
                    veil(true);
                    try {
                        await api('api/files.php?action=write', {
                            method: 'POST',
                            body: { instance_id: state.fm.instanceId, path, content: ta.value },
                        });
                        toast('File saved', 'success');
                        closeModal();
                        done();
                    } catch (err) { toast(err.message, 'error', 5200); } finally { veil(false); }
                });
            } catch (err) {
                toast(err.message, 'error', 5200);
            } finally {
                veil(false);
            }
        }

        host.addEventListener('click', async (e) => {
            const btn = e.target.closest('[data-fm]');
            if (!btn) return;
            const action = btn.dataset.fm;

            if (action === 'reload') refresh();

            if (action === 'up') {
                const parts = state.fm.path.split('/').filter(Boolean);
                parts.pop();
                state.fm.path = parts.join('/');
                refresh();
            }

            if (action === 'mkdir') {
                const name = prompt('New folder name:');
                if (!name) return;
                const target = state.fm.path ? `${state.fm.path}/${name}` : name;
                veil(true);
                try {
                    await api('api/files.php?action=mkdir', { method: 'POST', body: { instance_id: state.fm.instanceId, path: target } });
                    toast('Folder created', 'success');
                    refresh();
                } catch (err) { toast(err.message, 'error', 5200); } finally { veil(false); }
            }

            if (action === 'upload') {
                $('#fmFileInput', host).click();
            }

            if (action === 'delete') {
                const selected = $$('.fmSel:checked', host).map((c) => c.value);
                if (!selected.length) { toast('Select at least one item', 'error'); return; }
                if (!await confirmDialog({
                    title: 'Delete selection',
                    message: `Delete <strong>${selected.length}</strong> item(s)? This cannot be undone.`,
                    confirmLabel: 'Delete',
                })) return;

                veil(true);
                try {
                    await api('api/files.php?action=delete', { method: 'DELETE', body: { instance_id: state.fm.instanceId, paths: selected } });
                    toast('Deleted', 'success');
                    refresh();
                } catch (err) { toast(err.message, 'error', 5200); } finally { veil(false); }
            }
        });

        const fileInput = $('#fmFileInput', host);
        if (fileInput) {
            fileInput.addEventListener('change', async () => {
                if (!fileInput.files.length) return;
                const form = new FormData();
                form.append('action', 'upload');
                form.append('instance_id', state.fm.instanceId);
                form.append('path', state.fm.path);
                Array.from(fileInput.files).forEach((f) => form.append('files[]', f, f.name));

                veil(true);
                try {
                    const res = await fetch('api/files.php?action=upload', {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: { 'X-CSRF-Token': state.csrf || '' },
                        body: form,
                    });
                    const payload = await res.json().catch(() => null);
                    if (!res.ok || payload?.success === false) throw new Error(payload?.error || 'Upload failed');
                    toast(`Uploaded ${payload.uploaded} file(s)`, 'success');
                    refresh();
                } catch (err) { toast(err.message, 'error', 5200); } finally {
                    veil(false);
                    fileInput.value = '';
                }
            });
        }

        $('#fmSelAll', host)?.addEventListener('change', (e) => {
            $$('.fmSel', host).forEach((c) => { c.checked = e.target.checked; });
        });

        refresh();
    }

    /* ────────────────────────────────────────────
       Section: Files (standalone)
       ──────────────────────────────────────────── */
    async function renderFilesSection() {
        const panel = $('#section-files');
        panel.innerHTML = '<div class="card empty-state">Loading…</div>';

        const data = await api('api/instances.php');
        state.instances = data.instances || [];
        const withFolders = state.instances.filter((i) => i.has_folder);

        if (!withFolders.length) {
            panel.innerHTML = `<div class="card empty-state"><div class="big">📂</div>No instance folders available.</div>`;
            return;
        }

        if (!state.fm.instanceId || !withFolders.some((i) => i.id === state.fm.instanceId)) {
            state.fm.instanceId = withFolders[0].id;
        }

        panel.innerHTML = `
            <div class="card">
                <div class="form-grid" style="margin-bottom:14px">
                    <label class="field"><span>Instance</span>
                        <select id="fmInstancePicker">
                            ${withFolders.map((i) => `<option value="${esc(i.id)}" ${i.id === state.fm.instanceId ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}
                        </select>
                    </label>
                </div>
                <div id="fmHost"></div>
            </div>`;

        $('#fmInstancePicker').addEventListener('change', () => {
            state.fm.instanceId = $('#fmInstancePicker').value;
            state.fm.path = '';
            const inst = withFolders.find((i) => i.id === state.fm.instanceId);
            mountFileManager($('#fmHost'), inst);
        });

        const inst = withFolders.find((i) => i.id === state.fm.instanceId);
        await mountFileManager($('#fmHost'), inst);
    }

    /* ────────────────────────────────────────────
       Section: Launcher (global config + news)
       ──────────────────────────────────────────── */
    async function renderLauncher() {
        const panel = $('#section-launcher');
        panel.innerHTML = '<div class="card empty-state">Loading…</div>';

        const data = await api('api/launcher.php');
        state.launcher = data.launcher;
        const canMutate = isRootish();

        const cfg = state.launcher.config || {};

        panel.innerHTML = `
            ${cfg.maintenance ? `<div class="maint-banner">🚧 Maintenance mode is <strong>ON</strong> — the launcher will show the maintenance screen.</div>` : ''}

            <div class="card">
                <h3 class="card-title">Global launcher config <span class="hint">config-launcher/config.json</span></h3>
                <div class="field" style="margin-bottom:14px">
                    ${toggleHtml('lc-maintenance', Boolean(cfg.maintenance), 'Maintenance mode')}
                    <div class="field-note">When enabled, players see the maintenance message instead of the launcher.</div>
                </div>
                <label class="field"><span>Maintenance message <span class="faint">(basic HTML allowed)</span></span>
                    <textarea id="lc-maintmsg" rows="3">${esc(cfg.maintenance_message || '')}</textarea>
                </label>
                <div class="form-grid" style="margin-top:6px">
                    <label class="field"><span>Online / auth URL</span>
                        <input type="text" id="lc-online" value="${esc(cfg.online || '')}" class="mono" placeholder="https://…">
                        <div class="field-note">URL ⇒ AZauth server login. <span class="mono">true/false</span> ⇒ Microsoft/offline login.</div>
                    </label>
                    <label class="field"><span>Microsoft client ID</span>
                        <input type="text" id="lc-clientid" value="${esc(cfg.client_id || '')}" class="mono">
                    </label>
                    <label class="field"><span>Data directory</span>
                        <input type="text" id="lc-datadir" value="${esc(cfg.dataDirectory || '')}" class="mono" placeholder="RaphNetworkLauncher">
                        <div class="field-note">Folder name under AppData where the game files are stored.</div>
                    </label>
                </div>
                <div class="actions-row" style="margin-top:16px">
                    <button class="btn btn-primary" id="lc-save" ${canMutate ? '' : 'disabled title="Only SUPER_ADMIN can modify launcher content"'}>Save config</button>
                    <button class="btn btn-ghost" id="lc-reload">Reset</button>
                </div>
            </div>

            <div class="card">
                <h3 class="card-title">News <span class="hint">shown on the launcher home</span>
                    <span class="spacer"></span>
                    <button class="btn btn-primary btn-sm" id="news-add" ${canMutate ? '' : 'disabled'}>+ New article</button>
                </h3>
                <div id="newsList"></div>
            </div>`;

        $('#lc-reload').addEventListener('click', () => renderLauncher());

        $('#lc-save').addEventListener('click', async () => {
            veil(true);
            try {
                const res = await api('api/launcher.php?action=config', {
                    method: 'PATCH',
                    body: {
                        config: {
                            maintenance: $('#lc-maintenance').checked,
                            maintenance_message: $('#lc-maintmsg').value,
                            online: $('#lc-online').value.trim(),
                            client_id: $('#lc-clientid').value.trim(),
                            dataDirectory: $('#lc-datadir').value.trim(),
                        },
                    },
                });
                state.launcher.config = res.config;
                toast('Launcher config saved', 'success');
                renderLauncher();
            } catch (err) {
                toast(err.message, 'error', 5200);
            } finally {
                veil(false);
            }
        });

        $('#news-add').addEventListener('click', () => openNewsEditor(null));

        drawNewsList(canMutate);
    }

    function drawNewsList(canMutate) {
        const host = $('#newsList');
        if (!host) return;
        const news = state.launcher.news || [];

        if (!news.length) {
            host.innerHTML = `<div class="empty-state"><div class="big">📰</div>No news yet — create the first article.</div>`;
            return;
        }

        host.innerHTML = news.map((item, index) => `
            <div class="news-item">
                <div class="news-body">
                    <div class="news-title">${esc(item.title)}</div>
                    <div class="news-meta">${esc(item.author)} — ${fmtDate(item.publish_date)}</div>
                    <div class="news-content">${esc(item.content)}</div>
                </div>
                <div class="news-actions">
                    <button class="btn btn-sm btn-ghost" data-edit="${index}">Edit</button>
                    <button class="btn btn-sm btn-danger" data-del="${index}">Delete</button>
                </div>
            </div>`).join('');

        host.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => openNewsEditor(Number(btn.dataset.edit))));
        host.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', async () => {
            const item = state.launcher.news[Number(btn.dataset.del)];
            if (!await confirmDialog({ title: 'Delete article', message: `Delete <strong>${esc(item.title)}</strong>?`, confirmLabel: 'Delete' })) return;
            veil(true);
            try {
                const res = await api('api/launcher.php?action=news.delete', { method: 'DELETE', body: { index: Number(btn.dataset.del) } });
                state.launcher.news = res.news;
                toast('Article deleted', 'success');
                drawNewsList(true);
            } catch (err) { toast(err.message, 'error', 5200); } finally { veil(false); }
        }));
    }

    function openNewsEditor(index) {
        const existing = index !== null ? state.launcher.news[index] : null;
        openModal({
            title: existing ? 'Edit article' : 'New article',
            body: `
                <label class="field"><span>Title</span>
                    <input type="text" id="ne-title" maxlength="140" value="${esc(existing?.title || '')}">
                </label>
                <label class="field"><span>Author</span>
                    <input type="text" id="ne-author" maxlength="120" value="${esc(existing?.author || '')}">
                </label>
                <label class="field"><span>Content <span class="faint">(HTML supported by the launcher)</span></span>
                    <textarea id="ne-content" rows="8">${esc(existing?.content || '')}</textarea>
                </label>
                ${existing ? `<label class="field"><span>Publish date</span>
                    <input type="text" id="ne-date" value="${esc(existing.publish_date)}" class="mono">
                    <div class="field-note">ISO date — leave untouched to keep.</div>
                </label>` : ''}
            `,
            footer: `
                <button class="btn btn-ghost" data-modal-close-btn>Cancel</button>
                <button class="btn btn-primary" id="ne-save">${existing ? 'Save article' : 'Publish article'}</button>
            `,
        });

        $('#modalFoot [data-modal-close-btn]').addEventListener('click', closeModal);

        $('#ne-save').addEventListener('click', async () => {
            const item = {
                title: $('#ne-title').value.trim(),
                author: $('#ne-author').value.trim(),
                content: $('#ne-content').value,
            };
            if (existing && $('#ne-date')) item.publish_date = $('#ne-date').value.trim();

            veil(true);
            try {
                let res;
                if (existing) {
                    res = await api('api/launcher.php?action=news.update', { method: 'PATCH', body: { index, item } });
                } else {
                    res = await api('api/launcher.php?action=news.create', { method: 'POST', body: { item } });
                }
                state.launcher.news = res.news;
                closeModal();
                toast(existing ? 'Article updated' : 'Article published', 'success');
                drawNewsList(true);
            } catch (err) {
                toast(err.message, 'error', 5200);
            } finally {
                veil(false);
            }
        });
    }

    /* ────────────────────────────────────────────
       Section: Users
       ──────────────────────────────────────────── */
    async function renderUsers() {
        const panel = $('#section-users');
        panel.innerHTML = '<div class="card empty-state">Loading…</div>';

        const [usersRes, instancesRes] = await Promise.all([
            api('api/users.php'),
            api('api/instances.php'),
        ]);
        state.users = usersRes.users || [];
        state.instances = instancesRes.instances || [];

        const canCreate = hasPermission('users.create');
        const canManage = hasPermission('users.manage');
        const canDelete = hasPermission('users.delete');

        const instanceName = (id) => state.instances.find((i) => i.id === id)?.name || id;

        const rows = state.users.map((u) => `
            <tr>
                <td>
                    <div style="display:flex;align-items:center;gap:10px">
                        <div class="avatar" style="width:30px;height:30px;font-size:11px">${esc(u.username.slice(0, 2))}</div>
                        <div>
                            <strong>${esc(u.username)}</strong>
                            ${u.protected ? badge('info', 'protected') : ''}
                        </div>
                    </div>
                </td>
                <td class="faint">${esc(u.email)}</td>
                <td>${badge('neutral', roleLabel(u.role))}</td>
                <td>${(u.instances || []).length ? (u.instances || []).map((id) => `<span class="badge plain neutral">${esc(instanceName(id))}</span>`).join(' ') : '<span class="faint">—</span>'}</td>
                <td class="faint">${fmtDate(u.created_at)}</td>
                <td>
                    <div style="display:flex;gap:6px">
                        <button class="btn btn-sm btn-ghost" data-edit="${esc(u.id)}" ${canManage || u.id === state.user.id ? '' : 'disabled'}>Edit</button>
                        <button class="btn btn-sm btn-danger" data-del="${esc(u.id)}" ${canDelete && !u.protected && u.id !== state.user.id ? '' : 'disabled'}>🗑</button>
                    </div>
                </td>
            </tr>`).join('');

        panel.innerHTML = `
            <div class="card">
                <h3 class="card-title">Panel accounts
                    <span class="spacer"></span>
                    <button class="btn btn-primary btn-sm" id="user-add" ${canCreate ? '' : 'disabled title="Missing permission: users.create"'}>+ New user</button>
                </h3>
                <div class="table-wrap"><table>
                    <thead><tr><th>User</th><th>Email</th><th>Role</th><th>Instances</th><th>Created</th><th style="width:150px">Actions</th></tr></thead>
                    <tbody>${rows}</tbody>
                </table></div>
            </div>`;

        $('#user-add').addEventListener('click', () => openUserEditor(null));
        panel.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => openUserEditor(btn.dataset.edit)));
        panel.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', async () => {
            const user = state.users.find((u) => u.id === btn.dataset.del);
            if (!await confirmDialog({ title: 'Delete user', message: `Delete <strong>${esc(user.username)}</strong>? This cannot be undone.`, confirmLabel: 'Delete' })) return;
            veil(true);
            try {
                await api('api/users.php', { method: 'DELETE', body: { id: user.id } });
                toast('User deleted', 'success');
                renderUsers();
            } catch (err) { toast(err.message, 'error', 5200); } finally { veil(false); }
        }));
    }

    async function openUserEditor(userId) {
        const user = userId ? state.users.find((u) => u.id === userId) : null;
        const isNew = !user;
        const canPromote = hasPermission('users.delete');

        let roles = state.rolesPayload;
        if (!roles) {
            try { roles = await api('api/permissions.php'); state.rolesPayload = roles; } catch (_) { roles = { roles: {}, builtin_roles: ['SUPER_ADMIN', 'INSTANCE_ADMIN', 'USER'] }; }
        }

        const roleOptions = Object.keys(roles.roles || {}).length ? Object.keys(roles.roles) : roles.builtin_roles;

        const assignedInstances = new Set(user?.instances || []);
        const adminInstances = new Set(
            state.instances.filter((i) => (i.admins || []).includes(user?.id)).map((i) => i.id)
        );

        openModal({
            title: isNew ? 'Create user' : `Edit user — ${user.username}`,
            wide: true,
            body: `
                <div class="form-grid">
                    <label class="field"><span>Username</span>
                        <input type="text" id="ue-username" value="${esc(user?.username || '')}" ${isNew ? '' : 'disabled'}>
                    </label>
                    <label class="field"><span>Email</span>
                        <input type="email" id="ue-email" value="${esc(user?.email || '')}">
                    </label>
                    <label class="field"><span>${isNew ? 'Password' : 'New password (leave empty to keep)'}</span>
                        <input type="password" id="ue-password" ${isNew ? 'required minlength="8"' : 'placeholder="••••••••"'}>
                    </label>
                    <label class="field"><span>Role</span>
                        <select id="ue-role">
                            ${roleOptions.map((r) => `<option value="${esc(r)}" ${user?.role === r ? 'selected' : ''}>${esc(roleLabel(r))}</option>`).join('')}
                        </select>
                    </label>
                </div>

                <div class="field" style="margin-top:14px">
                    <span>Instance access</span>
                    <div id="ue-instances"></div>
                    <div class="field-note">Checked = user can see the instance. "Admin" also allows managing it.</div>
                </div>

                <div class="field">
                    <span>Extra global permissions</span>
                    <div id="ue-perms"></div>
                    <div class="field-note">Additional permissions beyond the role defaults.</div>
                </div>
            `,
            footer: `
                <button class="btn btn-ghost" data-modal-close-btn>Cancel</button>
                <button class="btn btn-primary" id="ue-save">${isNew ? 'Create user' : 'Save user'}</button>
            `,
        });

        $('#modalFoot [data-modal-close-btn]').addEventListener('click', closeModal);

        const instHost = $('#ue-instances');
        const permHost = $('#ue-perms');

        const drawInstanceChecks = () => {
            instHost.innerHTML = state.instances.length ? state.instances.map((i) => `
                <div style="display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid var(--line)">
                    <strong style="min-width:180px">${esc(i.name)}</strong>
                    <label class="toggle" style="gap:8px">
                        <input type="checkbox" class="ue-assigned" data-id="${esc(i.id)}" ${assignedInstances.has(i.id) ? 'checked' : ''}>
                        <span class="track"></span><span class="toggle-label">assigned</span>
                    </label>
                    <label class="toggle" style="gap:8px">
                        <input type="checkbox" class="ue-admin" data-id="${esc(i.id)}" ${adminInstances.has(i.id) ? 'checked' : ''}>
                        <span class="track"></span><span class="toggle-label">admin</span>
                    </label>
                </div>`).join('') : '<p class="faint">No instances exist yet.</p>';

            instHost.querySelectorAll('.ue-assigned').forEach((c) => c.addEventListener('change', () => {
                if (c.checked) assignedInstances.add(c.dataset.id);
                else { assignedInstances.delete(c.dataset.id); adminInstances.delete(c.dataset.id); drawInstanceChecks(); }
            }));
            instHost.querySelectorAll('.ue-admin').forEach((c) => c.addEventListener('change', () => {
                if (c.checked) { adminInstances.add(c.dataset.id); assignedInstances.add(c.dataset.id); }
                else adminInstances.delete(c.dataset.id);
                drawInstanceChecks();
            }));
        };

        let permDraft = new Set(user?.permissions || []);
        const permCatalog = [
            'admin.access', 'instance.create', 'instance.delete', 'instance.manage', 'instance.view',
            'files.read', 'files.write', 'files.delete', 'users.create', 'users.delete', 'users.manage',
        ];
        const drawPermChecks = () => {
            permHost.innerHTML = `<div class="perm-grid">${permCatalog.map((p) => `
                <label class="perm-item"><input type="checkbox" data-perm="${esc(p)}" ${permDraft.has(p) ? 'checked' : ''}>
                <span class="perm-key">${esc(p)}</span></label>`).join('')}</div>`;
            permHost.querySelectorAll('[data-perm]').forEach((c) => c.addEventListener('change', () => {
                if (c.checked) permDraft.add(c.dataset.perm); else permDraft.delete(c.dataset.perm);
            }));
        };

        drawInstanceChecks();
        drawPermChecks();

        $('#ue-save').addEventListener('click', async () => {
            const body = {
                email: $('#ue-email').value.trim(),
                role: $('#ue-role').value,
                instances: [...assignedInstances],
                admin_instance_ids: [...adminInstances],
                permissions: [...permDraft],
            };

            const password = $('#ue-password').value;
            if (password) {
                if (password.length < 8) { toast('Password must be at least 8 characters', 'error'); return; }
                body.password = password;
            }

            veil(true);
            try {
                if (isNew) {
                    body.username = $('#ue-username').value.trim();
                    if (!body.password) { toast('Password is required for a new user', 'error'); veil(false); return; }
                    await api('api/users.php', { method: 'POST', body });
                    toast('User created', 'success');
                } else {
                    await api('api/users.php', { method: 'PATCH', body: { id: userId, ...body } });
                    toast('User saved', 'success');
                }
                closeModal();
                renderUsers();
            } catch (err) {
                toast(err.message, 'error', 5200);
            } finally {
                veil(false);
            }
        });
    }

    /* ────────────────────────────────────────────
       Section: Permissions (roles)
       ──────────────────────────────────────────── */
    async function renderPermissions() {
        const panel = $('#section-permissions');
        panel.innerHTML = '<div class="card empty-state">Loading…</div>';

        const data = await api('api/permissions.php');
        state.rolesPayload = data;

        const isSuper = isRootish();
        const roles = data.roles || {};
        const meta = data.roles_meta || {};
        const catalog = data.permissions || [];

        const roleChips = Object.keys(roles).map((role) => `
            <button class="role-chip" data-role="${esc(role)}">${esc(roleLabel(role))}${meta[role]?.builtin ? '' : ' ✎'}</button>`).join('');

        panel.innerHTML = `
            <div class="card">
                <h3 class="card-title">Roles
                    <span class="spacer"></span>
                    <button class="btn btn-primary btn-sm" id="role-add" ${isSuper ? '' : 'disabled title="Only SUPER_ADMIN can manage roles"'}>+ New role</button>
                </h3>
                <div class="actions-row" id="roleChips" style="margin-bottom:16px">${roleChips}</div>
                <div id="roleEditor"></div>
            </div>`;

        let selectedRole = Object.keys(roles)[0] || null;

        const drawEditor = () => {
            panel.querySelectorAll('#roleChips .role-chip').forEach((c) =>
                c.classList.toggle('active', c.dataset.role === selectedRole));

            const host = $('#roleEditor');
            if (!selectedRole) { host.innerHTML = '<p class="faint">No roles.</p>'; return; }

            const info = meta[selectedRole] || {};
            const editable = isSuper && info.editable !== false;

            host.innerHTML = `
                <div class="card-title" style="margin-bottom:12px">
                    ${esc(roleLabel(selectedRole))}
                    ${info.builtin ? badge('info', 'built-in') : badge('neutral', 'custom')}
                    <span class="spacer"></span>
                    ${isSuper && !info.builtin ? `<button class="btn btn-sm btn-danger" id="role-delete">Delete role</button>` : ''}
                </div>
                <div class="perm-grid" id="rolePerms">${catalog.map((p) => `
                    <label class="perm-item ${editable ? '' : 'faint'}">
                        <input type="checkbox" data-perm="${esc(p)}" ${(roles[selectedRole] || []).includes(p) ? 'checked' : ''} ${editable ? '' : 'disabled'}>
                        <span class="perm-key">${esc(p)}</span>
                    </label>`).join('')}</div>
                <div class="actions-row" style="margin-top:14px">
                    <button class="btn btn-primary" id="role-save" ${editable ? '' : 'disabled title="This role is read-only"'}>Save role</button>
                    <span class="faint" style="font-size:12px">Changes apply to every user with this role.</span>
                </div>`;

            host.querySelectorAll('[data-perm]').forEach((c) => c.addEventListener('change', () => {
                const set = new Set(roles[selectedRole] || []);
                if (c.checked) set.add(c.dataset.perm); else set.delete(c.dataset.perm);
                roles[selectedRole] = [...set];
            }));

            $('#role-save').addEventListener('click', async () => {
                veil(true);
                try {
                    const res = await api('api/permissions.php?action=role.update', {
                        method: 'PATCH',
                        body: { role: selectedRole, permissions: roles[selectedRole] },
                    });
                    state.rolesPayload = res;
                    toast('Role saved', 'success');
                    renderPermissions();
                } catch (err) { toast(err.message, 'error', 5200); } finally { veil(false); }
            });

            $('#role-delete')?.addEventListener('click', async () => {
                if (!await confirmDialog({ title: 'Delete role', message: `Delete role <strong>${esc(roleLabel(selectedRole))}</strong>? Users with it become standard users.`, confirmLabel: 'Delete' })) return;
                veil(true);
                try {
                    const res = await api('api/permissions.php?action=role.delete', { method: 'DELETE', body: { role: selectedRole } });
                    state.rolesPayload = res;
                    selectedRole = Object.keys(res.roles)[0] || null;
                    toast('Role deleted', 'success');
                    renderPermissions();
                } catch (err) { toast(err.message, 'error', 5200); } finally { veil(false); }
            });
        };

        panel.querySelectorAll('#roleChips .role-chip').forEach((chip) => {
            chip.addEventListener('click', () => { selectedRole = chip.dataset.role; drawEditor(); });
        });

        $('#role-add').addEventListener('click', () => {
            openModal({
                title: 'Create role',
                body: `
                    <label class="field"><span>Role name</span>
                        <input type="text" id="rn-name" placeholder="e.g. MODERATOR" style="text-transform:uppercase">
                        <div class="field-note">Uppercase letters, numbers and underscores (3–64 chars).</div>
                    </label>
                    <div class="field"><span>Permissions</span><div id="rn-perms"></div></div>
                `,
                footer: `
                    <button class="btn btn-ghost" data-modal-close-btn>Cancel</button>
                    <button class="btn btn-primary" id="rn-create">Create role</button>
                `,
            });

            $('#modalFoot [data-modal-close-btn]').addEventListener('click', closeModal);

            const draft = new Set();
            const permHost = $('#rn-perms');
            permHost.innerHTML = `<div class="perm-grid">${catalog.map((p) => `
                <label class="perm-item"><input type="checkbox" data-perm="${esc(p)}">
                <span class="perm-key">${esc(p)}</span></label>`).join('')}</div>`;
            permHost.querySelectorAll('[data-perm]').forEach((c) => c.addEventListener('change', () => {
                if (c.checked) draft.add(c.dataset.perm); else draft.delete(c.dataset.perm);
            }));

            $('#rn-create').addEventListener('click', async () => {
                const role = $('#rn-name').value.trim().toUpperCase();
                if (!/^[A-Z][A-Z0-9_]{2,63}$/.test(role)) { toast('Invalid role name', 'error'); return; }
                veil(true);
                try {
                    const res = await api('api/permissions.php?action=role.create', { method: 'POST', body: { role, permissions: [...draft] } });
                    state.rolesPayload = res;
                    closeModal();
                    toast('Role created', 'success');
                    renderPermissions();
                } catch (err) { toast(err.message, 'error', 5200); } finally { veil(false); }
            });
        });

        drawEditor();
    }

    /* ────────────────────────────────────────────
       Section: Settings
       ──────────────────────────────────────────── */
    async function renderSettings() {
        const panel = $('#section-settings');
        panel.innerHTML = '<div class="card empty-state">Loading…</div>';

        const res = await api('api/settings.php');
        state.settings = res.settings;
        const s = state.settings;
        const isSuper = isRootish();

        panel.innerHTML = `
            <div class="card">
                <h3 class="card-title">System settings</h3>
                <label class="field"><span>Site name</span>
                    <input type="text" id="st-name" value="${esc(s.site_name || '')}" ${isSuper ? '' : 'disabled'}>
                </label>
                <div class="form-grid" style="margin-top:10px">
                    <div class="field"><span>Panel maintenance mode</span>
                        ${toggleHtml('st-maintenance', Boolean(s.maintenance_mode), 'Show maintenance state in the panel')}
                    </div>
                    <label class="field"><span>Session timeout (minutes)</span>
                        <input type="number" id="st-timeout" value="${esc(s.session_timeout_minutes ?? 120)}" min="10" max="1440" ${isSuper ? '' : 'disabled'}>
                    </label>
                    <div class="field"><span>Allow instance deletion</span>
                        ${toggleHtml('st-del', Boolean(s.allow_instance_delete), 'Instances can be deleted from the panel')}
                    </div>
                </div>
                <div class="actions-row" style="margin-top:16px">
                    <button class="btn btn-primary" id="st-save" ${isSuper ? '' : 'disabled title="Only SUPER_ADMIN can modify settings"'}>Save settings</button>
                    <span class="faint" style="font-size:12px">Last updated: ${fmtDate(s.updated_at)}</span>
                </div>
            </div>

            <div class="card">
                <h3 class="card-title">Data location</h3>
                <p class="muted" style="margin:0">Panel data (users, roles, settings) is stored as JSON in the admin data directory
                (override with the <span class="mono">ADMIN_DATA_DIR</span> environment variable).
                Instance files live under <span class="mono">${esc(state.overview?.disk?.root || 'instances/')}</span>.</p>
            </div>`;

        $('#st-save').addEventListener('click', async () => {
            veil(true);
            try {
                const res2 = await api('api/settings.php', {
                    method: 'PATCH',
                    body: {
                        site_name: $('#st-name').value.trim(),
                        maintenance_mode: $('#st-maintenance').checked,
                        session_timeout_minutes: Number($('#st-timeout').value) || 120,
                        allow_instance_delete: $('#st-del').checked,
                    },
                });
                state.settings = res2.settings;
                toast('Settings saved', 'success');
            } catch (err) {
                toast(err.message, 'error', 5200);
            } finally {
                veil(false);
            }
        });
    }

    /* ────────────────────────────────────────────
       Boot
       ──────────────────────────────────────────── */
    function init() {
        initLogin();
        initLogout();
        initRouter();
        bootstrapSession();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
