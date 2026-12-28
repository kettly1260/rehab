/** Original Tide view hierarchy; data and escaped fragments come from Coach runtime. */
// @ts-nocheck
export function renderCoachScaffold(data, { expandedClass, insightHeader, insightBaseline, virtualShell, quicks, draft, isSendingAdvice, canSend, reasoningChip }) {
    return `<div class="tc-page coCenter" data-coach-native="true">
                <section class="ai-insight${expandedClass}">${insightHeader}${insightBaseline}<div class="ai-insight-body" id="aiInsightBody"${data._aiInsightExpanded ? '' : ' style="max-height:0;opacity:0;overflow:hidden"'}></div></section>
                <div class="coTimeline ai-msg-list advice-v6-chat-list" data-advice-virtual-list="true" role="region" aria-label="对话时间线" tabindex="0">${virtualShell}</div>
                <details class="coQuickPrompts glass-card advice-v6-suggestions-card">
                    <summary>快速建议</summary>
                    <div class="advice-v6-suggestions">${quicks.map(q => `<button onclick="data.useAdvicePrompt('${data.escapeHtml(q)}')" type="button">${data.escapeHtml(q)}</button>`).join('')}</div>
                </details>
                <div class="coComposer advice-composer-stack" data-coach-composer="true">
                    <button id="adviceNewMessageBtn" class="advice-new-message-btn hidden" onclick="data.jumpAdviceToLatest()" type="button" aria-hidden="true">↓ 有新内容 · 回到最新</button>
                    ${data.renderAdviceAttachmentChips?.() || ''}
                    ${data.renderAdviceAttachmentInputs?.() || ''}
                    <div class="coInputRow ai-input">
                        <textarea id="advicePrompt" class="coPrompt advice-composer-input" rows="1" placeholder="结合你的健康记录或康复处方提问…" aria-label="向 AI 提问" oninput="data.onAdvicePromptInput(this,event)" onkeydown="data.onAdvicePromptKeydown(event)">${draft}</textarea>
                        <button id="adviceSendBtn" class="coSendBtn ai-send ${isSendingAdvice ? 'is-stopping' : ''}" onclick="${isSendingAdvice ? 'data.cancelAiAdvice()' : 'data.sendAiAdvice()'}" type="button" ${isSendingAdvice || canSend ? '' : 'disabled'} aria-label="${isSendingAdvice ? '停止生成' : '发送问题'}" title="${isSendingAdvice ? '停止生成' : '发送问题'}"><span class="material-symbols-rounded">${isSendingAdvice ? 'stop' : 'send'}</span></button>
                    </div>
                    <div class="coComposerMeta tc-composer-controls">
                        <div class="advice-attach-actions" aria-label="添加附件"><button id="adviceAttachButton" class="advice-attach-btn" type="button" aria-label="添加图片或文件附件" title="添加附件"><span class="tc-attach-glyph" aria-hidden="true"></span></button></div>
                        <div class="v7-coach-model-capsule"><button class="v7-coach-model-entry" type="button" aria-haspopup="dialog" aria-controls="tideCoachModels"></button>${reasoningChip}</div>
                    </div>
                </div>
            </div>`;
}

/** Render the Tide user/answer hierarchy from the already escaped presenter fragments.
 * advice-bubble/content/data-advice-id remain the stream and mutation contracts, not a second tree.
 */
export function renderCoachMessage(msg, latest, safeId, state, label, time, detailMeta, versionSwitcher, attachments, body, extras, actions) {
    const identity = `${safeId ? `data-advice-id="${safeId}"` : ''} ${latest ? 'data-advice-latest="true"' : ''}`;
    if (msg.role === 'user') return `<article class="coUserBubble advice-bubble user${state}" ${identity}>
        ${attachments}
        <div class="coUserText advice-bubble-content">${body}</div>
        ${extras}
        <footer class="coUserFoot"><time class="advice-bubble-time">${time}</time>${actions}</footer>
    </article>`;
    return `<article class="coAiPaper advice-bubble assistant${state}" ${identity}>
        <header class="coAiHead advice-bubble-head">
            <div class="coAiAuthor advice-bubble-meta"><span class="material-symbols-rounded" aria-hidden="true">auto_awesome</span><strong class="advice-bubble-author">${label}</strong><time class="advice-bubble-time">${time}</time>${detailMeta ? `<span class="coAiModelTag advice-bubble-details">${detailMeta}</span>` : ''}${msg.pending ? '<span class="advice-typing-dot" role="status" aria-label="正在生成回答"></span>' : ''}</div>
            ${versionSwitcher}
        </header>
        ${attachments}
        <div class="coProse advice-bubble-content">${body}</div>
        ${extras}
        <footer class="coAiFoot">${actions}</footer>
    </article>`;
}
