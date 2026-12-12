

import { changePanel, accountSelect, database, Slider, config, setStatus, popup, appdata, setBackground } from '../utils.js'
const { ipcRenderer } = require('electron');
const os = require('os');

class Settings {
    static id = "settings";
    async init(config) {
        this.config = config;
        this.db = new database();
        this.backBTN()
        this.accounts()
        this.ram()
        this.javaPath()
        this.jvmArgs()
        this.resolution()
        this.fullscreen()
        this.launcher()
        this.accent()
    }

    backBTN() {
        let back = document.getElementById('settings-back')
        if (back) back.addEventListener('click', () => changePanel('home'))
    }

    accounts() {
        document.querySelector('.accounts-list').addEventListener('click', async e => {
            let popupAccount = new popup()
            try {
                let id = e.target.id
                if (e.target.classList.contains('account')) {
                    popupAccount.openPopup({
                        title: 'Sign in',
                        content: 'Please wait...',
                        color: 'var(--color)'
                    })

                    if (id == 'add') {
                        document.querySelector('.cancel-home').style.display = 'inline'
                        return changePanel('login')
                    }

                    let account = await this.db.readData('accounts', id);
                    let configClient = await this.setInstance(account);
                    await accountSelect(account);
                    configClient.account_selected = account.ID;
                    return await this.db.updateData('configClient', configClient);
                }

                if (e.target.classList.contains("delete-profile")) {
                    popupAccount.openPopup({
                        title: 'Please wait...',
                        content: 'Please wait...',
                        color: 'var(--color)'
                    })
                    await this.db.deleteData('accounts', id);
                    let deleteProfile = document.getElementById(`${id}`);
                    let accountListElement = document.querySelector('.accounts-list');
                    accountListElement.removeChild(deleteProfile);

                    if (accountListElement.children.length == 1) return changePanel('login');

                    let configClient = await this.db.readData('configClient');

                    if (configClient && configClient.account_selected == id) {
                        let allAccounts = await this.db.readAllData('accounts');
                        if (allAccounts.length) {
                            configClient.account_selected = allAccounts[0].ID
                            accountSelect(allAccounts[0]);
                            let newInstanceSelect = await this.setInstance(allAccounts[0]);
                            configClient.instance_select = newInstanceSelect.instance_select
                        }
                        return await this.db.updateData('configClient', configClient);
                    }
                }
            } catch (err) {
                console.error(err)
            } finally {
                popupAccount.closePopup();
            }
        })
    }

    async setInstance(auth) {
        let configClient = await this.db.readData('configClient')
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
        }
        let instanceSelect = configClient.instance_select
        let instancesList = await config.getInstanceList().catch(err => {
            console.error(err)
            return []
        })

        for (let instance of instancesList) {
            if (instance.whitelistActive) {
                let whitelist = (instance.whitelist || []).find(whitelist => whitelist == auth.name)
                if (whitelist !== auth.name && instance.name == instanceSelect) {
                    let newInstanceSelect = instancesList.find(i => i.whitelistActive == false)
                    if (newInstanceSelect) {
                        configClient.instance_select = newInstanceSelect.name
                        setStatus(newInstanceSelect.status)
                    }
                }
            }
        }
        return configClient
    }

    async ram() {
        let config = await this.db.readData('configClient');
        let totalMem = Math.trunc(os.totalmem() / 1073741824 * 10) / 10;
        let freeMem = Math.trunc(os.freemem() / 1073741824 * 10) / 10;

        document.getElementById("total-ram").textContent = `${totalMem} Go`;
        document.getElementById("free-ram").textContent = `${freeMem} Go`;

        let sliderDiv = document.querySelector(".memory-slider");
        sliderDiv.setAttribute("max", Math.trunc((80 * totalMem) / 100));

        let ram = config?.java_config?.java_memory ? {
            ramMin: config.java_config.java_memory.min,
            ramMax: config.java_config.java_memory.max
        } : { ramMin: "1", ramMax: "2" };

        if (totalMem < ram.ramMin) {
            if (!config) {
                config = { java_config: { java_memory: { min: 1, max: 2 } } };
            } else {
                config.java_config = config.java_config || {};
            }
            config.java_config.java_memory = { min: 1, max: 2 };
            this.db.updateData('configClient', config);
            ram = { ramMin: "1", ramMax: "2" }
        };

        let slider = new Slider(".memory-slider", parseFloat(ram.ramMin), parseFloat(ram.ramMax));

        let minSpan = document.querySelector(".slider-touch-left span");
        let maxSpan = document.querySelector(".slider-touch-right span");

        minSpan.setAttribute("value", `${ram.ramMin} Go`);
        maxSpan.setAttribute("value", `${ram.ramMax} Go`);

        slider.on("change", async (min, max) => {
            let config = await this.db.readData('configClient');
            minSpan.setAttribute("value", `${min} Go`);
            maxSpan.setAttribute("value", `${max} Go`);
            config.java_config = config.java_config || {};
            config.java_config.java_memory = { min: min, max: max };
            this.db.updateData('configClient', config);
        });
    }

    async javaPath() {
        let javaPathText = document.querySelector(".java-path-txt")
        javaPathText.textContent = `${await appdata()}/${process.platform == 'darwin' ? this.config.dataDirectory : `.${this.config.dataDirectory}`}/runtime`;

        let configClient = await this.db.readData('configClient')
        let javaPath = configClient?.java_config?.java_path || 'Use the Java version bundled with the launcher';
        let javaPathInputTxt = document.querySelector(".java-path-input-text");
        let javaPathInputFile = document.querySelector(".java-path-input-file");
        javaPathInputTxt.value = javaPath;

        javaPathInputFile.addEventListener("change", async () => {
            let file = javaPathInputFile.files?.[0]?.path;
            if (!file) return
            let fileName = file.replace(/\.exe$/i, '').split(/[\\/]/).pop().toLowerCase();
            if (fileName !== 'java' && fileName !== 'javaw') {
                alert("The file name must be java or javaw");
                return
            }
            let configClient = await this.db.readData('configClient')
            javaPathInputTxt.value = file;
            configClient.java_config = configClient.java_config || {};
            configClient.java_config.java_path = file
            await this.db.updateData('configClient', configClient);
        });

        document.querySelector(".java-path-set").addEventListener("click", () => {
            javaPathInputFile.value = '';
            javaPathInputFile.click();
        });

        document.querySelector(".java-path-reset").addEventListener("click", async () => {
            let configClient = await this.db.readData('configClient')
            javaPathInputTxt.value = 'Use the Java version bundled with the launcher';
            configClient.java_config = configClient.java_config || {};
            configClient.java_config.java_path = null
            await this.db.updateData('configClient', configClient);
        });
    }

    async resolution() {
        let configClient = await this.db.readData('configClient')
        let resolution = configClient?.game_config?.screen_size || { width: 854, height: 480 };

        let width = document.querySelector(".width-size");
        let height = document.querySelector(".height-size");
        let resolutionReset = document.querySelector(".size-reset");
        let presets = document.querySelectorAll(".res-preset");

        width.value = resolution.width;
        height.value = resolution.height;

        // Highlight the preset matching the current resolution (if any).
        let markPreset = (w, h) => {
            presets.forEach(p => {
                p.classList.toggle('preset-on',
                    Number(p.dataset.w) === Number(w) && Number(p.dataset.h) === Number(h));
            });
        };
        markPreset(width.value, height.value);

        let saveSize = async (w, h) => {
            let configClient = await this.db.readData('configClient')
            configClient.game_config = configClient.game_config || {};
            configClient.game_config.screen_size = configClient.game_config.screen_size || {};
            configClient.game_config.screen_size.width = w;
            configClient.game_config.screen_size.height = h;
            await this.db.updateData('configClient', configClient);
            markPreset(w, h);
        }

        presets.forEach(preset => {
            preset.addEventListener("click", async () => {
                let w = Number(preset.dataset.w);
                let h = Number(preset.dataset.h);
                if (!Number.isFinite(w) || !Number.isFinite(h)) return;
                width.value = w;
                height.value = h;
                await saveSize(w, h);
            })
        })

        width.addEventListener("change", async () => {
            let configClient = await this.db.readData('configClient')
            let value = Number(width.value);
            if (!Number.isFinite(value) || value <= 0) value = 854;
            width.value = value;
            await saveSize(value, Number(height.value) || 480);
        })

        height.addEventListener("change", async () => {
            let configClient = await this.db.readData('configClient')
            let value = Number(height.value);
            if (!Number.isFinite(value) || value <= 0) value = 480;
            height.value = value;
            await saveSize(Number(width.value) || 854, value);
        })

        resolutionReset.addEventListener("click", async () => {
            width.value = 854;
            height.value = 480;
            await saveSize(854, 480);
        })
    }

    // Fullscreen toggle → configClient.game_config.screen_size.fullscreen,
    // forwarded to the game as screen.fullscreen by the home panel.
    async fullscreen() {
        let configClient = await this.db.readData('configClient')
        let toggle = document.getElementById("fullscreen-toggle");
        if (!toggle) return;

        let apply = (on) => {
            toggle.classList.toggle('toggle-on', Boolean(on));
            toggle.setAttribute('aria-checked', on ? 'true' : 'false');
        };
        apply(Boolean(configClient?.game_config?.screen_size?.fullscreen));

        toggle.addEventListener("click", async () => {
            let configClient = await this.db.readData('configClient')
            configClient.game_config = configClient.game_config || {};
            configClient.game_config.screen_size = configClient.game_config.screen_size || {};
            let on = !Boolean(configClient.game_config.screen_size.fullscreen);
            configClient.game_config.screen_size.fullscreen = on;
            await this.db.updateData('configClient', configClient);
            apply(on);
        })
    }

    // Extra JVM arguments → configClient.java_config.extra_jvm_args (a single
    // string, split on whitespace at launch time by the home panel).
    async jvmArgs() {
        let input = document.querySelector(".extra-jvm-args");
        if (!input) return;
        let configClient = await this.db.readData('configClient');
        input.value = configClient?.java_config?.extra_jvm_args || '';

        input.addEventListener("change", async () => {
            let configClient = await this.db.readData('configClient');
            configClient.java_config = configClient.java_config || {};
            // Normalize: trim and collapse repeated whitespace.
            configClient.java_config.extra_jvm_args = String(input.value || '').trim().replace(/\s+/g, ' ');
            input.value = configClient.java_config.extra_jvm_args;
            await this.db.updateData('configClient', configClient);
        })
    }

    // Accent color picker → body[data-accent] + launcher_config.accent.
    async accent() {
        let configClient = await this.db.readData('configClient');
        let accent = configClient?.launcher_config?.accent || 'cyan';
        let swatches = document.querySelectorAll('.accent-swatch');

        let markAccent = (value) => {
            swatches.forEach(s => s.classList.toggle('swatch-on', s.dataset.accent === value));
        };
        markAccent(accent);

        swatches.forEach(swatch => {
            swatch.addEventListener("click", async () => {
                let value = swatch.dataset.accent;
                document.body.dataset.accent = value;
                markAccent(value);

                let configClient = await this.db.readData('configClient');
                configClient.launcher_config = configClient.launcher_config || {};
                configClient.launcher_config.accent = value;
                await this.db.updateData('configClient', configClient);
            })
        })
    }

    async launcher() {
        let configClient = await this.db.readData('configClient');

        let maxDownloadFiles = configClient?.launcher_config?.download_multi || 5;
        let maxDownloadFilesInput = document.querySelector(".max-files");
        let maxDownloadFilesReset = document.querySelector(".max-files-reset");
        maxDownloadFilesInput.value = maxDownloadFiles;

        maxDownloadFilesInput.addEventListener("change", async () => {
            let configClient = await this.db.readData('configClient')
            let value = Number(maxDownloadFilesInput.value);
            if (!Number.isFinite(value) || value < 1) value = 5;
            maxDownloadFilesInput.value = value;
            configClient.launcher_config = configClient.launcher_config || {};
            configClient.launcher_config.download_multi = value;
            await this.db.updateData('configClient', configClient);
        })

        maxDownloadFilesReset.addEventListener("click", async () => {
            let configClient = await this.db.readData('configClient')
            maxDownloadFilesInput.value = 5
            configClient.launcher_config = configClient.launcher_config || {};
            configClient.launcher_config.download_multi = 5;
            await this.db.updateData('configClient', configClient);
        })

        let themeBox = document.querySelector(".theme-box");
        let theme = configClient?.launcher_config?.theme || "auto";

        if (theme == "auto") {
            document.querySelector('.theme-btn-auto').classList.add('active-theme');
        } else if (theme == "dark") {
            document.querySelector('.theme-btn-sombre').classList.add('active-theme');
        } else if (theme == "light") {
            document.querySelector('.theme-btn-clair').classList.add('active-theme');
        }

        themeBox.addEventListener("click", async e => {
            if (e.target.classList.contains('theme-btn')) {
                let activeTheme = document.querySelector('.active-theme');
                if (e.target.classList.contains('active-theme')) return
                activeTheme?.classList.remove('active-theme');

                if (e.target.classList.contains('theme-btn-auto')) {
                    setBackground();
                    theme = "auto";
                    e.target.classList.add('active-theme');
                } else if (e.target.classList.contains('theme-btn-sombre')) {
                    setBackground(true);
                    theme = "dark";
                    e.target.classList.add('active-theme');
                } else if (e.target.classList.contains('theme-btn-clair')) {
                    setBackground(false);
                    theme = "light";
                    e.target.classList.add('active-theme');
                }

                let configClient = await this.db.readData('configClient')
                configClient.launcher_config.theme = theme;
                await this.db.updateData('configClient', configClient);
            }
        })

        let closeBox = document.querySelector(".close-box");
        let closeLauncher = configClient?.launcher_config?.closeLauncher || "close-launcher";

        if (closeLauncher == "close-launcher") {
            document.querySelector('.close-launcher').classList.add('active-close');
        } else if (closeLauncher == "close-all") {
            document.querySelector('.close-all').classList.add('active-close');
        } else if (closeLauncher == "close-none") {
            document.querySelector('.close-none').classList.add('active-close');
        }

        closeBox.addEventListener("click", async e => {
            if (e.target.classList.contains('close-btn')) {
                let activeClose = document.querySelector('.active-close');
                if (e.target.classList.contains('active-close')) return
                activeClose?.classList.remove('active-close');

                let configClient = await this.db.readData('configClient')
                configClient.launcher_config = configClient.launcher_config || {};

                if (e.target.classList.contains('close-launcher')) {
                    e.target.classList.add('active-close');
                    configClient.launcher_config.closeLauncher = "close-launcher";
                    await this.db.updateData('configClient', configClient);
                } else if (e.target.classList.contains('close-all')) {
                    e.target.classList.add('active-close');
                    configClient.launcher_config.closeLauncher = "close-all";
                    await this.db.updateData('configClient', configClient);
                } else if (e.target.classList.contains('close-none')) {
                    e.target.classList.add('active-close');
                    configClient.launcher_config.closeLauncher = "close-none";
                    await this.db.updateData('configClient', configClient);
                }
            }
        })
    }
}
export default Settings;