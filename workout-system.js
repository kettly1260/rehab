// @ts-nocheck
const workout = window.workout = window.workout || {};

Object.assign(workout, {
    isPlaying: false, isPaused: false, skipFlag: false,
    mode: 'strength',
    timer: null, sessionInt: null, totalSec: 0,
    _countResolve: null, _speakResolve: null, _speechWatchdog: null,
    _audioListenerBound: false,
    _audioKeepAliveInt: null,
    _cueAudioContext: null,
    _backGuardBound: false,
    _backToastTimer: null,
    wakeLock: null,
    pipWindow: null,
    pipSyncInt: null,
    pipMode: null,
    pipCanvas: null,
    pipCtx: null,
    pipStream: null,
    _pipVideoControlSync: false,
    _phaseLeft: null,
    _phaseSub: '',
    _phaseStatus: '',
    _lastActiveAt: null,

    playCue(type = 'normal') {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return;
        try {
            this._cueAudioContext = this._cueAudioContext || new AudioContextClass();
            const ctx = this._cueAudioContext;
            if (ctx.state === 'suspended') ctx.resume().catch(() => {});
            const now = ctx.currentTime;
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            const compressor = ctx.createDynamicsCompressor();
            const isCountdown = type === 'countdown';
            const freq = isCountdown ? 1200 : 920;
            const duration = isCountdown ? 0.14 : 0.2;

            compressor.threshold.setValueAtTime(-24, now);
            compressor.knee.setValueAtTime(20, now);
            compressor.ratio.setValueAtTime(8, now);
            compressor.attack.setValueAtTime(0.003, now);
            compressor.release.setValueAtTime(0.08, now);
            osc.type = isCountdown ? 'triangle' : 'sine';
            osc.frequency.setValueAtTime(freq, now);
            gain.gain.setValueAtTime(0.0001, now);
            gain.gain.exponentialRampToValueAtTime(0.85, now + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
            osc.connect(gain);
            gain.connect(compressor);
            compressor.connect(ctx.destination);
            osc.start(now);
            osc.stop(now + duration + 0.04);
        } catch {}
    },

    cancelTrainingSpeech() {
        // A void result from the voice service is not a fallback signal.
        try {
            if (typeof window.workoutVoice?.cancel === 'function') window.workoutVoice.cancel();
            else window.speechSynthesis?.cancel?.();
        } catch {}
    },

    resumeTrainingSpeech() {
        try { window.speechSynthesis?.resume?.(); } catch {}
    },

    async speak(text) {
        if (!text) return;
        return new Promise(resolve => {
            if (this.skipFlag || !this.isPlaying) { resolve(); return; }
            let settled = false;
            const done = () => {
                if (settled) return;
                settled = true;
                clearInterval(this._speechWatchdog);
                this._speakResolve = null;
                setTimeout(resolve, 160);
            };
            this._speakResolve = done;
            this.cancelTrainingSpeech();
            this._speechWatchdog = setInterval(() => {
                if (this.isPaused || this.skipFlag || !this.isPlaying) return;
                this.resumeTrainingSpeech();
                document.getElementById('silentAudio').play().catch(()=>{});
            }, 2500);
            setTimeout(done, text.length * 450 + 1200);
            this.playCue?.(/^\d+$/.test(String(text)) ? 'countdown' : 'normal');
            try {
                if (typeof window.workoutVoice?.speak === 'function') {
                    Promise.resolve(window.workoutVoice.speak(text, { rate: parseFloat(data.db.rate) })).then(done, done);
                    return;
                }
                const synth = window.speechSynthesis;
                if (typeof synth?.speak !== 'function' || typeof window.SpeechSynthesisUtterance !== 'function') {
                    done();
                    return;
                }
                const u = new window.SpeechSynthesisUtterance(text);
                u.lang = 'zh-CN'; u.rate = parseFloat(data.db.rate);
                u.volume = 1;
                u.pitch = 1.05;
                u.onend = done; u.onerror = done;
                synth.speak(u);
            } catch { done(); }
        });
    },

    async acquireWakeLock() {
        if (window.workoutWakeLock?.request) return window.workoutWakeLock.request(this._runToken);
        if (!('wakeLock' in navigator)) return;
        const runToken = this._runToken;
        try {
            const lock = await navigator.wakeLock.request('screen');
            if (!this.isPlaying || this._runToken !== runToken) {
                lock?.release?.().catch(() => {});
                return;
            }
            this.wakeLock = lock;
            this._wakeLockRunToken = runToken;
        } catch (e) { console.warn('Wake Lock unavailable', e); }
    },

    releaseWakeLock() {
        if (window.workoutWakeLock?.release) { window.workoutWakeLock.release(this._runToken); return; }
        if (this.wakeLock) this.wakeLock.release().catch(() => {});
        this.wakeLock = null;
        this._wakeLockRunToken = null;
    },

    setupMediaSession() {
        // Delegated to workout-media-session.js when available; keep a minimal fallback
        // so older deploys still surface a play/pause action handler.
        if (window.workoutMediaSession) return;
        if (!('mediaSession' in navigator)) return;
        navigator.mediaSession.metadata = new MediaMetadata({ title: '训练中', artist: '训练助手' });
        navigator.mediaSession.playbackState = this.isPaused ? 'paused' : 'playing';
        navigator.mediaSession.setActionHandler('play', () => { if (this.isPaused) this.setTrainingPaused(false); });
        navigator.mediaSession.setActionHandler('pause', () => { if (!this.isPaused && this.isPlaying) this.setTrainingPaused(true); });
        navigator.mediaSession.setActionHandler('stop', () => this.stop());
        navigator.mediaSession.setActionHandler('nexttrack', () => this.skip());
    },

    keepAudioAlive() {
        const audio = document.getElementById('silentAudio');
        audio.play().catch(()=>{});
        clearInterval(this._audioKeepAliveInt);
        this._audioKeepAliveInt = setInterval(() => {
            if (!this.isPlaying || this.isPaused) return;
            audio.play().catch(()=>{});
            this.resumeTrainingSpeech();
        }, 5000);
        if (this._audioListenerBound) return;
        this._audioListenerBound = true;
        document.addEventListener('visibilitychange', () => {
            if (!this.isPlaying || this._disarmBackGuard) return;
            if (!document.hidden) this.acquireWakeLock();
            audio.play().catch(()=>{});
            this.resumeTrainingSpeech();
            this.renderPip();
            if (!document.hidden && window.workoutState) workoutState.compensateElapsed();
        });
    },

    reinforceKeepAlive() {
        if (!this.isPlaying) return;
        const audio = document.getElementById('silentAudio');
        if (audio && !this.isPaused) audio.play().catch(()=>{});
        if (!this.isPaused) this.resumeTrainingSpeech();
        if (!document.hidden) this.acquireWakeLock();
        this.setupMediaSession();
    },

    initBackGuard() {
        if (this._backGuardBound) return;
        this._backGuardBound = true;
        window.addEventListener('beforeunload', (e) => {
            if (!this.isPlaying || this._disarmBackGuard) return;
            e.preventDefault();
            e.returnValue = '训练正在进行，退出会中断后台播放。';
        });
    },

    handleBackGuard() {
        if (!this.isPlaying) return false;
        this.showBackToast();
        if (!this.isPaused) this.resumeTrainingSpeech();
        document.getElementById('silentAudio')?.play?.().catch(()=>{});
        try { history.pushState({ navWorkoutGuard: true }, ''); } catch {}
        return true;
    },

    showToast(message) {
        let toast = document.getElementById('backToast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'backToast';
            toast.className = 'md-toast';
            document.body.appendChild(toast);
        }
        toast.textContent = message;
        toast.classList.add('show');
        clearTimeout(this._backToastTimer);
        this._backToastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
    },

    showBackToast() {
        this.showToast('训练正在进行：按 Home 进入后台，或点停止结束训练');
    },

    // Training keyboard shortcuts, only active when workout page is visible.
    _kbdBound: false,
    _hotkeyHandler: null,
    bindHotkeys() {
        if (this._kbdBound) return;
        this._kbdBound = true;
        this._hotkeyHandler = (e) => {
            const active = document.querySelector('.page.active')?.id === 'workout';
            if (!active || e.target?.closest?.('dialog[open]')) return;
            if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)) return;
            if (e.code === 'Space') { e.preventDefault(); this.toggle(); }
            if (e.code === 'ArrowRight') { e.preventDefault(); this.skip(); }
            if (e.code === 'ArrowLeft') { e.preventDefault(); this.prevAction?.(); }
            if (e.code === 'Escape') { e.preventDefault(); this.stop(); }
        };
        window.addEventListener('keydown', this._hotkeyHandler);
    },
    unbindHotkeys() {
        if (!this._kbdBound || !this._hotkeyHandler) return;
        window.removeEventListener('keydown', this._hotkeyHandler);
        this._hotkeyHandler = null;
        this._kbdBound = false;
    },
});
