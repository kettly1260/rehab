// New Tide form. This view owns structure and labels, never nutrition, AI or saves.
/** @param {any} data @param {HTMLElement} content */
export function buildDietForm(data, content, withAi = true) {
    const doc = content.ownerDocument;
    const el = (tag, cls = '', text = '') => {
        const node = doc.createElement(tag);
        if (cls) node.className = cls;
        if (text) node.textContent = text;
        return node;
    };
    const btn = (label, cls, handler) => {
        const node = /** @type {HTMLButtonElement} */ (el('button', cls, label));
        node.type = 'button';
        node.addEventListener('click', handler);
        return node;
    };
    /** @param {string} id @param {string} [type] @param {string} [step] @param {((event: Event) => any)|null} [onInput] */
    const input = (id, type = 'text', step = '', onInput = null) => {
        const node = doc.createElement('input');
        node.id = id;
        node.type = type;
        if (step) { node.step = step; node.inputMode = step === '1' ? 'numeric' : 'decimal'; }
        if (onInput) node.addEventListener('input', onInput);
        return node;
    };
    const field = (label, control, captionId = '') => {
        const node = el('label', 'tide-diet-field');
        const caption = el('span', '', label);
        caption.id = captionId || control.id + 'Caption';
        control.setAttribute('aria-labelledby', caption.id);
        node.append(caption, control);
        return node;
    };
    const state = data.db.health;
    const mode = withAi && (data._dietInputMode || state.dietInputMode || 'ai') !== 'manual' ? 'ai' : 'manual';
    const meal = data._dietMeal || data.defaultDietMealForTime?.() || 'lunch';
    data._dietInputMode = mode;
    const root = el('div', 'tide-diet-form');
    const modes = el('div', 'tide-diet-modes');
    modes.setAttribute('aria-label', '饮食录入方式');
    if (withAi) {
        for (const [key, label] of [['ai', 'AI'], ['manual', '手动']]) {
            const tab = btn(label, '', () => data.setDietInputMode(key));
            tab.dataset.mode = key;
            tab.setAttribute('aria-pressed', String(mode === key));
            modes.append(tab);
        }
        root.append(modes);
    }
    const meals = el('div', 'tide-diet-meals');
    meals.setAttribute('aria-label', '餐次');
    for (const [key, label] of [['breakfast', '早餐'], ['lunch', '午餐'], ['dinner', '晚餐'], ['snack', '加餐']]) {
        const action = btn(label, '', () => data.setDietMeal?.(key));
        action.dataset.dietMeal = key;
        action.setAttribute('aria-pressed', String(meal === key));
        meals.append(action);
    }
    root.append(meals);

    if (withAi) {
        const ai = el('div', 'tide-diet-pane' + (mode === 'manual' ? ' hidden' : ''));
        ai.id = 'foodAiArea';
        const text = doc.createElement('textarea');
        text.id = 'foodAiText';
        text.rows = 3;
        text.placeholder = '例如：鸡胸肉饭加一杯豆浆';
        text.addEventListener('input', () => data.autoResizeDietInput?.(text));
        const actionRow = (button, task) => {
            const row = el('div', 'tide-diet-ai-row');
            const picker = el('div', 'tide-diet-provider');
            picker.dataset.aiTaskPicker = task;
            row.append(button, picker);
            return row;
        };
        const identify = btn('文本识别', 'tide-weight-save', () => data.aiParseFood?.());
        const photo = /** @type {HTMLButtonElement} */ (el('button', 'tide-weight-secondary', '图片识别'));
        photo.type = 'button';
        photo.id = 'dietPhotoButton';
        photo.title = data.dietPhotoTitle?.() || '图片识别';
        const upload = input('dietPhotoInput', 'file');
        upload.className = 'hidden';
        upload.accept = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif';
        const status = el('small', 'food-ai-status');
        status.id = 'foodAiStatus';
        status.setAttribute('role', 'status');
        const results = el('div');
        results.id = 'foodAiResults';
        ai.append(field('描述饮食', text), actionRow(identify, 'food.text'), actionRow(photo, 'food.vision'), upload, status, results);
        root.append(ai);
    }

    const manual = el('div', 'tide-diet-pane' + (mode === 'ai' ? ' hidden' : ''));
    manual.id = 'foodManualArea';
    const name = input('foodName', 'text', '', () => data.onFoodSearchInput?.());
    name.placeholder = '例如：清蒸鸡胸肉';
    name.addEventListener('blur', () => data.autoFillFoodByName?.());
    const suggest = el('div');
    suggest.id = 'foodSearchSuggest';
    const preview = () => data.updateFoodComputedPreview?.();
    const grid = el('div', 'tide-weight-grid');
    const units = doc.createElement('select');
    units.id = 'foodCalUnit';
    for (const [key, label] of [['kj', '千焦 kJ'], ['kcal', '千卡 kcal']]) {
        const option = /** @type {HTMLOptionElement} */ (el('option', '', label));
        option.value = key;
        units.append(option);
    }
    units.addEventListener('change', () => data.changeFoodCalUnit?.(units.value));
    const weight = input('foodGrams', 'number', '1', preview);
    grid.append(
        field('克数', weight), field('热量单位', units),
        field('千焦 kJ/100g', input('foodCal', 'number', '0.1', preview), 'foodCalLabel'),
        field('蛋白/100g', input('foodPro', 'number', '0.1', preview)),
        field('碳水/100g', input('foodCarb', 'number', '0.1', preview)),
        field('脂肪/100g', input('foodFat', 'number', '0.1', preview))
    );
    const unitHint = el('p', 'tide-weight-note');
    unitHint.id = 'foodCalUnitHint';
    const computed = el('p', 'tide-diet-computed', '输入食物和重量后自动计算');
    computed.id = 'foodComputed';
    computed.setAttribute('role', 'status');
    const source = el('small', 'tide-weight-note', '输入名称后，可在实际食物库中选择或手动填写。');
    source.id = 'foodSourceHint';
    manual.append(field('食物', name), suggest, grid, unitHint, computed, source);
    if (withAi) {
        const duplicates = el('details', 'tide-weight-options');
        const feedback = el('p', 'tide-weight-note');
        feedback.id = 'foodDedupeStatus';
        feedback.setAttribute('role', 'status');
        duplicates.append(el('summary', '', '历史同类项'), btn('AI 合并历史同类项', 'tide-weight-secondary', () => data.aiDedupeFoodHistory?.()), feedback);
        manual.append(duplicates);
    }
    manual.append(btn('保存记录', 'tide-weight-save', () => data.addFoodLog?.()));
    root.append(manual);
    content.replaceChildren(root);
}
