import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(join(process.cwd(), 'package.json'));
const react = require('react');
const runtime = { queryResult: {}, dialog: { open: false, show() {}, hide() {} } };
globalThis.__AIA_RENDER__ = runtime;
const component = await import(pathToFileURL(join(process.cwd(), 'tests/.browser-test/frontend.mjs')).href);
const { createElement: h, Fragment } = react;
const storage = new Map([['ext-ai-assistant:chat:fixture', JSON.stringify([{ role: 'user', content: '问题' }, { role: 'assistant', content: '回答' }])]]);
// The SSR/jsdom-less fixture mounts only the real initial state read. For either storage
// host (global or window) the initializer sees the same saved-history fixture.
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) };
globalThis.window = { localStorage: globalThis.localStorage };
const { renderToStaticMarkup: render } = require('react-dom/server');
// Exercise the real history and Chat transport helpers, not just SSR of presentational
// components.  No browser session or real Panel is contacted by this fixture.
const saved = JSON.parse(storage.get('ext-ai-assistant:chat:fixture'));
assert.equal(component.chatHistory.load('fixture').length, 2);
saved.push({ role: 'assistant', content: '', failed: true, reasoning: 'transport detail', activity: [{ id: 'pending-1', kind: 'reasoning', text: 'Request failed with status 502', at: 0 }] });
storage.set('ext-ai-assistant:chat:fixture', JSON.stringify(saved));
component.chatHistory.save('fixture', component.chatHistory.load('fixture'));
const cleanHistory = JSON.parse(storage.get('ext-ai-assistant:chat:fixture'));
assert.equal(cleanHistory.length, 2, 'Failed placeholder must not create a stored replacement turn');
assert.equal(cleanHistory[1].content, '回答', 'Existing successful reply must survive saving a later failure');
saved.push({ role: 'assistant', content: '已恢复成功', failed: true });
storage.set('ext-ai-assistant:chat:fixture', JSON.stringify(saved));
assert.equal(component.chatHistory.load('fixture').at(-1).failed, true, 'Refresh preserves the failure marker');
assert.equal(component.chatHistory.load('fixture').length, 4);
component.chatHistory.save('fixture', component.chatHistory.load('fixture'));
assert.equal(JSON.parse(storage.get('ext-ai-assistant:chat:fixture')).length, 2, 'Failed old data is flushed on next save without clearing real history');
const storedLive = { ...saved[0], received: 1, requestKey: '42-123', activity: [{ id: 'tool-live', kind: 'tool', tool: { name: 'read_file', status: 'running', summary: '正在执行', ok: true }, after: 1 }], readPaths: ['server.properties'] };
component.chatHistory.save('fixture', [saved[0], storedLive]);
const savedLive = JSON.parse(storage.get('ext-ai-assistant:chat:fixture'))[1];
assert.equal(savedLive.received, undefined); assert.equal(savedLive.requestKey, undefined);
assert.equal(savedLive.activity[0].tool.status, 'interrupted');
assert.deepEqual(savedLive.readPaths, ['server.properties']);
storage.set('ext-ai-assistant:chat:fixture', JSON.stringify([]));
const sent = [];
component.chatTransport.post = async (url, payload, options) => { sent.push({...payload, options}); return { data: { data: { reply: '后续回答', reasoning: '', proposal: null, usage: { total_tokens: 7 }, charged: 0, balance: null, truncated: false, events: [], trace: [], read_paths: [] } } }; };
const resumed = await component.chat('fixture', [{ role: 'user', content: '之前问题' }, { role: 'assistant', content: '之前成功回答' }, { role: 'user', content: '现在问题' }], false, [], ['.']);
assert.equal(resumed.reply, '后续回答');
assert.deepEqual(sent[0].messages.map(m => m.content), ['之前问题', '之前成功回答', '现在问题']);
assert.deepEqual(sent[0].dirs, ['.']);
assert.deepEqual(sent[0].messages, [{role:'user',content:'之前问题'},{role:'assistant',content:'之前成功回答'},{role:'user',content:'现在问题'}]); assert.deepEqual(sent[0].dirs, ['.']); assert.equal(Object.hasOwn(sent[0], 'responseType'), false);
assert.equal(sent[0].options.timeout, 120000, 'A multi-turn agent request must outlive the SDK default request timeout');
// A follow-up must not discard the previous successful answer from the rendered transcript.
const screenSource = (await import('node:fs')).readFileSync('src/client/screens/AssistantScreen.tsx', 'utf8');
assert.doesNotMatch(screenSource, /snapshots\[snapshots\.length - 1\]\.role === 'assistant'\) snapshots\.pop\(\)/, 'Follow-up must keep the previous assistant reply');
assert.match(screenSource, /只有「重试」传入的 history 已经过滤掉那次回答/, 'Snapshot rule must remain documented');
assert.match(screenSource, /cleared\.current = true/, 'Clearing history must not be written back by the save effect');
const controllerSource = (await import('node:fs')).readFileSync('src/Http/Controllers/AssistantController.php', 'utf8');
assert.match(controllerSource, /用户追问时不要重复已经做过的查询/, 'Prompt must require using continuous conversation context');
const aiClientSource = (await import('node:fs')).readFileSync('src/Services/AiClient.php', 'utf8');
assert.match(aiClientSource, /copilot\.tencent\.com\/v3\/config/, 'CodeBuddy models must be fetched from the live config endpoint');
assert.match(aiClientSource, /\$this->plainMessages\(\$messages\)/, 'Plain-text fallback must strip tool messages before asking the model');
assert.match(aiClientSource, /maxTokens > 0 \? \['max_tokens' => max\(128, \$maxTokens\)\] : \[\]/, 'Unlimited replies must not force a token cap');
// Streaming path: reasoning/tool frames arrive before the final result and must call onProgress.
const streamFrames = [
  'data: ' + JSON.stringify({ type: 'progress', data: { reply: '', reasoning: '正在核对配置', events: [{ id: 'r1', kind: 'reasoning', text: '正在核对配置', at: 1 }], trace: [], read_paths: [], usage: { total_tokens: 0 } } }),
  'data: ' + JSON.stringify({ type: 'result', data: { reply: '流式回答', reasoning: '', proposal: null, usage: { total_tokens: 9 }, charged: 0, balance: null, truncated: false, events: [], trace: [], read_paths: [] } }),
].join('\n\n') + '\n\n';
const encoder = new TextEncoder();
globalThis.fetch = async (url) => {
  assert.match(url, /\/chat\/stream$/);
  return { ok: true, body: { getReader: () => { let sent = false; return { read: async () => { if (sent) return { done: true, value: undefined }; sent = true; return { done: false, value: encoder.encode(streamFrames) }; }, cancel: async () => {} }; } } };
};
const progress = [];
const streamed = await component.chat('fixture', [{ role: 'user', content: '流式问题' }], false, [], [], (frame) => progress.push(frame));
assert.equal(streamed.reply, '流式回答');
assert.equal(progress.length, 1);
assert.equal(progress[0].reasoning, '正在核对配置');
assert.equal(sent.length, 1, 'Streaming must not fall back to the non-streaming transport');
delete globalThis.fetch;
// An SSE error frame must surface its server message verbatim.
globalThis.fetch = async () => ({ ok: true, body: { getReader: () => { let sent = false; return { read: async () => { if (sent) return { done: true, value: undefined }; sent = true; return { done: false, value: new TextEncoder().encode('data: ' + JSON.stringify({ type: 'error', message: '服务端处理失败：具体原因' }) + '\n\n') }; }, cancel: async () => {} }; } } });
await assert.rejects(component.chat('fixture', [{ role: 'user', content: '错误帧' }], false, [], [], () => {}), /服务端处理失败：具体原因/);
delete globalThis.fetch;
storage.set('ext-ai-assistant:chat:fixture', JSON.stringify([{ role: 'user', content: '问题' }, { role: 'assistant', content: '回答' }]));
const activity = [
    { id: 'r1', kind: 'reasoning', text: '思考不泄漏到正文', at: 1 },
    { id: 't0', kind: 'tool', tool: { name: 'list_dir', status: 'completed', ok: true, summary: '根目录 3 项' }, at: 2 },
    { id: 'r2', kind: 'reasoning', text: '查看返回内容', at: 3, after: 0 },
    { id: 't1', kind: 'tool', tool: { name: 'web_search', status: 'failed', ok: false, summary: '搜索服务未配置' }, at: 4 },
];
const folded = render(h(component.Activity, { activity, readPaths: ['server.properties'] }));
assert.match(folded, /aria-expanded="false"/);
assert.doesNotMatch(folded, /思考不泄漏到正文|搜索服务未配置|server\.properties/);
const active = render(h(component.Activity, { activity, readPaths: ['server.properties'], active: true }));
assert.match(active, /aria-expanded="true"/);
assert.match(active, /思考不泄漏到正文/);
assert.match(active, /list_dir/);
assert.match(active, /已完成/);
assert.match(active, /搜索服务未配置/);
assert.match(active, /失败/);
assert.match(active, /server\.properties/);
assert.match(active, /已完成一轮，继续分析/);
assert.equal(render(h(component.Activity, { activity: [], active: false })), '');
const reply = render(h(component.Reply, { text: '**真正回答**\n\n```ts\nconst tag = "<think>示例</think>";\n```' }));
assert.match(reply, /真正回答/);
assert.match(reply, /&lt;think&gt;示例/);

// Compare the actual screen and provider-dialog trigger. Both must use the same native
// Button root and dimensions; they are controls, not Button.Text dropdown links.
runtime.queryResult = { isLoading: false, data: { enabled: true, scope: 'all', tags: [], allow_execute: false, allow_files: false, allow_dirs: [], rate_limit: 10,
    daily: { limit: 0, remaining: null, tokens_limit: 0, tokens_remaining: null }, has_key: true, command_rules: 0, can_execute: false, can_write: false,
    can_read: true, user_ai: { has_key: false, provider: '', model: '', base_url: '', providers: [], search_provider: '', search_base_url: '', has_search_key: false },
    charge: { enabled: false, tokens_per_credit: 1000, balance: null }, search_credits: 0, provider: 'deepseek', model: 'fixture', server: { name: 'Folia', egg: 'Paper', tags: [] } } };
const screen = render(h(component.AssistantScreen));
const buttons = [...screen.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].map(m => m[0]);
const strip = s => s.replace(/\sdraggable="false"/g, '');
for (const label of ['使用我的 API', '清空对话']) {
    const button = buttons.find(el => el.includes(label));
    assert.ok(button, 'Missing real screen button: ' + label);
    assert.match(button, /data-color="grey" data-size="xsmall"/);
    assert.match(button, /aia:inline-flex aia:h-7 aia:shrink-0 aia:items-center aia:justify-center aia:gap-1 aia:px-2 aia:py-0 aia:leading-none/);
    assert.doesNotMatch(button, /aia:[^ "'`]*\bh-\[|aia:[^ "'`]*\bp[xy]?-\[/);
}
assert.equal(strip(buttons.find(el => el.includes('使用我的 API'))).replace('使用我的 API', '清空对话'), strip(buttons.find(el => el.includes('清空对话'))), 'Toolbar controls have different native styles');
// The regular SDK Button provides exactly one button wrapper; toolbar labels aren't nested buttons.
assert.ok(buttons.every(el => el.split('<button').length === 2), 'Unexpected nested button');
const att = render(h(component.AttachPicker, { uuid: 'fixture', files: [], dirs: [], onFiles() {}, onDirs() {} }));
assert.doesNotMatch(att, /使用我的 API|清空对话/);
const noText = render(h(component.ToolbarButton, { onClick() {}, disabled: true }, '仅文字'));
assert.doesNotMatch(noText, /Button\.Text/);
assert.match(noText, /data-color="grey" data-size="xsmall"/);

// The modal content is fixture-stubbed by the render harness; assert its open state and
// text-button native colour contrast without treating the DOM as a live browser session.

// Optional modal: the main save and native grey action buttons remain available and distinct.
runtime.dialog.open = true;
const dialog = render(h(component.MyAiDialog, { uuid: 'fixture', state: runtime.queryResult.data.user_ai, onSaved() {} }));
assert.match(dialog, /role="dialog"/);
const cancel = dialog.match(/<button[^>]*>[\s\S]*?取消[\s\S]*?<\/button>/);
assert.ok(cancel && cancel[0].includes('data-color="grey"'));
echoDone();
function echoDone() { console.log('Frontend fixtures: passed (toolbar parity, folded/active process, reasoning, Markdown).'); }
