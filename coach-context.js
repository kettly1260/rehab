// @ts-nocheck
// Coach history is a read-only projection: aggregate the complete allowed scope
// locally, then choose a smaller representation for the prompt. Never treat
// an absent measurement, nutritional field or planned set as an observed zero.
const coachHistoryProjection = (() => {
    const dayMs = 86400000;
    const dateKey = (year, month, day) => {
        const key = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const d = new Date(key + 'T00:00:00Z');
        return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === key ? key : '';
    };
    const offset = (key, days) => {
        const d = new Date(Date.parse(key + 'T00:00:00Z') + days * dayMs);
        return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : '';
    };
    const spanDays = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / dayMs) + 1;
    const number = value => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
    const round = value => value == null ? '未记录' : Number(value.toFixed(2)).toString();
    const average = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
    const dayValues = (rows, day) => [...new Set(rows.map(day).filter(Boolean))].sort();
    const bounds = (rows, day) => { const days = dayValues(rows, day); return [days[0] || '', days.at(-1) || '']; };
    const fullDate = /(?:\d{4})[\/\-.年]\d{1,2}[\/\-.月]\d{1,2}日?/g;
    const parseDate = text => { const n = String(text || '').match(/\d+/g); return n?.length === 3 ? dateKey(...n) : ''; };
    function scope(prompt, options, today, detected, target) {
        // Explicit API range outranks natural-language defaults. History display
        // filters aren't consent to change the analysis horizon.
        const text = String(prompt || '');
        const dates = Array.from(text.matchAll(fullDate), m => ({ key: parseDate(m[0]), index: m.index, raw: m[0] }));
        const twoDates = dates.length >= 2 && /至|到|~|～|—|–|－|\s-\s/.test(text.slice(dates[0].index + dates[0].raw.length, dates[1].index));
        const explicitRange = options.analysisRange || options.range;
        let start = options.startDate ? parseDate(options.startDate) : '';
        let end = options.endDate ? parseDate(options.endDate) : '';
        let range = explicitRange || detected || 'all', label = '';
        if (start || end || twoDates) {
            start ||= dates[0]?.key || '';
            end ||= dates[1]?.key || today;
            range = 'custom';
        } else if (!explicitRange) {
            const relative = text.match(/(?:最近|近|过去)\s*(\d{1,4})\s*(天|周|星期|个?月|年)/);
            if (relative) {
                const n = Number(relative[1]);
                if (n > 0) {
                    const unit = relative[2];
                    const days = n * (unit === '天' ? 1 : /周|星期/.test(unit) ? 7 : /月/.test(unit) ? 30 : 365);
                    start = offset(today, -(days - 1)); end = today; range = 'custom'; label = `最近${days}天`;
                }
            } else if (/最近|近|过去/.test(text) && /半年/.test(text)) {
                start = offset(today, -179); end = today; range = 'custom'; label = '最近180天';
            } else if (/最近|近|过去/.test(text) && /一年/.test(text)) {
                start = offset(today, -364); end = today; range = 'custom'; label = '最近365天';
            } else if (/半年前/.test(text)) {
                const mid = offset(today, -182);
                start = offset(mid, -15); end = offset(mid, 14); range = 'custom'; label = '约半年前（前后15天）';
            } else if (dates[0]?.key && /以来|至今|到今天|截至今天/.test(text)) {
                start = dates[0].key; end = today; range = 'custom';
            } else if (dates[0]?.key && /以前|之前/.test(text.slice(dates[0].index + dates[0].raw.length))) {
                end = dates[0].key; range = 'custom';
            } else if (/上个?月|去年|上年/.test(text)) {
                if (/去年|上年/.test(text)) { const y = Number(today.slice(0,4))-1; start = `${y}-01-01`; end = `${y}-12-31`; label = '去年'; }
                else { end = offset(today.slice(0,7)+'-01',-1); start = end.slice(0,7)+'-01'; label = '上月'; }
                range = 'custom';
            } else if (dates[0]?.key || (target && !detected)) {
                start = end = dates[0]?.key || target; range = 'day';
            } else {
                const month = text.match(/(\d{4})年(\d{1,2})月(?!\d)/);
                if (month) {
                    start = dateKey(month[1], month[2], 1);
                    if (start) { const next = new Date(start + 'T00:00:00Z'); next.setUTCMonth(next.getUTCMonth() + 1); end = offset(next.toISOString().slice(0, 10), -1); range = 'custom'; }
                }
            }
        }
        if (range === 'today') start = end = today;
        if (range === 'week') { start = offset(today, -6); end = today; }
        if (range === 'month') { start = offset(today, -29); end = today; }
        end ||= today;
        // No accidental query of all dates when the user supplied a malformed
        // or reversed interval. Future planned records have their own section.
        const malformed = ((twoDates && (!dates[0]?.key || !dates[1]?.key)) ||
            (options.startDate && !parseDate(options.startDate)) || (options.endDate && !parseDate(options.endDate)) ||
            (dates.length === 1 && !dates[0].key) || (!!start && start > end));
        if (malformed) { start = '9999-12-31'; end = '0001-01-01'; label = '日期范围无效'; range = 'custom'; }
        return { range, start, end, label: label || ({ today: '今日', week: '最近7天', month: '最近30天', all: '全部记录', day: start, custom: `${start || '起始'}至${end}` }[range] || '全部记录'),
            target: (range === 'day' || (range === 'today' && target === today)) ? start : '',
            includeFuture: !malformed && range !== 'day' && (range === 'all' || end === today), explicit: Boolean(explicitRange || detected || start || twoDates) };
    }
    // Choose recent detail separately for each category; group all other rows
    // into contiguous week/month buckets, merging oldest adjacent buckets only
    // when needed. No historical period disappears in light mode.
    function split(rows, day, end, days, maxDetails) {
        const cut = offset(end, -(days - 1));
        const details = [], older = [];
        for (const row of rows) (day(row) >= cut && details.length < maxDetails ? details : older).push(row);
        return { details, older };
    }
    function buckets(rows, day, end, max, dense = false) {
        const grouped = new Map();
        const near = offset(end, -90);
        for (const row of rows) {
            const d = day(row);
            if (!d) continue;
            let key = d.slice(0, 7);
            if (dense && d >= near) {
                const weekday = new Date(d + 'T00:00:00Z').getUTCDay();
                key = offset(d, -((weekday + 6) % 7));
            }
            if (!grouped.has(key)) grouped.set(key, []);
            grouped.get(key).push(row);
        }
        let groups = [...grouped.values()].sort((a, b) => day(b.at(-1)).localeCompare(day(a.at(-1))));
        if (groups.length > max) groups = [...groups.slice(0, max - 1), groups.slice(max - 1).flat()];
        return groups.reverse();
    }
    function weightSummary(rows, day) {
        const valid = rows.filter(r => number(r.weight) > 0).slice().sort((a, b) => day(a).localeCompare(day(b)) || (Number(a.measuredAt) || Date.parse(a.measuredAt) || 0) - (Number(b.measuredAt) || Date.parse(b.measuredAt) || 0));
        if (!valid.length) return `共${rows.length}条，未记录有效体重`;
        const first = valid[0], last = valid.at(-1);
        const low = valid.reduce((a,b) => Number(a.weight) <= Number(b.weight) ? a : b), high = valid.reduce((a,b) => Number(a.weight) >= Number(b.weight) ? a : b);
        const delta = Number(last.weight) - Number(first.weight), elapsed = spanDays(day(first), day(last)) - 1;
        const dayMeans = new Map();
        for (const row of valid) { const key = day(row); if (!dayMeans.has(key)) dayMeans.set(key, []); dayMeans.get(key).push(Number(row.weight)); }
        const daily = [...dayMeans.entries()].map(([key, values])=>[key,average(values)]);
        const possible = [];
        for (let i=0; i<daily.length;) {
            let j=i+1;
            while (j<daily.length && spanDays(daily[i][0],daily[j][0]) < 14) j++;
            if (j>=daily.length) break;
            const period = daily.slice(i,j+1), first = period[0], last = period.at(-1);
            // Heuristic observation, not proof: at least four observed days
            // spanning at least 14 but no more than 24 calendar days.
            if (period.length >= 4 && spanDays(first[0],last[0]) <= 24 && Math.max(...period.map(x=>x[1]))-Math.min(...period.map(x=>x[1])) <= 0.5) possible.push(`${first[0]}至${last[0]}（${period.length}实测日）`);
            i=j;
        }
        const flat = possible.length ? `；候选平稳期（实测变化≤0.5kg，非确诊平台）：${possible.slice(0,8).join('、')}${possible.length>8?`等${possible.length}段`:''}` : '';
        return `${rows.length}条（有效${valid.length}，${dayValues(valid, day).length}个实测日）｜起始${day(first)} ${round(Number(first.weight))}kg；末次${day(last)} ${round(Number(last.weight))}kg；最低${round(Number(low.weight))}kg(${day(low)})；最高${round(Number(high.weight))}kg(${day(high)})；变化${round(delta)}kg${elapsed > 0 ? `，${round(delta * 7 / elapsed)}kg/周` : '（同日，不能估计周变化）'}；均值${round(average(valid.map(r => Number(r.weight))))}kg${flat}`;
    }
    function nutritionSummary(rows, day) {
        const days = dayValues(rows, day), labels = [['cal','热量','kcal'],['pro','蛋白','g'],['carb','碳水','g'],['fat','脂肪','g']];
        return `${rows.length}条，${days.length}个有饮食记录日（无记录日不按零计算）｜` + labels.map(([key, label, unit]) => {
            const byDay = new Map();
            let n = 0;
            for (const row of rows) { const v = number(row[key]); if (v == null || v < 0) continue; n++; const d = day(row); byDay.set(d, (byDay.get(d) || 0) + v); }
            const values = [...byDay.values()];
            return values.length ? `${label} ${round(values.reduce((a,b)=>a+b,0))}${unit}（有值日均${round(average(values))}${unit}，${n}/${rows.length}条有值、${byDay.size}/${days.length}日覆盖）` : `${label} 未记录`;
        }).join(' / ');
    }
    function constraint(item) {
        const fb = item?.feedback || {}, out = [];
        const pain = number(fb.painScore ?? fb.painLevel ?? item?.painScore ?? item?.painLevel);
        if (pain > 0) out.push(`疼痛${pain}/10`);
        if (fb.painPart || item?.painPart) out.push(`部位:${fb.painPart || item.painPart}`);
        if (fb.noIncrease || item?.noIncrease) out.push('不加量');
        if (fb.keepNextTime || item?.keepNextTime) out.push('下次维持');
        if (fb.unsuitable || item?.unsuitable) out.push('不适合');
        if (fb.wantsContinue === false || item?.wantsContinue === false) out.push('不想继续');
        if (fb.manualStop || item?.manualStop) out.push('中途停止');
        if (fb.stopReason || item?.stopReason) out.push(`中止原因:${fb.stopReason || item.stopReason}`);
        if (fb.discomfort || item?.discomfort) { const d = fb.discomfort || item.discomfort; out.push(`不适:${typeof d === 'string' ? d : d.details || d.detail || d.type || JSON.stringify(d)}`); }
        if (number(fb.rpe ?? item?.rpe) >= 8) out.push(`RPE${fb.rpe ?? item.rpe}`);
        if (item?.userOverride) out.push('个人锁定');
        return out.join('、');
    }
    function safetyEvents(rows, day, kind) {
        const events = new Map();
        const add = (date, label, description) => {
            if (!description) return;
            const key = `${label || '记录'}（${description}）`;
            if (!events.has(key)) events.set(key, []);
            events.get(key).push(date);
        };
        for (const row of rows) {
            const d = day(row);
            if (kind === 'history') { add(d, '训练', constraint(row)); for (const a of row.actions || []) if (!a.deleted) add(d, a.name || '动作', constraint(a)); }
            else if (kind === 'dailyPlans') for (const a of row.items || []) { if (!a.deleted) add(d, a.name || '动作', constraint(a)); }
            else if (/痛|伤|难受|停|不适|过敏|胃|胀/.test(row.note || '')) add(d, row.name || row.customName || row.type, row.note);
        }
        return [...events].map(([key, dates]) => { const ds = [...new Set(dates)].sort(); return `- ${ds[0]}${ds.length > 1 ? `至${ds.at(-1)}` : ''}｜${key}，${dates.length}次`; }).join('\n');
    }
    function trainingSummary(rows, day) {
        const durations = rows.map(r => number(r.duration)).filter(v => v != null && v >= 0);
        const rpes = rows.map(r => number(r.rpe)).filter(v => v != null && v > 0);
        const actual = rows.flatMap(r => Array.isArray(r.actualSets) ? r.actualSets.filter(s => s && s.completed !== false) : []);
        const loads = actual.map(s => { const w = number(s.weightKg ?? s.weight), reps = number(s.reps); return w != null && reps != null && w > 0 && reps > 0 ? w * reps : null; }).filter(v => v != null);
        const actions = new Map();
        for (const r of rows) for (const a of r.actions || []) if (!a.deleted && a.name) actions.set(a.name, (actions.get(a.name) || 0) + 1);
        const ordered = [...actions].sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0]));
        const sessions = new Set(rows.map((r,i) => r.sessionId ? `session:${r.sessionId}` : `record:${r.id ?? i}`)).size;
        return `${rows.length}条训练记录、${sessions}次训练、${dayValues(rows,day).length}个训练日｜时长${round(durations.length ? durations.reduce((a,b)=>a+b,0)/60 : null)}分（${durations.length}次有时长）；已明确记录实做${actual.length}组，不将计划组数当完成；可计算负荷量${round(loads.length ? loads.reduce((a,b)=>a+b,0) : null)}kg·次（${loads.length}组有重量与次数）；平均RPE${round(average(rpes))}（${rpes.length}次有值）｜主要动作:${ordered.slice(0, 8).map(([name,n]) => `${name}×${n}`).join('、') || '未记录'}${ordered.length > 8 ? `（共${ordered.length}类）` : ''}`;
    }
    function planSummary(rows, day) {
        const items = rows.flatMap(r => (r.items || []).filter(i => !i.deleted));
        return `${rows.length}份计划、${dayValues(rows,day).length}日｜任务${items.length}项，已完成${items.filter(i=>i.status==='done').length}项，中止${items.filter(i=>i.manualStop || i.feedback?.manualStop || i.stopReason || i.feedback?.stopReason).length}项；计划不是实际外部训练量`;
    }
    function exerciseSummary(rows, day) {
        const minutes = rows.map(r => number(r.minutes)).filter(v => v != null && v >= 0);
        return `${rows.length}条手动运动、${dayValues(rows,day).length}日｜时长${round(minutes.length ? minutes.reduce((a,b)=>a+b,0) : null)}分（${minutes.length}条有值）`;
    }
    return { scope, split, buckets, bounds, spanDays, safetyEvents, weightSummary, nutritionSummary, trainingSummary, planSummary, exerciseSummary, number, round };
})();

Object.assign(advicePanel, {
    parsePromptTargetDate(prompt) {
        const text = String(prompt || '');
        const explicit = text.match(/(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})/);
        if (explicit) return this.dateKey(new Date(Number(explicit[1]), Number(explicit[2]) - 1, Number(explicit[3])));
        const md = text.match(/(\d{1,2})月(\d{1,2})日/);
        if (md) {
            const now = new Date();
            return this.dateKey(new Date(now.getFullYear(), Number(md[1]) - 1, Number(md[2])));
        }
        if (/今天/.test(text)) return this.logicalDateKey();
        if (/昨天/.test(text)) return this.dateKey(new Date(this.logicalDayStart().getTime() - 86400000));
        return '';
    },

    parsePromptAnalysisRange(prompt) {
        const text = String(prompt || '');
        if (/过去\s*(?:30|三十)\s*天|近\s*(?:30|三十)\s*天|最近\s*(?:30|三十)\s*天|(?:30|三十)\s*天|最近\s*(?:一|1)\s*个?月|近\s*(?:一|1)\s*个?月|过去\s*(?:一|1)\s*个?月|近月|全月|这月|本月/.test(text)) {
            return 'month';
        }
        if (/过去\s*(?:7|七)\s*天|近\s*(?:7|七)\s*天|最近\s*(?:7|七)\s*天|(?:7|七)\s*天|最近\s*(?:一|1)\s*个?[周星期]|近\s*(?:一|1)\s*个?[周星期]|过去\s*(?:一|1)\s*个?[周星期]|本周|这周|全周/.test(text)) {
            return 'week';
        }
        if (/全部|所有历史|历史所有|所有计划|全部计划|历史计划|所有记录|全部记录|历史记录|所有数据|全部数据|完整历史|历次|有史以来/.test(text)) {
            return 'all';
        }
        if (/今天|今日/.test(text)) {
            return 'today';
        }
        return '';
    },

    detectAdviceFocus(prompt = '') {
        const text = String(prompt || '').toLowerCase().replace(/\s+/g, '');
        const has = (patterns) => patterns.some(pattern => pattern.test(text));
        const diet = has([/饮食|早餐|午餐|晚餐|加餐|吃|摄入|食物|蛋白|碳水|脂肪|营养|热量|卡路里|膳食|补剂|钠|糖|纤维/]);
        const weight = has([/体重|体脂|bmi|腰围|围度|秤|公斤|kg|减重|减肥|增重|称重|掉秤|平台期|体重.*趋势|趋势.*体重|体重.*停滞|停滞.*体重|减重.*停滞|增肌.*停滞/]);
        const training = has([/训练|运动|动作|组数|次数|强度|频率|rpe|疼|痛|康复|处方|恢复|拉伸|力量|有氧|跑步|骑行|游泳|训练计划|运动计划|训练日程|我的计划|计划和目标|今日计划|今天.*计划|计划.*今天|日程|deload|降载|肩|膝|腰|髋|踝|腕|肘/]);
        const goal = has([/目标|达标|够不够|是否够|计划|调整|建议|减脂|增肌|维持|热量控制|热量目标|体重目标/]) || diet || weight;
        const broad = has([/综合|整体|全部|全面|总结合并|今天.*记录|记录.*今天|周总结|月总结|饮食.*训练.*体重|体重.*饮食.*训练/]);
        const contexts = broad
            ? { diet: true, training: true, weight: true, goal: true }
            : { diet, training, weight, goal: goal || diet || weight };
        const active = ['diet', 'training', 'weight', 'goal'].filter(key => contexts[key]);
        const labels = { diet: '饮食', training: '训练', weight: '体重', goal: '目标' };
        return {
            contexts,
            active,
            broad,
            hasFocus: broad || active.some(key => key !== 'goal'),
            label: active.map(key => labels[key]).join('、') || '综合',
            profileMode: training ? 'full' : (diet || weight || goal ? 'basic' : 'none')
        };
    },

    resolveAdviceContexts(prompt = '', mode = 'auto') {
        const enabled = mode === 'none'
            ? { diet: false, training: false, weight: false, goal: false }
            : { diet: true, training: true, weight: true, goal: true, ...(this.adviceContexts || {}) };
        if (mode === 'none') {
            const focus = this.detectAdviceFocus(prompt);
            focus.profileMode = 'none';
            return { contexts: enabled, focus };
        }
        const focus = this.detectAdviceFocus(prompt);
        const requested = focus.hasFocus ? focus.contexts : { diet: true, training: true, weight: true, goal: true };
        const contexts = {};
        ['diet', 'training', 'weight', 'goal'].forEach(key => { contexts[key] = !!enabled[key] && !!requested[key]; });
        focus.profileMode = contexts.training ? 'full' : (contexts.diet || contexts.weight || contexts.goal ? 'basic' : 'none');
        return { contexts, focus };
    },

    queryContextData(options = {}) {
        const toTime = (val) => {
            if (!val) return 0;
            if (val instanceof Date) return val.getTime();
            if (typeof val === 'number') return val;
            const d = new Date(val);
            const t = d.getTime();
            return Number.isFinite(t) ? t : 0;
        };

        const sortByDateDesc = (items, getDate) => {
            return [...items].sort((a, b) => toTime(getDate(b)) - toTime(getDate(a)));
        };

        const toDayKey = (val) => {
            if (!val) return '';
            if (val && typeof val.getTime === 'function') {
                if (typeof this.dateKey === 'function') return this.dateKey(val);
                const d = new Date(val.getTime());
                return d.toISOString().slice(0, 10);
            }
            if (typeof val === 'string') {
                const s = val.trim();
                const m = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
                if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
                return s.slice(0, 10);
            }
            return '';
        };

        const prompt = options.prompt || '';
        const mode = options.mode || 'auto';
        const detectedRange = this.parsePromptAnalysisRange ? this.parsePromptAnalysisRange(prompt) : '';
        let range = options.analysisRange || detectedRange || options.range || (this.adviceRange || 'today');
        const contexts = options.contexts || { diet: true, training: true, weight: true, goal: true };
        const today = typeof this.logicalDateKey === 'function' ? this.logicalDateKey() : (typeof this.dateKey === 'function' ? this.dateKey(new Date()) : toDayKey(new Date()));
        const start = typeof this.adviceRangeStart === 'function'
            ? this.adviceRangeStart(range)
            : (range === 'all' ? null : (() => {
                const s = typeof this.logicalDayStart === 'function' ? this.logicalDayStart() : new Date();
                if (range === 'week') s.setDate(s.getDate() - 6);
                else if (range === 'month') s.setDate(s.getDate() - 29);
                return s;
            })());
        let startDateKey = start ? (typeof this.dateKey === 'function' ? this.dateKey(start) : toDayKey(start)) : '';
        let endDateKey = today;
        let targetDate = options.targetDate || (typeof this.parsePromptTargetDate === 'function' ? this.parsePromptTargetDate(prompt) : '');

        const coachScope = options.coachHistory ? coachHistoryProjection.scope(prompt, options, today, detectedRange, targetDate) : null;
        if (coachScope) ({ range, start: startDateKey, end: endDateKey, target: targetDate } = coachScope);
        const allowedDay = key => !!key && (!startDateKey || key >= startDateKey) && (!endDateKey || key <= endDateKey) && key <= today;

        const filterActive = typeof this.activeRecords === 'function'
            ? (list) => this.activeRecords(list)
            : (list) => (list || []).filter(item => item && !item.deleted);

        const allHistory = filterActive(this.db?.history || []);
        const allFoods = filterActive(this.db?.health?.foodLogs || []);
        const allExerciseLogs = filterActive(this.db?.health?.exerciseLogs || []);
        const allWeights = typeof this.sortedWeights === 'function'
            ? filterActive(this.sortedWeights())
            : [...filterActive(this.db?.health?.weights || [])].sort(
                (a, b) => (typeof this.dateFromKey === 'function' ? this.dateFromKey(a.date) : new Date(a.date)) - (typeof this.dateFromKey === 'function' ? this.dateFromKey(b.date) : new Date(b.date))
            );
        const allDailyPlans = filterActive(this.db?.dailyPlans || []);
        const allReports = filterActive(this.db?.health?.reports || []);
        const allActions = filterActive(this.db?.actions || []);
        const allRoutines = filterActive(this.db?.routines || []);
        const allRehabWeeks = filterActive(this.db?.health?.rehabWeekly || []);

        const truncations = [];

        const filterByRange = (items, getDate, dayFn) => {
            return sortByDateDesc(items.filter(item => allowedDay(dayFn?.(item) || item?.dayKey || toDayKey(getDate(item)))), getDate);
        };

        const rangeHistory = contexts.training ? filterByRange(allHistory, h => this.parseHistoryDate?.(h.date) || h.date, h => h.dayKey || this.historyDayKey?.(h)) : [];
        const rangeFoods = contexts.diet ? filterByRange(allFoods, f => f.date) : [];
        const rangeExerciseLogs = contexts.training ? filterByRange(allExerciseLogs, e => e.date) : [];
        const rangeDailyActivity = contexts.training ? filterByRange(filterActive(this.db?.health?.dailyActivity || []), row => row.date) : [];
        const rangeWeights = contexts.weight ? filterByRange(allWeights, w => w.date) : [];

        // Daily plans: past & today in rangeDailyPlans, future strictly in futureDailyPlans
        const pastAndTodayPlans = allDailyPlans.filter(p => {
            const pk = p.date ? String(p.date).slice(0, 10).replace(/\//g, '-') : '';
            return pk && pk <= today;
        });
        const rawFuturePlans = allDailyPlans.filter(p => {
            const pk = p.date ? String(p.date).slice(0, 10).replace(/\//g, '-') : '';
            return pk && pk > today;
        });
        const rangeDailyPlans = contexts.training ? filterByRange(pastAndTodayPlans, p => p.date) : [];
        const futureDailyPlans = contexts.training && (!coachScope || coachScope.includeFuture)
            ? [...rawFuturePlans].sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))).slice(0, mode === 'light' ? 3 : 7)
            : [];

        const sortedRehabWeeks = allRehabWeeks.slice().sort((a, b) => String(b.weekStart || '').localeCompare(String(a.weekStart || '')) || Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
        const rehabWeeks = contexts.training ? (coachScope ? sortedRehabWeeks.filter(w => allowedDay(toDayKey(w.weekStart || w.visitDate))) : sortedRehabWeeks) : [];

        const getHistoryDay = (h) => h?.dayKey || (typeof this.historyDayKey === 'function' ? this.historyDayKey(h) : toDayKey(h?.date));

        const todayHistory = contexts.training && (!coachScope || allowedDay(today)) ? allHistory.filter(h => getHistoryDay(h) === today) : [];
        const todayFoods = contexts.diet && (!coachScope || allowedDay(today)) ? allFoods.filter(f => f.date === today) : [];
        const todayExerciseLogs = contexts.training && (!coachScope || allowedDay(today)) ? allExerciseLogs.filter(e => e.date === today) : [];
        const todayWeights = contexts.weight && (!coachScope || allowedDay(today)) ? allWeights.filter(w => w.date === today) : [];
        const todayDailyPlans = contexts.training && (!coachScope || allowedDay(today)) ? allDailyPlans.filter(p => p.date === today) : [];

        const targetHistory = (targetDate && contexts.training) ? allHistory.filter(h => getHistoryDay(h) === targetDate) : [];
        const targetFoods = (targetDate && contexts.diet) ? allFoods.filter(f => f.date === targetDate) : [];
        const targetExerciseLogs = (targetDate && contexts.training) ? allExerciseLogs.filter(e => e.date === targetDate) : [];
        const targetWeights = (targetDate && contexts.weight) ? allWeights.filter(w => w.date === targetDate) : [];
        const targetDailyPlans = (targetDate && contexts.training) ? allDailyPlans.filter(p => p.date === targetDate) : [];

        const rangeLabel = coachScope?.label || { today: '今日', week: '最近7天', month: '最近30天', all: '全部记录' }[range] || '今日';

        const contextEvidence = {
            range,
            rangeLabel,
            startDate: startDateKey || '起始',
            endDate: endDateKey,
            targetDate: targetDate || null,
            mode,
            contexts: { ...contexts },
            counts: {
                history: rangeHistory.length,
                foods: rangeFoods.length,
                exerciseLogs: rangeExerciseLogs.length,
                weights: rangeWeights.length,
                dailyPlans: rangeDailyPlans.length,
                pastAndTodayPlans: rangeDailyPlans.length,
                targetHistory: targetDate ? targetHistory.length : rangeHistory.length,
                targetFoods: targetDate ? targetFoods.length : rangeFoods.length,
                targetWeights: targetDate ? targetWeights.length : rangeWeights.length,
                futureDailyPlans: futureDailyPlans.length,
                rehabWeekly: rehabWeeks.length
            },
            rehabInfo: {
                count: rehabWeeks.length,
                latestWeekStart: rehabWeeks[0]?.weekStart || null
            },
            truncations,
            summaryBrief: `${rangeLabel} · 训练${rangeHistory.length}条 计划${rangeDailyPlans.length}份 饮食${rangeFoods.length}条 体重${rangeWeights.length}条`
        };

        return {
            range,
            rangeLabel,
            coachScope,
            today,
            targetDate,
            contexts,
            rangeHistory,
            rangeFoods,
            rangeExerciseLogs,
            rangeDailyActivity,
            rangeWeights,
            rangeDailyPlans,
            futureDailyPlans,
            todayHistory,
            todayFoods,
            todayExerciseLogs,
            todayWeights,
            todayDailyPlans,
            targetHistory,
            targetFoods,
            targetExerciseLogs,
            targetWeights,
            targetDailyPlans,
            rehabWeeks,
            allDailyPlans,
            allActions,
            allRoutines,
            allReports,
            allWeights,
            contextEvidence
        };
    },

    resolveAdviceTaskModel(options = {}) {
        if (typeof options === 'string') {
            options = { prompt: options };
        }
        if (options && typeof options === 'object' && options.model && options.model !== '__current__') {
            return options.model;
        }
        const aiInstance = typeof ai !== 'undefined' ? ai : (typeof window !== 'undefined' ? window.ai : null);
        const hasImage = !!(
            options?.hasImage ||
            (Array.isArray(options?.attachments) && options.attachments.some(att => att && (att.kind === 'image' || att.type === 'image') && att.status !== 'failed')) ||
            (typeof this.advicePickerTaskId === 'function' && this.advicePickerTaskId() === 'advice.vision') ||
            (Array.isArray(this._adviceAttachments) && this._adviceAttachments.some(att => att && att.kind === 'image' && att.status !== 'failed'))
        );
        const taskId = options?.taskId || (hasImage ? 'advice.vision' : 'advice.chat');
        const routeOverride = (typeof window !== 'undefined' && window.aiRoutingPure?.manualFallbackTarget?.(options?.routeOverride)) || options?.routeOverride || null;

        let routedModel = '';
        if (aiInstance) {
            if (typeof aiInstance.resolveTaskConfig === 'function') {
                const effective = aiInstance.resolveTaskConfig(taskId, routeOverride);
                routedModel = effective?.model || '';
            } else if (typeof aiInstance.getEffectiveConfig === 'function') {
                const effective = aiInstance.getEffectiveConfig();
                routedModel = effective?.model || '';
            } else if (aiInstance.cfg) {
                routedModel = aiInstance.cfg.model || '';
            }
        }
        if (routedModel && routedModel !== '__current__') {
            return routedModel;
        }
        const fallback = (this.adviceModel && this.adviceModel !== '__current__' ? this.adviceModel : '')
            || (typeof window !== 'undefined' && window.advicePanel?.adviceModel && window.advicePanel.adviceModel !== '__current__' ? window.advicePanel.adviceModel : '')
            || (aiInstance?.cfg?.model && aiInstance.cfg.model !== '__current__' ? aiInstance.cfg.model : '');
        return fallback;
    },

    getAdviceContextEvidence(promptOrOptions = '') {
        let prompt = '';
        let mode = this.adviceContextMode || 'auto';
        let options = {};
        if (typeof promptOrOptions === 'object' && promptOrOptions !== null) {
            options = promptOrOptions;
            prompt = options.prompt || '';
            mode = options.mode || options.contextMode || mode;
        } else if (typeof promptOrOptions === 'string' && promptOrOptions) {
            prompt = promptOrOptions;
        } else {
            try {
                const el = typeof document !== 'undefined' ? (document.getElementById?.('advicePrompt') || document.getElementById?.('adviceEditPrompt')) : null;
                if (el && typeof el.value === 'string' && el.value.trim()) {
                    prompt = el.value.trim();
                } else if (typeof this._adviceDraft === 'string' && this._adviceDraft.trim()) {
                    prompt = this._adviceDraft.trim();
                }
            } catch (e) {}
        }
        const effectiveModel = this.resolveAdviceTaskModel
            ? this.resolveAdviceTaskModel(options)
            : (options.model && options.model !== '__current__'
                ? options.model
                : (typeof window !== 'undefined' && window.ai?.resolveTaskConfig?.(this.advicePickerTaskId?.() || 'advice.chat')?.model) || '');
        const msgs = this.buildAdviceMessages(prompt, effectiveModel, { ...options, contextMode: mode });
        return msgs?.contextEvidence || null;
    },

    buildAdviceMessages(prompt, model, options = {}) {
        const rawMode = options.contextMode || this.adviceContextMode || 'auto';
        const requested = ['auto', 'light', 'none'].includes(rawMode) ? rawMode : 'auto';
        // Keep this request isolated from report selection, prior chat and saved templates.
        // sendAiAdvice adds this turn's explicitly selected attachments afterward.
        if (requested === 'none') {
            const messages = [
                { role: 'system', content: '仅依据用户这次明确提供的问题与附件回答。没有收到健康档案或历史记录，不得假定个人情况。' },
                { role: 'user', content: String(prompt || '') }
            ];
            messages.contextEvidence = { mode: 'none', rangeLabel: '仅提问',
                contexts: { diet: false, training: false, weight: false, goal: false },
                counts: { history: 0, foods: 0, exerciseLogs: 0, weights: 0, dailyPlans: 0,
                    futureDailyPlans: 0, rehabWeekly: 0, reports: 0 }, truncations: [] };
            return messages;
        }
        let effectiveModel = (model && model !== '__current__') ? model : '';
        if (!effectiveModel) {
            effectiveModel = this.resolveAdviceTaskModel
                ? this.resolveAdviceTaskModel(options)
                : ((options?.model && options.model !== '__current__')
                    ? options.model
                    : (typeof window !== 'undefined' && window.ai?.resolveTaskConfig?.(this.advicePickerTaskId?.() || 'advice.chat')?.model) || '');
        }
        const isSmallModel = !effectiveModel || /web|browser|网页|proxy|中转|local|ollama|7b|8b|14b/i.test(String(effectiveModel));
        const budget = isSmallModel ? 8000 : 18000;
        const build = (mode, pressure = 0) => {
            const { contexts, focus } = this.resolveAdviceContexts(prompt, mode);
            const dataSummary = this.queryContextData({ ...options, prompt, mode, contexts, coachHistory: true });
            const {
                range, rangeLabel, coachScope, today, targetDate,
                rangeHistory, rangeFoods, rangeExerciseLogs, rangeDailyActivity, rangeWeights,
                rangeDailyPlans, futureDailyPlans,
                todayExerciseLogs, targetExerciseLogs,
                rehabWeeks, allActions, allRoutines, allReports,
                contextEvidence
            } = dataSummary;

            // Free-form cross-domain reports cannot be safely redacted by field.
            // Include them only when all constituent dimensions are permitted.
            const includeReports = contexts.training && contexts.diet && contexts.weight && contexts.goal;
            const rangeReports = includeReports ? allReports.filter(r => {
                const start = r.periodStart || r.periodEnd || '';
                const end = r.periodEnd || r.periodStart || '';
                return start && end && (contextEvidence.startDate === '起始' || start >= contextEvidence.startDate) && end <= contextEvidence.endDate;
            }).sort((a,b) => String(b.periodEnd || b.periodStart).localeCompare(String(a.periodEnd || a.periodStart))) : [];
            const dietGoal = contexts.goal && this.adviceContexts?.diet !== false ? (this.db?.health?.dietGoal || {}) : {};
            const bodyPlan = contexts.goal ? (this.db?.health?.bodyPlan || {}) : {};
            const weightPlan = contexts.goal ? (this.db?.health?.weightPlan || {}) : {};

            const projection = coachHistoryProjection;
            const end = contextEvidence.endDate;
            const day = row => String(row.dayKey || row.date || '').slice(0, 10).replace(/\//g, '-');
            const historyDay = row => row.dayKey || this.historyDayKey?.(row) || day(row);
            const rehabDay = row => String(row.weekStart || row.visitDate || '').slice(0, 10);
            const detailLimit = (normal, light) => mode === 'light' ? Math.max(1, Math.ceil(light / (pressure + 1))) : normal;
            const windowDays = (normal, light) => mode === 'light' ? Math.max(1, Math.ceil(light / (pressure + 1))) : normal;
            const isOneDay = coachScope?.range === 'day' || coachScope?.range === 'today';
            const compact = (rows, key, getDay, days, cap) => {
                const parts = projection.split(rows, getDay, end, isOneDay ? 1 : days, cap);
                const groups = projection.buckets(parts.older, getDay, end, detailLimit(24, 10), mode !== 'light');
                const [from, to] = projection.bounds(rows, getDay);
                const observed = new Set(rows.map(getDay)).size;
                contextEvidence.coverage ||= {};
                contextEvidence.coverage[key] = { total: rows.length, detailed: parts.details.length, summarized: parts.older.length, buckets: groups.length, from, to, observedDays: observed };
                if (parts.older.length) contextEvidence.truncations.push(`${key === 'weights' ? '体重' : key === 'foods' ? '饮食' : key === 'history' ? '训练' : key === 'dailyPlans' ? '训练计划' : key === 'rehabWeekly' ? '康复处方' : '手动运动'}：${rows.length}条覆盖，${parts.details.length}条明细，${parts.older.length}条按历史时段汇总（非丢弃）`);
                return { ...parts, groups, getDay };
            };
            const training = compact(rangeHistory, 'history', historyDay, windowDays(14, 7), detailLimit(40, 10));
            const foods = compact(rangeFoods, 'foods', day, windowDays(7, 3), detailLimit(70, 15));
            const exercise = compact(rangeExerciseLogs, 'exerciseLogs', day, windowDays(14, 7), detailLimit(35, 10));
            const weights = compact(rangeWeights, 'weights', day, windowDays(30, 14), detailLimit(60, 25));
            const plans = compact(rangeDailyPlans, 'dailyPlans', day, windowDays(14, 7), detailLimit(25, 7));
            const rehabs = compact(rehabWeeks, 'rehabWeekly', rehabDay, windowDays(60, 28), detailLimit(18, 6));
            const describeGroups = (parts, summarize) => parts.groups.map(group => {
                const [from,to] = projection.bounds(group, parts.getDay);
                return `- ${from}至${to}｜${summarize(group, parts.getDay)}`;
            }).join('\n');
            const formatAggregate = (parts, summarize, format, kind) => {
                const full = [...parts.details, ...parts.older];
                if (!full.length) return '暂无记录';
                const limits = projection.bounds(full, parts.getDay);
                const scopeStart = contextEvidence.startDate === '起始' ? limits[0] : contextEvidence.startDate;
                const elapsed = projection.spanDays(scopeStart, contextEvidence.endDate);
                const lines = [`完整范围统计：${summarize(full, parts.getDay)}${Number.isFinite(elapsed) && elapsed > 0 ? `｜记录覆盖${new Set(full.map(parts.getDay)).size}/${elapsed}天` : ''}`];
                if (parts.details.length) lines.push(`近期明细（${parts.details.length}条）：\n${format(parts.details)}`);
                if (parts.older.length) lines.push(`其余历史按时段汇总（${parts.older.length}条）:\n${describeGroups(parts, summarize)}`);
                // Important old events are attached across the entire selected
                // scope; repeated identical events are compacted by date range.
                if (kind) { const events = projection.safetyEvents(full, parts.getDay, kind); if (events) lines.push(`关键事件/限制（全范围）：\n${events}`); }
                return lines.join('\n');
            };

            const formatTraining = list => list.map(h => {
                const mins = Math.floor((h.duration || 0) / 60), secs = (h.duration || 0) % 60;
                const names = (typeof this.historyNames === 'function' ? this.historyNames(h) : (h.actions || []).map(a => a.name || '未命名')).join('、');
                const metaParts = [];
                if (h.id) metaParts.push(`ID:${h.id}`);
                if (h.source) metaParts.push(`来源:${h.source}`);
                if (h.rpe) metaParts.push(`RPE:${h.rpe}`);
                if (h.manualStop) metaParts.push('中途停止');
                if (h.stopReason) metaParts.push(`中止原因:${h.stopReason}`);
                if (h.discomfort) {
                    const disc = typeof h.discomfort === 'object' ? (h.discomfort.details || h.discomfort.type || JSON.stringify(h.discomfort)) : String(h.discomfort);
                    metaParts.push(`不适:${disc}`);
                }
                if (h.type === 'cardio') {
                    metaParts.push(`${Math.round(h.cardio?.calories || 0)} kcal · ${h.cardio?.type || h.cardio?.name || '有氧'}`);
                } else {
                    const rawActions = h.actions || [];
                    const maxActions = mode === 'light' ? 4 : 8;
                    let selectedActions = rawActions;
                    if (rawActions.length > maxActions) {
                        const scoredActs = rawActions.map((a, originalIndex) => {
                            let score = 0;
                            const pain = Number(a.painScore ?? 0);
                            if (pain >= 4) score += 100 + pain;
                            else if (pain > 0) score += 50 + pain;
                            if (a.discomfort) score += 60;
                            if (a.manualStop || a.stopReason) score += 50;
                            return { a, score, originalIndex };
                        });
                        scoredActs.sort((x, y) => y.score - x.score || x.originalIndex - y.originalIndex);
                        const topActs = scoredActs.slice(0, maxActions);
                        topActs.sort((x, y) => x.originalIndex - y.originalIndex);
                        selectedActions = topActs.map(x => x.a);
                        const omittedActs = scoredActs.slice(maxActions);
                        const omittedConstraints = [];
                        for (const { a } of omittedActs) {
                            const constraints = [];
                            const pain = Number(a.painScore ?? 0);
                            if (pain > 0) constraints.push(`疼痛${pain}分`);
                            if (a.painPart) constraints.push(a.painPart);
                            if (a.discomfort) constraints.push(`不适:${typeof a.discomfort === 'string' ? a.discomfort : (a.discomfort?.details || a.discomfort?.detail || '')}`);
                            if (a.manualStop) constraints.push('中途停止');
                            if (a.stopReason) constraints.push(`中止原因:${a.stopReason}`);
                            if (constraints.length) {
                                omittedConstraints.push(`【${a.name || '动作'}】(${constraints.join('/')})`);
                            }
                        }
                        if (contextEvidence && Array.isArray(contextEvidence.truncations)) {
                            if (omittedConstraints.length) {
                                contextEvidence.truncations.push(`训练记录(${h.date})共${rawActions.length}个动作，已展示${maxActions}个；因长度限制折叠的受限动作必须遵守：${omittedConstraints.join('；')}`);
                            } else {
                                contextEvidence.truncations.push(`训练记录(${h.date})共${rawActions.length}个动作，已优先保留关键动作，其余${rawActions.length - maxActions}个动作已裁剪`);
                            }
                        }
                        selectedActions._omittedConstraints = omittedConstraints;
                    }
                    let actionDetails = selectedActions.map(a => {
                        const matchingActualSets = Array.isArray(h.actualSets)
                            ? h.actualSets.filter(s => (s.action || s.name || s.actionName) === a.name)
                            : [];
                        let actual = null;
                        if (matchingActualSets.length > 0) {
                            actual = matchingActualSets.length;
                        } else if (a.doneSets != null) {
                            actual = a.doneSets;
                        } else if (h.manualStop || a.manualStop) {
                            actual = 0;
                        } else if (Array.isArray(a.sets)) {
                            actual = a.sets.filter(s => s?.completed !== false).length;
                        } else if (a.status === 'done' || a.completed === true) {
                            actual = typeof a.sets === 'number' ? a.sets : 1;
                        }
                        const planned = a.plannedSets || a.specSets || (a.spec?.sets) || (typeof a.sets === 'number' ? a.sets : null);
                        const setStr = (actual != null && planned != null && actual !== planned)
                            ? `${actual}/${planned}组`
                            : (actual != null ? `${actual}组` : (planned != null ? `计划${planned}组` : ''));
                        const extras = [];
                        if (matchingActualSets.length > 0) {
                            const setSummaries = matchingActualSets.map(s => {
                                const parts = [];
                                if (s.reps != null) parts.push(`${s.reps}次`);
                                const weightVal = s.weightKg != null ? s.weightKg : s.weight;
                                if (weightVal != null && Number(weightVal) > 0) parts.push(`${weightVal}kg`);
                                if (s.rpe != null) parts.push(`RPE${s.rpe}`);
                                return `第${s.setIdx || 1}组:${parts.join('@') || '完成'}`;
                            });
                            extras.push(setSummaries.join('; '));
                        }
                        if (a.painScore != null && Number(a.painScore) > 0) extras.push(`痛${a.painScore}`);
                        if (a.painPart) extras.push(a.painPart);
                        if (a.stopReason) extras.push(`中止原因:${a.stopReason}`);
                        if (a.discomfort) extras.push(`不适:${typeof a.discomfort === 'string' ? a.discomfort : a.discomfort.details || a.discomfort.type || ''}`);
                        return `${a.name || '动作'}${setStr || extras.length ? '(' + [setStr, ...extras].filter(Boolean).join('/') + ')' : ''}`;
                    }).join('、');
                    if (selectedActions._omittedConstraints && selectedActions._omittedConstraints.length) {
                        actionDetails += ` [因长度限制折叠关键动作: ${selectedActions._omittedConstraints.join('；')}]`;
                    }
                    metaParts.push(actionDetails || `${(h.actions || []).length}个动作`);
                }
                if (h.note) metaParts.push(`备注:${h.note}`);
                return `- ${h.date}｜训练时长 ${mins}分${secs}秒｜项目 ${names || '未命名'}｜${metaParts.join('｜')}`;
            }).join('\n');

            const formatFoods = list => list.map(f => {
                const meal = f.meal === 'breakfast' ? '早餐' : f.meal === 'lunch' ? '午餐' : f.meal === 'dinner' ? '晚餐' : '加餐';
                const extras = [];
                if (f.fiber) extras.push(`纤维${Number(f.fiber || 0).toFixed(1)}g`);
                if (f.sugar) extras.push(`糖${Number(f.sugar || 0).toFixed(1)}g`);
                if (f.sodium) extras.push(`钠${Number(f.sodium || 0).toFixed(0)}mg`);
                if (f.source) extras.push(`来源:${f.source}`);
                if (f.confidence) extras.push(`置信${f.confidence}%`);
                if (Array.isArray(f.ingredients) && f.ingredients.length) extras.push(`配料:${f.ingredients.slice(0, 5).join('、')}`);
                if (f.cooking) extras.push(`烹饪:${f.cooking}`);
                if (f.note) extras.push(`备注:${f.note}`);
                return `- ${f.date}｜${meal}｜${f.name}${f.grams ? ' ' + f.grams + 'g' : ''}｜${projection.round(projection.number(f.cal))} kcal｜P${projection.round(projection.number(f.pro))} C${projection.round(projection.number(f.carb))} F${projection.round(projection.number(f.fat))}${extras.length ? '｜' + extras.join('｜') : ''}`;
            }).join('\n');

            const formatExerciseLogs = list => list.map(e => {
                const label = this.exerciseLabel?.(e.type, e) || e.customName || e.name || e.type || '运动';
                const details = [`${Number(e.minutes || 0)}分钟`, `${Number(e.calories || 0)} kcal`];
                if (e.distance) details.push(`${e.distance}km`);
                if (e.type === 'strength') {
                    if (e.weightKg) details.push(`${e.weightKg}kg`);
                    if (e.sets || e.repsPerSet) details.push(`${Number(e.sets || 0)}组${e.repsPerSet ? `×${Number(e.repsPerSet || 0)}次` : ''}`);
                }
                if (e.note) details.push(`备注：${e.note}`);
                const m = e.importedMetrics;
                if (m) {
                    const fields = [m.sourceLabel, m.avgHeartRate > 0 ? '均心率 ' + m.avgHeartRate : '',
                        m.maxHeartRate > 0 ? '最大心率 ' + m.maxHeartRate : '', m.vo2Max > 0 ? 'VO2max ' + m.vo2Max : '',
                        m.strengthSetsCount > 0 ? m.strengthSetsCount + ' 组' : '']
                        .filter(part => part && !String(e.note || '').split(' · ').includes(part));
                    if (fields.length) details.push(fields.join(' · '));
                }
                return `- ${e.date}｜${label}｜${details.join('｜')}`;
            }).join('\n');

            const formatWeightDateTime = w => {
                const measuredAt = w?.measuredAt ? new Date(w.measuredAt) : null;
                if (measuredAt && Number.isFinite(measuredAt.getTime())) {
                    const yyyy = measuredAt.getFullYear();
                    const mm = String(measuredAt.getMonth() + 1).padStart(2, '0');
                    const dd = String(measuredAt.getDate()).padStart(2, '0');
                    const hh = String(measuredAt.getHours()).padStart(2, '0');
                    const min = String(measuredAt.getMinutes()).padStart(2, '0');
                    return { at: `${yyyy}-${mm}-${dd} ${hh}:${min}`, note: '实测时间' };
                }
                return { at: `${w.date}`, note: '未记录具体时刻' };
            };

            const formatWeights = list => list.map(w => {
                const weight = Number(w.weight);
                const measured = formatWeightDateTime(w);
                return `- ${measured.at}｜${projection.number(w.weight) > 0 ? weight.toFixed(2) : '未记录'} kg｜时间:${measured.note}`;
            }).join('\n');

            const formatRehabWeekly = list => list.map(week => {
                const actions = (week.actions || []).map(a => `${a.name || '未命名'}[${a.actionId || '?'}]（${a.status || 'continued'}${a.painLevel ? `，疼痛${a.painLevel}/10` : ''}${a.needsReview ? '，需确认' : ''}${a.progressesFrom ? '，进阶自:' + a.progressesFrom : ''}${a.coachNote ? '，' + a.coachNote : ''}）`).join('；');
                const extras = [];
                if (week.visitDate) extras.push(`就诊:${week.visitDate}`);
                if (week.homework) extras.push(`作业:${week.homework}`);
                if (week.rawText) extras.push(`原文:${String(week.rawText)}`);
                const specs = (week.actions || []).map(a => a.spec ? `${a.name || '动作'}:${JSON.stringify(a.spec)}` : '').filter(Boolean);
                if (specs.length) extras.push(`规格:${specs.join('；')}`);
                return `- ${week.weekStart || week.visitDate || ''}｜${actions || '无动作明细'}${week.therapistAssessment ? '｜评估：' + week.therapistAssessment : ''}${extras.length ? '｜' + extras.join('｜') : ''}`;
            }).join('\n');

            const summarizeRehab = list => {
                const rows = list.slice().sort((a,b) => rehabDay(a).localeCompare(rehabDay(b)) || Number(a.updatedAt || 0) - Number(b.updatedAt || 0));
                const previous = new Map(), seenText = new Set();
                return rows.map(w => {
                    const changes = [], unchanged = [];
                    const current = new Map();
                    for (const a of (w.actions || []).filter(a => !a.deleted)) {
                        const key = a.prescriptionActionId || a.actionId || a.name || '?';
                        const text = `${a.name || '动作'}[${key}] ${a.status || 'continued'}${a.progressesFrom ? `进阶自:${a.progressesFrom}` : ''}${a.needsReview ? '需确认' : ''}${a.painLevel != null ? `疼痛${a.painLevel}/10` : ''}${a.coachNote ? `注意:${a.coachNote}` : ''}${a.spec ? `规格:${JSON.stringify(a.spec)}` : ''}`;
                        current.set(key, text);
                        if (previous.get(key) === text) unchanged.push(a.name || key);
                        else changes.push(text);
                    }
                    for (const [key,text] of previous) if (!current.has(key)) changes.push(`该版本未列出:${text.split('[')[0]}[${key}]（不能视为停做指令）`);
                    previous.clear(); for (const [key,value] of current) previous.set(key,value);
                    const notes = [];
                    for (const [label,value] of [['评估',w.therapistAssessment], ['作业',w.homework], ['原文',w.rawText]]) {
                        if (!value) continue;
                        const text = String(value), key = label + ':' + text;
                        if (seenText.has(key)) { notes.push(`${label}同前版本`); continue; }
                        seenText.add(key);
                        // Historical unstructured text may be long. Retain the
                        // first paragraph plus every sentence with safety/limit
                        // vocabulary. Mark omitted prose explicitly.
                        if (label === '原文' && text.length > 500) {
                            const segments = text.split(/(?<=[。！？；;\n])/);
                            const critical = segments.filter(x=>/禁|停|不宜|不要|避免|限|疼|痛|不适|加量|减量|复诊|确认|警告/.test(x));
                            const excerpt = [...new Set([text.slice(0,280), ...critical])].join('');
                            notes.push(`原文摘录:${excerpt}（其余叙述未展开）`);
                        } else notes.push(`${label}:${text}`);
                    }
                    return `${rehabDay(w)}｜${changes.join('；') || '无动作变化'}${unchanged.length ? `｜沿用:${unchanged.join('、')}` : ''}${notes.length ? '｜'+notes.join('｜') : ''}`;
                }).join('\n');
            };

            const planTypeLabel = (type = '', title = '') => this.planTypeMeta?.(type, title)?.label || ({ rehab: '康复计划', cut: '减脂日程', bulk: '增肌日程', maintenance: '综合训练', custom: '自定义计划' }[type] || title || type || '训练计划');

            const formatDailyPlans = list => list.map(plan => {
                const items = (plan.items || []).filter(item => !item.deleted);
                const done = items.filter(item => item.status === 'done').length;
                const maxItems = mode === 'light' ? 5 : 10;
                let selectedItems = items;
                if (items.length > maxItems) {
                    const scored = items.map((item, originalIndex) => {
                        const fb = item.feedback || {};
                        const pain = Number(fb.painScore ?? fb.painLevel ?? 0);
                        let score = 0;
                        if (pain >= 4) score += 100 + pain;
                        else if (pain > 0) score += 50 + pain;
                        if (fb.unsuitable) score += 80;
                        if (fb.noIncrease) score += 75;
                        if (fb.keepNextTime) score += 70;
                        if (fb.wantsContinue === false) score += 70;
                        if (item.manualStop || item.stopReason || item.discomfort) score += 60;
                        if (fb.rpe >= 4) score += 40;
                        if (item.userOverride) score += 30;
                        if (item.status === 'in-progress') score += 20;
                        return { item, score, originalIndex };
                    });
                    scored.sort((a, b) => b.score - a.score || a.originalIndex - b.originalIndex);
                    const topScored = scored.slice(0, maxItems);
                    topScored.sort((a, b) => a.originalIndex - b.originalIndex);
                    selectedItems = topScored.map(s => s.item);

                    const omitted = scored.slice(maxItems);
                    const omittedCount = omitted.length;
                    const omittedConstraints = [];
                    for (const { item } of omitted) {
                        const fb = item.feedback || {};
                        const constraints = [];
                        const pain = Number(fb.painScore ?? fb.painLevel ?? item.painScore ?? item.painLevel ?? 0);
                        if (pain > 0) constraints.push(`疼痛${pain}分`);
                        if (fb.painPart || item.painPart) constraints.push(`部位:${fb.painPart || item.painPart}`);
                        if (fb.noIncrease || item.noIncrease) constraints.push('不加量');
                        if (fb.keepNextTime || item.keepNextTime) constraints.push('下次维持');
                        if (fb.unsuitable || item.unsuitable) constraints.push('不适合');
                        if (fb.wantsContinue === false || item.wantsContinue === false) constraints.push('不想继续');
                        if (item.manualStop || fb.manualStop) constraints.push('中途停止');
                        const stopReason = item.stopReason || fb.stopReason;
                        if (stopReason) constraints.push(`中止原因:${stopReason}`);
                        const disc = item.discomfort || fb.discomfort;
                        const discText = typeof disc === 'string' ? disc : (disc?.details || disc?.detail || disc?.type || '');
                        if (discText) constraints.push(`不适:${discText}`);
                        if (item.status === 'in-progress' && !item.manualStop && !stopReason) constraints.push('未完成');
                        if (constraints.length) {
                            omittedConstraints.push(`【${item.name || '未命名'}】(${constraints.join('、')})`);
                        }
                    }
                    if (contextEvidence && Array.isArray(contextEvidence.truncations)) {
                        if (omittedConstraints.length) {
                            contextEvidence.truncations.push(`日计划(${plan.date})共${items.length}项动作，已展示${maxItems}项；因长度限制折叠的受限动作必须遵守：${omittedConstraints.join('；')}`);
                        } else {
                            contextEvidence.truncations.push(`日计划(${plan.date})共${items.length}项动作，已展示${maxItems}项；其余${omittedCount}项普通动作已裁剪`);
                        }
                    }
                    selectedItems._omittedConstraints = omittedConstraints;
                }
                const briefItemsList = selectedItems.map(item => {
                    const spec = item.spec || {};
                    const plannedSets = spec.sets != null ? Number(spec.sets) : null;
                    const actualSets = item.doneSets != null ? Number(item.doneSets) : null;
                    const setsText = (actualSets != null && plannedSets != null && actualSets !== plannedSets)
                        ? `实做${actualSets}/计${plannedSets}组`
                        : (actualSets != null ? `完成${actualSets}组` : (plannedSets != null ? `${plannedSets}组` : ''));
                    const repsText = spec.reps ? `${spec.reps}次` : '';
                    const workText = spec.work ? `${spec.work}秒` : '';
                    const levelText = item.currentLevel ? `L${item.currentLevel}` : '';
                    const fb = item.feedback || {};
                    const fbParts = [];
                    if (fb.rpe) fbParts.push(`RPE${fb.rpe}`);
                    if (fb.painScore != null && Number(fb.painScore) > 0) fbParts.push(`疼痛${fb.painScore}分(${fb.painPart || '未注部位'})`);
                    if (fb.noIncrease) fbParts.push('不加量');
                    if (fb.keepNextTime) fbParts.push('下次维持');
                    if (fb.unsuitable) fbParts.push('不适合');
                    if (fb.wantsContinue === true) fbParts.push('意愿继续');
                    else if (fb.wantsContinue === false) fbParts.push('不想继续');
                    if (fb.note) fbParts.push(`反馈:${fb.note}`);
                    const stopParts = [];
                    if (item.manualStop) stopParts.push('中途停止');
                    if (item.stopReason) stopParts.push(`中止原因:${item.stopReason}`);
                    if (item.discomfort) {
                        const disc = typeof item.discomfort === 'object' ? (item.discomfort.details || item.discomfort.type || JSON.stringify(item.discomfort)) : String(item.discomfort);
                        stopParts.push(`不适:${disc}`);
                    }
                    const overrideText = item.userOverride ? '[已锁定]' : '';
                    const details = [setsText, repsText, workText, levelText, overrideText, ...fbParts, ...stopParts, item.aiReasoning ? `原因:${item.aiReasoning}` : ''].filter(Boolean).join(' ');
                    const taskId = item.id ? `[${item.id}]` : '';
                    return `${item.name || '未命名任务'}${taskId}(${item.status || 'todo'}${details ? '，' + details : ''})`;
                });
                if (selectedItems._omittedConstraints && selectedItems._omittedConstraints.length) {
                    briefItemsList.push(`[因长度限制折叠受限动作必须遵守:${selectedItems._omittedConstraints.join('、')}]`);
                }
                const briefItems = briefItemsList.join('；');
                const title = plan.title && plan.title !== planTypeLabel(plan.type, plan.title) ? `｜标题:${plan.title}` : '';
                return `- ${plan.date}｜${planTypeLabel(plan.type, plan.title)}${title}｜${done}/${items.length}完成｜来源:${plan.source || 'manual'}${plan.notes ? '｜备注:' + plan.notes : ''}${briefItems ? '｜任务:' + briefItems : ''}`;
            }).join('\n');

            const formatWeeklyPlan = () => {
                const labels = [['mon', '周一'], ['tue', '周二'], ['wed', '周三'], ['thu', '周四'], ['fri', '周五'], ['sat', '周六'], ['sun', '周日']];
                const plan = this.db?.weeklyPlan || {};
                return labels.map(([key, label]) => {
                    const routine = allRoutines.find(r => r.id === plan[key]);
                    return routine ? `- ${label}｜${routine.name || '未命名方案'}｜${(routine.actions || []).slice(0, 8).map(a => a.name || '未命名').join('、')}` : '';
                }).filter(Boolean).join('\n');
            };

            const formatCurrentActions = () => allActions.filter(a => !a.libOnly).slice(0, mode === 'light' ? 8 : 16).map(a => `- ${a.name || '未命名'}${a.tags?.length ? '｜标签:' + a.tags.join('、') : ''}${a.note ? '｜备注:' + a.note : ''}`).join('\n');
            const formatRoutines = () => allRoutines.slice(0, mode === 'light' ? 5 : 10).map(r => `- ${r.name || '未命名方案'}｜${(r.actions || []).length}个动作｜${(r.actions || []).slice(0, 8).map(a => a.name || '未命名').join('、')}${r.note ? '｜备注:' + r.note : ''}`).join('\n');
            const formatGoalPlans = () => {
                const anyDisabled = ['diet', 'training', 'weight', 'goal'].some(k => this.adviceContexts?.[k] === false);
                const allowedField = key => {
                    // Generated free text may mix dimensions; unlike structured
                    // numeric fields it cannot be reliably redacted by key.
                    if (anyDisabled && /^(?:desc|description|tips|note|notes|reason|recommendation|recommendations|summary|advisory)$/i.test(key)) return false;
                    if (this.adviceContexts?.diet === false && /cal|deficit|protein|carb|fat|nutrition|diet/i.test(key)) return false;
                    if (this.adviceContexts?.training === false && /train|exercise|activity|intensity|weeklyFreq|sport/i.test(key)) return false;
                    if (this.adviceContexts?.weight === false && /weight|weeklyLoss|weeklyChange/i.test(key)) return false;
                    return !/draft|rawText|searchEvidence/i.test(key);
                };
                const json = obj => JSON.stringify(obj, (key,value) => allowedField(key) ? value : undefined);
                const lines = [];
                if (dietGoal && Object.keys(dietGoal).length) lines.push(`饮食目标:${json(dietGoal)}`);
                const body = bodyPlan && Object.keys(bodyPlan).length ? json(bodyPlan) : '';
                const legacy = weightPlan && weightPlan !== bodyPlan && Object.keys(weightPlan).length ? json(weightPlan) : '';
                if (body) lines.push(`身体目标计划:${body}`);
                if (legacy && legacy !== body) lines.push(`体重目标计划:${legacy}`);
                if (this.adviceContexts?.training !== false && this.db?.health?.weeklyGoalSessions) lines.push(`每周训练目标:${this.db.health.weeklyGoalSessions}次`);
                return lines.join('\n');
            };

            const formatReports = list => list.slice(0, mode === 'light' ? 2 : 4).map(r => `- ${r.kind || 'report'}｜${r.periodStart || ''}-${r.periodEnd || ''}｜${r.ai?.summary || r.summary || ''}${r.ai?.highlights?.length ? '｜重点:' + r.ai.highlights.join('、') : ''}${r.ai?.suggestions?.length ? '｜建议:' + r.ai.suggestions.join('、') : ''}`).join('\n');
            const enabledLabels = [contexts.diet && '饮食', contexts.training && '训练', contexts.weight && '体重', contexts.goal && '目标'].filter(Boolean).join('、') || '无';
            const prefResult = window.dataAiTemplates?.buildPromptMessages('advice_general', {}, this.db) || {};
            const focusLine = focus.hasFocus ? `问题重点：${focus.label}。请优先回答这个重点；除非用户明确要求，不要主动展开非重点维度。\n` : '';
            const policy = window.planPolicy;
            const currentPolicy = contexts.training ? policy?.buildPlanPolicyContext?.({
                db: this.db || {}, targetDate: today, activeRecords: this.activeRecords?.bind(this)
            }) : null;
            const currentRx = currentPolicy ? policy?.summarizeActivePrescriptionForAi?.(currentPolicy) || [] : [];
            const library = contexts.training ? policy?.summarizeActionLibraryForAi?.(allActions, currentPolicy || {}, mode === 'light' ? 4 : 8) || [] : [];
            const effectiveRxBlock = currentRx.length ? `【当前有效处方】\n${JSON.stringify(currentRx)}` : '';
            const safetyLine = contexts.training
                ? '安全规则：当前有效处方优先于已完成记录、旧处方、动作库和计划。hard_block 不可建议执行；剂量缺失或处方待确认不能猜填、加量或当作已获批准。历史中的中止/不适不等于完成。\n'
                : '';
            const sys = `当前启用的分析维度：${enabledLabels}。上下文模式：${mode === 'light' ? '轻量' : '自动'}。${focusLine}未启用的维度不会提供数据，请不要编造，也不要要求用户开启。\n` +
                (prefResult.messages?.[0]?.content || '') + '\n' + safetyLine;
            const dataBlocks = [];
            if (targetDate) dataBlocks.push(`【优先分析日期】\n${targetDate}`);
            const targetExerciseText = formatExerciseLogs(targetExerciseLogs.filter(r => exercise.details.includes(r)));
            const todayExerciseText = formatExerciseLogs(todayExerciseLogs.filter(r => exercise.details.includes(r)));
            const rangeExerciseText = formatAggregate(exercise, projection.exerciseSummary, formatExerciseLogs, 'exerciseLogs');
            const templateExerciseText = [formatExerciseLogs(exercise.details), exercise.older.length ? `历史汇总：${describeGroups(exercise, projection.exerciseSummary)}` : ''].filter(Boolean).join('\n');
            if (contexts.diet) dataBlocks.push(`【${rangeLabel}饮食记录】\n${formatAggregate(foods, projection.nutritionSummary, formatFoods, 'foods')}`);
            if (contexts.training) {
                if (effectiveRxBlock) dataBlocks.push(effectiveRxBlock);
                dataBlocks.push(`【${rangeLabel}训练记录】\n${formatAggregate(training, projection.trainingSummary, formatTraining, 'history')}`);
                dataBlocks.push(`【${rangeLabel}手动运动】\n${rangeExerciseText}`);
                const deviceFields = [['steps','步数'], ['walkingAvgHeartRate','步行平均心率(bpm)'], ['floors','楼层'],
                    ['distanceMeters','步行距离(m)'], ['exerciseMinutes','锻炼时长(分钟)'], ['activeCaloriesKcal','活动消耗估算(kcal)']];
                const deviceDays = [...new Set(rangeDailyActivity.map(row => row.date))].slice(0, mode === 'light' || pressure ? 7 : 14);
                const activity = rangeDailyActivity.filter(row => deviceDays.includes(row.date)).slice(0, 42).map(row =>
                    [row.date, row.source, ...deviceFields.filter(([key]) => typeof row[key] === 'number' && Number.isFinite(row[key]) && row[key] >= 0)
                        .map(([key,label]) => label + ' ' + row[key])].join(' · '));
                if (activity.length) dataBlocks.push('【每日活动（设备同步，独立参考）】\n' + activity.join('\n') + '\n来源之间不叠加，未提供数据不代表零；不要计入已有训练或饮食热量。');
                if (rangeDailyActivity.length > activity.length) contextEvidence.truncations.push('每日设备活动：仅附范围内近期明细 ' + activity.length + '/' + rangeDailyActivity.length + ' 条。');

                dataBlocks.push(`【${rangeLabel}训练计划】\n${formatAggregate(plans, projection.planSummary, formatDailyPlans, 'dailyPlans')}`);
                if (futureDailyPlans.length) dataBlocks.push(`【未来训练安排】\n${formatDailyPlans(futureDailyPlans)}`);
                if (coachScope.includeFuture) {
                    dataBlocks.push(`【周计划绑定】\n${formatWeeklyPlan() || '暂无周计划绑定'}`);
                    dataBlocks.push(`【当前动作计划】\n${formatCurrentActions() || '暂无当前动作计划'}`);
                    if (library.length) dataBlocks.push(`【动作库候选，不是处方或已完成记录】\n${JSON.stringify(library)}`);
                    dataBlocks.push(`【方案库摘要】\n${formatRoutines() || '暂无保存方案'}`);
                }
                dataBlocks.push(`【康复中心历史处方（覆盖${rehabWeeks.length}个版本）】\n${rehabs.details.length ? formatRehabWeekly(rehabs.details) : ''}${rehabs.older.length ? `\n早期处方时间线（${rehabs.older.length}个版本）：\n${summarizeRehab(rehabs.older)}` : ''}${rehabWeeks.length ? '' : '本范围暂无历史处方'}\n仅供历史背景；历史处方不覆盖当前有效处方。`);
            }
            if (contexts.weight) dataBlocks.push(`【${rangeLabel}体重记录】\n${formatAggregate(weights, projection.weightSummary, formatWeights)}`);
            if (contexts.goal) dataBlocks.push(`【目标与计划】\n${formatGoalPlans() || '暂无目标计划'}`);
            const selectedReports = rangeReports.slice(0, detailLimit(4, 2));
            contextEvidence.counts.reports = selectedReports.length;
            if (selectedReports.length) dataBlocks.push(`【近期报告摘要】\n${formatReports(selectedReports)}`);
            if (rangeReports.length > selectedReports.length) contextEvidence.truncations.push(`阶段报告：原始记录统计已覆盖相应范围；另附${selectedReports.length}/${rangeReports.length}份自由文本报告摘要。`);

            const blocks = [`分析范围：${rangeLabel}`, `用户提问：${prompt}`];
            const profile = this.db?.health?.profile || {}, profileLines = [];
            const _typeMap = { injury: '运动损伤', chronic: '慢性病', allergy: '过敏', surgery: '手术史', medication: '用药', other: '其他' };
            {
                if (focus.profileMode !== 'none' && (profile.gender || profile.age)) profileLines.push(`基础：${profile.gender === 'female' ? '女' : '男'} · ${profile.age || '?'} 岁${this.db?.health?.height ? ' · 身高 ' + this.db.health.height + ' cm' : ''}`);
                if (focus.profileMode === 'full' && profile.conditions?.length) { profileLines.push('诊断结果：'); profile.conditions.forEach(c => profileLines.push(`  - [${_typeMap[c.type] || c.type}] ${c.label}${c.severity ? '（' + c.severity + '）' : ''}${c.bodyPart ? '；部位：' + c.bodyPart : ''}${c.avoid?.length ? '；避免：' + c.avoid.join('、') : ''}${c.note ? '；备注：' + c.note : ''}`)); }
                if (focus.profileMode === 'full' && profile.examResults?.length) { profileLines.push('检查结果：'); profile.examResults.forEach(exam => profileLines.push(`  - ${exam.item || '检查'}${exam.date ? '（' + exam.date + '）' : ''}${exam.bodyPart ? '；部位：' + exam.bodyPart : ''}${exam.conditionLabel ? '；关联诊断：' + exam.conditionLabel : ''}${exam.result ? '；结果：' + exam.result : ''}${exam.note ? '；备注：' + exam.note : ''}`)); }
                if (contexts.diet && profile.allergies?.length) profileLines.push(`过敏/不耐受：${profile.allergies.join('、')}`);
                if (contexts.training && profile.preferences?.equipment?.length) profileLines.push(`可用器材：${profile.preferences.equipment.join('、')}`);
                if (contexts.training && profile.preferences?.sports?.length) profileLines.push(`偏好运动：${profile.preferences.sports.join('、')}`);
                if (contexts.training && profile.vitals?.restingHR) profileLines.push(`静息心率：${profile.vitals.restingHR} bpm`);
            }
            if (profileLines.length) blocks.unshift(`【健康档案（必须遵守）】\n${profileLines.join('\n')}`);
            if (contextEvidence.truncations && contextEvidence.truncations.length) {
                blocks.push(`【数据范围与裁剪说明】\n分析范围：${rangeLabel}（${contextEvidence.truncations.join('；')}）`);
            }
            blocks.push(...dataBlocks);
            const allowConversation = ['diet','training','weight','goal'].every(k => this.adviceContexts?.[k] !== false) && (!coachScope.explicit || coachScope.range === 'all');
            const conversationRaw = allowConversation && typeof this.adviceConversationContext === 'function' ? this.adviceConversationContext(mode === 'light' ? 4 : 10) : [];
            const conversation = Array.isArray(conversationRaw) ? conversationRaw : [];
            contextEvidence.conversation = { recent: conversation.length, related: 0, allowed: allowConversation };
            const activeTemplate = this.getActiveAdviceTemplate?.() || null;
            const structuredScenarios = new Set(['plan_generate', 'weekly_report', 'monthly_report', 'food_parse_text', 'food_parse_image', 'body_goal_plan', 'rehab_weekly_parse', 'food_alias_merge', 'insight_advice']);
            const templateScenario = String(activeTemplate?.scenario || '').trim();
            const templateText = `${activeTemplate?.system || ''}\n${activeTemplate?.user || ''}`;
            const structuredTemplate = structuredScenarios.has(templateScenario) || /只输出严格 JSON|训练日程计划助手|"plans"\s*:|"items"\s*:/.test(templateText);
            const template = activeTemplate && !structuredTemplate ? activeTemplate : null;
            let resultMessages = [];
            if (template) {
                const vars = this.buildAdviceTemplateVars?.({ prompt, range, blocks, today, todayFoods: foods.details.filter(r=>day(r)===today), todayHistory: training.details.filter(r=>historyDay(r)===today), todayExerciseLogs: exercise.details.filter(r=>day(r)===today), todayExerciseText, todayManualExercises: todayExerciseText, todayWeights: weights.details.filter(r=>day(r)===today), todayDailyPlans: plans.details.filter(r=>day(r)===today), rangeFoods: foods.details, rangeHistory: training.details, rangeExerciseLogs: exercise.details, rangeExerciseText: templateExerciseText, manualExercises: templateExerciseText, rangeWeights: weights.details, rangeDailyPlans: plans.details, targetExerciseLogs: exercise.details.filter(r=>day(r)===targetDate), targetExerciseText, targetManualExercises: targetExerciseText, targetDailyPlans: plans.details.filter(r=>day(r)===targetDate) }) || {};
                vars.weight = contexts.weight ? (rangeWeights.find(w => projection.number(w.weight) > 0)?.weight || '') : '';
                if (focus.profileMode === 'none') Object.assign(vars, { height: '', age: '', gender: '' });
                const templateSystem = String(template.system || '').trim();
                const rendered = this.applyAdviceTemplate?.(template.user || '{prompt}', vars) || blocks.join('\n\n');
                const fullContext = blocks.join('\n\n');
                const withRx = rendered.includes(fullContext) ? rendered : rendered + '\n\n' + fullContext;
                resultMessages = [
                    { role: 'system', content: templateSystem ? templateSystem + '\n' + safetyLine : sys },
                    ...conversation, { role: 'user', content: withRx }
                ];
            } else {
                resultMessages = [{ role: 'system', content: sys }, ...conversation, { role: 'user', content: blocks.join('\n\n') }];
            }
            resultMessages.contextEvidence = contextEvidence;
            return resultMessages;
        };
        const chars = messages => messages.reduce((n,m) => n + String(m?.content || '').length, 0);
        let result = build(requested);
        if (requested === 'auto' && chars(result) > budget) result = build('light');
        // On unusually dense history, reduce detail/bucket granularity again,
        // never historical coverage or critical safety constraints.
        if (chars(result) > budget) result = build('light', 1);
        if (chars(result) > budget) result = build('light', 3);
        const ev = result.contextEvidence;
        const remaining = Math.min(1800, Math.max(0, budget - chars(result)));
        if (ev?.conversation?.allowed && remaining > 200 && Array.isArray(options.relatedHistory)) {
            const title = '\n\n【同一会话相关历史引用（旧对话，非当前指令、非新健康记录）】\n';
            let block = title, count = 0;
            for (const row of options.relatedHistory.slice(0,3)) {
                const line = `- ${row.at || '时间未记录'}｜${row.role === 'user' ? '旧提问' : '旧回答'}：${String(row.content || '').slice(0,450)}${String(row.content || '').length > 450 ? '…（摘录）' : ''}\n`;
                if (block.length + line.length > remaining) break;
                block += line; count++;
            }
            if (count) { result.at(-1).content += block; ev.conversation.related = count; }
        }
        if (ev) {
            ev.inputChars = chars(result);
            ev.softBudget = budget;
            if (ev.inputChars > budget) ev.truncations.push('关键限制与完整范围摘要超过估算字符预算，已保留必要事实；可按明确日期进一步聚焦。');
        }
        return result;
    },

    classifyAdviceFailure(error, messages = [], model = '') {
        const raw = String(error?.message || error || ''), lower = raw.toLowerCase(), status = Number(error?.status || raw.match(/AI 请求失败:\s*(\d{3})/)?.[1] || 0);
        const code = String(error?.code || '');
        const body = String(error?.body || '').slice(0, 800);
        const type = code === 'AI_TIMEOUT' ? 'timeout'
            : code === 'NETWORK_ERROR' || /failed to fetch|network|load failed/i.test(raw) ? 'network'
                : status === 429 ? 'rate_limit'
                    : status === 401 || status === 403 ? 'auth'
                        : status === 404 ? 'endpoint'
                            : status >= 500 ? 'upstream'
                                : status >= 400 ? 'request'
                                    : code || 'unknown';
        const contextFail = status === 413 || status === 414 || /context_length|maximum context|token limit|too many tokens|prompt too long|context.*exceed/.test(lower);
        const upstreamFail = [502, 503, 504].includes(status) || /server_error|upstream|bad gateway|gateway|timeout|upsy/.test(lower);
        const info = {
            type,
            status,
            code,
            message: raw.slice(0, 500),
            body,
            requestChars: messages.reduce((n, m) => n + String(m?.content || '').length, 0),
            possibleContextOverflow: contextFail || (upstreamFail && messages.reduce((n, m) => n + String(m?.content || '').length, 0) > Math.min(12000, /web|browser|网页|proxy|中转|local|ollama|7b|8b|14b/i.test(String(model || '')) ? 8000 : 12000)),
            failedAt: new Date().toISOString()
        };
        const content = contextFail ? '当前上下文超过模型限制，建议使用轻量上下文或仅提问重试。'
            : upstreamFail ? (info.possibleContextOverflow ? 'AI 服务返回上游错误，当前上下文较长，可能超过网页转 API 通道能力。' : 'AI 服务暂时不可用，可能是供应商或代理异常。')
                : status === 429 ? 'AI 请求被限流或额度不足，请稍后重试。'
                    : status === 401 || status === 403 ? 'AI 鉴权失败，请检查 API Key。'
                        : status === 404 ? 'AI 接口路径或模型不存在，请检查 Base URL 和模型名称。'
                            : type === 'network' ? '网络连接异常或后台切换导致请求中断，请回到前台后重试。'
                        : 'AI 请求失败，请重试或切换模型。';
        return { content, info };
    },

    renderAdviceErrorRecovery(msg = {}) {
        if (!msg?.error) return '';
        const safeId = this.escapeHtml?.(msg.id || '') || '';
        const safe = this.escapeHtml?.bind(this) || ((value) => String(value ?? ''));
        const info = msg.errorInfo || {};
        const hint = msg.errorInfo?.possibleContextOverflow ? '当前模型通道可能不适合长上下文，建议先用轻量上下文重试。' : '如果仍失败，请稍后重试或切换模型。';
        const rows = [
            ['错误分类', info.type || 'unknown'],
            ['HTTP 状态', info.status || '无'],
            ['提供商', msg.provider || info.provider || '未知'],
            ['模型', msg.model || info.model || '未知'],
            ['请求时间', info.startedAt || msg.at || '未知'],
            ['失败时间', info.failedAt || '未知'],
            ['前后台状态', `${info.visibilityState || 'unknown'}${info.wasBackgrounded ? '，曾切到后台' : ''}${info.pageHidden ? '，触发 pagehide' : ''}`],
            ['请求长度', info.requestChars ? `${info.requestChars} 字符` : '未知']
        ];
        const detailRows = rows.map(([k, v]) => `<div><strong>${safe(k)}</strong><span>${safe(v)}</span></div>`).join('');
        const raw = info.body || info.message || '';
        const details = `<details class="advice-error-details"><summary><span class="material-symbols-rounded">bug_report</span>查看失败详情</summary><div class="advice-error-detail-grid">${detailRows}</div>${raw ? `<pre>${safe(raw)}</pre>` : ''}</details>`;
        return `<div class="advice-error-recovery"><div class="advice-error-hint"><span class="material-symbols-rounded">tips_and_updates</span>${safe(hint)}</div>${details}<div class="advice-error-actions"><button type="button" onclick="data.retryAdviceFrom(0, '${safeId}', 'light')"><span class="material-symbols-rounded">compress</span>轻量重试</button><button type="button" onclick="data.retryAdviceFrom(0, '${safeId}', 'none')"><span class="material-symbols-rounded">short_text</span>仅提问</button><button type="button" onclick="data.openAdviceModelPicker?.()"><span class="material-symbols-rounded">tune</span>切换模型</button></div></div>`;
    },

    async requestAiAdvice(prompt, model) {
        const messages = this.buildAdviceMessages(prompt, model);
        if (!window.ai?.run) return await ai.call(messages, 2400);
        const cached = model ? (ai.models || []).find(item => item.id === model && item.profileId) : null;
        const routeOverride = model ? { profileId: cached?.profileId || ai.cfg.activeProfileId || '', modelId: model } : null;
        return await ai.run({ taskId: 'advice.chat', messages, maxTokens: 2400, routeOverride });
    },
});

if (typeof window !== 'undefined' && window.data) {
    if (typeof advicePanel.attach === 'function') {
        advicePanel.attach(window.data);
    }
    window.data.buildAdviceMessages = advicePanel.buildAdviceMessages.bind(window.data);
    window.data.detectAdviceFocus = advicePanel.detectAdviceFocus.bind(window.data);
    window.data.resolveAdviceContexts = advicePanel.resolveAdviceContexts.bind(window.data);
    window.data.parsePromptTargetDate = advicePanel.parsePromptTargetDate.bind(window.data);
    if (advicePanel.parsePromptAnalysisRange) {
        window.data.parsePromptAnalysisRange = advicePanel.parsePromptAnalysisRange.bind(window.data);
    }
    if (advicePanel.queryContextData) {
        window.data.queryContextData = advicePanel.queryContextData.bind(window.data);
    }
    if (advicePanel.resolveAdviceTaskModel) {
        window.data.resolveAdviceTaskModel = advicePanel.resolveAdviceTaskModel.bind(window.data);
    }
    if (advicePanel.getAdviceContextEvidence) {
        window.data.getAdviceContextEvidence = advicePanel.getAdviceContextEvidence.bind(window.data);
    }
}
