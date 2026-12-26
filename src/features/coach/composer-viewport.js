// Visual resizing belongs to the active Coach route. The committed draft and
// button state remain synchronous in the legacy service.
export function mountComposerViewport(root, data, scope, host) {
    let frame = 0, target = null;
    const resize = input => {
        target = input;
        if (frame) return;
        frame = host.requestAnimationFrame(() => {
            frame = 0;
            const current = target;
            target = null;
            if (!scope.disposed && current?.isConnected && root.contains(current) && root.querySelector('#advicePrompt') === current) data.autoResizeAdvicePrompt(current);
        });
    };
    data._coachResizePrompt = resize;
    scope.add(() => {
        if (frame) host.cancelAnimationFrame(frame);
        target = null;
        if (data._coachResizePrompt === resize) delete data._coachResizePrompt;
    });
}
