// ==UserScript==
// @name         Enhanced Fortnite.gg
// @namespace    https://fortnite.gg/
// @version      0.10.0
// @description  Fortnite.gg locker tools and Fortnite.com free-item shop controls
// @author       scworch
// @updateURL    https://raw.githubusercontent.com/Scworch/EnhancedFNGG/main/EnhancedFNGG.user.js
// @downloadURL  https://raw.githubusercontent.com/Scworch/EnhancedFNGG/main/EnhancedFNGG.user.js
// @match        https://fortnite.gg/*
// @match        https://www.fortnite.com/item-shop*
// @run-at       document-idle
// @sandbox      raw
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    const DATA_VERSION = 1;
    const DATA_PREFIX = 'enhanced-fngg:data:v1:';
    const SETTINGS_KEY = 'enhanced-fngg:settings:v1';
    const ACTIVE_LOCKER_KEY = 'enhanced-fngg:active-locker:v1';
    const CATEGORY_ORDER = [
        'Outfits', 'Emotes', 'Pickaxes', 'Back Blings', 'Gliders', 'Sidekicks', 'Kicks',
        'Wraps', 'Loading Screens', 'Music', 'Contrails', 'Sprays', 'Emojis', 'Banners',
        'Bundles', 'Cars', 'Decals', 'Wheels', 'Jam Tracks', 'Basses', 'Drums', 'Guitars',
        'Keytars', 'Microphones', 'Auras', 'Builds', 'Decors', 'Trails', 'Boosts', 'Toys',
        'Other', 'Uncategorized'
    ];
    const DEFAULT_SETTINGS = {
        shop: true,
        advanced: false,
        hideTracked: false,
        statistics: true
    };
    const REQUEST_TIMEOUT_MS = 15000;
    const REQUEST_DELAY_MS = 700;
    const MAX_ATTEMPTS = 3;
    const MAX_RETRY_AFTER_MS = 10 * 60 * 1000;

    let settings = readSettings();
    let renderTimer = 0;
    let lastRoute = '';
    let toastTimer = 0;
    let queueRunning = false;
    let metadataBackfillRunning = false;
    let metadataBackfillKey = '';
    let metadataBackfillProgress = null;
    let lockerRange = {
        selecting: false,
        firstId: null,
        lastId: null,
        ids: []
    };
    let lockerRangeProgress = null;

    function currentLockerKey() {
        let lockerId = localStorage.getItem(ACTIVE_LOCKER_KEY);
        if (/^\/locker\/?$/.test(location.pathname)) {
            const routeLockerId = new URLSearchParams(location.search).get('id');
            if (routeLockerId) {
                lockerId = routeLockerId;
                localStorage.setItem(ACTIVE_LOCKER_KEY, lockerId);
            }
        }
        if (lockerId) {
            migrateAccountData(lockerId);
            return `id:${lockerId}`;
        }
        return 'current-account';
    }

    function storageKeyFor(lockerKey) {
        return DATA_PREFIX + encodeURIComponent(lockerKey);
    }

    function dataStorageKey() {
        return storageKeyFor(currentLockerKey());
    }

    function migrateAccountData(lockerId) {
        const accountKey = storageKeyFor('current-account');
        const lockerKey = storageKeyFor(`id:${lockerId}`);
        const accountRaw = localStorage.getItem(accountKey);
        if (!accountRaw) return;

        const accountData = JSON.parse(accountRaw);
        if (!accountData || accountData.version !== DATA_VERSION || !accountData.entries) {
            throw new Error('Stored extension data has an unsupported format.');
        }

        const lockerRaw = localStorage.getItem(lockerKey);
        const lockerData = lockerRaw ? JSON.parse(lockerRaw) : emptyData();
        if (!lockerData || lockerData.version !== DATA_VERSION || !lockerData.entries) {
            throw new Error('Stored locker data has an unsupported format.');
        }

        lockerData.entries = { ...accountData.entries, ...lockerData.entries };
        if (!lockerData.operation && accountData.operation) {
            lockerData.operation = accountData.operation;
        }
        localStorage.setItem(lockerKey, JSON.stringify(lockerData));
        localStorage.removeItem(accountKey);
    }

    function emptyData() {
        return {
            version: DATA_VERSION,
            entries: {},
            operation: null
        };
    }

    function readData() {
        const raw = localStorage.getItem(dataStorageKey());
        if (!raw) return emptyData();

        const data = JSON.parse(raw);
        if (
            !data ||
            data.version !== DATA_VERSION ||
            !data.entries ||
            typeof data.entries !== 'object' ||
            (data.operation !== null && typeof data.operation !== 'object')
        ) {
            throw new Error('Stored extension data has an unsupported format.');
        }
        return data;
    }

    function writeData(data) {
        data.version = DATA_VERSION;
        localStorage.setItem(dataStorageKey(), JSON.stringify(data));
    }

    function readSettings() {
        try {
            const raw = localStorage.getItem(SETTINGS_KEY);
            if (!raw) return { ...DEFAULT_SETTINGS };
            const value = JSON.parse(raw);
            return {
                shop: value.shop !== false,
                advanced: value.advanced === true,
                hideTracked: value.hideTracked === true,
                statistics: value.statistics !== false
            };
        } catch (error) {
            console.error('[Enhanced Fortnite.gg] Could not read settings.', error);
            return { ...DEFAULT_SETTINGS };
        }
    }

    function saveSettings() {
        try {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
        } catch (error) {
            notify('Could not save extension settings in this browser.');
            console.error('[Enhanced Fortnite.gg] Could not save settings.', error);
        }
    }

    function notify(message, type) {
        let toast = document.querySelector('.enhanced-fngg-toast');
        if (!toast) {
            toast = document.createElement('div');
            toast.className = 'enhanced-fngg-toast';
            toast.setAttribute('role', 'status');
            document.body.appendChild(toast);
        }
        toast.textContent = message;
        toast.dataset.type = type || 'info';
        toast.classList.add('visible');
        window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => toast.classList.remove('visible'), 5000);
    }

    function installStyles() {
        let style = document.getElementById('enhanced-fngg-styles');
        if (!style) {
            style = document.createElement('style');
            style.id = 'enhanced-fngg-styles';
            document.head.appendChild(style);
        }
        const css = `
            .enhanced-fngg-settings-wrap {
                position: relative;
                display: inline-flex;
                align-items: center;
            }
            .enhanced-fngg-settings-button {
                border: 0;
                background: transparent;
                color: inherit;
                cursor: pointer;
            }
            .enhanced-fngg-panel {
                position: fixed;
                z-index: 2147483647;
                width: min(300px, calc(100vw - 24px));
                box-sizing: border-box;
                padding: 14px;
                color: #f1f1f1;
                background: rgba(18, 22, 32, .98);
                border: 1px solid rgba(255, 255, 255, .16);
                border-radius: 6px;
                box-shadow: 0 8px 26px rgba(0, 0, 0, .35);
                font-family: inherit;
                font-size: 14px;
                line-height: 1.4;
            }
            .enhanced-fngg-panel[hidden] { display: none; }
            .enhanced-fngg-panel-title {
                margin: 0 0 10px;
                font-size: 15px;
                font-weight: 600;
            }
            .enhanced-fngg-setting {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 12px;
                padding: 8px 0;
                border-top: 1px solid rgba(255, 255, 255, .1);
                cursor: pointer;
            }
            .enhanced-fngg-setting input { accent-color: #54d9ff; }
            .enhanced-fngg-tools {
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: flex-start;
                gap: 8px;
                width: 100%;
                box-sizing: border-box;
                margin: 12px auto;
            }
            .enhanced-fngg-tools > .button {
                align-self: center;
                margin: 0;
                cursor: pointer;
            }
            .enhanced-fngg-tools .button:disabled,
            .enhanced-fngg-add-free[aria-disabled="true"] {
                cursor: not-allowed;
                opacity: .55;
            }
            .enhanced-fngg-owned-row {
                width: min(282px, 100%);
                margin: 8px auto 0;
            }
            .enhanced-fngg-owned-row > .item-add-my-btn.enhanced-fngg-add-free,
            .enhanced-fngg-owned-row > .item-del-my-btn.enhanced-fngg-add-free {
                display: block !important;
                width: 282px !important;
                max-width: 100% !important;
                margin: 0 !important;
                box-sizing: border-box !important;
                text-align: center;
            }
            .enhanced-fngg-owned-row > .enhanced-fngg-add-free::before {
                vertical-align: -7px;
            }
            .item-icon.enhanced-fngg-has-add { position: relative; }
            .enhanced-fngg-locker-add {
                position: absolute;
                z-index: 4;
                top: 10px;
                right: 5px;
                display: flex !important;
                width: 36px !important;
                min-width: 36px !important;
                height: 36px !important;
                padding: 0 !important;
                align-items: center;
                justify-content: center;
                box-sizing: border-box;
                appearance: none !important;
                -webkit-appearance: none !important;
                border: 1px solid rgba(32, 38, 45, .2) !important;
                border-radius: 50% !important;
                background: linear-gradient(145deg, #fff, #e9edf0) !important;
                cursor: pointer;
                box-shadow: 0 2px 6px rgba(0, 0, 0, .4), inset 0 1px 1px rgba(255, 255, 255, .9);
                transition: transform .12s ease, box-shadow .12s ease, background .12s ease;
            }
            .enhanced-fngg-locker-add.is-added {
                border-color: rgba(238, 66, 69, .55) !important;
                background: linear-gradient(145deg, #fff8f8, #f8dddd) !important;
            }
            .enhanced-fngg-locker-add:not(.is-added) {
                border-color: rgba(59, 165, 93, .45) !important;
                background: linear-gradient(145deg, #f8fff9, #dff3e4) !important;
            }
            .enhanced-fngg-locker-add:hover:not(:disabled) {
                transform: scale(1.08);
                box-shadow: 0 3px 8px rgba(0, 0, 0, .48), inset 0 1px 1px rgba(255, 255, 255, .95);
            }
            .enhanced-fngg-locker-add::before {
                width: 20px;
                height: 20px;
                margin: 0 !important;
                vertical-align: 0 !important;
                flex: 0 0 20px;
                background-size: contain !important;
            }
            .item-icon.enhanced-fngg-has-add .item-add-my .item-add-my-btn[data-type="locker"],
            .item-icon.enhanced-fngg-has-add .item-add-my .item-del-my-btn[data-type="locker"] {
                display: none !important;
            }
            .enhanced-fngg-locker-add:disabled { cursor: not-allowed; opacity: .65; }
            .item-icon.enhanced-fngg-hidden-tracked { display: none !important; }
            .enhanced-fngg-lazyload-spacer {
                display: block !important;
                width: 100% !important;
                min-height: 0 !important;
                padding: 0 !important;
                border: 0 !important;
                visibility: hidden !important;
                pointer-events: none !important;
            }
            .enhanced-fngg-hide-tracked {
                display: inline-flex;
                align-items: center;
                gap: 7px;
                cursor: pointer;
                font-size: 13px;
            }
            .enhanced-fngg-hide-tracked input { accent-color: #54d9ff; }
            .item-icon.enhanced-fngg-range-selected {
                outline: 3px solid #ffd54a !important;
                outline-offset: 2px;
                z-index: 3;
            }
            .enhanced-fngg-range-bar {
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                justify-content: center;
                gap: 8px;
                margin: 12px 0;
                padding: 10px 12px;
                border: 1px solid rgba(255, 213, 74, .55);
                border-radius: 5px;
                background: rgba(255, 213, 74, .08);
            }
            .enhanced-fngg-range-status {
                flex: 1 1 100%;
                text-align: center;
                font-size: 13px;
            }
            .enhanced-fngg-range-bar .button { cursor: pointer; }
            .enhanced-fngg-range-bar .button:disabled { cursor: not-allowed; opacity: .55; }
            .enhanced-fngg-range-bar .enhanced-fngg-add-range:not(:disabled) {
                border-color: #d7ad2f;
                background: #d7ad2f;
                color: #1b1b1b;
                cursor: pointer;
                opacity: 1;
            }
            .enhanced-fngg-range-bar .enhanced-fngg-add-range[aria-busy="true"] {
                cursor: progress;
                opacity: .9 !important;
            }
            .enhanced-fngg-range-bar .enhanced-fngg-add-range:disabled:not([aria-busy="true"]) {
                filter: grayscale(.45);
            }
            .enhanced-fngg-progress {
                width: min(420px, 100%);
                box-sizing: border-box;
                text-align: center;
                font-size: 13px;
            }
            .enhanced-fngg-stats {
                margin: 10px 0 0;
                padding: 10px 12px;
                border-radius: 4px;
                background: rgba(84, 217, 255, .1);
                color: inherit;
                font-weight: 600;
            }
            .enhanced-fngg-stats small {
                display: block;
                margin-top: 3px;
                font-size: 12px;
                font-weight: 400;
                opacity: .75;
            }
            .enhanced-fngg-category-list {
                display: flex;
                flex-wrap: wrap;
                gap: 4px 12px;
                margin-top: 8px;
                font-weight: 500;
            }
            .enhanced-fngg-category-list span { white-space: nowrap; }
            .enhanced-fngg-toast {
                position: fixed;
                z-index: 10001;
                left: 50%;
                bottom: 24px;
                max-width: min(520px, calc(100vw - 32px));
                padding: 12px 16px;
                transform: translate(-50%, 12px);
                opacity: 0;
                pointer-events: none;
                color: #f1f1f1;
                background: #202431;
                border: 1px solid rgba(255, 255, 255, .18);
                border-radius: 5px;
                box-shadow: 0 6px 22px rgba(0, 0, 0, .35);
                font-family: inherit;
                font-size: 14px;
                line-height: 1.4;
                transition: opacity .16s ease, transform .16s ease;
            }
            .enhanced-fngg-toast.visible {
                transform: translate(-50%, 0);
                opacity: 1;
            }
            .enhanced-fngg-toast[data-type="error"] { border-color: #ff6b6b; }
            @media (max-width: 700px) {
                .enhanced-fngg-tools { margin-top: 10px; }
            }
        `;
        if (style.textContent !== css) style.textContent = css;
    }

    function ensureSettingsControl() {
        const menu = document.querySelector('.header-menu');
        const menuIsVisible = menu &&
            window.getComputedStyle(menu).display !== 'none' &&
            menu.getClientRects().length > 0;
        const host = menuIsVisible ? menu : document.querySelector('.header-sac');
        if (!host) return;

        let wrap = document.getElementById('enhanced-fngg-settings-wrap');
        let button = wrap?.querySelector('.enhanced-fngg-settings-button');
        let panel = document.getElementById('enhanced-fngg-settings-panel');

        if (!wrap || !button || !panel) {
            wrap = document.createElement('div');
            wrap.id = 'enhanced-fngg-settings-wrap';
            wrap.className = 'nav-item-wrap enhanced-fngg-settings-wrap';

            button = document.createElement('button');
            button.type = 'button';
            button.className = 'nav-item enhanced-fngg-settings-button';
            button.textContent = 'Settings';
            button.setAttribute('aria-expanded', 'false');
            button.setAttribute('aria-controls', 'enhanced-fngg-settings-panel');

            panel = document.createElement('div');
            panel.id = 'enhanced-fngg-settings-panel';
            panel.className = 'enhanced-fngg-panel';
            panel.hidden = true;
            panel.innerHTML = '<div class="enhanced-fngg-panel-title">Enhanced Fortnite.gg</div>';

            [
                ['shop', 'Add current shop'],
                ['advanced', 'Расширенный режим добавления'],
                ['hideTracked', 'Hide items already added'],
                ['statistics', 'Show locker statistics']
            ].forEach(([key, label]) => {
                const row = document.createElement('label');
                row.className = 'enhanced-fngg-setting';
                const text = document.createElement('span');
                text.textContent = label;
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.checked = settings[key];
                checkbox.dataset.setting = key;
                checkbox.addEventListener('change', () => {
                    settings[key] = checkbox.checked;
                    saveSettings();
                    scheduleRender();
                });
                row.append(text, checkbox);
                panel.appendChild(row);
            });

            const positionPanel = () => {
                if (panel.hidden || !button.isConnected) return;
                const buttonRect = button.getBoundingClientRect();
                const panelRect = panel.getBoundingClientRect();
                const left = Math.max(
                    12,
                    Math.min(buttonRect.right - panelRect.width, window.innerWidth - panelRect.width - 12)
                );
                let top = buttonRect.bottom + 8;
                if (top + panelRect.height > window.innerHeight - 8) {
                    top = Math.max(8, buttonRect.top - panelRect.height - 8);
                }
                panel.style.left = `${left}px`;
                panel.style.top = `${top}px`;
            };

            button.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                panel.hidden = !panel.hidden;
                button.setAttribute('aria-expanded', String(!panel.hidden));
                positionPanel();
            });
            document.addEventListener('click', event => {
                if (
                    !(event.target instanceof Node) ||
                    (!wrap.contains(event.target) && !panel.contains(event.target))
                ) {
                    panel.hidden = true;
                    button.setAttribute('aria-expanded', 'false');
                }
            });
            window.addEventListener('resize', positionPanel);
            window.addEventListener('scroll', positionPanel, true);

            wrap.appendChild(button);
            document.body.appendChild(panel);
        }

        const nativeNavItem = menu?.querySelector('.nav-item:not(.enhanced-fngg-settings-button)') ||
            host.querySelector('.nav-item, .button');
        if (nativeNavItem) button.style.font = window.getComputedStyle(nativeNavItem).font;

        if (wrap.parentElement !== host) {
            if (menuIsVisible) {
                host.appendChild(wrap);
            } else {
                const premiumButton = host.querySelector('.button');
                host.insertBefore(wrap, premiumButton || null);
            }
        }
        if (panel.parentElement !== document.body) document.body.appendChild(panel);
    }

    function extractVbucksPrice(element) {
        const price = element && element.querySelector('.fn-item-price');
        if (!price || !price.querySelector('img[alt="V-Bucks"], img[src*="vbucks"]')) return null;
        const match = price.textContent.replace(/\s/g, '').match(/[\d,]+/);
        if (!match) return null;
        const amount = Number(match[0].replace(/,/g, ''));
        return Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
    }

    function lockerItems() {
        return Array.isArray(window.LockerItems)
            ? new Set(window.LockerItems.map(String))
            : null;
    }

    function assertSignedIn() {
        if (window.IsLogged !== true) {
            throw new Error('Sign in to Fortnite.gg before adding items to your locker.');
        }
    }

    function itemNameFromCard(card) {
        return card.querySelector('.fn-item-name')?.textContent.trim() || `Cosmetic ${card.dataset.id}`;
    }

    function collectShopOffers() {
        const unique = new Map();
        document.querySelectorAll('.js-modal-item[data-id]').forEach(card => {
            const id = String(card.dataset.id || '');
            const price = extractVbucksPrice(card);
            if (!/^\d+$/.test(id) || price === null) return;
            unique.set(id, {
                id,
                name: itemNameFromCard(card),
                kind: /\bbundle\b/i.test(itemNameFromCard(card)) ? 'bundle' : 'item',
                price,
                priceKnown: true,
                components: [],
                category: null,
                source: 'shop'
            });
        });
        return [...unique.values()];
    }

    function categoryFromType(typeText) {
        const type = String(typeText || '').toLowerCase().replace(/[-_]+/g, ' ');
        const categories = [
            [/\b(bundle|bundles)\b/, 'Bundles'],
            [/\b(outfit|outfits|skin|skins)\b/, 'Outfits'],
            [/\b(emote|emotes|dance|dances)\b/, 'Emotes'],
            [/\b(pickaxe|pickaxes)\b/, 'Pickaxes'],
            [/\b(back\s*bling|back\s*blings|backpack|backpacks)\b/, 'Back Blings'],
            [/\b(glider|gliders)\b/, 'Gliders'],
            [/\b(sidekick|sidekicks)\b/, 'Sidekicks'],
            [/\b(kick|kicks)\b/, 'Kicks'],
            [/\b(wrap|wraps)\b/, 'Wraps'],
            [/\b(loading\s*screen|loading\s*screens|loadings)\b/, 'Loading Screens'],
            [/\b(music|music tracks?)\b/, 'Music'],
            [/\b(contrail|contrails)\b/, 'Contrails'],
            [/\b(spray|sprays)\b/, 'Sprays'],
            [/\b(emoji|emojis)\b/, 'Emojis'],
            [/\b(banner|banners)\b/, 'Banners'],
            [/\b(car|cars)\b/, 'Cars'],
            [/\b(decal|decals)\b/, 'Decals'],
            [/\b(wheel|wheels)\b/, 'Wheels'],
            [/\b(jam\s*track|jam\s*tracks)\b/, 'Jam Tracks'],
            [/\b(bass|basses)\b/, 'Basses'],
            [/\b(drum|drums)\b/, 'Drums'],
            [/\b(guitar|guitars)\b/, 'Guitars'],
            [/\b(keytar|keytars)\b/, 'Keytars'],
            [/\b(microphone|microphones|mics)\b/, 'Microphones'],
            [/\b(aura|auras)\b/, 'Auras'],
            [/\b(build|builds)\b/, 'Builds'],
            [/\b(decor|decors)\b/, 'Decors'],
            [/\b(trail|trails)\b/, 'Trails'],
            [/\b(boost|boosts)\b/, 'Boosts'],
            [/\b(toy|toys)\b/, 'Toys']
        ];
        const match = categories.find(([pattern]) => pattern.test(type));
        return match ? match[1] : type ? 'Other' : 'Uncategorized';
    }

    function parseBundleComponents(html) {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const ids = [...doc.querySelectorAll('.bundle-items a[href*="/cosmetics?id="]')]
            .map(link => {
                const match = link.getAttribute('href').match(/[?&]id=(\d+)/);
                return match ? match[1] : null;
            })
            .filter(Boolean);
        return [...new Set(ids)];
    }

    async function fetchOfferMetadata(id, progress) {
        if (typeof window.api !== 'function') {
            throw new Error('Fortnite.gg item details are unavailable on this page.');
        }
        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            const controller = new AbortController();
            const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
            try {
                progress(`Reading item type (${attempt}/${MAX_ATTEMPTS})…`);
                const response = await window.api(`/item-details?id=${encodeURIComponent(id)}&shop`, {
                    signal: controller.signal
                });
                if (response.status === 429 && attempt < MAX_ATTEMPTS) {
                    const waitMs = retryAfterMs(response.headers.get('Retry-After')) || Math.min(1000 * (2 ** (attempt - 1)), 8000);
                    if (waitMs > MAX_RETRY_AFTER_MS) {
                        throw new Error('Fortnite.gg asked the extension to wait too long. Continue the operation later.');
                    }
                    await delay(waitMs);
                    continue;
                }
                if (response.status >= 500 && response.status <= 599 && attempt < MAX_ATTEMPTS) {
                    await delay(Math.min(1000 * (2 ** (attempt - 1)), 8000));
                    continue;
                }
                if (!response.ok) throw new Error(`Could not load item details (HTTP ${response.status}).`);
                const details = await response.json();
                const detailDocument = new DOMParser().parseFromString(details.r || '', 'text/html');
                const typeText = detailDocument.querySelector('.fn-detail-type')?.textContent.trim();
                if (!typeText) throw new Error('Fortnite.gg did not provide the cosmetic type.');
                const category = categoryFromType(typeText);
                const price = extractVbucksPrice(detailDocument);
                const components = category === 'Bundles' ? parseBundleComponents(details.l || '') : [];
                if (category === 'Bundles' && !components.length) {
                    throw new Error('Fortnite.gg did not provide the bundle contents.');
                }
                return { category, components, price };
            } catch (error) {
                if (
                    attempt === MAX_ATTEMPTS ||
                    error.message.startsWith('Could not load') ||
                    error.message.startsWith('Fortnite.gg asked') ||
                    error.message.startsWith('Fortnite.gg did not')
                ) {
                    throw error;
                }
                await delay(Math.min(1000 * (2 ** (attempt - 1)), 8000));
            } finally {
                window.clearTimeout(timeout);
            }
        }
        throw new Error('Could not load item type after several attempts.');
    }

    function costTotal(entries) {
        const coveredItems = new Set();
        Object.values(entries).forEach(entry => {
            if (
                entry.kind === 'bundle' &&
                entry.source !== 'manual' &&
                Number.isSafeInteger(entry.price) &&
                entry.price > 0
            ) {
                (entry.components || []).forEach(id => coveredItems.add(String(id)));
            }
        });

        return Object.values(entries).reduce((total, entry) => {
            if (entry.source === 'manual') return total;
            if (entry.kind !== 'bundle' && coveredItems.has(String(entry.id))) return total;
            return total + (Number.isSafeInteger(entry.price) && entry.price > 0 ? entry.price : 0);
        }, 0);
    }

    function countByCategory(entries) {
        const counts = {};
        Object.values(entries).forEach(entry => {
            const category = CATEGORY_ORDER.includes(entry.category) ? entry.category : 'Uncategorized';
            counts[category] = (counts[category] || 0) + 1;
        });
        return counts;
    }

    function formatVbucks(amount) {
        return new Intl.NumberFormat(undefined).format(amount);
    }

    function hasKnownOfferPrice(entry) {
        return entry.priceKnown === true || (Number.isSafeInteger(entry.price) && entry.price > 0);
    }

    function updateLockerStats() {
        const card = document.querySelector('.wishlist-card');
        if (!settings.statistics) {
            card?.querySelector('.enhanced-fngg-stats')?.remove();
            return;
        }
        if (!card) return;
        let stats = card.querySelector('.enhanced-fngg-stats');
        if (!stats) {
            stats = document.createElement('div');
            stats.className = 'enhanced-fngg-stats';
            stats.setAttribute('aria-live', 'polite');
            card.appendChild(stats);
        }

        try {
            const data = readData();
            const totalText = `Estimated catalog value tracked: ${formatVbucks(costTotal(data.entries))} V-Bucks (not spent)`;
            const countText = `${Object.keys(data.entries).length} unique cosmetic(s) tracked locally for ${currentLockerKey()}.` +
                (metadataBackfillProgress
                    ? ` ${metadataBackfillProgress.failed ? 'Catalog price lookup paused at' : 'Catalog price lookup'} ${metadataBackfillProgress.current}/${metadataBackfillProgress.total}.`
                    : '');
            const categoryCounts = countByCategory(data.entries);
            const categoryText = CATEGORY_ORDER
                .filter(category => categoryCounts[category])
                .map(category => `${categoryCounts[category]} ${category}`)
                .join(', ') || 'No extension-added cosmetics yet.';
            const hadError = Boolean(stats.dataset.errorText);
            delete stats.dataset.errorText;
            if (
                !hadError &&
                stats.dataset.totalText === totalText &&
                stats.dataset.countText === countText &&
                stats.dataset.categoryText === categoryText
            ) return;
            stats.dataset.totalText = totalText;
            stats.dataset.countText = countText;
            stats.dataset.categoryText = categoryText;
            stats.replaceChildren(document.createTextNode(totalText));
            const details = document.createElement('small');
            details.textContent = countText;
            const categories = document.createElement('div');
            categories.className = 'enhanced-fngg-category-list';
            categories.setAttribute('aria-label', 'Cosmetics added by category');
            categories.setAttribute('role', 'list');
            if (Object.keys(categoryCounts).length) {
                CATEGORY_ORDER.filter(category => categoryCounts[category]).forEach(category => {
                    const count = document.createElement('span');
                    count.setAttribute('role', 'listitem');
                    count.textContent = `${formatVbucks(categoryCounts[category])} ${category}`;
                    categories.appendChild(count);
                });
            } else {
                const empty = document.createElement('span');
                empty.setAttribute('role', 'listitem');
                empty.textContent = categoryText;
                categories.appendChild(empty);
            }
            stats.append(details, categories);
        } catch (error) {
            const errorText = 'Could not load local extension statistics.';
            if (stats.dataset.errorText !== errorText) {
                stats.dataset.errorText = errorText;
                stats.textContent = errorText;
                console.error('[Enhanced Fortnite.gg] Could not load statistics.', error);
            }
        }
    }

    async function backfillCategoryMetadata() {
        const lockerKey = currentLockerKey();
        if (
            metadataBackfillRunning ||
            metadataBackfillKey === lockerKey ||
            !settings.statistics ||
            !/^\/locker\/?$/.test(location.pathname)
        ) return;

        const data = readData();
        const pending = Object.values(data.entries).filter(entry =>
            !CATEGORY_ORDER.includes(entry.category) ||
            (entry.kind === 'bundle' && (!Array.isArray(entry.components) || !entry.components.length)) ||
            (entry.source !== 'manual' && !hasKnownOfferPrice(entry))
        );
        if (!pending.length) return;

        metadataBackfillKey = lockerKey;
        metadataBackfillRunning = true;
        metadataBackfillProgress = { current: 0, total: pending.length };
        updateLockerStats();
        try {
            for (let index = 0; index < pending.length; index++) {
                const entry = pending[index];
                const metadata = await fetchOfferMetadata(entry.id, () => {});
                entry.category = metadata.category;
                entry.kind = metadata.category === 'Bundles' ? 'bundle' : 'item';
                entry.components = metadata.components;
                if (metadata.price !== null) entry.price = metadata.price;
                entry.priceKnown = true;
                writeData(data);
                metadataBackfillProgress.current = index + 1;
                updateLockerStats();
                if (index + 1 < pending.length) await delay(REQUEST_DELAY_MS);
            }
            metadataBackfillProgress = null;
        } catch (error) {
            if (metadataBackfillProgress) metadataBackfillProgress.failed = true;
            notify(`Some category counts could not be updated: ${error.message}`, 'error');
            console.error('[Enhanced Fortnite.gg] Could not update previous item categories.', error);
        } finally {
            metadataBackfillRunning = false;
            updateLockerStats();
        }
    }

    function setProgress(_message, current, total) {
        const status = document.querySelector('.enhanced-fngg-progress');
        if (!status) return;
        const currentValue = Number.isFinite(current) ? current : '';
        const totalValue = Number.isFinite(total) ? total : '';
        if (
            status.dataset.current === String(currentValue) &&
            status.dataset.total === String(totalValue)
        ) return;
        status.dataset.current = String(currentValue);
        status.dataset.total = String(totalValue);
        status.textContent = Number.isFinite(current) && Number.isFinite(total) && total > 0
            ? `Added ${currentValue} of ${totalValue}`
            : '';
    }

    function updateShopControls() {
        const current = document.querySelector('.enhanced-fngg-tools');
        if (!settings.shop || !/^\/shop\/?$/.test(location.pathname)) {
            current?.remove();
            return;
        }

        const anchor = document.querySelector('.next-rotation') ||
            document.querySelector('.shop-total-value')?.parentElement ||
            document.querySelector('.shop-section-title')?.parentElement ||
            document.querySelector('.wrap');
        if (!anchor) return;

        let tools = current;
        if (!tools) {
            tools = document.createElement('div');
            tools.className = 'enhanced-fngg-tools';
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'button enhanced-fngg-add-shop';
            button.textContent = 'Add shop to locker';
            button.addEventListener('click', startShopAddition);
            tools.appendChild(button);
            const status = document.createElement('div');
            status.className = 'enhanced-fngg-progress';
            status.setAttribute('role', 'status');
            tools.appendChild(status);
        }
        if (tools.parentElement !== anchor.parentElement || tools.previousElementSibling !== anchor) {
            anchor.insertAdjacentElement('afterend', tools);
        }

        try {
            const data = readData();
            const resumeButton = tools.querySelector('.enhanced-fngg-resume');
            if (data.operation && !queueRunning) {
                if (!resumeButton) {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = 'button enhanced-fngg-resume';
                    button.textContent = 'Continue interrupted operation';
                    button.addEventListener('click', resumeShopAddition);
                    tools.insertBefore(button, tools.querySelector('.enhanced-fngg-progress'));
                }
                const op = data.operation;
                setProgress('', op.nextIndex, op.items.length);
            } else {
                resumeButton?.remove();
                if (data.operation) {
                    setProgress('', data.operation.nextIndex, data.operation.items.length);
                }
            }
            const addButton = tools.querySelector('.enhanced-fngg-add-shop');
            addButton.disabled = Boolean(data.operation) || queueRunning || window.IsLogged !== true;
            addButton.title = window.IsLogged !== true ? 'Sign in to Fortnite.gg first' : '';
        } catch (error) {
            notify(error.message, 'error');
        }
    }

    function lockerItemId(card) {
        const id = String(card.dataset.id || card.getAttribute('href')?.match(/[?&]id=(\d+)/)?.[1] || '');
        return /^\d+$/.test(id) ? id : null;
    }

    function ensureLockerRangeBar(container) {
        let bar = document.getElementById('enhanced-fngg-range-bar');
        if (bar) return bar;

        bar = document.createElement('div');
        bar.id = 'enhanced-fngg-range-bar';
        bar.className = 'enhanced-fngg-range-bar';
        const selectButton = document.createElement('button');
        selectButton.type = 'button';
        selectButton.className = 'button enhanced-fngg-select-range';
        selectButton.addEventListener('click', () => {
            lockerRange = { selecting: !lockerRange.selecting, firstId: null, lastId: null, ids: [] };
            updateLockerControls();
        });

        const status = document.createElement('div');
        status.className = 'enhanced-fngg-range-status';
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');

        const hideLabel = document.createElement('label');
        hideLabel.className = 'enhanced-fngg-hide-tracked';
        const hideCheckbox = document.createElement('input');
        hideCheckbox.type = 'checkbox';
        hideCheckbox.checked = settings.hideTracked;
        hideCheckbox.addEventListener('change', () => {
            settings.hideTracked = hideCheckbox.checked;
            saveSettings();
            lockerRange = { selecting: false, firstId: null, lastId: null, ids: [] };
            updateLockerControls();
        });
        const hideText = document.createElement('span');
        hideText.textContent = 'Hide items already added';
        hideLabel.append(hideCheckbox, hideText);

        const addButton = document.createElement('button');
        addButton.type = 'button';
        addButton.className = 'button enhanced-fngg-add-range';
        addButton.addEventListener('click', addSelectedLockerRange);

        const clearButton = document.createElement('button');
        clearButton.type = 'button';
        clearButton.className = 'button enhanced-fngg-clear-range';
        clearButton.textContent = 'Clear selection';
        clearButton.addEventListener('click', () => {
            lockerRange = { selecting: false, firstId: null, lastId: null, ids: [] };
            updateLockerControls();
        });

        bar.append(selectButton, status, hideLabel, addButton, clearButton);
        container.parentElement?.insertBefore(bar, container);
        return bar;
    }

    function rangeActionState(entries) {
        const selectedEntries = lockerRange.ids.map(id => entries[id] || null);
        const freeCount = selectedEntries.filter(entry => entry?.source === 'free').length;
        const addableCount = selectedEntries.filter(entry => !entry || entry.source === 'manual').length;
        return { freeCount, addableCount };
    }

    function updateLockerControls() {
        const lockerPage = /^\/locker\/?$/.test(location.pathname);
        const container = lockerPage ? document.querySelector('.locker-items') : null;
        const cards = container ? [...container.querySelectorAll('.item-icon')] : [];
        const data = container ? readData() : null;
        const entries = data?.entries || {};
        let observedLayoutHeight = 0;
        let previousLayoutHeight = 0;
        let preservedContentHeight = 0;
        const hasTrackedCards = settings.hideTracked &&
            cards.some(card => {
                const id = lockerItemId(card);
                return Boolean(id && entries[id]);
            });
        if (container && hasTrackedCards) {
            container.style.removeProperty('min-height');
            delete container.dataset.enhancedFnggLazyloadHeight;
            observedLayoutHeight = container.getBoundingClientRect().height;
            previousLayoutHeight = Number(container.dataset.enhancedFnggLazyloadLayoutHeight) || 0;
            preservedContentHeight = Number(container.dataset.enhancedFnggLazyloadTargetHeight) || observedLayoutHeight;
        } else if (container) {
            delete container.dataset.enhancedFnggLazyloadLayoutHeight;
            delete container.dataset.enhancedFnggLazyloadTargetHeight;
            container.style.removeProperty('min-height');
        }
        cards.forEach(card => {
            const id = lockerItemId(card);
            card.classList.toggle(
                'enhanced-fngg-hidden-tracked',
                settings.hideTracked && Boolean(id && entries[id])
            );
        });
        if (!container || !settings.hideTracked || !hasTrackedCards) {
            document.querySelectorAll('.item-icon.enhanced-fngg-hidden-tracked').forEach(card => {
                card.classList.remove('enhanced-fngg-hidden-tracked');
            });
            document.querySelectorAll('.locker-items[data-enhanced-fngg-lazyload-layout-height], .locker-items[data-enhanced-fngg-lazyload-target-height]').forEach(items => {
                delete items.dataset.enhancedFnggLazyloadLayoutHeight;
                delete items.dataset.enhancedFnggLazyloadTargetHeight;
                items.style.removeProperty('min-height');
            });
            document.querySelectorAll('.enhanced-fngg-lazyload-spacer').forEach(spacer => spacer.remove());
        } else {
            const layoutHeight = container.getBoundingClientRect().height;
            if (previousLayoutHeight && observedLayoutHeight > previousLayoutHeight) {
                preservedContentHeight += observedLayoutHeight - previousLayoutHeight;
            }
            preservedContentHeight = Math.ceil(Math.max(preservedContentHeight, layoutHeight));
            container.dataset.enhancedFnggLazyloadLayoutHeight = String(layoutHeight);
            container.dataset.enhancedFnggLazyloadTargetHeight = String(preservedContentHeight);

            let spacer = document.getElementById('enhanced-fngg-lazyload-spacer');
            if (!spacer) {
                spacer = document.createElement('div');
                spacer.id = 'enhanced-fngg-lazyload-spacer';
                spacer.className = 'enhanced-fngg-lazyload-spacer';
                spacer.setAttribute('aria-hidden', 'true');
            }
            const spacerHeight = Math.max(0, preservedContentHeight - layoutHeight);
            if (spacer.style.height !== `${spacerHeight}px`) spacer.style.height = `${spacerHeight}px`;
            if (spacer.parentElement !== container.parentElement || spacer.previousElementSibling !== container) {
                container.parentElement?.insertBefore(spacer, container.nextSibling);
            }
        }
        if (!settings.advanced || !container) {
            document.querySelectorAll('.enhanced-fngg-locker-add').forEach(button => button.remove());
            document.querySelectorAll('.item-icon.enhanced-fngg-has-add, .item-icon.enhanced-fngg-range-selected').forEach(card => {
                card.classList.remove('enhanced-fngg-has-add', 'enhanced-fngg-range-selected');
            });
            document.getElementById('enhanced-fngg-range-bar')?.remove();
            if (!lockerPage || !settings.advanced) {
                lockerRange = { selecting: false, firstId: null, lastId: null, ids: [] };
            }
            return;
        }

        if (!cards.length) {
            document.getElementById('enhanced-fngg-range-bar')?.remove();
            lockerRange = { selecting: false, firstId: null, lastId: null, ids: [] };
            return;
        }

        const cardIds = cards.map(lockerItemId);
        const visibleIds = new Set(cardIds.filter((id, index) =>
            id && !cards[index].classList.contains('enhanced-fngg-hidden-tracked')
        ));
        if (!lockerRangeProgress) {
            lockerRange.ids = lockerRange.ids.filter(id => visibleIds.has(id));
        }
        const bar = ensureLockerRangeBar(container);
        const selectButton = bar.querySelector('.enhanced-fngg-select-range');
        const status = bar.querySelector('.enhanced-fngg-range-status');
        const addButton = bar.querySelector('.enhanced-fngg-add-range');
        const hideCheckbox = bar.querySelector('.enhanced-fngg-hide-tracked input');
        if (hideCheckbox.checked !== settings.hideTracked) hideCheckbox.checked = settings.hideTracked;
        const selectLabel = lockerRange.selecting
            ? 'Cancel range'
            : lockerRange.ids.length ? 'Change range' : 'Select range';
        if (selectButton.textContent !== selectLabel) selectButton.textContent = selectLabel;
        selectButton.disabled = Boolean(lockerRangeProgress);
        hideCheckbox.disabled = Boolean(lockerRangeProgress);
        if (lockerRangeProgress) {
            const progressText = lockerRangeProgress.current > lockerRangeProgress.completed
                ? `Adding ${lockerRangeProgress.current}/${lockerRangeProgress.total}: ${lockerRangeProgress.name}`
                : lockerRangeProgress.current
                    ? `Added ${lockerRangeProgress.completed}/${lockerRangeProgress.total}`
                    : `Preparing 0/${lockerRangeProgress.total}`;
            if (status.textContent !== progressText) status.textContent = progressText;
        } else if (lockerRange.selecting) {
            const statusText = lockerRange.firstId
                ? `Selected: ${lockerRange.ids.length}. First: ${cards.find(card => lockerItemId(card) === lockerRange.firstId)?.querySelector('.item-icon-name')?.textContent.trim() || lockerRange.firstId}. Select the last icon.`
                : 'Selected: 0. Select the first icon, then the last icon in the range.';
            if (status.textContent !== statusText) status.textContent = statusText;
        } else {
            const statusText = `Selected: ${lockerRange.ids.length}`;
            if (status.textContent !== statusText) status.textContent = statusText;
        }

        const action = rangeActionState(entries);
        const canRemove = action.addableCount === 0 && action.freeCount > 0;
        const actionLabel = canRemove
            ? `Remove ${action.freeCount} from list`
            : `Add ${action.addableCount} for Free`;
        const progressLabel = lockerRangeProgress
            ? lockerRangeProgress.current > lockerRangeProgress.completed
                ? `Adding ${lockerRangeProgress.current}/${lockerRangeProgress.total}...`
                : lockerRangeProgress.current
                    ? `Added ${lockerRangeProgress.completed}/${lockerRangeProgress.total}`
                    : `Preparing 0/${lockerRangeProgress.total}...`
            : actionLabel;
        if (addButton.textContent !== progressLabel) addButton.textContent = progressLabel;
        if (lockerRangeProgress) addButton.setAttribute('aria-busy', 'true');
        else addButton.removeAttribute('aria-busy');
        addButton.disabled = Boolean(lockerRangeProgress) || lockerRange.selecting || !lockerRange.ids.length ||
            (!canRemove && action.addableCount === 0);
        bar.querySelector('.enhanced-fngg-clear-range').disabled = Boolean(lockerRangeProgress) ||
            (!lockerRange.ids.length && !lockerRange.selecting);

        cards.forEach((card, index) => {
            const id = cardIds[index];
            if (!id) return;
            card.classList.add('enhanced-fngg-has-add');
            card.classList.toggle('enhanced-fngg-range-selected', lockerRange.ids.includes(id));

            let button = card.querySelector('.enhanced-fngg-locker-add');
            if (!button) {
                button = document.createElement('button');
                button.type = 'button';
                button.className = 'enhanced-fngg-locker-add';
                button.addEventListener('click', event => {
                    event.preventDefault();
                    event.stopPropagation();
                    toggleLockerItem(button);
                });
                card.appendChild(button);
            }
            const entry = entries[id];
            const optimistic = button.dataset.optimistic === 'added';
            const tracked = optimistic || Boolean(entry && entry.source !== 'manual');
            button.classList.toggle('is-added', tracked);
            button.classList.toggle('item-add-my-btn', !tracked);
            button.classList.toggle('item-del-my-btn', tracked);
            const name = card.querySelector('.item-icon-name')?.textContent.trim() || id;
            button.title = optimistic
                ? 'Adding to extension tracking…'
                : entry?.source === 'free'
                    ? 'Added for free; click to remove from the extension list'
                    : tracked ? 'Already tracked by the extension' : 'Add to extension list for free';
            button.setAttribute('aria-label', optimistic
                ? `Adding ${name} to the extension list`
                : entry?.source === 'free'
                    ? `Remove ${name} from the extension list`
                    : tracked ? `${name} is already tracked by the extension` : `Add ${name} to the extension list for free`);
            button.disabled = Boolean(entry && entry.source !== 'manual' && entry.source !== 'free' && !optimistic);
        });
    }

    function handleLockerRangeClick(event) {
        if (!lockerRange.selecting || !settings.advanced || !/^\/locker\/?$/.test(location.pathname)) return;
        if (!(event.target instanceof Element)) return;
        const card = event.target.closest('.locker-items .item-icon');
        if (!card || event.target.closest('.enhanced-fngg-locker-add')) return;
        const id = lockerItemId(card);
        if (!id) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        chooseLockerRangeEndpoint(id);
    }

    function chooseLockerRangeEndpoint(id) {
        if (!lockerRange.firstId || !lockerRange.selecting) {
            lockerRange = { selecting: true, firstId: id, lastId: null, ids: [id] };
        } else {
            const cards = [...document.querySelectorAll('.locker-items .item-icon')];
            const ids = cards
                .filter(card => !card.classList.contains('enhanced-fngg-hidden-tracked'))
                .map(lockerItemId);
            const firstIndex = ids.indexOf(lockerRange.firstId);
            const lastIndex = ids.indexOf(id);
            lockerRange.lastId = id;
            lockerRange.selecting = false;
            lockerRange.ids = firstIndex < 0 || lastIndex < 0
                ? [lockerRange.firstId, id]
                : ids.slice(Math.min(firstIndex, lastIndex), Math.max(firstIndex, lastIndex) + 1).filter(Boolean);
        }
        updateLockerControls();
    }

    async function addSelectedLockerRange() {
        const button = document.querySelector('.enhanced-fngg-add-range');
        if (!button || button.disabled || button.getAttribute('aria-busy') === 'true') return;
        const selectedIds = [...lockerRange.ids];
        button.setAttribute('aria-busy', 'true');
        button.disabled = true;
        const optimisticButtons = [];
        try {
            const data = readData();
            const action = rangeActionState(data.entries);
            if (action.addableCount === 0 && action.freeCount > 0) {
                selectedIds.forEach(id => {
                    if (data.entries[id]?.source === 'free') delete data.entries[id];
                });
                writeData(data);
                notify(`${action.freeCount} item(s) removed from extension tracking.`, 'success');
                lockerRange = { selecting: false, firstId: null, lastId: null, ids: [] };
            } else {
                const addableIds = selectedIds.filter(id =>
                    !data.entries[id] || data.entries[id].source === 'manual'
                );
                lockerRangeProgress = {
                    completed: 0,
                    current: 0,
                    total: addableIds.length,
                    name: ''
                };
                addableIds.forEach(id => {
                    if (data.entries[id] && data.entries[id].source !== 'manual') return;
                    const card = [...document.querySelectorAll('.locker-items .item-icon')]
                        .find(item => lockerItemId(item) === id);
                    const lockerButton = card?.querySelector('.enhanced-fngg-locker-add');
                    if (lockerButton) {
                        lockerButton.dataset.optimistic = 'added';
                        optimisticButtons.push(lockerButton);
                    }
                });
                updateLockerControls();
                let added = 0;
                for (const id of addableIds) {
                    const existing = data.entries[id];
                    const card = [...document.querySelectorAll('.locker-items .item-icon')]
                        .find(item => lockerItemId(item) === id);
                    const name = card?.querySelector('.item-icon-name')?.textContent.trim() || `Cosmetic ${id}`;
                    lockerRangeProgress.current = added + 1;
                    lockerRangeProgress.name = name;
                    updateLockerControls();
                    const metadata = existing &&
                        CATEGORY_ORDER.includes(existing.category) &&
                        existing.category !== 'Uncategorized' &&
                        (existing.kind !== 'bundle' || (Array.isArray(existing.components) && existing.components.length)) &&
                        hasKnownOfferPrice(existing)
                        ? { category: existing.category, components: existing.components || [] }
                        : await fetchOfferMetadata(id, () => {});
                    const offer = {
                        id,
                        name,
                        kind: metadata.category === 'Bundles' ? 'bundle' : 'item',
                        category: metadata.category,
                        price: metadata.price ?? existing?.price ?? 0,
                        priceKnown: true,
                        components: [...metadata.components],
                        source: 'free'
                    };
                    validateOffer(offer);
                    if (existing) {
                        Object.assign(existing, offer);
                        existing.addedAt = existing.addedAt || new Date().toISOString();
                    } else {
                        saveSuccessfulEntry(data, offer);
                    }
                    writeData(data);
                    added++;
                    lockerRangeProgress.completed = added;
                    updateLockerControls();
                    if (added < addableIds.length) await delay(REQUEST_DELAY_MS);
                }
                notify(`${added} item(s) added to extension tracking for free.`, 'success');
                lockerRange = { selecting: false, firstId: null, lastId: null, ids: [] };
            }
            updateLockerControls();
            updateLockerStats();
        } catch (error) {
            notify(error.message || 'Could not update the selected locker items.', 'error');
            console.error('[Enhanced Fortnite.gg] Could not update selected locker items.', error);
        } finally {
            optimisticButtons.forEach(lockerButton => delete lockerButton.dataset.optimistic);
            lockerRangeProgress = null;
            button.removeAttribute('aria-busy');
            updateLockerControls();
            updateLockerStats();
        }
    }

    async function toggleLockerItem(button) {
        if (button.getAttribute('aria-busy') === 'true') return;
        const card = button.closest('.item-icon');
        const id = card && lockerItemId(card);
        if (!id) {
            notify('Could not identify this locker cosmetic.', 'error');
            return;
        }
        button.setAttribute('aria-busy', 'true');
        let optimistic = false;
        try {
            const data = readData();
            const existing = data.entries[id];
            if (existing?.source === 'free') {
                delete data.entries[id];
                writeData(data);
                notify(`${existing.name} removed from extension tracking.`, 'success');
            } else if (existing && existing.source !== 'manual') {
                notify(`${existing.name} is already tracked by the extension.`);
            } else {
                optimistic = true;
                button.dataset.optimistic = 'added';
                updateLockerControls();
                const metadata = existing &&
                    CATEGORY_ORDER.includes(existing.category) &&
                    existing.category !== 'Uncategorized' &&
                    (existing.kind !== 'bundle' || (Array.isArray(existing.components) && existing.components.length)) &&
                    hasKnownOfferPrice(existing)
                    ? { category: existing.category, components: existing.components || [] }
                    : await fetchOfferMetadata(id, () => {});
                const offer = {
                    id,
                    name: card.querySelector('.item-icon-name')?.textContent.trim() || `Cosmetic ${id}`,
                    kind: metadata.category === 'Bundles' ? 'bundle' : 'item',
                    category: metadata.category,
                    price: metadata.price ?? existing?.price ?? 0,
                    priceKnown: true,
                    components: [...metadata.components],
                    source: 'free'
                };
                validateOffer(offer);
                if (existing) {
                    Object.assign(existing, offer);
                    existing.addedAt = existing.addedAt || new Date().toISOString();
                } else {
                    saveSuccessfulEntry(data, offer);
                }
                writeData(data);
                delete button.dataset.optimistic;
                notify(`${offer.name} added to extension tracking for free.`, 'success');
            }
            updateLockerControls();
            updateLockerStats();
        } catch (error) {
            notify(error.message || 'Could not update this locker cosmetic.', 'error');
            console.error('[Enhanced Fortnite.gg] Could not update locker cosmetic.', error);
        } finally {
            if (optimistic) delete button.dataset.optimistic;
            button.removeAttribute('aria-busy');
            updateLockerControls();
            updateLockerStats();
        }
    }

    function updateSingleItemButton() {
        if (!/^\/cosmetics\/?$/.test(location.pathname) || !new URLSearchParams(location.search).has('id')) {
            document.querySelectorAll('.enhanced-fngg-single, .enhanced-fngg-mark-owned, .enhanced-fngg-add-free, .enhanced-fngg-owned-row').forEach(element => element.remove());
            return;
        }
        const detail = document.querySelector('.modal-wrap-item .fn-detail') ||
            document.querySelector('.fn-detail');
        const host = detail?.querySelector('.item-add-my');
        let ownedRow = host?.nextElementSibling;
        if (!ownedRow?.classList.contains('enhanced-fngg-owned-row')) ownedRow = null;
        document.querySelectorAll('.enhanced-fngg-single, .enhanced-fngg-mark-owned').forEach(button => button.remove());
        document.querySelectorAll('.enhanced-fngg-add-free').forEach(button => {
            if (!host || (!host.contains(button) && !ownedRow?.contains(button))) button.remove();
        });
        if (!host) return;
        if (!settings.advanced) {
            ownedRow?.remove();
            return;
        }

        const nativeButton = host.querySelector(
            '.item-add-my-btn[data-type="locker"], .item-del-my-btn[data-type="locker"]'
        );
        if (!nativeButton) return;

        const id = String(nativeButton.dataset.id || '');
        let trackedEntry = null;
        try {
            trackedEntry = readData().entries[id] || null;
        } catch (error) {
            console.error('[Enhanced Fortnite.gg] Could not check whether this cosmetic is already tracked.', error);
        }

        if (!ownedRow) {
            ownedRow = document.createElement('div');
            ownedRow.className = 'enhanced-fngg-owned-row';
            host.insertAdjacentElement('afterend', ownedRow);
        }

        let ownedButton = ownedRow.querySelector('.enhanced-fngg-add-free');
        if (!ownedButton) {
            ownedButton = document.createElement('div');
            ownedButton.className = 'item-add-my-btn enhanced-fngg-add-free';
            ownedButton.tabIndex = 0;
            ownedButton.setAttribute('role', 'button');
            ownedButton.setAttribute('aria-label', 'Add this cosmetic to the extension tracker as free');
            ownedButton.addEventListener('click', event => {
                event.stopPropagation();
                addSingleItemForFree(ownedButton);
            });
            ownedButton.addEventListener('keydown', event => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    ownedButton.click();
                }
            });
        }
        if (ownedButton.parentElement !== ownedRow) ownedRow.appendChild(ownedButton);

        const isFreeEntry = trackedEntry?.source === 'free';
        const alreadyTracked = trackedEntry && trackedEntry.source !== 'manual' && !isFreeEntry;
        const buttonText = isFreeEntry ? 'Remove from list' : alreadyTracked ? 'Already tracked' : 'Add for Free';
        const state = `${isFreeEntry ? 'remove' : alreadyTracked ? 'tracked' : 'add'}:${buttonText}`;
        if (ownedButton.dataset.renderedState !== state) {
            ownedButton.textContent = buttonText;
            ownedButton.dataset.renderedState = state;
        }
        const markedAdded = Boolean(isFreeEntry || alreadyTracked);
        ownedButton.classList.toggle('item-add-my-btn', !markedAdded);
        ownedButton.classList.toggle('item-del-my-btn', markedAdded);
        if (alreadyTracked) {
            ownedButton.setAttribute('aria-disabled', 'true');
        } else {
            ownedButton.removeAttribute('aria-disabled');
        }

        ownedButton.title = isFreeEntry
            ? 'Remove this item from the extension list.'
            : alreadyTracked
                ? 'This cosmetic is already tracked by the extension.'
                : 'Track this as a free item locally; this does not change your Fortnite.gg locker.';
        ownedButton.setAttribute('aria-label', buttonText);
    }

    function readDetailOffer() {
        const root = document.querySelector('.modal-wrap-item .fn-detail') ||
            document.querySelector('.fn-detail');
        const nativeButton = root?.querySelector(
            '.item-add-my-btn[data-type="locker"], .item-del-my-btn[data-type="locker"]'
        );
        const id = String(nativeButton?.dataset.id || new URLSearchParams(location.search).get('id') || '');
        if (!/^\d+$/.test(id)) throw new Error('Could not identify this Fortnite.gg cosmetic.');

        const parsedPrice = extractVbucksPrice(root);
        const components = [...(root?.querySelectorAll('.bundle-items a[href*="/cosmetics?id="]') || [])]
            .map(link => {
                const match = link.getAttribute('href').match(/[?&]id=(\d+)/);
                return match ? match[1] : null;
            })
            .filter(Boolean);
        const name = root?.querySelector('.fn-detail-name')?.textContent.trim() || `Cosmetic ${id}`;
        const category = categoryFromType(root?.querySelector('.fn-detail-type')?.textContent);
        const isBundle = category === 'Bundles' || Boolean(root?.querySelector('.bundle-items'));

        return {
            id,
            name,
            kind: isBundle ? 'bundle' : 'item',
            category: isBundle ? 'Bundles' : category,
            price: parsedPrice ?? 0,
            priceKnown: parsedPrice !== null,
            components: [...new Set(components)],
            source: 'single'
        };
    }

    function validateOffer(offer) {
        if (offer.kind === 'bundle' && !offer.components.length) {
            throw new Error('Bundle contents are unavailable; the item was not added.');
        }
        if (!Number.isSafeInteger(offer.price) || offer.price < 0) {
            throw new Error('The cosmetic price could not be read safely.');
        }
    }

    async function postLockerAdd(id) {
        if (typeof window.api !== 'function') {
            throw new Error('Fortnite.gg locker actions are not available on this page.');
        }
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        try {
            return await window.api('/locker', {
                method: 'POST',
                body: `add=${encodeURIComponent(id)}`,
                signal: controller.signal
            });
        } finally {
            window.clearTimeout(timeout);
        }
    }

    function saveSuccessfulEntry(data, offer) {
        if (!data.entries[offer.id]) {
            data.entries[offer.id] = {
                id: offer.id,
                name: offer.name,
                kind: offer.kind,
                category: offer.category || 'Uncategorized',
                price: offer.price,
                priceKnown: offer.priceKnown === true || (Number.isSafeInteger(offer.price) && offer.price > 0),
                components: [...offer.components],
                addedAt: new Date().toISOString(),
                source: offer.source
            };
        }
    }

    async function addOffer(offer, data, progress) {
        validateOffer(offer);
        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            progress(`Adding ${offer.name} (${attempt}/${MAX_ATTEMPTS})…`);
            let response;
            try {
                response = await postLockerAdd(offer.id);
            } catch (error) {
                if (error.name === 'AbortError') {
                    throw Object.assign(new Error(`Timed out while adding ${offer.name}; check the locker before retrying.`), { uncertain: true });
                }
                throw Object.assign(new Error(`Network error while adding ${offer.name}; check the locker before retrying.`), { uncertain: true });
            }

            if (response.ok) {
                saveSuccessfulEntry(data, offer);
                writeData(data);
                return;
            }

            if (response.status === 429 && attempt < MAX_ATTEMPTS) {
                const waitMs = retryAfterMs(response.headers.get('Retry-After')) || Math.min(1000 * (2 ** (attempt - 1)), 8000);
                if (waitMs > MAX_RETRY_AFTER_MS) {
                    throw new Error('Fortnite.gg asked the extension to wait too long. The operation is paused; continue later.');
                }
                progress(`Rate limited; retrying in ${Math.ceil(waitMs / 1000)} second(s)…`);
                await delay(waitMs);
                continue;
            }

            if (response.status >= 500 && response.status <= 599 && attempt < MAX_ATTEMPTS) {
                await delay(Math.min(1000 * (2 ** (attempt - 1)), 8000));
                continue;
            }

            if (response.status >= 500 && response.status <= 599) {
                throw Object.assign(
                    new Error(`Fortnite.gg returned HTTP ${response.status} for ${offer.name}; check the locker before retrying.`),
                    { uncertain: true }
                );
            }

            throw new Error(`Fortnite.gg rejected ${offer.name} (HTTP ${response.status}); the operation is paused.`);
        }
        throw new Error(`Could not confirm adding ${offer.name}; the operation is paused.`);
    }

    function retryAfterMs(value) {
        if (!value) return 0;
        const seconds = Number(value);
        if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
        const timestamp = Date.parse(value);
        return Number.isFinite(timestamp) ? Math.max(0, timestamp - Date.now()) : 0;
    }

    function delay(ms) {
        return new Promise(resolve => window.setTimeout(resolve, ms));
    }

    async function startShopAddition() {
        const button = document.querySelector('.enhanced-fngg-add-shop');
        if (button?.disabled) return;
        try {
            assertSignedIn();
            const owned = lockerItems();
            const data = readData();
            if (data.operation) {
                notify('An interrupted operation already exists. Continue it first.', 'error');
                return;
            }

            const candidates = collectShopOffers().filter(offer =>
                (!owned || !owned.has(offer.id)) && !data.entries[offer.id]
            );
            if (!candidates.length) {
                notify('No new V-Bucks shop offers are available to add.');
                return;
            }

            if (!window.confirm(`Are you sure you want to add ${candidates.length} cosmetics to your locker?`)) {
                return;
            }

            data.operation = {
                createdAt: new Date().toISOString(),
                items: candidates,
                nextIndex: 0,
                uncertain: false,
                uncertainId: null
            };
            writeData(data);
            await runShopQueue();
        } catch (error) {
            notify(error.message || 'Could not start the shop operation.', 'error');
            console.error('[Enhanced Fortnite.gg] Could not start shop addition.', error);
        }
    }

    async function resumeShopAddition() {
        try {
            assertSignedIn();
            await runShopQueue();
        } catch (error) {
            notify(error.message || 'Could not continue the shop operation.', 'error');
            console.error('[Enhanced Fortnite.gg] Could not resume shop addition.', error);
        }
    }

    async function runShopQueue() {
        if (queueRunning) return;
        queueRunning = true;
        updateShopControls();
        try {
            await processShopQueue();
        } finally {
            queueRunning = false;
            updateShopControls();
        }
    }

    async function processShopQueue() {
        const data = readData();
        const operation = data.operation;
        if (!operation || !Array.isArray(operation.items)) return;
        const owned = lockerItems();

        while (operation.nextIndex < operation.items.length) {
            const offer = operation.items[operation.nextIndex];
            if (data.entries[offer.id]) {
                operation.nextIndex++;
                operation.uncertain = false;
                operation.uncertainId = null;
                writeData(data);
                setProgress('', operation.nextIndex, operation.items.length);
                continue;
            }
            if (owned?.has(offer.id)) {
                if (operation.uncertain && operation.uncertainId === offer.id) {
                    saveSuccessfulEntry(data, offer);
                }
                operation.nextIndex++;
                operation.uncertain = false;
                operation.uncertainId = null;
                writeData(data);
                setProgress('', operation.nextIndex, operation.items.length);
                continue;
            }

            if (operation.uncertain) {
                const shouldRetry = window.confirm(
                    `The previous request for "${offer.name}" did not return a confirmation. ` +
                    'Check your locker first. Retry this item only if it is not already there?'
                );
                if (!shouldRetry) {
                    setProgress('Paused: verify the last item in your locker before continuing.', operation.nextIndex, operation.items.length);
                    return;
                }
                operation.uncertain = false;
                operation.uncertainId = null;
                writeData(data);
            }

            if (!offer.category || (offer.kind === 'bundle' && !offer.components.length)) {
                setProgress(`Reading type and bundle details for ${offer.name}…`, operation.nextIndex, operation.items.length);
                try {
                    const metadata = await fetchOfferMetadata(offer.id, message => {
                        setProgress(`${message} ${operation.nextIndex + 1}/${operation.items.length}`, operation.nextIndex, operation.items.length);
                    });
                    offer.category = metadata.category;
                    offer.kind = metadata.category === 'Bundles' ? 'bundle' : 'item';
                    offer.components = metadata.components;
                    writeData(data);
                    await delay(REQUEST_DELAY_MS);
                } catch (error) {
                    notify(error.message || `Could not read details for ${offer.name}.`, 'error');
                    setProgress(`Paused before adding ${offer.name}.`, operation.nextIndex, operation.items.length);
                    return;
                }
            }

            try {
                await addOffer(offer, data, message => {
                    setProgress(`${message} ${operation.nextIndex + 1}/${operation.items.length}`, operation.nextIndex, operation.items.length);
                });
            } catch (error) {
                operation.uncertain = Boolean(error.uncertain);
                operation.uncertainId = error.uncertain ? offer.id : null;
                writeData(data);
                notify(error.message, 'error');
                setProgress(`Paused: ${operation.nextIndex} of ${operation.items.length} offer(s) confirmed.`, operation.nextIndex, operation.items.length);
                updateShopControls();
                updateLockerStats();
                return;
            }

            operation.nextIndex++;
            operation.uncertain = false;
            operation.uncertainId = null;
            owned?.add(offer.id);
            writeData(data);
            updateLockerStats();
            setProgress(`Added ${operation.nextIndex} of ${operation.items.length} offer(s).`, operation.nextIndex, operation.items.length);
            await delay(REQUEST_DELAY_MS);
        }

        data.operation = null;
        writeData(data);
        updateShopControls();
        updateLockerStats();
        notify('Shop offers were added and recorded locally.', 'success');
    }

    function addSingleItemForFree(button) {
        if (button.getAttribute('aria-disabled') === 'true' || button.getAttribute('aria-busy') === 'true') return;
        button.setAttribute('aria-busy', 'true');
        try {
            const data = readData();
            const id = String(document.querySelector(
                '.modal-wrap-item .item-add-my-btn[data-type="locker"], .modal-wrap-item .item-del-my-btn[data-type="locker"], .fn-detail .item-add-my-btn[data-type="locker"], .fn-detail .item-del-my-btn[data-type="locker"]'
            )?.dataset.id || new URLSearchParams(location.search).get('id') || '');
            const existing = data.entries[id];
            if (existing?.source === 'free') {
                delete data.entries[id];
                writeData(data);
                updateSingleItemButton();
                updateLockerStats();
                notify(`${existing.name} removed from extension tracking.`, 'success');
                return;
            }
            if (existing && existing.source !== 'manual') {
                notify(`${existing.name} is already tracked by the extension.`);
                return;
            }

            const offer = readDetailOffer();
            offer.source = 'free';
            validateOffer(offer);
            if (existing) {
                Object.assign(existing, {
                    name: offer.name,
                    kind: offer.kind,
                    category: offer.category,
                    price: offer.price,
                    priceKnown: offer.priceKnown,
                    components: [...offer.components],
                    source: 'free'
                });
            } else {
                saveSuccessfulEntry(data, offer);
            }
            writeData(data);
            updateSingleItemButton();
            updateLockerStats();
            notify(`${offer.name} added to extension tracking for free.`, 'success');
        } catch (error) {
            notify(error.message || 'Could not add this cosmetic to extension tracking.', 'error');
            console.error('[Enhanced Fortnite.gg] Could not add free cosmetic to tracking.', error);
        } finally {
            button.removeAttribute('aria-busy');
        }
    }

    function render() {
        installStyles();
        ensureSettingsControl();
        updateShopControls();
        updateSingleItemButton();
        updateLockerControls();
        updateLockerStats();
        backfillCategoryMetadata().catch(error => {
            notify(`Category counts could not be updated: ${error.message}`, 'error');
            console.error('[Enhanced Fortnite.gg] Category update failed.', error);
        });
    }

    function scheduleRender() {
        window.clearTimeout(renderTimer);
        renderTimer = window.setTimeout(() => {
            const route = location.pathname + location.search;
            if (route !== lastRoute) lastRoute = route;
            try {
                render();
            } catch (error) {
                console.error('[Enhanced Fortnite.gg] Could not render extension controls.', error);
            }
        }, 120);
    }

    function start() {
        render();
        lastRoute = location.pathname + location.search;
        document.addEventListener('click', handleLockerRangeClick, true);
        const observer = new MutationObserver(scheduleRender);
        observer.observe(document.documentElement, { childList: true, subtree: true });
        window.addEventListener('popstate', scheduleRender);
        window.setInterval(() => {
            const route = location.pathname + location.search;
            if (route !== lastRoute) {
                lastRoute = route;
                scheduleRender();
            }
        }, 750);
    }

    if (location.hostname === 'fortnite.gg') start();
})();


// Fortnite.com Item Shop module copied from src/content.js and src/overlay.css.
(() => {
  if (location.hostname !== 'www.fortnite.com' || !/^\/item-shop\/?$/.test(location.pathname)) return;
  if (window.__enhancedFnggFortniteShopBootstrap) return;
  window.__enhancedFnggFortniteShopBootstrap = true;
  const style = document.createElement('style');
  style.id = 'pt-userscript-overlay-style';
  const embeddedLogo = 'data:image/webp;base64,' + [
    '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',
    'S247MdQAAAAAEZC5hV+r6Kp8MArD2AAAAAA='
  ].join('');
  const embeddedCss = String.raw`/* pt- on everything so it doesn't clash with epic's css */

#pt-hero, #pt-fab, #pt-root {
  --pt-y: #ffd43b;
  --pt-y-deep: #ffb703;
  --pt-ink: #16161d;
  --pt-ink-2: #5b5e6e;
  --pt-ink-3: #a3a5b3;
  --pt-card: #ffffff;
  --pt-soft: #f3f3f7;
  --pt-line: #ececf2;
  --pt-green: #12b76a;
  --pt-blue: #3d8bff;
  --pt-red: #f0445f;
  --pt-head: HeadingNowVariable, Impact, system-ui, sans-serif;
  --pt-body: system-ui, -apple-system, "Segoe UI Variable Text", "Segoe UI", Roboto, sans-serif;
  --pt-spring: cubic-bezier(.34, 1.56, .64, 1);
  --pt-smooth: cubic-bezier(.22, 1, .36, 1);
  --pt-logo: var(--pt-logo-url, url("chrome-extension://__MSG_@@extension_id__/logo320.webp"));
}
#pt-hero *, #pt-fab *, #pt-root * { box-sizing: border-box; }

.pt-logo { display: block; width: 100%; height: 100%; background: var(--pt-logo) center / contain no-repeat; }
.pt-blob { position: absolute; border-radius: 50%; filter: blur(42px); opacity: .55; pointer-events: none; }
.pt-blob.b1 { width: 280px; height: 280px; left: -70px; top: -110px; background: #ffe17a; animation: pt-drift 10s ease-in-out infinite; }
.pt-blob.b2 { width: 240px; height: 240px; right: 18%; bottom: -170px; background: #ffc6d6; animation: pt-drift 12s ease-in-out infinite reverse; }
.pt-blob.b3 { width: 200px; height: 200px; right: -50px; top: -90px; background: #c4e8ff; animation: pt-drift 14s ease-in-out infinite; }
@keyframes pt-drift { 50% { transform: translate(24px, 18px) scale(1.12); } }
@keyframes pt-bob { 0%, 100% { transform: translateY(0) rotate(-4deg); } 50% { transform: translateY(-9px) rotate(4deg); } }
@keyframes pt-pop { from { opacity: 0; transform: scale(.6) translateY(6px); } }
@keyframes pt-rise { from { opacity: 0; transform: translateY(18px) scale(.98); } }
@keyframes pt-ping { 0% { box-shadow: 0 0 0 0 rgba(18, 183, 106, .55); } 80%, 100% { box-shadow: 0 0 0 9px rgba(18, 183, 106, 0); } }
.pt-h { font-family: var(--pt-head); font-style: italic; font-weight: 400; font-variation-settings: "wdth" 825, "wght" 700; text-transform: uppercase; }

/* header button */
#pt-hero.pt-native {
  display: inline-flex; align-items: center; gap: 8px; flex: none;
  height: 40px; padding: 0 7px 0 9px; border: 0; border-radius: 12px; cursor: pointer;
  background: #f7ff19 !important; background-image: none !important; color: #151718 !important;
  font-family: HeadingNowVariable, sans-serif; font-size: 14px; font-style: normal; font-weight: 400;
  font-variation-settings: "wdth" 825, "wght" 700; line-height: 1; white-space: nowrap;
  transition: transform .3s var(--pt-spring), background-color .25s ease, color .25s ease;
  animation: pt-native-in .55s var(--pt-spring) both;
}
@media (min-width: 768px) { #pt-hero.pt-native { margin-left: auto; } }
#pt-hero.pt-native:hover { transform: translateY(-2px); }
#pt-hero.pt-native:active { transform: scale(.95); transition-duration: .1s; }
.pt-hb-logo { width: 26px; height: 26px; flex: none; filter: drop-shadow(0 1px 1.5px rgba(0, 0, 0, .45)); transition: transform .6s var(--pt-spring); }
#pt-hero:hover .pt-hb-logo { transform: rotate(-18deg) scale(1.15); }
.pt-hb-label { padding-top: 1px; }
.pt-hb-n { display: inline-grid; place-items: center; min-width: 26px; height: 26px; padding: 0 7px; border-radius: 8px;
  background: #151718; color: #f7ff19; font: inherit; font-size: 13px; font-variant-numeric: tabular-nums; }
.pt-hb-n[hidden] { display: none; }
.pt-hb-n svg { width: 14px; height: 14px; }
#pt-hero.is-done { background: rgba(255, 255, 255, .14) !important; color: #fff !important; backdrop-filter: blur(10px); }
#pt-hero.is-done .pt-hb-n { background: #12b76a; color: #fff; }
#pt-hero.is-running { cursor: progress; }
#pt-hero.is-running .pt-hb-logo { animation: pt-roll 1.1s linear infinite; }
@keyframes pt-roll { to { transform: rotate(360deg); } }
@keyframes pt-native-in { from { opacity: 0; transform: translateY(6px) scale(.9); } }

/* floating button */
#pt-fab {
  position: fixed; right: 24px; bottom: 24px; z-index: 2147483646;
  width: 62px; height: 62px; padding: 9px; border-radius: 20px; cursor: pointer;
  background: rgba(21, 23, 24, .5); border: 1px solid rgba(255, 255, 255, .16);
  backdrop-filter: blur(16px) saturate(1.5); -webkit-backdrop-filter: blur(16px) saturate(1.5);
  box-shadow: 0 16px 34px -14px rgba(0, 0, 0, .7);
  transform: scale(0) rotate(-45deg); transition: transform .45s var(--pt-spring), background-color .2s ease;
}
#pt-fab.is-on { transform: scale(1) rotate(0); }
#pt-fab.is-on:hover { transform: scale(1.08) rotate(-6deg); background: rgba(21, 23, 24, .65); }
#pt-fab.is-on:active { transform: scale(.92); }
#pt-fab .pt-logo { animation: pt-bob 4s ease-in-out infinite; }
.pt-fab-n { position: absolute; top: -7px; right: -7px; min-width: 24px; height: 24px; padding: 0 6px; border-radius: 8px;
  background: #f7ff19; color: #151718; font: 400 12px/24px HeadingNowVariable, sans-serif; font-variation-settings: "wdth" 825, "wght" 700; text-align: center; }
.pt-fab-n[hidden] { display: none; }
.pt-fab-tip { position: absolute; right: calc(100% + 10px); top: 50%; padding: 9px 12px; border-radius: 10px; white-space: nowrap;
  background: rgba(21, 23, 24, .8); backdrop-filter: blur(10px); color: #fff;
  font: 400 13px/1 HeadingNowVariable, sans-serif; font-variation-settings: "wdth" 825, "wght" 700;
  opacity: 0; pointer-events: none; transform: translate(6px, -50%); transition: opacity .2s ease, transform .3s var(--pt-spring); }
#pt-fab:hover .pt-fab-tip, #pt-fab:focus-visible .pt-fab-tip { opacity: 1; transform: translate(0, -50%); }

/* claim window */
#pt-root { position: fixed; inset: 0; z-index: 2147483647; display: grid; place-items: center; padding: 16px;
  font-family: var(--pt-body); color: var(--pt-ink); -webkit-font-smoothing: antialiased; }
.pt-scrim { position: absolute; inset: 0; background: rgba(12, 14, 26, .42); backdrop-filter: blur(16px) saturate(1.3);
  opacity: 0; transition: opacity .35s ease; }
.pt-modal { position: relative; width: min(780px, 100%); max-height: calc(100vh - 32px); display: flex; flex-direction: column; overflow: hidden;
  background: var(--pt-card); border-radius: 38px; box-shadow: 0 50px 120px -40px rgba(0, 0, 0, .7);
  opacity: 0; transform: translateY(30px) scale(.92); transition: opacity .3s ease, transform .6s var(--pt-spring); }
#pt-root.is-open .pt-scrim { opacity: 1; }
#pt-root.is-open .pt-modal { opacity: 1; transform: none; }
.pt-confetti { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; }

.pt-m-top { position: relative; isolation: isolate; display: flex; flex-direction: column; align-items: center; text-align: center; padding: 34px 32px 6px; }
.pt-m-top > :not(.pt-blob) { position: relative; z-index: 1; }
.pt-m-logo { width: 112px; height: 112px; perspective: 700px; }
.pt-m-logo .pt-logo { filter: drop-shadow(0 16px 22px rgba(255, 160, 0, .4)); animation: pt-coin 1.7s var(--pt-smooth) infinite; }
@keyframes pt-coin { 0% { transform: rotateY(0) translateY(0); } 45% { transform: rotateY(180deg) translateY(-10px); } 90%, 100% { transform: rotateY(360deg) translateY(0); } }
#pt-root.is-done .pt-m-logo .pt-logo { animation: pt-jump .8s var(--pt-spring) 2; }
#pt-root.is-error .pt-m-logo .pt-logo { animation: pt-shake .5s ease 1; filter: grayscale(.3); }
@keyframes pt-jump { 40% { transform: translateY(-16px) scale(1.06) rotate(-6deg); } }
@keyframes pt-shake { 25% { transform: rotate(-8deg); } 75% { transform: rotate(8deg); } }

.pt-m-count { display: flex; align-items: baseline; gap: 8px; margin-top: 14px; animation: pt-pop .5s var(--pt-spring) both; }
.pt-n { font: italic 400 72px/.9 var(--pt-head); font-variation-settings: "wdth" 825, "wght" 700; font-variant-numeric: tabular-nums; }
.pt-total { font: italic 400 30px/1 var(--pt-head); font-variation-settings: "wdth" 825, "wght" 700; color: var(--pt-ink-3); }
.pt-m-title { margin-top: 6px; font: italic 400 34px/1 var(--pt-head); font-variation-settings: "wdth" 825, "wght" 700; text-transform: uppercase;
  animation: pt-pop .5s var(--pt-spring) both; }
.pt-status { margin-top: 8px; min-height: 22px; font: 600 16px/1.4 var(--pt-body); color: var(--pt-ink-2); }
.pt-bar { width: min(440px, 100%); height: 14px; margin-top: 18px; border-radius: 999px; background: var(--pt-soft); overflow: hidden;
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, .06); }
.pt-bar i { position: relative; display: block; width: 0; height: 100%; border-radius: inherit; overflow: hidden;
  background: linear-gradient(90deg, #ffe066, var(--pt-y-deep)); transition: width .7s var(--pt-spring); }
.pt-bar i::after { content: ""; position: absolute; inset: 0;
  background: repeating-linear-gradient(-45deg, rgba(255, 255, 255, .38) 0 9px, transparent 9px 18px); background-size: 26px 26px;
  animation: pt-stripes .9s linear infinite; }
@keyframes pt-stripes { to { background-position: 26px 0; } }

.pt-toast-row { height: 46px; margin-top: 14px; display: grid; place-items: center; }
#pt-root.is-done .pt-toast-row { display: none; }
#pt-root.is-done .pt-summary { margin-top: 18px; }
.pt-toast { display: inline-flex; align-items: center; gap: 10px; max-width: 100%; padding: 5px 7px 5px 5px; border-radius: 999px;
  background: #fff8d9; color: #6d5200; font: 700 14px/1 var(--pt-body); box-shadow: 0 10px 22px -14px rgba(255, 166, 0, .9);
  animation: pt-pop .45s var(--pt-spring) both; }
.pt-toast-img { width: 34px; height: 34px; flex: none; border-radius: 50%; overflow: hidden; background: linear-gradient(160deg, var(--c1), var(--c2)); }
.pt-toast-img img { width: 100%; height: 100%; object-fit: cover; display: block; }
.pt-toast-t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pt-toast-ok { width: 26px; height: 26px; flex: none; border-radius: 50%; display: grid; place-items: center; background: var(--pt-y); color: var(--pt-ink); }
.pt-toast-ok svg { width: 15px; height: 15px; }

.pt-summary:empty { display: none; }
.pt-summary { width: 100%; max-width: 560px; margin-top: 4px; }
.pt-chips { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
.pt-chip { display: inline-flex; align-items: center; gap: 7px; padding: 9px 14px; border-radius: 999px; background: var(--pt-soft);
  font: 600 14px/1 var(--pt-body); color: var(--pt-ink-2); animation: pt-pop .5s var(--pt-spring) both; }
.pt-chip:nth-child(2) { animation-delay: .06s; } .pt-chip:nth-child(3) { animation-delay: .12s; } .pt-chip:nth-child(4) { animation-delay: .18s; }
.pt-chip b { color: var(--pt-ink); }
.pt-chip i { width: 8px; height: 8px; border-radius: 50%; }
.pt-chip svg { width: 18px; height: 18px; }
.pt-c-claimed i { background: var(--pt-y-deep); }
.pt-c-bundle i { background: var(--pt-blue); }
.pt-c-failed i { background: var(--pt-red); }
.pt-chip-ok { background: #e8faf1; color: #0b8a50; }
.pt-chip-bad { background: #ffe9ec; color: #c21d3a; }
.pt-more { margin-top: 10px; text-align: left; border-radius: 18px; background: var(--pt-soft); padding: 12px 16px; }
.pt-more summary { cursor: pointer; list-style: none; font: 700 14px/1.2 var(--pt-body); color: var(--pt-ink-2); }
.pt-more summary::-webkit-details-marker { display: none; }
.pt-more summary::after { content: "+"; float: right; font-weight: 800; transition: transform .25s var(--pt-spring); }
.pt-more[open] summary::after { transform: rotate(45deg); }
.pt-more ul { list-style: none; margin: 10px 0 0; padding: 0; max-height: 130px; overflow: auto; }
.pt-more li { display: flex; justify-content: space-between; gap: 12px; padding: 7px 0; border-top: 1px solid var(--pt-line); font: 500 13.5px/1.3 var(--pt-body); }
.pt-more li b { color: var(--pt-ink); font-weight: 700; }
.pt-more li span { color: var(--pt-ink-2); text-align: right; }

.pt-grid { display: grid; grid-template-columns: repeat(auto-fill, 70px); justify-content: center; gap: 14px; padding: 22px 30px 26px; overflow: auto; flex: 1;
  scrollbar-width: thin; scrollbar-color: #d9d9e3 transparent; }
.pt-grid[hidden] { display: none; }
.pt-tile { position: relative; aspect-ratio: 1; border-radius: 20px; background: linear-gradient(160deg, var(--c1), var(--c2));
  filter: grayscale(1) brightness(1.08) contrast(.85); opacity: .3; transform: scale(.94);
  transition: filter .5s ease, opacity .5s ease, transform .5s var(--pt-spring), box-shadow .5s ease;
  animation: pt-pop .5s var(--pt-spring) both; animation-delay: var(--d, 0ms); }
.pt-tile img { width: 100%; height: 100%; object-fit: cover; display: block; border-radius: inherit; }
.pt-tname { position: absolute; inset: 0; display: grid; place-items: center; padding: 6px; text-align: center; font: 700 10px/1.15 var(--pt-body); color: #fff; }
.pt-tile.is-bundle::after { content: "BUNDLE"; position: absolute; left: 5px; top: 5px; padding: 3px 6px; border-radius: 999px;
  background: rgba(255, 255, 255, .92); color: #16161d; font: 800 8px/1 var(--pt-body); letter-spacing: .06em; }
.pt-badge { position: absolute; right: -5px; bottom: -5px; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center;
  border: 3px solid #fff; transform: scale(0); transition: transform .45s var(--pt-spring) .08s; }
.pt-badge svg { width: 13px; height: 13px; }

.pt-tile.s-working { filter: grayscale(.15); opacity: .95; transform: scale(1); }
.pt-tile.s-working::before { content: ""; position: absolute; inset: 0; z-index: 1; border-radius: inherit;
  background: linear-gradient(110deg, transparent 30%, rgba(255, 255, 255, .6) 50%, transparent 70%); background-size: 250% 100%;
  animation: pt-shimmer .9s linear infinite; }
@keyframes pt-shimmer { from { background-position: 130% 0; } to { background-position: -130% 0; } }
.pt-tile.s-claimed { filter: none; opacity: 1; transform: scale(1); box-shadow: 0 0 0 3px var(--pt-y), 0 12px 22px -10px rgba(255, 166, 0, .9); }
.pt-tile.s-claimed .pt-badge { transform: scale(1); background: var(--pt-y); color: var(--pt-ink); }
.pt-tile.s-bundle { filter: none; opacity: 1; transform: scale(1); box-shadow: 0 0 0 3px #9cc4ff; }
.pt-tile.s-bundle .pt-badge { transform: scale(1); background: var(--pt-blue); color: #fff; }
.pt-tile.s-failed { filter: grayscale(.7); opacity: .75; transform: scale(1); box-shadow: 0 0 0 3px #ffb3c0; }
.pt-tile.s-failed .pt-badge { transform: scale(1); background: var(--pt-red); color: #fff; }

.pt-spark { position: absolute; left: 50%; top: 50%; z-index: 2; width: 8px; height: 8px; margin: -4px 0 0 -4px; border-radius: 50%;
  pointer-events: none; animation: pt-spark .65s var(--pt-smooth) forwards; }
@keyframes pt-spark { 0% { transform: translate(0, 0) scale(.4); opacity: 1; } 100% { transform: translate(var(--x), var(--y)) scale(0); opacity: 0; } }

.pt-m-foot { display: flex; justify-content: center; gap: 10px; padding: 16px 28px 26px; border-top: 1px solid var(--pt-line); }
.pt-btn { display: inline-flex; align-items: center; gap: 8px; height: 54px; padding: 0 26px; border: 0; border-radius: 999px; cursor: pointer;
  background: var(--pt-soft); color: var(--pt-ink); font: 700 16px/1 var(--pt-body);
  transition: transform .25s var(--pt-spring), background .2s ease, box-shadow .2s ease; }
.pt-btn:hover { background: #e9e9f0; transform: translateY(-2px) scale(1.03); }
.pt-btn:active { transform: scale(.95); }
.pt-btn:focus-visible { outline: 3px solid var(--pt-ink); outline-offset: 3px; }
.pt-btn[disabled] { opacity: .5; cursor: default; transform: none; }
.pt-btn kbd { font: 700 12px/1 var(--pt-body); padding: 4px 7px; border-radius: 7px; background: #fff; color: var(--pt-ink-2); box-shadow: 0 1px 0 #d9d9e3; }
.pt-primary { background: var(--pt-y); color: #16161d; box-shadow: 0 12px 24px -12px rgba(255, 166, 0, .95); }
.pt-primary:hover { background: #ffdb5c; }

@media (max-width: 600px) {
  .pt-modal { border-radius: 30px; }
  .pt-n { font-size: 60px; }
  .pt-grid { grid-template-columns: repeat(auto-fill, 58px); gap: 12px; padding: 18px 20px; }
}

/* dark mode */
:root[data-pt-theme="dark"] #pt-root {
  --pt-card: rgba(24, 28, 58, .5);
  --pt-ink: #f5f7ff;
  --pt-ink-2: rgba(226, 232, 255, .74);
  --pt-ink-3: rgba(226, 232, 255, .42);
  --pt-soft: rgba(255, 255, 255, .09);
  --pt-line: rgba(255, 255, 255, .1);
}
:root[data-pt-theme="dark"] .pt-scrim { background: rgba(4, 6, 18, .3); backdrop-filter: blur(8px) saturate(1.3); }
:root[data-pt-theme="dark"] .pt-modal {
  background: linear-gradient(160deg, rgba(60, 70, 150, .42), rgba(14, 16, 42, .6));
  backdrop-filter: blur(34px) saturate(1.7); -webkit-backdrop-filter: blur(34px) saturate(1.7);
  border: 1px solid rgba(255, 255, 255, .16);
  box-shadow: 0 50px 120px -40px rgba(0, 0, 0, .85), inset 0 1px 0 rgba(255, 255, 255, .14);
}
:root[data-pt-theme="dark"] #pt-root .pt-blob { opacity: .3; }
:root[data-pt-theme="dark"] #pt-root .pt-blob.b2 { background: #ff6fa8; }
:root[data-pt-theme="dark"] #pt-root .pt-blob.b3 { background: #4fb0ff; }
:root[data-pt-theme="dark"] .pt-bar { box-shadow: inset 0 1px 2px rgba(0, 0, 0, .35); }
:root[data-pt-theme="dark"] .pt-toast { background: rgba(255, 212, 59, .14); color: #ffe68a; border: 1px solid rgba(255, 212, 59, .28); box-shadow: none; }
:root[data-pt-theme="dark"] .pt-chip-ok { background: rgba(18, 183, 106, .18); color: #73f2b5; }
:root[data-pt-theme="dark"] .pt-chip-bad { background: rgba(240, 68, 95, .2); color: #ff9db0; }:root[data-pt-theme="dark"] .pt-tile:not(.s-working):not(.s-claimed):not(.s-bundle):not(.s-failed) { filter: grayscale(1) brightness(.8); opacity: .32; }
:root[data-pt-theme="dark"] .pt-badge { border-color: #22274f; }
:root[data-pt-theme="dark"] .pt-btn:hover { background: rgba(255, 255, 255, .15); }
:root[data-pt-theme="dark"] .pt-btn kbd { background: rgba(255, 255, 255, .12); color: var(--pt-ink-2); box-shadow: none; }
:root[data-pt-theme="dark"] .pt-btn:focus-visible { outline-color: #fff; }
:root[data-pt-theme="dark"] .pt-primary:hover { background: #ffdb5c; }
:root[data-pt-theme="dark"] .pt-grid { scrollbar-color: rgba(255, 255, 255, .22) transparent; }

/* signed out / no token window */
#pt-root.is-notice .pt-m-logo .pt-logo { animation: pt-nope 2.6s ease-in-out infinite; }
#pt-root.is-notoken .pt-m-logo .pt-logo { filter: grayscale(.9) drop-shadow(0 14px 18px rgba(0, 0, 0, .22)); opacity: .75; }
@keyframes pt-nope { 0%, 100% { transform: rotate(-7deg) translateY(0); } 50% { transform: rotate(7deg) translateY(-7px); } }
.pt-m-tag { position: absolute; right: -4px; bottom: -2px; width: 46px; height: 46px; border-radius: 50%; display: grid; place-items: center;
  background: var(--pt-blue); color: #fff; border: 4px solid #fff; box-shadow: 0 10px 22px -8px rgba(0, 0, 0, .45);
  animation: pt-tag-in .6s var(--pt-spring) .2s both; }
.pt-m-tag svg { width: 22px; height: 22px; }
#pt-root.is-notoken .pt-m-tag { background: #ff6f91; }
@keyframes pt-tag-in { from { transform: scale(0) rotate(-45deg); } }
#pt-root.is-notice .pt-status { max-width: 430px; margin-bottom: 18px; }
:root[data-pt-theme="dark"] .pt-m-tag { border-color: #22274f; }

@media (prefers-reduced-motion: reduce) {
  #pt-hero *, #pt-hero, #pt-fab, #pt-fab *, #pt-root * { animation: none !important; transition-duration: .01s !important; }
}
`.replace(
    'chrome-extension://__MSG_@@extension_id__/logo320.webp',
    embeddedLogo
  ) + String.raw`
#pt-userscript-theme-toggle { position: fixed; left: 22px; bottom: 22px; z-index: 2147483645; display: grid; width: 46px; height: 46px; place-items: center; padding: 0; border: 1px solid rgba(255,255,255,.28); border-radius: 16px; color: #fff; background: rgba(21,23,24,.76); box-shadow: 0 12px 28px rgba(0,0,0,.32); backdrop-filter: blur(14px); cursor: pointer; }
#pt-userscript-theme-toggle[hidden] { display: none; }
#pt-userscript-theme-toggle svg { width: 21px; height: 21px; }
:root[data-pt-theme="dark"] #pt-userscript-theme-toggle .pt-theme-moon, :root[data-pt-theme="light"] #pt-userscript-theme-toggle .pt-theme-sun { display: none; }
`;
  style.textContent = embeddedCss;
  document.head.appendChild(style);

  const themeKey = 'enhanced-fngg:fortnite-shop-theme:v1';
  const root = document.documentElement;
  let retainedTheme = '';
  const restoreTheme = () => {
    if (root.dataset.ptTheme) retainedTheme = root.dataset.ptTheme;
    else if (retainedTheme) root.dataset.ptTheme = retainedTheme;
  };
  restoreTheme();
  new MutationObserver(restoreTheme).observe(root, {
    attributes: true,
    attributeFilter: ['data-pt-theme']
  });
  let theme = 'dark';
  try { theme = localStorage.getItem(themeKey) === 'light' ? 'light' : 'dark'; }
  catch (error) { console.warn('[Enhanced Fortnite.gg] Could not read Fortnite Shop theme.', error); }
  const button = document.createElement('button');
  button.id = 'pt-userscript-theme-toggle';
  button.type = 'button';
  button.innerHTML = '<svg class="pt-theme-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="currentColor"/><g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5"/></g></svg><svg class="pt-theme-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 15A8 8 0 0 1 9 4a8 8 0 1 0 11 11Z" fill="currentColor"/></svg>';
  const applyTheme = (next, persist) => {
    theme = next === 'light' ? 'light' : 'dark';
    root.dataset.ptTheme = theme;
    button.setAttribute('aria-label', 'Switch to ' + (theme === 'dark' ? 'light' : 'dark') + ' theme');
    button.title = 'Switch to ' + (theme === 'dark' ? 'light' : 'dark') + ' theme';
    if (persist) {
      try { localStorage.setItem(themeKey, theme); }
      catch (error) { console.error('[Enhanced Fortnite.gg] Could not save Fortnite Shop theme.', error); }
    }
  };
  button.addEventListener('click', () => applyTheme(theme === 'dark' ? 'light' : 'dark', true));
  document.body.appendChild(button);
  applyTheme(theme, false);
  const syncThemeControl = () => { button.hidden = !/^\/item-shop\/?$/.test(location.pathname); };
  syncThemeControl();
  window.addEventListener('popstate', syncThemeControl);
  window.setInterval(syncThemeControl, 1000);
})();

// claims everything free in the item shop while the pirate token is active.
// always sends expectedTotalPrice 0, epic rejects the claim if the item isn't actually free
(() => {
  if (location.hostname !== 'www.fortnite.com' || !/^\/item-shop\/?$/.test(location.pathname)) return;
  if (window.__pirateTokenClaimAll) return;
  window.__pirateTokenClaimAll = true;

  const SHOP_RE = /^\/item-shop\/?$/;
  const CONCURRENCY = 4;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const nativeFetch = window.fetch.bind(window);
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function decodeTS(text) {  // epic's .data responses come in this format
    const arr = JSON.parse(text);
    const SPECIAL = { '-1': undefined, '-2': null, '-3': NaN, '-4': Infinity, '-5': -Infinity, '-6': -0, '-7': undefined };
    const cache = new Map();
    const h = (i) => {
      if (typeof i !== 'number') return i;
      if (i < 0) return SPECIAL[i];
      if (cache.has(i)) return cache.get(i);
      const v = arr[i];
      if (Array.isArray(v)) {
        if (typeof v[0] === 'string') {
          if (v[0] === 'D') { const d = new Date(v[1]).toISOString(); cache.set(i, d); return d; }
          if (v[0] === 'Z') { const o = {}; cache.set(i, o); return o; }
          return v;
        }
        const out = []; cache.set(i, out);
        for (const x of v) out.push(h(x));
        return out;
      }
      if (v && typeof v === 'object') {
        const out = {}; cache.set(i, out);
        for (const k of Object.keys(v)) out[arr[+k.slice(1)]] = h(v[k]);
        return out;
      }
      return v;
    };
    return h(0);
  }

  async function getData(url) {
    const r = await nativeFetch(url, { credentials: 'include' });
    if (!r.ok) throw new Error(`Epic's site answered with an error (HTTP ${r.status})`);
    return decodeTS(await r.text());
  }

  function collectOffers(root) {
    const offers = new Map();
    const seen = new Set();
    (function walk(o, depth) {
      if (!o || depth > 16 || typeof o !== 'object' || seen.has(o)) return;
      seen.add(o);
      if (typeof o.offerId === 'string' && o.pricing) { if (!offers.has(o.offerId)) offers.set(o.offerId, o); return; }
      for (const k of Object.keys(o)) walk(o[k], depth + 1);
    })(root, 0);
    return [...offers.values()];
  }

  async function loadShop() {
    const d = await getData('/item-shop.data?_routes=routes%2Fitem-shop._index');
    const data = d?.['routes/item-shop._index']?.data;
    if (!data) throw new Error("Couldn't read the Item Shop");
    return { loggedIn: data.isLoggedIn !== false, offers: collectOffers(data) };
  }

  async function getCsrf() {
    const d = await getData('/item-shop/resources/csrf-token.data?_routes=routes%2Fitem-shop.resources.csrf-token');
    const t = d?.['routes/item-shop.resources.csrf-token']?.data?.csrfToken;
    if (!t) throw new Error("Couldn't get a security token from Epic");
    return t;
  }

  async function getBalance() {
    try {
      const d = await getData('/item-shop/resources/get-profile.data?_routes=routes%2Fitem-shop.resources.get-profile');
      const b = d?.['routes/item-shop.resources.get-profile']?.data?.fortniteProfile?.vbucksWallet?.balance;
      return typeof b === 'number' ? b : null;
    } catch (_) { return null; }
  }

  const isFree = (o) => o.pricing?.finalPrice === 0 && o.pricing?.currencyType === 'MtxCurrency';
  const isBundle = (o) => o.assetType === 'dynamicbundle' || /bundle/i.test(o.offerMainType || '');
  const owned = (o) => o.ownershipStatus === 'owned';
  // with the token pretty much everything that costs v-bucks shows up as free
  const hasToken = (offers) => {
    const vb = offers.filter((o) => o.pricing?.currencyType === 'MtxCurrency');
    return vb.length > 0 && vb.filter(isFree).length > vb.length / 2;
  };
  const safeColor = (value, fallback) => typeof value === 'string' && /^#[\da-f]{3,8}$/i.test(value) ? value : fallback;
  const thumb = (o) => {
    const im = Array.isArray(o.image) ? o.image[0] : o.image;
    const raw = im?.sm || im?.xs || im?.md || '';
    if (!raw) return '';
    try {
      const url = new URL(raw, location.origin);
      const host = url.hostname.toLowerCase();
      const trusted = url.origin === location.origin || ['fortnite.com', 'epicgames.com', 'unrealengine.com'].some(domain => host === domain || host.endsWith('.' + domain));
      return url.protocol === 'https:' && trusted ? url.href : '';
    } catch (_) { return ''; }
  };

  async function claim(offer, csrf) {
    for (let attempt = 0; attempt < 4; attempt++) {
      let r, d = null;
      try {
        r = await nativeFetch('/item-shop/purchase.data', {
          method: 'POST',
          credentials: 'include',
          body: new URLSearchParams({ csrfToken: csrf.value, offerId: offer.offerId, expectedTotalPrice: '0' }),
        });
        d = decodeTS(await r.text())?.data;
      } catch (e) { d = { success: false, error: String(e) }; }
      if (d?.success) {
        const items = (d.data?.notifications || []).flatMap((n) => n.lootResult?.items || []);
        return { result: 'claimed', granted: items.length };
      }
      const err = String(d?.error || `HTTP ${r?.status}`).replace(/^HttpError:\s*/, '');
      if (/already own/i.test(err)) return { result: 'owned' };
      if (/csrf/i.test(err) && attempt === 0) { csrf.value = await getCsrf(); continue; }
      if (/throttl|too many|rate limit|timeout|temporar/i.test(err) || r?.status === 429 || r?.status >= 500) {
        await sleep(1200 * (attempt + 1)); continue;
      }
      return { result: 'failed', why: err.slice(0, 140) };
    }
    return { result: 'failed', why: 'Epic asked us to slow down. Try again in a minute' };
  }

  async function pool(items, worker) {
    let i = 0;
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      while (i < items.length && !state.stopped) await worker(items[i++]);
    }));
  }

  const state = { running: false, stopped: false, remaining: null };

  async function run() {
    if (state.running) return;
    state.running = true; state.stopped = false;
    syncHero();
    const ui = openModal();
    const t0 = performance.now();
    const stats = { claimed: 0, viaBundle: 0, owned: 0, failed: [], granted: 0 };
    try {
      ui.status('Reading the shop…');
      const [shop, csrf0, startBal] = await Promise.all([loadShop(), getCsrf().catch((e) => e), getBalance()]);
      if (!shop.loggedIn) { ui.notice('signin'); return; }
      if (!hasToken(shop.offers)) { ui.notice('notoken'); return; }
      if (csrf0 instanceof Error) throw csrf0;
      const csrf = { value: csrf0 };

      const unowned = shop.offers.filter((o) => !owned(o));
      const targets = unowned.filter(isFree);
      const notCovered = unowned.filter((o) => !isFree(o));

      if (!targets.length) { ui.done({ ...stats, notCovered, nothing: true, seconds: 0 }); state.remaining = 0; return; }
      ui.build(targets);

      const count = () => ui.progress(stats.claimed + stats.viaBundle + stats.owned + stats.failed.length);
      const work = async (o) => {
        ui.tile(o.offerId, 'working');
        const r = await claim(o, csrf);
        if (r.result === 'claimed') { stats.claimed++; stats.granted += r.granted; ui.toast(o); }
        else if (r.result === 'owned') stats.owned++;
        else stats.failed.push({ title: o.title, why: r.why });
        ui.tile(o.offerId, r.result, r.why);
        count();
      };

      const bundles = targets.filter(isBundle).sort((a, b) => (b.pricing.basePrice || 0) - (a.pricing.basePrice || 0));
      let singles = targets.filter((o) => !isBundle(o));
      if (bundles.length) {
        ui.status(`Opening ${bundles.length} bundle${bundles.length > 1 ? 's' : ''}…`);
        await pool(bundles, work);
      }

      if (!state.stopped && singles.length && !bundles.length) {
        ui.status(`Grabbing ${plural(singles.length, 'item')}…`);
        await pool(singles, work);
      } else if (!state.stopped && singles.length) {
        ui.status('Checking what the bundles gave you…');
        const [shop2, midBal] = await Promise.all([loadShop(), getBalance()]);
        if (startBal != null && midBal != null && midBal < startBal) {
          throw new Error(`Safety stop: your V-Bucks went from ${startBal} to ${midBal}`);
        }
        const fresh = new Map(shop2.offers.map((o) => [o.offerId, o]));
        const left = [];
        for (const o of singles) {
          const f = fresh.get(o.offerId);
          if (f && owned(f)) { stats.viaBundle++; ui.tile(o.offerId, 'bundle'); }
          else if (f && !isFree(f)) { stats.failed.push({ title: o.title, why: 'no longer free' }); ui.tile(o.offerId, 'failed', 'no longer free'); }
          else left.push(o);
        }
        count();
        singles = left;
        if (singles.length && !state.stopped) {
          ui.status(`Grabbing ${singles.length} more item${singles.length > 1 ? 's' : ''}…`);
          await pool(singles, work);
        }
      }

      const endBal = await getBalance();
      state.remaining = stats.failed.length + (targets.length - (stats.claimed + stats.viaBundle + stats.owned + stats.failed.length));
      ui.done({
        ...stats, notCovered, stopped: state.stopped,
        seconds: (performance.now() - t0) / 1000,
        balance: { start: startBal, end: endBal },
      });
    } catch (e) {
      ui.error(String(e.message || e));
    } finally {
      state.running = false;
      liveShop = null;
      syncHero();
      refreshLive();
    }
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ICON = {
    arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M12.5 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    bang: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v8" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/><circle cx="12" cy="18.5" r="1.9" fill="currentColor"/></svg>',
    lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="3" fill="currentColor"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>',
    ask: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.2 9.3a2.9 2.9 0 1 1 4.3 2.5c-.9.5-1.5 1.2-1.5 2.2v.6" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="18.6" r="1.7" fill="currentColor"/></svg>',
    shield: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v5.5c0 4.3-3 8-7 9.5-4-1.5-7-5.2-7-9.5V6z" fill="currentColor" opacity=".18"/><path d="M8.5 12.2l2.4 2.4 4.6-4.8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  function pageShop() {
    try {
      const d = window.__reactRouterDataRouter?.state?.loaderData?.['routes/item-shop._index'];
      return d ? { loggedIn: d.isLoggedIn !== false, offers: collectOffers(d) } : null;
    } catch (_) { return null; }
  }

  function tokenUntil() {
    const el = [...document.querySelectorAll('button, span')].find((e) => e.children.length < 3 && /^Active until/i.test((e.textContent || '').trim()));
    if (!el) return '';
    const m = el.textContent.trim().match(/^Active until\s+([A-Za-z]+\s+\d+)/i);
    return m ? m[1] : '';
  }

  function tileHTML(o) {
    const src = thumb(o);
    return src ? `<img alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" src="${esc(src)}">` : `<span class="pt-tname">${esc(o.title)}</span>`;
  }

  function countTo(el, to, dur = 450) {
    const from = +el.textContent || 0;
    if (reduceMotion || to === from) { el.textContent = to; return; }
    const t0 = performance.now();
    (function step(t) {
      const p = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(from + (to - from) * e);
      if (p < 1) requestAnimationFrame(step);
    })(t0);
  }

  let hero = null, fab = null, io = null;

  // page data goes stale after claiming, refetch it
  let liveShop = null, liveFetching = false;
  async function refreshLive() {
    if (liveFetching) return;
    liveFetching = true;
    try { liveShop = await loadShop(); state.remaining = null; } catch (_) { /* ignore */ }
    finally { liveFetching = false; if (hero) hero.dataset.key = ''; updateHero(); }
  }

  // block is 'signin' or 'notoken' when there's nothing we can claim for this account
  function heroData() {
    const shop = liveShop || pageShop();
    if (!shop) return { n: state.remaining, block: '' };
    if (!shop.loggedIn) return { n: null, block: 'signin' };
    if (!hasToken(shop.offers)) return { n: null, block: 'notoken' };
    const free = shop.offers.filter((o) => !owned(o) && isFree(o)).length;
    return { n: state.remaining != null ? Math.min(state.remaining, free) : free, block: '' };
  }

  function buildHero(nativeBtn) {
    const el = document.createElement('button');
    el.id = 'pt-hero';
    el.type = 'button';
    // use epic's button classes so it looks native
    el.className = (nativeBtn?.className || '') + ' pt-native';
    el.innerHTML = '<span class="pt-hb-logo pt-logo"></span><span class="pt-hb-label">Claim all free</span><span class="pt-hb-n"></span>';
    el.addEventListener('click', () => { if (!state.running) run(); });
    return el;
  }

  function publish(n, block) {   // for the popup
    const d = document.documentElement.dataset;
    d.ptFree = n == null ? '' : String(n);
    d.ptUntil = tokenUntil();
    d.ptRunning = state.running ? '1' : '';
    d.ptBlock = block || '';
  }

  function updateHero() {
    const { n, block } = heroData();
    publish(n, block);
    if (fab) {
      const fn = fab.querySelector('.pt-fab-n');
      fn.textContent = n ?? '';
      fn.hidden = !n;
    }
    if (!hero) return;
    const key = `${n}|${state.running}|${block}`;
    if (hero.dataset.key === key) return;
    const changed = hero.dataset.key && hero.dataset.key.split('|')[0] !== String(n);
    hero.dataset.key = key;
    const label = hero.querySelector('.pt-hb-label');
    const badge = hero.querySelector('.pt-hb-n');
    hero.classList.toggle('is-running', state.running);
    hero.classList.toggle('is-done', !state.running && n === 0);
    if (state.running) { label.textContent = 'Claiming…'; badge.hidden = true; }
    else if (n === 0) { label.textContent = 'All claimed'; badge.hidden = false; badge.innerHTML = ICON.check; }
    else { label.textContent = 'Claim all free'; badge.hidden = n == null; badge.textContent = n ?? ''; }
    hero.title = block === 'signin' ? 'Sign in to claim'
      : block === 'notoken' ? 'No Pirate Shop token on this account'
      : n ? `Claim ${plural(n, 'free item')}. Never spends V-Bucks` : n === 0 ? 'You own every free item in today’s shop' : 'Claim every free item';
    if (changed && !reduceMotion) badge.animate([{ transform: 'scale(.4)' }, { transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: 450, easing: 'cubic-bezier(.34,1.56,.64,1)' });
  }

  function mountHero() {
    if (!SHOP_RE.test(location.pathname)) { hero?.remove(); setFab(false); return; }
    const headings = [...document.querySelectorAll('h1')];
    const h1 = headings.find((h) => /item\s*shop|магазин\s*предметов/i.test(h.textContent || '')) ||
      headings[0];
    const row = h1?.parentElement;
    if (!row) return;
    const buy = [...row.children].find((c) => c !== h1 && c.id !== 'pt-hero' && /v-bucks/i.test(c.textContent || ''));
    if (!hero) {
      hero = buildHero(buy);
      io = new IntersectionObserver(([e]) => setFab(!e.isIntersecting && e.boundingClientRect.top < 0), { threshold: 0 });
    }
    if (!hero.isConnected && !state.running) refreshLive();
    if (hero.parentElement !== row || (buy && hero.nextElementSibling !== buy)) {
      row.insertBefore(hero, buy || null);
      io.disconnect(); io.observe(hero);
    }
    updateHero();
  }

  function setFab(on) {
    if (on && (state.running || !SHOP_RE.test(location.pathname) || heroData().n === 0)) on = false;
    if (on && !fab) {
      fab = document.createElement('button');
      fab.id = 'pt-fab';
      fab.type = 'button';
      fab.setAttribute('aria-label', 'Claim all free items');
      fab.innerHTML = '<span class="pt-logo"></span><span class="pt-fab-n" hidden></span><span class="pt-fab-tip">Claim all free</span>';
      fab.addEventListener('click', () => { if (!state.running) run(); });
      document.body.appendChild(fab);
      updateHero();
    }
    if (fab) requestAnimationFrame(() => fab.classList.toggle('is-on', on));
  }

  function syncHero() { hero && (hero.dataset.key = ''); mountHero(); setFab(false); }

  let root = null;

  function openModal() {
    root?.remove();
    root = document.createElement('div');
    root.id = 'pt-root';
    root.innerHTML = `
      <div class="pt-scrim"></div>
      <div class="pt-modal" role="dialog" aria-modal="true" aria-label="Claiming free items">
        <div class="pt-m-top">
          <span class="pt-blob b1"></span><span class="pt-blob b2"></span><span class="pt-blob b3"></span>
          <div class="pt-m-logo"><span class="pt-logo"></span></div>
          <div class="pt-m-count" hidden><b class="pt-n">0</b><span class="pt-total"></span></div>
          <div class="pt-m-title" hidden></div>
          <div class="pt-status" aria-live="polite">Setting sail…</div>
          <div class="pt-bar" hidden><i></i></div>
          <div class="pt-toast-row"></div>
          <div class="pt-summary"></div>
        </div>
        <div class="pt-grid" hidden></div>
        <div class="pt-m-foot">
          <button type="button" class="pt-btn pt-stop">Stop <kbd>Esc</kbd></button>
        </div>
      </div>
      <canvas class="pt-confetti"></canvas>`;
    document.body.appendChild(root);
    const prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    root._restore = () => { document.documentElement.style.overflow = prevOverflow; };
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('is-open')));

    const $ = (s) => root.querySelector(s);
    const tiles = new Map();
    let total = 0;
    $('.pt-stop').onclick = () => { state.stopped = true; ui.status('Stopping after the current claims…'); $('.pt-stop').disabled = true; };
    $('.pt-stop').focus({ preventScroll: true });

    const ui = {
      status(text) { $('.pt-status').textContent = text; },
      build(offers) {
        total = offers.length;
        $('.pt-m-count').hidden = false;
        $('.pt-bar').hidden = false;
        $('.pt-total').textContent = `/ ${total}`;
        const grid = $('.pt-grid');
        grid.hidden = false;
        grid.innerHTML = '';
        offers.forEach((o, i) => {
          const t = document.createElement('div');
          t.className = 'pt-tile' + (isBundle(o) ? ' is-bundle' : '');
          t.style.setProperty('--c1', safeColor(o.color1, '#cfd6ff'));
          t.style.setProperty('--c2', safeColor(o.color2, '#8f9cff'));
          t.style.setProperty('--d', `${Math.min(i, 50) * 18}ms`);
          t.title = o.title;
          t.innerHTML = `${tileHTML(o)}<span class="pt-badge"></span>`;
          grid.appendChild(t);
          tiles.set(o.offerId, t);
        });
      },
      tile(id, status, why) {
        const t = tiles.get(id);
        if (!t) return;
        t.classList.remove('s-working');
        const s = status === 'owned' ? 'bundle' : status;
        t.classList.add('s-' + s);
        const badge = t.querySelector('.pt-badge');
        if (s === 'claimed' || s === 'bundle') badge.innerHTML = ICON.check;
        if (s === 'failed') badge.innerHTML = ICON.bang;
        if (why) t.title += `: ${why}`;
        if (s === 'working') t.scrollIntoView?.({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
        if (s === 'claimed' && !reduceMotion) {
          t.animate([{ transform: 'scale(.82)' }, { transform: 'scale(1.14)' }, { transform: 'scale(1)' }],
            { duration: 520, easing: 'cubic-bezier(.34,1.56,.64,1)' });
          sparkle(t);
        }
      },
      progress(done) {
        countTo($('.pt-n'), done);
        $('.pt-bar i').style.width = `${total ? (done / total) * 100 : 0}%`;
      },
      toast(o) {
        const row = $('.pt-toast-row');
        row.innerHTML = `<span class="pt-toast"><span class="pt-toast-img" style="--c1:${safeColor(o.color1, '#ffe27a')};--c2:${safeColor(o.color2, '#ffb703')}">${tileHTML(o)}</span><span class="pt-toast-t">${esc(o.title)}</span><span class="pt-toast-ok">${ICON.check}</span></span>`;
      },
      done(s) {
        root.classList.add('is-done');
        $('.pt-toast-row').innerHTML = '';
        $('.pt-bar').hidden = true;
        const got = s.claimed + s.viaBundle + s.owned;
        const secs = s.seconds < 60 ? `${s.seconds.toFixed(1)} seconds` : `${Math.floor(s.seconds / 60)} min ${Math.round(s.seconds % 60)} s`;
        const title = $('.pt-m-title');
        title.hidden = false;
        if (s.nothing) {
          $('.pt-m-count').hidden = true;
          title.textContent = 'Nothing left to claim';
          ui.status('You already own every free item in today’s shop.');
        } else {
          countTo($('.pt-n'), got, 300);
          title.textContent = s.stopped ? 'Stopped' : got ? 'All yours!' : 'Nothing claimed';
          ui.status(s.stopped
            ? `Got ${plural(got, 'item')} before stopping.`
            : `${plural(s.granted + s.viaBundle, 'cosmetic')} added to your locker in ${secs}.`);
        }
        const bal = s.balance && s.balance.start != null && s.balance.end != null
          ? (s.balance.end < s.balance.start
            ? `<span class="pt-chip pt-chip-bad">${ICON.bang} V-Bucks changed: ${s.balance.start} → ${s.balance.end}</span>`
            : `<span class="pt-chip pt-chip-ok">${ICON.shield} V-Bucks untouched · ${s.balance.end.toLocaleString()}</span>`) : '';
        const stat = (cls, n, label) => n ? `<span class="pt-chip ${cls}"><i></i><b>${n}</b> ${label}</span>` : '';
        const chips = [
          stat('pt-c-claimed', s.claimed, s.claimed === 1 ? 'claim' : 'claims'),
          stat('pt-c-bundle', s.viaBundle + s.owned, 'came with bundles'),
          stat('pt-c-failed', s.failed.length, 'skipped'),
        ].join('');
        const failed = s.failed.length
          ? `<details class="pt-more"><summary>Why ${s.failed.length === 1 ? 'one was' : `${s.failed.length} were`} skipped</summary><ul>${s.failed.map((f) => `<li><b>${esc(f.title)}</b><span>${esc(f.why)}</span></li>`).join('')}</ul></details>` : '';
        const nc = s.notCovered?.length
          ? `<details class="pt-more"><summary>${plural(s.notCovered.length, 'item')} the token doesn’t cover</summary><ul>${s.notCovered.map((o) => {
              const price = Number(o.pricing?.finalPrice);
              const priceLabel = o.pricing?.currencyType === 'RealMoney'
                ? 'real-money pack'
                : Number.isFinite(price) ? `${price.toLocaleString()} V-Bucks` : 'price unavailable';
              return `<li><b>${esc(o.title)}</b><span>${priceLabel}</span></li>`;
            }).join('')}</ul></details>` : '';
        $('.pt-summary').innerHTML = `<div class="pt-chips">${bal}${chips}</div>${failed}${nc}`;
        const foot = $('.pt-m-foot');
        const again = s.stopped || s.failed.length;
        foot.innerHTML = `${again ? '<button type="button" class="pt-btn pt-again">Try again</button>' : ''}
          <button type="button" class="pt-btn pt-primary pt-finish">Done</button>`;
        foot.querySelector('.pt-again')?.addEventListener('click', () => { closeModal(); run(); });
        foot.querySelector('.pt-finish').onclick = () => location.reload();
        foot.querySelector('.pt-finish').focus({ preventScroll: true });
        if (!s.stopped && got > 0) confetti(root.querySelector('.pt-confetti'), $('.pt-m-logo'));
      },
      error(msg) {
        root.classList.add('is-done', 'is-error');
        $('.pt-bar').hidden = true;
        $('.pt-toast-row').innerHTML = '';
        const title = $('.pt-m-title');
        title.hidden = false;
        title.textContent = 'Hit a little snag';
        ui.status(`${msg}. Nothing was charged.`);
        const foot = $('.pt-m-foot');
        foot.innerHTML = '<button type="button" class="pt-btn">Close</button><button type="button" class="pt-btn pt-primary">Try again</button>';
        foot.children[0].onclick = closeModal;
        foot.children[1].onclick = () => { closeModal(); run(); };
        foot.children[1].focus({ preventScroll: true });
      },
      notice(kind) {
        const n = kind === 'signin'
          ? { icon: ICON.lock, title: 'Sign in first', text: 'You’re not signed in on fortnite.com. Sign in with your Pirate Shop token account and try again.' }
          : { icon: ICON.ask, title: 'No token here', text: 'This account doesn’t have an active Pirate Shop Access token, so the shop still costs V-Bucks. Nothing was bought.' };
        root.classList.add('is-done', 'is-notice', `is-${kind}`);
        $('.pt-bar').hidden = true;
        $('.pt-toast-row').innerHTML = '';
        $('.pt-m-logo').insertAdjacentHTML('beforeend', `<span class="pt-m-tag">${n.icon}</span>`);
        const title = $('.pt-m-title');
        title.hidden = false;
        title.textContent = n.title;
        ui.status(n.text);
        const foot = $('.pt-m-foot');
        foot.innerHTML = kind === 'signin'
          ? '<button type="button" class="pt-btn">Close</button><button type="button" class="pt-btn pt-primary">Sign in</button>'
          : '<button type="button" class="pt-btn pt-primary">Got it</button>';
        foot.firstElementChild.onclick = closeModal;
        if (kind === 'signin') foot.lastElementChild.onclick = signIn;
        foot.lastElementChild.focus({ preventScroll: true });
      },
    };
    return ui;
  }

  // epic's own sign in link lives inside their nav's shadow dom
  function signIn() {
    const a = document.querySelector('fortnite-navigation')?.shadowRoot?.querySelector('a[href*="/login"]');
    if (a) a.click(); else location.href = '/item-shop/login';
  }

  function closeModal() {
    if (!root) return;
    const r = root; root = null;
    r._restore?.();
    r.classList.remove('is-open');
    setTimeout(() => r.remove(), 300);
    syncHero();
  }

  function sparkle(tile) {
    const colors = ['#ffd23f', '#ff8fb1', '#7cd4ff', '#8ef0b4'];
    for (let i = 0; i < 7; i++) {
      const s = document.createElement('i');
      s.className = 'pt-spark';
      const a = (i / 7) * Math.PI * 2 + Math.random() * .5;
      const d = 26 + Math.random() * 16;
      s.style.cssText = `--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d}px;background:${colors[i % colors.length]}`;
      tile.appendChild(s);
      setTimeout(() => s.remove(), 700);
    }
  }

  function confetti(canvas, fromEl) {
    if (reduceMotion || !canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(2, devicePixelRatio || 1);
    const W = canvas.width = innerWidth * dpr, H = canvas.height = innerHeight * dpr;
    const rc = fromEl?.getBoundingClientRect();
    const ox = rc ? (rc.left + rc.width / 2) * dpr : W / 2, oy = rc ? (rc.top + rc.height / 2) * dpr : H / 3;
    const colors = ['#ffd23f', '#ffb703', '#ff8fb1', '#7cd4ff', '#8ef0b4', '#c7a6ff'];
    const parts = Array.from({ length: 140 }, (_, i) => {
      const a = Math.random() * Math.PI * 2, sp = (Math.random() * 14 + 6) * dpr;
      return { x: ox, y: oy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 8 * dpr, r: (Math.random() * 5 + 3.5) * dpr,
        rot: Math.random() * 6, vr: (Math.random() - .5) * .3, kind: i % 5 === 0 ? 'coin' : i % 3 === 0 ? 'ring' : 'dot', c: colors[i % colors.length] };
    });
    const t0 = performance.now();
    (function frame(t) {
      ctx.clearRect(0, 0, W, H);
      const life = (t - t0) / 2600;
      for (const p of parts) {
        p.vy += .38 * dpr; p.vx *= .985; p.vy *= .985; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
        ctx.globalAlpha = Math.max(0, 1 - life * life);
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        if (p.kind === 'coin') {
          ctx.scale(Math.abs(Math.cos(p.rot * 2)) * .85 + .15, 1);
          ctx.fillStyle = '#ffcf2e'; ctx.beginPath(); ctx.arc(0, 0, p.r * 1.3, 0, 7); ctx.fill();
          ctx.fillStyle = '#ffe680'; ctx.beginPath(); ctx.arc(0, 0, p.r * .7, 0, 7); ctx.fill();
        } else if (p.kind === 'ring') {
          ctx.strokeStyle = p.c; ctx.lineWidth = 2.2 * dpr; ctx.beginPath(); ctx.arc(0, 0, p.r, 0, 7); ctx.stroke();
        } else {
          ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(0, 0, p.r, 0, 7); ctx.fill();
        }
        ctx.restore();
      }
      if (life < 1) requestAnimationFrame(frame); else ctx.clearRect(0, 0, W, H);
    })(t0);
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !root) return;
    e.stopPropagation();
    if (state.running) root.querySelector('.pt-stop')?.click();
    else if (root.classList.contains('is-done')) closeModal();
  }, true);



  mountHero();
  setInterval(mountHero, 800);   // react keeps removing the button
})();
