// @ts-nocheck
(function () {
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

    var STORE_NAME = 'ai_messages';

    var sessionIndexRevision = 0;
    function noteSessionWrite() { sessionIndexRevision++; }

    function scanCoachRows(project, stopAfter, database) {
        return (database ? Promise.resolve(database) : window.storageIdb.open()).then(function (db) {
            var tx = db.transaction(STORE_NAME, 'readonly');
            var done = txDone(tx);
            // The primary cursor includes imported rows missing byUpdatedAt.
            var request = tx.objectStore(STORE_NAME).openCursor();
            var output = [];
            request.onsuccess = function () {
                var cursor = request.result;
                if (!cursor) return;
                var projected = project(cursor.value);
                if (projected) {
                    output.push(projected);
                    if (stopAfter) stopAfter(output);
                }
                cursor.continue();
            };
            return done.then(function () { return output; });
        });
    }

    function validCoachRow(row) {
        return (typeof row?.id === 'string' && !!row.id) || Number.isFinite(row?.id);
    }

    function visibleCoachRow(row) {
        return validCoachRow(row) && !row.deleted && !(row.role === 'assistant' && row.versionActive === false);
    }

    function coachSearchOrder(a, b) {
        var delta = coachSearchTimestamp(b) - coachSearchTimestamp(a);
        return delta || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    }

    function coachSearchTimestamp(row) {
        return Number(row.updatedAt || row.createdAt) || Date.parse(row.at || row.date || '') || 0;
    }

    var adviceCollections = {
        get sessionIndexRevision() { return sessionIndexRevision; },
        notifySnapshotCommitted: noteSessionWrite,

        getSessionIndexRows: function (database) {
            return scanCoachRows(function (row) {
                if (!validCoachRow(row)) return null;
                // Tombstones and hidden versions are intentional: they need to
                // suppress stale working-set counterparts in the repository.
                return {
                    id: row.id, role: row.role, coachSessionId: row.coachSessionId,
                    replyToId: row.replyToId, deleted: row.deleted, versionActive: row.versionActive,
                    coachTitleProjection: window.coachTitleMetadata?.readCoachTitle(row) || null,
                    versionIdx: row.versionIdx, versionPinned: row.versionPinned,
                    createdAt: row.createdAt, updatedAt: row.updatedAt, at: row.at, date: row.date,
                    titleSnippet: visibleCoachRow(row) && row.role === 'user' && typeof row.content === 'string'
                        ? row.content.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
                };
            }, null, database);
        },

        searchSessionRows: function (term, limit) {
            term = String(term || '').normalize('NFKC').toLowerCase().trim();
            if (!term) return Promise.resolve([]);
            limit = Math.max(1, Math.min(2048, Math.trunc(Number(limit) || 30)));
            return scanCoachRows(function (row) {
                if (!visibleCoachRow(row)) return null;
                return [row.content, row.model, row.provider, row.role, String(row.id), row.at, row.date].some(function (value) {
                    return typeof value === 'string' && value.normalize('NFKC').toLowerCase().includes(term);
                }) ? row : null;
            }, function (rows) {
                // Keep only a bounded newest set while scanning once.
                if (rows.length > limit * 2) {
                    rows.sort(coachSearchOrder);
                    rows.length = limit;
                }
            }).then(function (rows) { return rows.sort(coachSearchOrder).slice(0,limit); });
        },

        // One bounded local scan, restricted before matching to the active
        // session. Unlike all-session UI search, this cannot return another
        // conversation's body to the Coach request builder.
        searchContextSessionRows: function (sessionId, terms, limit, excludeIds) {
            if (!sessionId || !Array.isArray(terms) || !terms.length) return Promise.resolve([]);
            var words = terms.map(function (term) { return String(term).normalize('NFKC').toLowerCase(); }).filter(Boolean).slice(0, 16);
            limit = Math.max(1, Math.min(24, Math.trunc(Number(limit) || 12)));
            var excluded = new Set((Array.isArray(excludeIds) ? excludeIds : []).map(String));
            function score(row) {
                var body = String(row.content || '').normalize('NFKC').toLowerCase();
                return words.reduce(function (sum, word) { return sum + (body.includes(word) ? Math.min(8, word.length) : 0); }, 0);
            }
            function order(a,b) { return score(b)-score(a) || coachSearchOrder(a,b); }
            return scanCoachRows(function (row) {
                var sid = (typeof row?.coachSessionId === 'string' ? row.coachSessionId.trim() : '') || 'legacy';
                if (sid !== sessionId || excluded.has(String(row.id)) || !visibleCoachRow(row) || row.pending || row.error || row.prescriptionStale || !row.content) return null;
                return score(row) >= 2 ? row : null;
            }, function (rows) {
                if (rows.length > 2 * limit) { rows.sort(order); rows.length = limit; }
            }).then(function (rows) { return rows.sort(order).slice(0,limit); });
        },

        // Stream finalization must not write a tab's older Rx or history.
        // Read the recovery fence in the same transaction as these row writes.
        putCoachTurn: async function (key, records, before) {
            const app = window.data, working = app?.db;
            const adapter = app?._storage;
            if (!adapter?.commitRows || !Array.isArray(records) || !records.length || !Array.isArray(before)) {
                throw new Error('本机对话保存版本尚未核对，未写入');
            }
            const rows = JSON.parse(JSON.stringify(records));
            const proofs = JSON.parse(JSON.stringify(before));
            const { prepareCoachRows, sameWorkingRow } = await import('./working-row-commit.js');
            const result = await adapter.commitRows(key, STORE_NAME, rows.map(row => row.id),
                current => prepareCoachRows(rows, proofs, current),
                committed => app.db === working && committed.every(row => sameWorkingRow(working.health.aiAdviceChat.find(item => item.id === row.id), row)));
            if (result.changed) noteSessionWrite();
            return result;
        },

        putMany: function (records) {
            if (!Array.isArray(records) || !records.length) return Promise.resolve();
            return window.storageIdb.open().then(function (db) {
                var tx = db.transaction(STORE_NAME, 'readwrite');
                var store = tx.objectStore(STORE_NAME);
                for (var i = 0; i < records.length; i++) {
                    store.put(records[i]);
                }
                return txDone(tx).then(noteSessionWrite);
            });
        },

        getAll: function () {
            return window.storageIdb.open().then(function (db) {
                var tx = db.transaction(STORE_NAME, 'readonly');
                var store = tx.objectStore(STORE_NAME);
                return requestToPromise(store.getAll()).then(function (results) {
                    return txDone(tx).then(function () { return results || []; });
                });
            });
        },

        getAllIds: function () {
            return window.storageIdb.open().then(function (db) {
                return new Promise(function (resolve, reject) {
                    var tx = db.transaction(STORE_NAME, 'readonly');
                    var store = tx.objectStore(STORE_NAME);
                    // Open cursor on 'byUpdatedAt' to maintain chronological order
                    var request = store.index('byUpdatedAt').openCursor(null, 'next');
                    var ids = [];
                    request.onsuccess = function () {
                        var cursor = request.result;
                        if (!cursor) {
                            txDone(tx).then(function () { resolve(ids); }, function () { resolve(ids); });
                            return;
                        }
                        if (cursor.value && !cursor.value.deleted && !(cursor.value.role === 'assistant' && cursor.value.versionActive === false)) {
                            ids.push(cursor.value.id);
                        }
                        cursor.continue();
                    };
                    request.onerror = function () { reject(request.error || new Error('IDB cursor failed')); };
                });
            });
        },

        getByIds: function (ids) {
            if (!Array.isArray(ids) || !ids.length) return Promise.resolve([]);
            return window.storageIdb.open().then(function (db) {
                var tx = db.transaction(STORE_NAME, 'readonly');
                var store = tx.objectStore(STORE_NAME);
                var promises = ids.map(function (id) { return requestToPromise(store.get(id)); });
                return Promise.all(promises).then(function (results) {
                    return txDone(tx).then(function () { return results; });
                });
            });
        },

        getSince: function (ts) {
            return window.storageIdb.open().then(function (db) {
                var tx = db.transaction(STORE_NAME, 'readonly');
                var store = tx.objectStore(STORE_NAME);
                var index = store.index('byUpdatedAt');
                var range = IDBKeyRange.lowerBound(ts, true);
                return requestToPromise(index.getAll(range)).then(function (results) {
                    return txDone(tx).then(function () { return results || []; });
                });
            });
        },

        getPage: function (offset, limit) {
            return window.storageIdb.open().then(function (db) {
                return new Promise(function (resolve, reject) {
                    var tx = db.transaction(STORE_NAME, 'readonly');
                    var store = tx.objectStore(STORE_NAME);
                    var index = store.index('byUpdatedAt');
                    var results = [];
                    var skipped = 0;
                    var collected = 0;
                    var finished = false;
                    var request = index.openCursor(null, 'prev');
                    request.onsuccess = function () {
                        var cursor = request.result;
                        if (!cursor || collected >= limit) {
                            if (!finished) {
                                finished = true;
                                txDone(tx).then(function () { resolve(results); }, function () { resolve(results); });
                            }
                            return;
                        }
                        if (skipped < offset) { skipped++; cursor.continue(); return; }
                        results.push(cursor.value);
                        collected++;
                        cursor.continue();
                    };
                    request.onerror = function () { reject(request.error || new Error('IDB cursor failed')); };
                });
            });
        },

        getById: function (id) {
            if (!id) return Promise.resolve(null);
            return window.storageIdb.open().then(function (db) {
                var tx = db.transaction(STORE_NAME, 'readonly');
                var store = tx.objectStore(STORE_NAME);
                return requestToPromise(store.get(id)).then(function (result) {
                    return txDone(tx).then(function () { return result || null; });
                });
            });
        },

        append: function (record) {
            if (!record || !record.id) return Promise.resolve();
            return window.storageIdb.open().then(function (db) {
                var tx = db.transaction(STORE_NAME, 'readwrite');
                tx.objectStore(STORE_NAME).put(record);
                return txDone(tx).then(noteSessionWrite);
            });
        },

        update: function (record) {
            if (!record || !record.id) return Promise.resolve();
            return window.storageIdb.open().then(function (db) {
                var tx = db.transaction(STORE_NAME, 'readwrite');
                tx.objectStore(STORE_NAME).put(record);
                return txDone(tx).then(noteSessionWrite);
            });
        },

        deleteByIds: function (ids) {
            if (!Array.isArray(ids) || !ids.length) return Promise.resolve();
            return window.storageIdb.open().then(function (db) {
                var tx = db.transaction(STORE_NAME, 'readwrite');
                var store = tx.objectStore(STORE_NAME);
                for (var i = 0; i < ids.length; i++) {
                    store.delete(ids[i]);
                }
                return txDone(tx).then(noteSessionWrite);
            });
        },

        clear: function () {
            return window.storageIdb.open().then(function (db) {
                var tx = db.transaction(STORE_NAME, 'readwrite');
                tx.objectStore(STORE_NAME).clear();
                return txDone(tx).then(noteSessionWrite);
            });
        },

        count: function () {
            return window.storageIdb.open().then(function (db) {
                var tx = db.transaction(STORE_NAME, 'readonly');
                return requestToPromise(tx.objectStore(STORE_NAME).count()).then(function (count) {
                    return txDone(tx).then(function () { return count || 0; });
                });
            });
        },

        search: function (keyword, limit) {
            limit = limit || 100;
            if (!keyword) return Promise.resolve([]);
            var term = keyword.toLowerCase();
            return window.storageIdb.open().then(function (db) {
                return new Promise(function (resolve, reject) {
                    var tx = db.transaction(STORE_NAME, 'readonly');
                    var store = tx.objectStore(STORE_NAME);
                    var index = store.index('byUpdatedAt'); // Sort by newest first
                    var results = [];
                    var collected = 0;
                    var finished = false;
                    var request = index.openCursor(null, 'prev');
                    request.onsuccess = function () {
                        var cursor = request.result;
                        if (!cursor || collected >= limit) {
                            if (!finished) {
                                finished = true;
                                txDone(tx).then(function () { resolve(results); }, function () { resolve(results); });
                            }
                            return;
                        }
                        var record = cursor.value;
                        if (record && !record.deleted) {
                            var contentMatch = record.content && record.content.toLowerCase().indexOf(term) > -1;
                            var modelMatch = record.model && record.model.toLowerCase().indexOf(term) > -1;
                            var roleMatch = record.role && record.role.toLowerCase().indexOf(term) > -1;
                            if (contentMatch || modelMatch || roleMatch) {
                                results.push(record);
                                collected++;
                            }
                        }
                        cursor.continue();
                    };
                    request.onerror = function () { reject(request.error || new Error('IDB search cursor failed')); };
                });
            });
        }
    };

    if (typeof window !== 'undefined') window.adviceCollections = adviceCollections;
})();
