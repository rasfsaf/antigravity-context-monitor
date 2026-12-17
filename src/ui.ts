import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const app = new App({ name: 'ContextMonitor', version: '0.4.0' }, {});
let chatRemindEnabled = true;
let chatReminded = false;
let pinnedConversationId: string | null = null;
let consecutiveIdlePolls = 0;

function copyText(text: string) {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).catch(() => {});
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
}

function fmt(n: number) {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

async function maybeRemindInChat(total: number, threshold: number, isIdle: boolean) {
  if (total < threshold) {
    chatReminded = false;
    consecutiveIdlePolls = 0;
    return;
  }
  if (!isIdle) {
    consecutiveIdlePolls = 0;
    return;
  }
  consecutiveIdlePolls += 1;
  if (!chatRemindEnabled || chatReminded || consecutiveIdlePolls < 2) return;
  if (!app.getHostCapabilities()?.message) return;
  chatReminded = true;
  try {
    await app.sendMessage({
      role: 'user',
      content: [
        {
          type: 'text',
          text: `[Context Monitor] Достигнут порог ${fmt(threshold)} токенов (сейчас ${total.toLocaleString()}). Кратко и заметно напомни пользователю прописать /compact.`,
        },
      ],
    });
  } catch {}
}

function render(data: any) {
  if (!data) return;
  const dataCid = data.conversationId || data.tokens?.conversationId || null;
  if (!pinnedConversationId && dataCid) pinnedConversationId = dataCid;
  if (pinnedConversationId && dataCid && dataCid !== pinnedConversationId) return;

  const root = document.getElementById('root')!;
  const tok = data.tokens;
  const conv = data.conv;
  const threshold = data.thresholdTokens || 200000;
  const total = tok?.totalContext ?? 0;
  const pctThresh = Math.min(100, Math.round((total / threshold) * 100));
  const pct1m = ((total / 1_000_000) * 100).toFixed(1);
  const rem1m = Math.max(0, 1_000_000 - total);
  const isIdle = conv?.runState === 'RUN_STATE_IDLE';
  const overThreshold = total >= threshold;

  if (pinnedConversationId && dataCid === pinnedConversationId) {
    void maybeRemindInChat(total, threshold, isIdle);
  }

  const barColor = total >= 500000 ? '#ef4444' : overThreshold ? '#f59e0b' : '#3b82f6';
  const stateLabel = conv?.runState === 'RUN_STATE_RUNNING'
    ? 'RUNNING'
    : conv?.runState === 'RUN_STATE_IDLE'
      ? 'IDLE'
      : 'UNKNOWN';
  const stateColor = conv?.runState === 'RUN_STATE_RUNNING'
    ? '#3b82f6'
    : conv?.runState === 'RUN_STATE_IDLE'
      ? '#10b981'
      : '#6b7280';

  root.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <div style="font-weight:600;font-size:14px;">Context Monitor</div>
      <span style="font-size:11px;padding:2px 7px;border-radius:999px;background:${stateColor}22;color:${stateColor};border:1px solid ${stateColor}55;">${stateLabel}</span>
    </div>
    ${conv ? `<div style="font-size:12px;color:var(--color-text-secondary,#9ca3af);margin-bottom:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${conv.title}">${conv.title}</div>` : ''}
    ${overThreshold ? `
      <div style="padding:8px 10px;border-radius:6px;margin-bottom:10px;background:#f59e0b22;border:1px solid #f59e0b66;color:#fbbf24;font-size:12px;">
        Порог <b>${fmt(threshold)}</b> достигнут${isIdle ? ' — агент завершил ход, пора сделать <code>/compact</code>' : ' (агент ещё работает)'}.
      </div>
    ` : ''}
    <div style="padding:10px;border-radius:8px;background:var(--color-background-secondary,#1f2937);border:1px solid var(--color-border-primary,#374151);margin-bottom:10px;">
      <div style="display:flex;justify-content:space-between;align-items:baseline;">
        <span style="font-size:20px;font-weight:700;">${total.toLocaleString()}</span>
        <span style="font-size:12px;color:var(--color-text-secondary,#9ca3af);">${pctThresh}% от ${fmt(threshold)}</span>
      </div>
      <div style="background:var(--color-background-tertiary,#374151);height:8px;border-radius:4px;margin:8px 0;overflow:hidden;">
        <div style="width:${pctThresh}%;height:100%;background:${barColor};transition:width 0.3s;"></div>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--color-text-secondary,#9ca3af);">
        <span>1M окно: ${pct1m}% (осталось ${fmt(rem1m)})</span>
        <span>Cache: ${tok?.cacheHitPct ?? 0}%</span>
      </div>
    </div>
    ${tok ? `
      <div style="font-size:11px;color:var(--color-text-secondary,#9ca3af);line-height:1.6;margin-bottom:10px;">
        <div>Модель: <b>${tok.model}</b> · Шаг #${tok.step_index}</div>
        <div>Новых: <b>${tok.input_tokens.toLocaleString()}</b> · Кэш: <b>${tok.cache_read_tokens.toLocaleString()}</b> · Выход: <b>${tok.output_tokens.toLocaleString()}</b></div>
      </div>
    ` : '<div style="font-size:12px;margin-bottom:10px;">Нет данных транскрипта</div>'}
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
      <button id="btn-copy" style="padding:6px 10px;border-radius:6px;border:1px solid var(--color-border-primary,#4b5563);background:var(--color-background-secondary,#1f2937);color:inherit;cursor:pointer;font-weight:600;">Copy /compact</button>
      <button id="btn-handoff" style="padding:6px 10px;border-radius:6px;border:1px solid var(--color-border-primary,#4b5563);background:var(--color-background-secondary,#1f2937);color:inherit;cursor:pointer;">Handoff</button>
      <button id="btn-test" style="padding:6px 10px;border-radius:6px;border:1px solid var(--color-border-primary,#4b5563);background:var(--color-background-secondary,#1f2937);color:inherit;cursor:pointer;">Тест Win-алерта</button>
    </div>
    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px;color:var(--color-text-secondary,#9ca3af);margin-bottom:8px;">
      <span>Порог:</span>
      ${[150000, 200000, 300000, 500000].map((v) =>
        `<button class="th-btn" data-v="${v}" style="padding:2px 6px;border-radius:4px;border:1px solid ${v === threshold ? '#3b82f6' : '#4b5563'};background:${v === threshold ? '#3b82f622' : 'transparent'};color:inherit;cursor:pointer;">${fmt(v)}</button>`
      ).join('')}
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:10px;font-size:11px;color:var(--color-text-secondary,#9ca3af);">
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer;">
        <input id="chk-toast" type="checkbox" ${data.winNotifyEnabled ? 'checked' : ''} /> Уведомление Win
      </label>
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer;">
        <input id="chk-sound" type="checkbox" ${data.winSoundEnabled ? 'checked' : ''} /> Звук Win
      </label>
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer;">
        <input id="chk-chat" type="checkbox" ${chatRemindEnabled ? 'checked' : ''} /> Напоминалка в чат
      </label>
    </div>
    <div id="status" style="margin-top:8px;font-size:11px;color:#10b981;"></div>
  `;

  document.getElementById('btn-copy')!.onclick = () => {
    copyText('/compact');
    document.getElementById('status')!.textContent = 'Скопировано /compact — вставь в чат (Ctrl+V → Enter)';
  };

  document.getElementById('btn-handoff')!.onclick = async () => {
    await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text: 'Сделай краткий handoff-итог текущей задачи (что сделано, какие файлы затронуты, что осталось), чтобы я перенёс его в новый чистый чат.' }],
    });
  };

  document.getElementById('btn-test')!.onclick = async () => {
    await app.callServerTool({ name: 'test_notify', arguments: pinnedConversationId ? { conversationId: pinnedConversationId } : {} });
    document.getElementById('status')!.textContent = 'Отправлен тестовый Windows Toast + звук!';
  };

  document.getElementById('chk-toast')!.onchange = async (e) => {
    const res = await app.callServerTool({
      name: 'set_config',
      arguments: {
        ...(pinnedConversationId ? { conversationId: pinnedConversationId } : {}),
        winNotifyEnabled: (e.target as HTMLInputElement).checked,
      },
    });
    render(res.structuredContent);
  };

  document.getElementById('chk-sound')!.onchange = async (e) => {
    const res = await app.callServerTool({
      name: 'set_config',
      arguments: {
        ...(pinnedConversationId ? { conversationId: pinnedConversationId } : {}),
        winSoundEnabled: (e.target as HTMLInputElement).checked,
      },
    });
    render(res.structuredContent);
  };

  document.getElementById('chk-chat')!.onchange = (e) => {
    chatRemindEnabled = (e.target as HTMLInputElement).checked;
  };

  document.querySelectorAll('.th-btn').forEach((btn) => {
    (btn as HTMLButtonElement).onclick = async () => {
      const v = Number((btn as HTMLElement).dataset.v);
      const res = await app.callServerTool({
        name: 'set_config',
        arguments: {
          ...(pinnedConversationId ? { conversationId: pinnedConversationId } : {}),
          threshold: v,
        },
      });
      render(res.structuredContent);
    };
  });
}

app.ontoolresult = (result) => {
  const sc: any = result.structuredContent;
  const cid = sc?.conversationId || sc?.tokens?.conversationId;
  if (cid) pinnedConversationId = cid;
  render(sc);
};
app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function init() {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

  const poll = async () => {
    try {
      const res = await app.callServerTool({
        name: 'get_probe_data',
        arguments: pinnedConversationId ? { conversationId: pinnedConversationId } : {},
      });
      render(res.structuredContent);
    } catch {}
  };

  await new Promise((r) => setTimeout(r, 200));
  await poll();
  setInterval(poll, 2500);
}

init().catch((e) => {
  document.getElementById('root')!.textContent = 'Init error: ' + String(e);
});
