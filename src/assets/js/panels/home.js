
import { config, database, logger, changePanel, appdata, setStatus, pkg, popup } from '../utils.js'

const { Launch, Status } = require('minecraft-java-core')
const { shell, ipcRenderer } = require('electron')

class Home {
    static id = "home";
    async init(config) {
        this.config = config;
        this.db = new database();
        this.lastInstancesList = [];
        this.cardRefs = {};
        this.isLaunching = false;
        this._sessionStart = null;
        this._lastSpeed = null;
        this._lastEta = null;

        this.news()
        this.socialLick()
        this.instancesDeck()

        document.querySelector('.settings-btn').addEventListener('click', e => changePanel('settings'))
        document.querySelector('.play-btn').addEventListener('click', () => this.startGame())

        // Instance deck selection (one listener on the deck container, cards
        // are re-rendered without rebinding).
        document.getElementById('instance-deck').addEventListener('click', e => this.onDeckClick(e))

        // Auto-refresh the server statuses every minute (skipped while a game
        // is launching/running).
        this.statusTimer = setInterval(() => this.refreshStatuses(), 60000)
    }

    async news() {
        let newsElement = document.querySelector('.news-list');
        let news = await config.getNews(this.config).then(res => res).catch(err => false);
        if (news) {
            if (!news.length) {
                let blockNews = document.createElement('div');
                const date = this.getdate(new Date())
                blockNews.classList.add('news-block');
                blockNews.innerHTML = `
                    <div class="news-header">
                        <img class="server-status-icon" src="assets/images/icon/icon.png">
                        <div class="header-text">
                            <div class="title">No news is currently available.</div>
                        </div>
                        <div class="date">
                            <div class="day">${date.day}</div>
                            <div class="month">${date.month}</div>
                        </div>
                    </div>
                    <div class="news-content">
                        <div class="bbWrapper">
                            <p>Follow all the latest server news here.</p>
                        </div>
                    </div>`
                newsElement.appendChild(blockNews);
            } else {
                for (let News of news) {
                    let date = this.getdate(News.publish_date)
                    let blockNews = document.createElement('div');
                    blockNews.classList.add('news-block');
                    const escTitle = this.escapeHtml(News.title)
                    const escAuthor = this.escapeHtml(News.author)
                    blockNews.innerHTML = `
                        <div class="news-header">
                            <img class="server-status-icon" src="assets/images/icon/icon.png">
                            <div class="header-text">
                                <div class="title">${escTitle}</div>
                            </div>
                            <div class="date">
                                <div class="day">${date.day}</div>
                                <div class="month">${date.month}</div>
                            </div>
                        </div>
                        <div class="news-content">
                            <div class="bbWrapper">
                                <p>${News.content.replace(/\n/g, '<br>')}</p>
                                <p class="news-author">Author - <span>${escAuthor}</span></p>
                            </div>
                        </div>`
                    newsElement.appendChild(blockNews);
                }
            }
        } else {
            let blockNews = document.createElement('div');
            const date = this.getdate(new Date())
            blockNews.classList.add('news-block');
            blockNews.innerHTML = `
                <div class="news-header">
                        <img class="server-status-icon" src="assets/images/icon/icon.png">
                        <div class="header-text">
                            <div class="title">Error.</div>
                        </div>
                        <div class="date">
                            <div class="day">${date.day}</div>
                            <div class="month">${date.month}</div>
                        </div>
                    </div>
                    <div class="news-content">
                        <div class="bbWrapper">
                            <p>Unable to reach the news server.<br>Please check your configuration.</p>
                        </div>
                    </div>`
            newsElement.appendChild(blockNews);
        }
    }

    socialLick() {
        let socials = document.querySelectorAll('.social-block')

        socials.forEach(social => {
            social.addEventListener('click', e => {
                // currentTarget so clicks on the icon child still resolve the URL
                let url = e.currentTarget.dataset.url
                if (url) shell.openExternal(url)
            })
        });
    }

    // ═══ Instance deck ═══════════════════════════════════════════

    isInstanceAccessible(instance, auth) {
        if (!instance) return false
        if (!instance.whitelistActive) return true
        return Boolean(auth && Array.isArray(instance.whitelist) && instance.whitelist.includes(auth.name))
    }

    accessibleInstance(instancesList, auth) {
        if (!Array.isArray(instancesList) || instancesList.length === 0) return null
        return instancesList.find(instance => this.isInstanceAccessible(instance, auth)) || null
    }

    async instancesDeck() {
        let configClient = await this.db.readData('configClient')
        let auth = await this.db.readData('accounts', configClient?.account_selected)

        let instancesList = await config.getInstanceList().catch(err => {
            console.error(err)
            new popup().openPopup({
                title: 'Error',
                content: 'Unable to load the instances. Please check your connection and try again.',
                color: 'red',
                options: true
            })
            return []
        })
        this.lastInstancesList = instancesList

        let deck = document.getElementById('instance-deck')

        if (instancesList.length === 0) {
            deck.innerHTML = '<div class="deck-error">No instances are available right now.</div>'
            new popup().openPopup({
                title: 'Error',
                content: 'No instances are currently available.',
                color: 'red',
                options: true
            })
            return
        }

        if (!configClient) {
            configClient = { account_selected: null, instance_select: null, play_stats: {} }
            await this.db.createData('configClient', configClient)
        }        // Restore the saved selection; fall back to the first accessible
        // instance when it is missing or no longer whitelisted.
        let fallbackInstance = this.accessibleInstance(instancesList, auth)
        let currentSelected = instancesList.find(i => i.name == configClient.instance_select)
        let instanceSelect = currentSelected && this.isInstanceAccessible(currentSelected, auth) ? configClient.instance_select : null

        if (!instanceSelect && !fallbackInstance && configClient.instance_select) {
            configClient.instance_select = null
            await this.db.updateData('configClient', configClient)
        }

        if (!instanceSelect && fallbackInstance) {
            configClient.instance_select = fallbackInstance.name
            instanceSelect = fallbackInstance.name
            await this.db.updateData('configClient', configClient)
        }

        deck.innerHTML = ''
        this.cardRefs = {}

        // Instances the account isn't whitelisted on are not rendered at all.
        let visibleInstances = instancesList.filter(instance => this.isInstanceAccessible(instance, auth))

        if (visibleInstances.length === 0) {
            deck.innerHTML = '<div class="deck-error">No instances are available for this account.</div>'
            document.querySelector('.play-bar-instance-name').textContent = 'No instance available'
            return
        }

        for (let instance of visibleInstances) {
            let card = document.createElement('div')
            card.className = `instance-card${instance.name == instanceSelect ? ' card-active' : ''}`
            card.dataset.id = instance.name

            let escName = this.escapeHtml(instance.name)
            let mcVersion = this.escapeHtml(instance.loader?.minecraft_version || '—')
            let loaderRaw = instance.loader?.loader_type && instance.loader.loader_type != 'none' ? String(instance.loader.loader_type) : 'vanilla'
            let loaderType = loaderRaw.charAt(0).toUpperCase() + loaderRaw.slice(1)
            card.innerHTML = `
                <div class="card-top">
                    <div class="card-name" title="${escName}">${escName}</div>
                </div>
                <div class="card-badges">
                    <span class="card-badge card-badge-version">${mcVersion}</span>
                    <span class="card-badge card-badge-loader">${loaderType}</span>
                </div>
                <div class="card-foot">
                    <span class="card-status-dot offline"></span>
                    <span class="card-players">—</span>
                    <span class="card-last-played"></span>
                </div>`

            deck.appendChild(card)

            this.cardRefs[instance.name] = {
                dot: card.querySelector('.card-status-dot'),
                players: card.querySelector('.card-players'),
                last: card.querySelector('.card-last-played')
            }
        }

        // Big status card + per-card statuses + last-played footers.
        let selected = instancesList.find(i => i.name == instanceSelect)
        if (selected) setStatus(selected.status)
        this.refreshCardStatus(instancesList, instanceSelect)
        for (let name of Object.keys(this.cardRefs)) this.updateCardLastPlayed(name)

        // Play bar labels.
        document.querySelector('.play-bar-instance-name').textContent = instanceSelect || 'Select an instance'
    }

    async onDeckClick(e) {
        if (this.isLaunching) return
        let card = e.target.closest('.instance-card')
        if (!card) return
        let name = card.dataset.id
        if (!name) return

        let targetInstance = (this.lastInstancesList || []).find(i => i.name == name)
        if (!targetInstance) return

        let configClient = await this.db.readData('configClient')
        if (!configClient) return
        if (configClient.instance_select == name) return // already selected

        // Re-check whitelist access at selection time (the list may have
        // changed since the deck was rendered).
        let auth = await this.db.readData('accounts', configClient.account_selected)
        if (!this.isInstanceAccessible(targetInstance, auth)) {
            new popup().openPopup({
                title: 'Access denied',
                content: `You no longer have access to ${this.escapeHtml(name)}.`,
                color: 'red',
                options: true
            })
            return
        }

        configClient.instance_select = name
        await this.db.updateData('configClient', configClient)

        document.querySelectorAll('.instance-card.card-active').forEach(el => el.classList.remove('card-active'))
        card.classList.add('card-active')

        document.querySelector('.play-bar-instance-name').textContent = name
        this.setSubtitle('Ready to play')
        await setStatus(targetInstance.status)
    }

    // ═══ Statuses ════════════════════════════════════════════════

    async refreshStatuses() {
        if (this.isLaunching) return
        try {
            let configClient = await this.db.readData('configClient')
            if (!configClient) return

            // Quietly refresh the cached list so the deck stays in sync with
            // the server; keep the old one when the server is unreachable.
            let instancesList = await config.getInstanceList().catch(() => this.lastInstancesList || [])
            if (instancesList.length) this.lastInstancesList = instancesList

            await this.refreshCardStatus(instancesList, configClient.instance_select)

            for (let name of Object.keys(this.cardRefs)) this.updateCardLastPlayed(name)
        } catch (err) {
            console.error(err)
        }
    }

    async refreshCardStatus(instancesList, selectedName) {
        let jobs = []
        for (let instance of instancesList) {
            let refs = this.cardRefs[instance.name]
            if (refs) jobs.push(this.updateCardStatus(instance, refs, selectedName))
        }
        await Promise.allSettled(jobs)
    }

    async updateCardStatus(instance, refs, selectedName) {
        let status = instance.status
        if (!status || !status.ip) {
            refs.dot.classList.remove('online')
            refs.dot.classList.add('offline')
            refs.players.textContent = '—'
            if (instance.name == selectedName) await setStatus(status)
            return
        }

        let res = await new Status(status.ip, status.port).getStatus().catch(() => null)
        let online = Boolean(res && !res.error)
        refs.dot.classList.toggle('online', online)
        refs.dot.classList.toggle('offline', !online)

        if (online) {
            let count = res.playersConnect ? String(res.playersConnect) : '0'
            if (res.playersMax) count = `${res.playersConnect ?? 0}/${res.playersMax}`
            refs.players.textContent = count
        } else {
            refs.players.textContent = '—'
        }

        if (instance.name == selectedName) await setStatus(status)
    }

    // ═══ Launch flow ═════════════════════════════════════════════

    async startGame() {
        if (this.isLaunching) return; // already starting/running
        this.isLaunching = true;
        return this.launchGame().catch(err => {
            console.error(err)
            new popup().openPopup({
                title: 'Error',
                content: `Unable to start the game: ${err?.message ?? err}`,
                color: 'red',
                options: true
            })
            this.finishLaunchUI()
        })
    }

    async launchGame() {
        let launch = new Launch()
        let configClient = await this.db.readData('configClient')
        // Prefer a fresh list; fall back to the cached one when the server is
        // unreachable so a network blip doesn't block launching.
        let instance = await config.getInstanceList().catch(err => {
            console.error(err)
            return this.lastInstancesList || []
        })
        if (instance.length) this.lastInstancesList = instance;
        let authenticator = configClient ? await this.db.readData('accounts', configClient.account_selected) : undefined
        let options = configClient ? instance.find(i => i.name == configClient.instance_select) : undefined
        if (options && !this.isInstanceAccessible(options, authenticator)) options = undefined

        let playInstanceBTN = document.querySelector('.play-instance')
        let infoStartingBOX = document.querySelector('.info-starting-game')
        let infoStarting = document.querySelector(".info-starting-game-text")
        let progressBar = document.querySelector('.progress-bar')

        if (!configClient) {
            configClient = {
                account_selected: null,
                instance_select: null,
                java_config: { java_path: null, java_memory: { min: 2, max: 4 } },
                game_config: { screen_size: { width: 854, height: 480 } },
                launcher_config: { download_multi: 5, theme: 'auto', closeLauncher: 'close-launcher', intelEnabledMac: true },
                play_stats: {}
            }
            await this.db.createData('configClient', configClient)
        } else {
            configClient.java_config = configClient.java_config || { java_path: null, java_memory: { min: 2, max: 4 } }
            configClient.game_config = configClient.game_config || { screen_size: { width: 854, height: 480 } }
            configClient.launcher_config = configClient.launcher_config || { download_multi: 5, theme: 'auto', closeLauncher: 'close-launcher', intelEnabledMac: true }
            configClient.play_stats = configClient.play_stats || {}
        }

        if (!options) {
            new popup().openPopup({
                title: 'Error',
                content: 'No instance selected. Please select an instance and try again.',
                color: 'red',
                options: true
            })
            this.finishLaunchUI()
            return
        }

        if (!authenticator) {
            new popup().openPopup({
                title: 'Error',
                content: 'No account selected. Please sign in before launching the game.',
                color: 'red',
                options: true
            })
            this.finishLaunchUI()
            return
        }

        // Extra JVM arguments set by the player in the settings panel, split
        // on whitespace and appended after the ones provided by the server.
        let extraArgs = String(configClient.java_config.extra_jvm_args || '')
            .trim().split(/\s+/).filter(Boolean)

        let opt = {
            url: options.url,
            authenticator: authenticator,
            timeout: 10000,
            path: `${await appdata()}/${process.platform == 'darwin' ? this.config.dataDirectory : `.${this.config.dataDirectory}`}`,
            instance: options.name,
            version: options.loader.minecraft_version,
            detached: configClient.launcher_config.closeLauncher == "close-all" ? false : true,
            downloadFileMultiple: configClient.launcher_config.download_multi,
            intelEnabledMac: configClient.launcher_config.intelEnabledMac,

            loader: {
                type: options.loader.loader_type,
                build: options.loader.loader_version,
                enable: options.loader.loader_type == 'none' ? false : true
            },

            verify: options.verify,

            ignored: [...options.ignored],

            java: {
                path: configClient.java_config.java_path,
            },

            JVM_ARGS: [
                ...(Array.isArray(options.jvm_args) ? options.jvm_args : []),
                ...extraArgs
            ],
            GAME_ARGS: Array.isArray(options.game_args) ? options.game_args : [],

            screen: {
                width: configClient.game_config.screen_size.width,
                height: configClient.game_config.screen_size.height,
                fullscreen: Boolean(configClient.game_config.screen_size.fullscreen)
            },

            memory: {
                min: `${configClient.java_config.java_memory.min * 1024}M`,
                max: `${configClient.java_config.java_memory.max * 1024}M`
            }
        }

        this._sessionStart = null
        this._lastSpeed = null
        this._lastEta = null

        launch.Launch(opt);

        playInstanceBTN.style.display = "none"
        infoStartingBOX.style.display = "block"
        progressBar.style.display = "";
        this.setSubtitle('Preparing...')
        ipcRenderer.send('main-window-progress-load')

        launch.on('extract', extract => {
            ipcRenderer.send('main-window-progress-load')
            console.log(extract);
        });

        launch.on('progress', (progress, size) => {
            infoStarting.innerHTML = `Downloading ${((progress / size) * 100).toFixed(0)}%`
            ipcRenderer.send('main-window-progress', { progress, size })
            progressBar.value = progress;
            progressBar.max = size;
            this.updateProgressSubtitle()
        });

        launch.on('check', (progress, size) => {
            infoStarting.innerHTML = `Verifying ${((progress / size) * 100).toFixed(0)}%`
            ipcRenderer.send('main-window-progress', { progress, size })
            progressBar.value = progress;
            progressBar.max = size;
            this.updateProgressSubtitle()
        });

        launch.on('estimated', (time) => {
            this._lastEta = time
            this.updateProgressSubtitle()
        })

        launch.on('speed', (speed) => {
            this._lastSpeed = speed
            this.updateProgressSubtitle()
        })

        launch.on('patch', patch => {
            console.log(patch);
            ipcRenderer.send('main-window-progress-load')
            infoStarting.innerHTML = `Patching...`
        });

        launch.on('data', (e) => {
            progressBar.style.display = "none"
            if (configClient.launcher_config.closeLauncher == 'close-launcher') {
                ipcRenderer.send("main-window-hide")
            };
            new logger('Minecraft', '#36b030');
            ipcRenderer.send('main-window-progress-load')
            infoStarting.innerHTML = `Starting...`
            this.setSubtitle('Game running')

            // First game output = the game is actually running: start the
            // playtime session for this instance.
            if (!this._sessionStart) {
                this._sessionStart = Date.now()
                this.recordLaunchStart(configClient, options.name)
            }
            console.log(e);
        })

        launch.on('close', code => {
            if (configClient.launcher_config.closeLauncher == 'close-launcher') {
                ipcRenderer.send("main-window-show")
            };
            if (this._sessionStart) {
                this.recordSessionEnd(configClient, options.name, Date.now() - this._sessionStart)
                this._sessionStart = null
            }
            this.finishLaunchUI()
            console.log('Close');
        });

        launch.on('error', err => {
            let popupError = new popup()

            popupError.openPopup({
                title: 'Error',
                content: err?.error ?? err?.message ?? String(err),
                color: 'red',
                options: true
            })

            if (configClient.launcher_config.closeLauncher == 'close-launcher') {
                ipcRenderer.send("main-window-show")
            };
            if (this._sessionStart) {
                this.recordSessionEnd(configClient, options.name, Date.now() - this._sessionStart)
                this._sessionStart = null
            }
            this.finishLaunchUI()
            console.log(err);
        });
    }

    // Restores the home panel UI and re-enables the play button, whether the
    // launch failed, was refused, or the game was closed.
    finishLaunchUI() {
        this.isLaunching = false;
        this._sessionStart = null;
        this._lastSpeed = null;
        this._lastEta = null;
        ipcRenderer.send('main-window-progress-reset')
        document.querySelector('.info-starting-game').style.display = "none"
        document.querySelector('.play-instance').style.display = "flex"
        document.querySelector('.info-starting-game-text').innerHTML = `Verifying`
        this.setSubtitle('Ready to play')
        let progressBar = document.querySelector('.progress-bar')
        if (progressBar) progressBar.style.display = "";
        new logger(pkg.name, '#7289da');
    }

    // ═══ Playtime tracking ═══════════════════════════════════════

    async recordLaunchStart(configClient, instanceName) {
        try {
            configClient.play_stats = configClient.play_stats || {}
            let stats = configClient.play_stats[instanceName] || { last_played: 0, seconds: 0, launches: 0 }
            stats.launches = (stats.launches || 0) + 1
            stats.last_played = Date.now()
            configClient.play_stats[instanceName] = stats
            await this.db.updateData('configClient', configClient)
        } catch (err) {
            console.error(err)
        }
    }

    async recordSessionEnd(configClient, instanceName, elapsedMs) {
        try {
            let seconds = Math.max(0, Math.round(elapsedMs / 1000))
            configClient.play_stats = configClient.play_stats || {}
            let stats = configClient.play_stats[instanceName] || { last_played: 0, seconds: 0, launches: 0 }
            stats.seconds = (stats.seconds || 0) + seconds
            stats.last_played = Date.now()
            configClient.play_stats[instanceName] = stats
            await this.db.updateData('configClient', configClient)
            this.updateCardLastPlayed(instanceName)
        } catch (err) {
            console.error(err)
        }
    }

    async updateCardLastPlayed(instanceName) {
        try {
            let refs = this.cardRefs[instanceName]
            if (!refs) return
            let configClient = await this.db.readData('configClient')
            let stats = configClient?.play_stats?.[instanceName]
            if (!stats || !stats.last_played) {
                refs.last.textContent = 'Never played'
                return
            }
            let total = stats.seconds ? ` · ${this.formatDuration(stats.seconds)} total` : ''
            refs.last.textContent = `Last played ${this.formatRelative(stats.last_played)}${total}`
        } catch (err) {
            console.error(err)
        }
    }

    // ═══ Formatting helpers ══════════════════════════════════════

    setSubtitle(text) {
        let el = document.querySelector('.play-bar-subtitle')
        if (el) el.textContent = text
    }

    updateProgressSubtitle() {
        let parts = []
        if (Number.isFinite(this._lastSpeed) && this._lastSpeed > 0) {
            parts.push(`${(this._lastSpeed / 1048576).toFixed(1)} MB/s`)
        }
        let eta = this.formatEta(this._lastEta)
        if (eta) parts.push(`ETA ${eta}`)
        if (parts.length) this.setSubtitle(parts.join(' · '))
    }

    formatEta(seconds) {
        if (!Number.isFinite(seconds) || seconds <= 0) return null
        let hours = Math.floor(seconds / 3600)
        let minutes = Math.floor((seconds - hours * 3600) / 60)
        let rest = Math.floor(seconds - hours * 3600 - minutes * 60)
        if (hours > 0) return `${hours}h ${minutes}m`
        if (minutes > 0) return `${minutes}m ${rest}s`
        return `${rest}s`
    }

    formatRelative(timestamp) {
        let diff = Date.now() - timestamp
        let minutes = Math.floor(diff / 60000)
        if (minutes < 1) return 'just now'
        if (minutes < 60) return `${minutes}m ago`
        let hours = Math.floor(minutes / 60)
        if (hours < 24) return `${hours}h ago`
        let days = Math.floor(hours / 24)
        if (days < 30) return `${days}d ago`
        return new Date(timestamp).toLocaleDateString()
    }

    formatDuration(seconds) {
        let hours = Math.floor(seconds / 3600)
        let minutes = Math.round((seconds - hours * 3600) / 60)
        if (hours > 0) return minutes ? `${hours}h ${minutes}m` : `${hours}h`
        return `${minutes}m`
    }

    getdate(e) {
        let date = new Date(e)
        let year = date.getFullYear()
        let month = date.getMonth() + 1
        let day = date.getDate()
        let allMonth = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
        return { year: year, month: allMonth[month - 1], day: day }
    }

    escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;')
    }
}
export default Home;
