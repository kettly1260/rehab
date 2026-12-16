/* Tide AI Coach 附件管理（图片 / 文本 / 文档元信息 / 视觉兼容性 / 本地预览） */
(() => {
  'use strict';

  const { el, button, icon, notify, sheet } = window.TideShell;
  const F = window.CoachFixtures;

  function formatBytes(bytes = 0) {
    const n = Math.max(0, Number(bytes) || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1048576) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
    return `${(n / 1048576).toFixed(1)} MB`;
  }

  function totalTextChars(list) {
    return (list || []).reduce((sum, item) => sum + (item.kind === 'text' ? Number(item.sentChars || item.charCount || 0) : 0), 0);
  }

  function addDemoAttachment(app, preset) {
    const list = app.state.draftAttachments;
    if (list.length >= F.MAX_ATTACHMENTS) {
      notify(`最多添加 ${F.MAX_ATTACHMENTS} 个附件，请先移除已有附件`);
      return false;
    }
    const incomingTextChars = preset.kind === 'text' ? Math.min(preset.charCount || preset.textPreview?.length || 0, F.MAX_TEXT_CHARS) : 0;
    if (incomingTextChars > 0 && totalTextChars(list) + incomingTextChars > F.MAX_TOTAL_TEXT_CHARS) {
      notify(`文本附件总字符数超出 ${F.MAX_TOTAL_TEXT_CHARS} 上限`);
      return false;
    }
    const id = `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const entry = {
      ...preset,
      id,
      status: preset.kind === 'image' ? 'processing' : 'ready',
    };
    list.push(entry);
    app.renderComposer();

    if (entry.kind === 'image') {
      setTimeout(() => {
        entry.status = 'ready';
        app.onModelOrContextChanged();
      }, 160);
    } else {
      app.onModelOrContextChanged();
    }
    return true;
  }

  function addLocalFiles(app, fileList) {
    const files = Array.from(fileList || []);
    for (const file of files) {
      if (app.state.draftAttachments.length >= F.MAX_ATTACHMENTS) {
        notify(`最多添加 ${F.MAX_ATTACHMENTS} 个附件`);
        break;
      }
      const name = String(file.name || 'attachment');
      const ext = (name.toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
      const isImg = /^image\//.test(file.type) || /\.(jpe?g|png|webp|gif)$/i.test(name);
      const isText = /^text\//.test(file.type) || /\.(txt|md|markdown|csv|tsv|json|log)$/i.test(name);
      const isDoc = /\.(pdf|docx?|xlsx?|pptx?)$/i.test(name);

      if (isImg) {
        const reader = new FileReader();
        reader.onload = () => {
          addDemoAttachment(app, {
            kind: 'image',
            label: '图片',
            name,
            mime: file.type || 'image/png',
            size: file.size,
            readable: true,
            thumb: String(reader.result || ''),
            previewNote: '本地预览图片（仅浏览器内存演示，不上传）',
          });
        };
        reader.readAsDataURL(file);
      } else if (isText) {
        const reader = new FileReader();
        reader.onload = () => {
          const raw = String(reader.result || '');
          const truncated = raw.length > F.MAX_TEXT_CHARS;
          addDemoAttachment(app, {
            kind: 'text',
            label: ext ? ext.toUpperCase() : '文本',
            name,
            mime: file.type || 'text/plain',
            size: file.size,
            readable: true,
            truncated,
            omitted: truncated ? raw.length - F.MAX_TEXT_CHARS : 0,
            charCount: raw.length,
            sentChars: Math.min(raw.length, F.MAX_TEXT_CHARS),
            textPreview: raw.slice(0, 600),
          });
        };
        reader.readAsText(file);
      } else if (isDoc) {
        addDemoAttachment(app, {
          kind: 'document',
          label: ext ? ext.toUpperCase() : '文档',
          name,
          mime: file.type || 'application/octet-stream',
          size: file.size,
          readable: false,
          metaOnly: true,
          reason: '当前版本暂不解析该文档正文，仅向模型传递文件名、类型与大小元信息。',
        });
      } else {
        addDemoAttachment(app, {
          kind: 'unsupported',
          label: '文件',
          name,
          mime: file.type || 'unknown',
          size: file.size,
          readable: false,
          metaOnly: false,
          reason: '当前版本暂不支持解析该文件类型。',
        });
      }
    }
  }

  function removeAttachment(app, attId) {
    app.state.draftAttachments = app.state.draftAttachments.filter((a) => a.id !== attId);
    app.onModelOrContextChanged();
  }

  function openImagePreview(att) {
    if (!att) return;
    const root = el('div', 'tideForm');
    if (att.thumb) {
      const img = el('img', 'coPreviewImg');
      img.src = att.thumb;
      img.alt = att.name || '图片预览';
      root.append(img);
    } else {
      root.append(el('p', 'note', '该历史图片原文件已释放，可点击「重新添加」补传演示图片。'));
    }
    root.append(
      el('div', 'coSheetCard', `${att.name || '图片'} · ${formatBytes(att.size || 0)}`),
      sheet.note(att.previewNote || '仅本地展示，不发送至外部服务器。'),
    );
    sheet.present(`图片预览 · ${att.name || '附件'}`, root);
  }

  function openAttachmentDetail(app, att) {
    if (!att) return;
    if (att.kind === 'image') {
      openImagePreview(att);
      return;
    }
    const root = el('div', 'tideForm');
    const card = el('div', 'coSheetCard');
    const statusLabel = att.kind === 'text'
      ? (att.truncated ? `已读取正文（截断至 ${F.MAX_TEXT_CHARS.toLocaleString()} 字符，省略 ${(att.omitted || 0).toLocaleString()} 字符）` : '已读取完整正文')
      : att.metaOnly
        ? '仅读取文件元信息（未解析正文）'
        : '文件类型不受支持';

    card.append(
      el('strong', '', att.name || '附件'),
      el('small', 'secondary', `${att.label || att.kind} · ${formatBytes(att.size || 0)} · ${statusLabel}`),
    );
    if (att.reason) card.append(el('p', 'note', att.reason));
    if (att.textPreview) {
      const pre = el('pre', 'coCodeExcerpt', att.textPreview);
      card.append(pre);
    }
    root.append(card);
    if (att.expired) {
      root.append(button('重新添加演示文件', 'frost', () => {
        const preset = F.DEMO_ATTACHMENTS.find((p) => p.kind === att.kind) || F.DEMO_ATTACHMENTS[0];
        if (addDemoAttachment(app, preset)) sheet.dismiss(`已重新添加 ${preset.name}`);
      }));
    }
    sheet.present('附件读取状态', root);
  }

  function openAttachmentSheet(app) {
    const list = app.state.draftAttachments;
    const textTotal = totalTextChars(list);
    const root = el('div', 'tideForm');
    root.append(
      sheet.note(`上限：最多 ${F.MAX_ATTACHMENTS} 个附件 · 单文本 ${F.MAX_TEXT_CHARS.toLocaleString()} 字符 · 文本总预算 ${F.MAX_TOTAL_TEXT_CHARS.toLocaleString()} 字符（已用 ${list.length}/${F.MAX_ATTACHMENTS} 项，${textTotal.toLocaleString()} 字符）。`),
    );

    const demoCard = el('div', 'coSheetCard');
    demoCard.append(el('strong', '', '选择虚构演示附件（不上传真实文件）'));
    const grid = el('div', 'coDemoAttGrid');
    F.DEMO_ATTACHMENTS.forEach((preset) => {
      const b = button('', 'option', () => {
        if (addDemoAttachment(app, preset)) {
          sheet.dismiss(`已添加演示附件：${preset.name}`);
        }
      });
      const copy = el('span');
      const statusHint = preset.kind === 'image'
        ? '触发 advice.vision 视觉任务'
        : preset.truncated
          ? '64,200 字符 → 自动截断至 50,000'
          : preset.metaOnly
            ? '仅读取元信息，不解析正文'
            : preset.readable
              ? '完整文本读取'
              : '不受支持类型演示';
      copy.append(el('strong', '', `${preset.name} (${formatBytes(preset.size)})`), el('small', 'secondary', statusHint));
      b.append(icon(preset.kind === 'image' ? 'image' : 'fileText'), copy, icon('plus', 'trail'));
      grid.append(b);
    });
    demoCard.append(grid);

    const localInp = el('input');
    localInp.type = 'file';
    localInp.multiple = true;
    localInp.hidden = true;
    localInp.accept = 'image/*,.txt,.md,.csv,.json,.pdf,.docx,.xlsx';
    localInp.onchange = () => {
      addLocalFiles(app, localInp.files);
      sheet.dismiss();
    };

    const pickLocalBtn = button('从本地设备选择演示文件（仅内存读取）', 'frost', () => localInp.click());
    root.append(demoCard, localInp, pickLocalBtn);
    sheet.present('添加图片或文件附件', root);
  }

  window.CoachAttachments = {
    formatBytes,
    totalTextChars,
    addDemoAttachment,
    removeAttachment,
    openImagePreview,
    openAttachmentDetail,
    openAttachmentSheet,
  };
})();
