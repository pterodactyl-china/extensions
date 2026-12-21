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
