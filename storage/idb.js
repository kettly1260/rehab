// @ts-nocheck
(function () {
    const DB_NAME = 'rehab_pro_storage';
    const STORE_NAME = 'kv';
    const HISTORY_STORE_NAME = 'history';
    const AI_MESSAGES_STORE_NAME = 'ai_messages';
    const DB_VERSION = 4;

    const RESTORE_NEXT = '__rehabLocalRestoreNext';
    const restore = () => import('./local-restore-generation.js');
    let boundName = DB_NAME;

    function openRoot(migrations) {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);
            request.onupgradeneeded = (event) => {
                for (let version = event.oldVersion + 1; version <= DB_VERSION; version++) {
                    migrations[version](request.result, request.transaction);
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('Open IndexedDB failed'));
        });
    }

    const migrations = {
        1: async function (db) {
            if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
        },
        2: async function () {},
        3: async function (db) {
            if (!db.objectStoreNames.contains(HISTORY_STORE_NAME)) {
                var store = db.createObjectStore(HISTORY_STORE_NAME, { keyPath: 'id' });
                store.createIndex('byUpdatedAt', 'updatedAt', { unique: false });
                store.createIndex('byDateKey', 'dayKey', { unique: false });
            }
        },
        4: async function (db) {
            if (!db.objectStoreNames.contains(AI_MESSAGES_STORE_NAME)) {
                var store = db.createObjectStore(AI_MESSAGES_STORE_NAME, { keyPath: 'id' });
                store.createIndex('byUpdatedAt', 'updatedAt', { unique: false });
                store.createIndex('byRole', 'role', { unique: false });
            }
        }
    };

    function requestToPromise(request) {
        return new Promise(function (resolve, reject) {
            request.onsuccess = function () { resolve(request.result); };
            request.onerror = function () { reject(request.error || new Error('IDB request failed')); };
        });
    }

    function txDone(tx) {
        return new Promise(function (resolve, reject) {
            tx.oncomplete = function () { resolve(); };
            tx.onerror = function () { reject(tx.error || new Error('IDB transaction failed')); };
            tx.onabort = function () { reject(tx.error || new Error('IDB transaction aborted')); };
        });
    }

    const storageIdb = {
        DB_NAME: DB_NAME,
        STORE_NAME: STORE_NAME,
        HISTORY_STORE_NAME: HISTORY_STORE_NAME,
        AI_MESSAGES_STORE_NAME: AI_MESSAGES_STORE_NAME,
        DB_VERSION: DB_VERSION,
        migrations: migrations,
        _openPromise: null,

        get activeDatabaseName() { return boundName; },
        get isLocalRestoreGeneration() { return boundName !== DB_NAME; },


        open() {
            if (!this._openPromise) this._openPromise = openRoot(migrations).then(async db => {
                try {
                    const tx = db.transaction(STORE_NAME, 'readonly');
                    const [next] = await Promise.all([requestToPromise(tx.objectStore(STORE_NAME).get(RESTORE_NEXT)), txDone(tx)]);
                    if (next === undefined) return db;
                } catch (error) {
                    db.close();
                    throw error;
                }
                db.close();
                const active = await (await restore()).followRestores(this);
                boundName = active.name;
                return active;
            });
            return this._openPromise;
        },

        async isCurrentLocalRestoreGeneration() {
            return (await this.get(RESTORE_NEXT)) === null;
        },

        async captureLocalRestoreFence(dbKey, cfgKey = '') {
            return (await restore()).captureLocalRestoreFence(this, dbKey, cfgKey);
        },

        async publishLocalRestore(options) {
            return (await restore()).publishLocalRestore(this, options);
        },

        async writeRestoredWorking(dbKey, working) {
            return (await restore()).writeRestoredWorking(this, dbKey, working);
        },

        async get(key, ...otherKeys) {
            const db = await this.open();
            const tx = db.transaction(STORE_NAME, 'readonly');
            const store = tx.objectStore(STORE_NAME);
            const done = txDone(tx);
            const requests = [key, ...otherKeys].map((item) => requestToPromise(store.get(item)).then(value => value ?? null));
            const values = await Promise.all([...requests, done]);
            values.pop();
            return otherKeys.length ? values : values[0];
        },

        async getBackupState(key) {
            const [value, marker] = await this.get(key, key + ':backup-recovery-v1');
            return { value, marker };
        },

        async set(key, value) {
            const db = await this.open();
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).put(value, key);
            await txDone(tx);
        },

        async remove(key) {
            const db = await this.open();
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).delete(key);
            await txDone(tx);
        },

        async clear() {
            const db = await this.open();
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).clear();
            await txDone(tx);
        },

        async destroy() {
            const db = await this.open();
            if (this.isLocalRestoreGeneration || !(await this.isCurrentLocalRestoreGeneration())) {
                throw new Error('不能清空已有恢复数据区');
            }
            db.close();
            this._openPromise = null;
            await new Promise(function (resolve, reject) {
                const request = indexedDB.deleteDatabase(DB_NAME);
                request.onsuccess = function () { resolve(); };
                request.onerror = function () { reject(request.error || new Error('Delete IndexedDB failed')); };
                request.onblocked = function () { resolve(); };
            });
        }
    };

    if (typeof window !== 'undefined') window.storageIdb = storageIdb;
})();
