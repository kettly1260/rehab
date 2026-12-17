/** @param {any} data @param {HTMLDialogElement} modal */
export function prepareExerciseSheet(data, modal) {
    const doc = modal.ownerDocument;
    const form = /** @type {HTMLFormElement} */ (doc.getElementById('exerciseModalContent'));
    const select = id => /** @type {HTMLSelectElement} */ (doc.getElementById(id));
    const type = select('manualExerciseType');
    const library = select('manualExerciseLibraryAction');
    const project = /** @type {HTMLInputElement} */ (doc.getElementById('tideExerciseProject'));
    const strength = doc.getElementById('tideExerciseStrength');
    const cardio = doc.getElementById('tideExerciseCardio');
    const calories = doc.getElementById('tideExerciseCaloriesField');
    const projectField = doc.getElementById('tideExerciseProjectField');
    const libraryLabel = doc.getElementById('tideExerciseLibraryLabel');
    if (!form || !type || !library || !project || !strength || !cardio || !calories || !projectField || !libraryLabel) {
        throw new Error('Missing exercise sheet fields');
    }
    form.reset();
    type.replaceChildren(...(data.manualExerciseTypeOptions?.() || [['walk', '步行']]).map(([value, label]) => {
        const option = doc.createElement('option');
        option.value = value;
        option.textContent = label;
        return option;
    }));
    type.value = 'walk';
    library.value = '';
    data.refreshExerciseLibrarySelects?.();
    const sync = () => {
        const isStrength = type.value === 'strength';
        const named = isStrength || type.value === 'custom';
        data.toggleManualCustomExercise?.(type.value);
        const nameLabel = doc.querySelector('label[for="manualExerciseCustom"]');
        if (nameLabel) nameLabel.textContent = '项目 / 动作名称';
        projectField.classList.toggle('hidden', named);
        strength.classList.toggle('hidden', !isStrength);
        cardio.classList.toggle('hidden', isStrength);
        const caloriesGroup = isStrength ? strength : cardio;
        if (calories.parentElement !== caloriesGroup) caloriesGroup.append(calories);
        libraryLabel.textContent = isStrength ? '关联力量动作库' : '关联动作库';
        project.value = data.exerciseLabel?.(type.value) || type.selectedOptions[0]?.textContent || '';
    };
    const controller = new AbortController();
    const { signal } = controller;
    type.addEventListener('change', sync, { signal });
    library.addEventListener('change', () => {
        data.applyExerciseLibraryAction?.(library.value);
        sync();
    }, { signal });
    form.addEventListener('submit', event => {
        event.preventDefault();
        if (modal.open) data.addExerciseFromModal();
    }, { signal });
    modal.addEventListener('cancel', event => { event.preventDefault(); data.closeExerciseModal(); }, { signal });
    modal.addEventListener('click', event => { if (event.target === modal) data.closeExerciseModal(); }, { signal });
    sync();
    return controller;
}
