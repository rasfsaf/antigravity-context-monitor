import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const APP_URI = 'ui://compact-probe/app.html';
const DIR = path.dirname(fileURLToPath(import.meta.url));
let thresholdTokens = 200000;
let winNotifyEnabled = true;
let winSoundEnabled = true;
const notifiedConversations = new Set();

function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function sendWindowsAlert(title, body, withSound, withToast) {
  if (process.platform !== 'win32') return;
  const lines = [];
  if (withSound) lines.push('[System.Media.SystemSounds]::Exclamation.Play()');
  if (withToast) {
    lines.push(
      '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
      '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
      '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
      `$xml.LoadXml('<toast><visual><binding template="ToastText02"><text id="1">${escapeXml(title)}</text><text id="2">${escapeXml(body)}</text></binding></visual></toast>')`,
      '$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)',
      "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show($toast)"
    );
  }
  if (!lines.length) return;
  const encoded = Buffer.from(lines.join('\n'), 'utf16le').toString('base64');
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
    stdio: 'ignore',
    windowsHide: true,
  });
  child.on('error', () => {});
}

function readTailLines(filePath, maxBytes = 131072) {
  const stat = fs.statSync(filePath);
  const start = Math.max(0, stat.size - maxBytes);
  const len = stat.size - start;
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, start);
    const lines = buf.toString('utf8').split('\n');
    return start > 0 ? lines.slice(1) : lines;
  } finally {
    fs.closeSync(fd);
  }
}

function getBrainDir() {
  return path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
}

function findLatestConversationId() {
  const brainDir = getBrainDir();
  if (!fs.existsSync(brainDir)) return null;
  let best = { mtime: 0, id: null };
  for (const id of fs.readdirSync(brainDir)) {
    const f = path.join(brainDir, id, '.system_generated', 'logs', 'transcript.jsonl');
    if (fs.existsSync(f)) {
      const st = fs.statSync(f);
      if (st.mtimeMs > best.mtime) best = { mtime: st.mtimeMs, id };
    }
  }
  return best.id;
}

function getTranscriptTokens(conversationId) {
  if (!conversationId) return null;
  const file = path.join(getBrainDir(), conversationId, '.system_generated', 'logs', 'transcript.jsonl');
  if (!fs.existsSync(file)) return null;
  const lines = readTailLines(file);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      const row = JSON.parse(line);
      if (row.type === 'PLANNER_RESPONSE' && typeof row.input_tokens === 'number') {
        const cacheRead = row.cache_read_tokens || 0;
        const total = row.input_tokens + cacheRead;
        return {
          conversationId,
          step_index: row.step_index,
          model: row.model,
          input_tokens: row.input_tokens,
          cache_read_tokens: cacheRead,
          output_tokens: row.output_tokens || 0,
          totalContext: total,
          cacheHitPct: total > 0 ? Math.round((cacheRead / total) * 100) : 0,
          created_at: row.created_at,
        };
      }
    } catch {}
  }
  return {
    conversationId,
    step_index: 0,
    model: 'initializing',
    input_tokens: 0,
    cache_read_tokens: 0,
    output_tokens: 0,
    totalContext: 0,
    cacheHitPct: 0,
    created_at: null,
  };
}

async function getConversationState(conversationId) {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !csrf || !conversationId) return null;
  try {
    const r = await fetch(`http://${addr}/product.v1.ConversationService/GetConversation`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify({ conversationId }),
    });
    if (!r.ok) return null;
    const conv = await r.json();
    return {
      title: conv.annotations?.title || conv.state?.summary || conversationId.slice(0, 8),
      runState: conv.state?.runState || 'UNKNOWN',
      updateTime: conv.state?.updateTime || null,
    };
  } catch {
    return null;
  }
}

async function collectData(requestedConversationId) {
  const conversationId = requestedConversationId || process.env.ANTIGRAVITY_CONVERSATION_ID || findLatestConversationId();
  const tokens = getTranscriptTokens(conversationId);
  const conv = await getConversationState(conversationId);
  return { conversationId, tokens, conv, thresholdTokens, winNotifyEnabled, winSoundEnabled };
}

async function checkAndNotify() {
  if (!winNotifyEnabled && !winSoundEnabled) return;
  const conversationId = findLatestConversationId();
  const tokens = getTranscriptTokens(conversationId);
  if (!tokens) return;
  if (tokens.totalContext < thresholdTokens) {
    notifiedConversations.delete(tokens.conversationId);
    return;
  }
  if (notifiedConversations.has(tokens.conversationId)) return;
  const conv = await getConversationState(tokens.conversationId);
  if (!conv || conv.runState !== 'RUN_STATE_IDLE') return;
  notifiedConversations.add(tokens.conversationId);
  const k = `${(tokens.totalContext / 1000).toFixed(0)}k`;
  sendWindowsAlert(
    `Context ${k} — пора /compact`,
    `${conv?.title || 'Чат'}: агент завершил ход (${tokens.totalContext.toLocaleString()} токенов).`,
    winSoundEnabled,
    winNotifyEnabled
  );
}

setInterval(() => { checkAndNotify().catch(() => {}); }, 3000);

const server = new McpServer({ name: 'compact-probe', version: '0.3.0' });

server.registerResource(
  'compact-probe-ui',
  APP_URI,
  { mimeType: 'text/html;profile=mcp-app', _meta: { ui: { prefersBorder: false } } },
  async () => {
    const js = fs.readFileSync(path.join(DIR, 'dist', 'ui.js'), 'utf8');
    const html = `<!doctype html><html><body style="margin:0;padding:12px;font-family:var(--font-sans,system-ui,sans-serif);color:var(--color-text-primary,#e5e7eb);background:var(--color-background-primary,#111827);font-size:13px;">
      <div id="root">Loading...</div>
      <script>${js}</script>
    </body></html>`;
    return { contents: [{ uri: APP_URI, mimeType: 'text/html;profile=mcp-app', text: html }] };
  }
);

server.registerTool(
  'open_probe',
  {
    title: 'Context Monitor',
    description: 'Open live token & context monitor in side pane',
    inputSchema: {},
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': { entrypoints: [{ type: 'aux_pane', title: 'Context Monitor' }] },
    },
  },
  async () => {
    const data = await collectData();
    return { content: [{ type: 'text', text: JSON.stringify(data.tokens || {}) }], structuredContent: data };
  }
);

server.registerTool(
  'get_probe_data',
  {
    title: 'Get Context Metrics',
    description: 'Fetch metrics',
    inputSchema: { conversationId: z.string().optional() },
    _meta: { ui: { visibility: ['app'] } },
  },
  async ({ conversationId }) => ({ content: [{ type: 'text', text: 'ok' }], structuredContent: await collectData(conversationId) })
);

server.registerTool(
  'set_config',
  {
    title: 'Set Monitor Config',
    description: 'Update threshold and Windows alert flags',
    inputSchema: {
      conversationId: z.string().optional(),
      threshold: z.number().optional(),
      winNotifyEnabled: z.boolean().optional(),
      winSoundEnabled: z.boolean().optional(),
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  async ({ conversationId, threshold, winNotifyEnabled: n, winSoundEnabled: s }) => {
    if (typeof threshold === 'number' && threshold >= 10000) thresholdTokens = threshold;
    if (typeof n === 'boolean') winNotifyEnabled = n;
    if (typeof s === 'boolean') winSoundEnabled = s;
    return { content: [{ type: 'text', text: 'ok' }], structuredContent: await collectData(conversationId) };
  }
);

server.registerTool(
  'test_notify',
  {
    title: 'Test Windows Alert',
    description: 'Send test Windows toast + sound',
    inputSchema: { conversationId: z.string().optional() },
    _meta: { ui: { visibility: ['app'] } },
  },
  async ({ conversationId }) => {
    sendWindowsAlert('Antigravity Context Monitor', 'Тестовое уведомление + звук работают!', true, true);
    return { content: [{ type: 'text', text: 'ok' }], structuredContent: await collectData(conversationId) };
  }
);

await server.connect(new StdioServerTransport());
