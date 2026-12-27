// Private persistence provenance. Never put these tokens in data.db or archives.
export const revisionKey = key => key + ':working-revision-v1';
export const revisionState = (stamp, metadata) => ({ stamp: stamp ?? null, lastModified: Number(metadata?.lastModified || 0) });
export function newRevision() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
}
export function staleWorkingSnapshot() {
    return Object.assign(new Error('其他页面已保存更新。本页草稿仍在，请保留草稿，刷新核对后重试。'), { code: 'STALE_WORKING_SNAPSHOT' });
}
export function assertWorkingRevision(expected, stamp, metadata) {
    const current = revisionState(stamp, metadata);
    if (expected && (expected.stamp !== current.stamp || expected.lastModified !== current.lastModified)) throw staleWorkingSnapshot();
}

// Each writer owns one pending slot. No shared localStorage compare-and-set is
// assumed, and unrelated writers never overwrite/remove each other's slots.
/** @param {string} key @param {any} host @param {Storage} ls @param {(key:string,value:string)=>boolean} safeSet */
export function createWorkingRevision(key, host, ls, safeSet) {
    const prefix = key + ':emergency-v2:';
    const own = prefix + newRevision();
    let trusted, inFlight, pending, goalFlight, journal, compatibility, rowFlight=0, blocked = false, notice = false, noticeTimer, tail = Promise.resolve();
    /** @template T @param {()=>T|Promise<T>} task @returns {Promise<T>} */
    function serialize(task) {
        const next = tail.then(task);
        tail = next.then(() => {}, () => {});
        return next;
    }
    const event = (name, extra) => host.errorBus?.event?.('storage', name, extra);
    function setTrusted(stamp, meta) {
        trusted = revisionState(stamp, meta);
    }
    function expected() {
        if (blocked) throw staleWorkingSnapshot();
        if (!trusted) throw new Error('本机持久化版本尚未核对，未保存');
        return trusted;
    }
    function verifyRead({ revision, value, marker }) {
        if (marker != null || value?.__backupRecoveryRevision !== undefined) throw staleWorkingSnapshot();
        assertWorkingRevision(trusted, revision, value);
    }
    async function candidates(generation, root) {
        const base=expected();
        let found=false;
        try {
            for(let i=0;i<ls.length;i++)if(ls.key(i)?.startsWith(prefix)){found=true;break;}
        } catch {event('emergency-slot-unavailable',{});}
        if(!found)return null;
        const module=await import('./emergency-recovery-selection.js').catch(()=>null);
        if(!module){blocked=true;host.toast?.show?.('应急草稿暂无法核对，已保留；本页暂不保存，请刷新重试。','warn');return false;}
        const result=await module.selectEmergency(ls,prefix,host,{...base,generation,root},{serialize,commit},key);
        blocked=result.blocked;
        return result.candidate;
    }
    const pendingWarning = '兼容快照失败，等待数据库保存，请勿退出。';
    function mirrorFailure(immediate = false) {
        if (notice) return;
        const show = () => {
            noticeTimer = undefined;
            if (!pending || pending.ok) return;
            notice = true;
            host.toast?.show?.(pendingWarning, 'warn');
        };
        // Most fallback copies fail because localStorage is full. Give the
        // authoritative write its normal debounce/transaction window first.
        // A real failed commit must still warn immediately.
        if (immediate) { clearTimeout(noticeTimer); show(); }
        else if (noticeTimer === undefined) noticeTimer = setTimeout(show, 2000);
    }
    async function reportCompatibility(compatible) {
        if (!pending) {
            clearTimeout(noticeTimer);
            noticeTimer = undefined;
            notice = false;
            const toast = host.document?.getElementById?.('appToast');
            if (toast?.querySelector?.('.app-toast-text')?.textContent === pendingWarning) toast.classList?.remove?.('show');
        }
        // Optional diagnostic only, written AFTER native ACK. Never use this
        // flag to recover data or to infer that a write succeeded.
        const statusKey = key + ':compat-mirror-status-v1';
        if (compatibility === undefined) {
            try { compatibility = (await host.storageIdb?.get?.(statusKey)) === 'degraded'; }
            catch { compatibility = false; }
        }
        const degraded = !compatible;
        if (degraded !== compatibility) {
            compatibility = degraded;
            try { await host.storageIdb?.set?.(statusKey, degraded ? 'degraded' : 'ok'); } catch {}
            if (degraded) try { host.toast?.show?.('已保存到 IndexedDB；兼容快照未更新，未删记录。', 'warn'); } catch {}
        }
    }
    function writePending(meta, generation, retry = false) {
        if (!trusted || blocked) return false;
        const metadata = JSON.stringify(meta);
        const header = JSON.stringify({ generation, baseStamp: trusted.stamp, baseLastModified: trusted.lastModified, parentCommit: inFlight || null });
        const payload = header.slice(0, -1) + ',"meta":' + metadata + '}';
        if (pending?.payload === payload && (!retry || pending.ok)) return pending.ok;
        const ok = safeSet(own, payload);
        pending = { payload, metadata, ok };
        if (!ok) mirrorFailure();
        return ok;
    }
    function writeGoalPending(command, clock, deviceId, generation) {
        if(blocked || !journal)return false;
        if(rowFlight){
            if(rowFlight===2){
                host.toast?.show?.('记录更新进行中；目标草稿仍待数据库保存，期间退出不保证恢复。','warn');
                rowFlight=3;
            }
            return false;
        }
        const next=journal.buildGoalPending({trusted,pending,inFlight,goalFlight},command,clock,deviceId,generation);
        if(!next)return false;
        if(pending?.payload!==next.payload){
            const ok=safeSet(own,next.payload);
            pending={...next,ok};
            if(!ok)mirrorFailure();
        }
        return true;
    }
    async function commit(meta, generation, write, mirror = true, goal = null) {
        const base = expected();
        const token = newRevision();
        // Reuse synchronous pending serialization and failed attempt when exact.
        const compact=mirror && goal && writeGoalPending(goal,meta.lastModified,meta.deviceId,generation);
        const ok = !mirror || (compact ? pending.ok : writePending(meta, generation));
        const snapshot = pending;
        if (mirror) inFlight = token;
        if(compact)goalFlight={command:goal,clock:meta.lastModified};
        try {
            await write({ expectedRevision: base, nextRevision: token });
        } catch (error) {
            if (mirror && !ok) mirrorFailure(true);
            if (error?.code === 'STALE_WORKING_SNAPSHOT') {
                blocked = true;
                event('stale-working-snapshot', {});
                host.toast?.show?.(error.message, 'error');
            }
            // A later explicit retry may retry a genuine quota failure.
            if (pending === snapshot && !ok) pending = null;
            throw error;
        } finally { inFlight = goalFlight = null; }
        setTrusted(token, meta);
        if (!mirror) return;
        let compatible = ok;
        if (pending === snapshot) {
            // Only our slot, and only when it contains exactly what committed.
            if (ok) {
                try { ls.removeItem(own); } catch { /* committed metadata remains authoritative */ }
                compatible = safeSet(key, snapshot.metadata ?? JSON.stringify(meta));
            }
            pending = null;
            try { await reportCompatibility(compatible); } catch { /* advisory state cannot invalidate native ACK */ }
        }
    }
    async function commitRows(write, reconcile, allowForeign) {
        return serialize(async () => {
            const base = expected(), token = newRevision();
            if(pending?.goal)throw Object.assign(new Error('目标草稿尚未保存，请先保存目标后重试此操作。'),{code:'GOAL_DRAFT_PENDING'});
            rowFlight=allowForeign?2:1;
            if (!allowForeign) inFlight = token;
            try {
                const ack = await write({ expectedRevision: base, nextRevision: token, allowForeign });
                let coherent = !ack.changed;
                if (ack.changed) try { coherent = reconcile(ack.rows) === true; } catch {}
                if (ack.foreign || !coherent) blocked = true;
                else if (ack.changed) setTrusted(ack.stamp, { lastModified: ack.prior.lastModified });
                return { ...ack, reconciled: coherent && !ack.foreign };
            } catch (error) {
                if (['STALE_WORKING_SNAPSHOT','STALE_WORKING_ROW'].includes(error?.code)) blocked = true;
                throw error;
            } finally { inFlight = null; rowFlight=0; }
        });
    }
    return { setTrusted, expected, verifyRead, candidates, writePending, writeGoalPending, prepareGoalMirror(module) { if(typeof module?.buildGoalPending!=='function')return false; journal=module; return true; }, commit, serialize, commitRows, block() { blocked = true; }, get blocked() { return blocked; }, get stamped() { return trusted?.stamp != null && !blocked; } };
}
