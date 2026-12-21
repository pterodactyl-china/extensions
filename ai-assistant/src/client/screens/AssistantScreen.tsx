import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
    Alert,
    CopyOnClick,
    ServerContentBlock,
    Spinner,
    Switch,
    toast,
    useCurrentServerUuid,
} from '@pterodactyl/sdk';
import { RefreshCw, Send, Sparkles, Square, Trash2 } from 'lucide-react';
import { Activity, messageActivity } from '../components/Activity';
import { AttachPicker } from '../components/AttachPicker';
import { MyAiDialog } from '../components/MyAiDialog';
import { ProposalCard } from '../components/ProposalCard';
import { Reply } from '../components/Reply';
import { ToolbarButton } from '../components/ToolbarButton';
import {
    MAX_MESSAGE_LENGTH,
    chat,
    describeError,
    fetchState,
    type ActivityEvent,
    type ChatMessage,
    type ChatResult,
    type ChatUsage,
    type FileEntry,
    type ToolTrace,
} from '../api';

/** 通用引导问题：任何游戏服务端都适用，不假设它是 Minecraft。 */
const QUICK_GENERIC = [
    '服务器启动失败，帮我看看是什么原因',
    '控制台最近一直在报错，帮我定位',
    '服务器很卡、延迟很高，怎么排查',
    '玩家进不来，一直提示连接超时',
    '这台服务器跑的是哪个游戏、哪个版本？帮我确认一下',
    '帮我看看配置里有没有可以优化的地方',
];

/** Minecraft 专用：只有预设确实像 MC 时才用，避免对帕鲁之类的服务器问「插件」。 */
const QUICK_MINECRAFT = [
    '服务器启动失败，帮我看看是什么原因',
    '控制台一直刷插件报错，帮我定位',
    '服务器很卡、TPS 很低，怎么排查',
    '玩家进不来，一直提示连接超时',
    '帮我写一个菜单插件，支持 /menu 打开',
    '帮我看看 server.properties 有没有可以优化的地方',
];

/** 按预设名挑引导问题：认不出来的游戏一律用通用那套。 */
const quickQuestions = (egg: string | null): string[] =>
    egg !== null && /minecraft|paper|spigot|bukkit|fabric|forge|vanilla|\bmc\b/i.test(egg)
        ? QUICK_MINECRAFT
        : QUICK_GENERIC;

/** 会话按服务器隔离存在浏览器本地，刷新/重开页面都能接着聊。 */
const STORAGE_PREFIX = 'ext-ai-assistant:chat:';
const MAX_STORED = 60;
const MAX_REASONING_STORED = 60000;

/** 兼容旧历史与请求失败状态；保留非空思考和工具错误，不用思考替代正文。 */
const activityOf = (row: Partial<ChatMessage>): Pick<ChatMessage, 'trace' | 'activity' | 'reasoning' | 'readPaths'> => {
    const activity: ActivityEvent[] | undefined = Array.isArray(row.activity)
        ? row.activity.filter((event): event is ActivityEvent => typeof event === 'object' && event !== null && typeof event.id === 'string' && (event.kind === 'reasoning' && typeof event.text === 'string' || event.kind === 'tool' && typeof event.tool?.name === 'string')).map((event) => event.id.startsWith('pending-') ? { ...event, id: event.id.replace(/^pending-/, 'history-'), tool: event.tool === undefined ? undefined : { ...event.tool, status: event.tool.status === 'running' ? 'failed' as const : event.tool.status, summary: event.tool.status === 'running' ? '上次请求中断，未收到最终结果。' : event.tool.summary } } : event)
        : undefined;
    const trace: ToolTrace[] | undefined = Array.isArray(row.trace)
        ? row.trace.filter((item): item is ToolTrace => typeof item === 'object' && item !== null && typeof item.name === 'string' && typeof item.summary === 'string')
        : undefined;
    const reasoning = typeof row.reasoning === 'string' ? row.reasoning.slice(0, MAX_REASONING_STORED) : undefined;
    const readPaths: (string | { path: string; ok?: boolean })[] | undefined = Array.isArray(row.readPaths) ? row.readPaths : undefined;
    return { trace, activity, reasoning, readPaths: readPaths?.map((entry) => typeof entry === 'string' ? entry : entry.path) };
};


const AVATAR =
    'aia:flex aia:size-7 aia:shrink-0 aia:items-center aia:justify-center aia:rounded-full ' +
    'aia:bg-primary/15 aia:text-primary';

/** 会话按服务器隔离存在浏览器本地，刷新/重开页面都能接着聊。 */
const loadHistory = (uuid: string): ChatMessage[] => {
    try {
        const raw = window.localStorage.getItem(STORAGE_PREFIX + uuid);

        if (raw === null) {
            return [];
        }

        const parsed: unknown = JSON.parse(raw);

        if (!Array.isArray(parsed)) {
            return [];
        }

        return parsed.flatMap((item): ChatMessage[] => {
            if (typeof item !== 'object' || item === null) {
                return [];
            }

            const row = item as Partial<ChatMessage>;

            if ((row.role !== 'user' && row.role !== 'assistant') || typeof row.content !== 'string') {
                return [];
            }

            const usage =
                typeof row.usage === 'object' && row.usage !== null && typeof row.usage.total_tokens === 'number'
                    ? {
                          prompt_tokens: Number(row.usage.prompt_tokens) || 0,
                          completion_tokens: Number(row.usage.completion_tokens) || 0,
                          cached_tokens: Number(row.usage.cached_tokens) || 0,
                          cache_write_tokens: Number(row.usage.cache_write_tokens) || 0,
                          reasoning_tokens: Number(row.usage.reasoning_tokens) || 0,
                          total_tokens: Number(row.usage.total_tokens) || 0,
                      }
                    : undefined;

            return [
                {
                    role: row.role,
                    content: row.content,
                    charged: typeof row.charged === 'number' ? row.charged : undefined,
                    tokens: typeof row.tokens === 'number' ? row.tokens : undefined,
                    usage,
                    model: typeof row.model === 'string' ? row.model : undefined,
                    elapsedMs: typeof row.elapsedMs === 'number' ? row.elapsedMs : undefined,
                    truncated: row.truncated === true,
                    failed: row.failed === true,
                    ...activityOf(row),
                },
            ];
        });
    } catch {
        return [];
    }
};

/** 只存文本与用量；待确认提案有有效期，不跨刷新保留。 */
const saveHistory = (uuid: string, messages: ChatMessage[]): void => {
    try {
        if (uuid === '') return;
        const slim = messages.filter((message) => message.role === 'user' || message.failed !== true).slice(-MAX_STORED).map((message) => ({
            role: message.role,
            content: message.content,
            charged: message.charged,
            tokens: message.tokens,
            usage: message.usage,
            model: message.model,
            elapsedMs: message.elapsedMs,
            truncated: message.truncated === true,
            trace: message.trace?.slice(-36).map(({ name, status, ok, summary }) => ({ name, status, ok, summary: summary.slice(0, 1000) })),
            readPaths: message.readPaths?.slice(-32),
            reasoning: message.reasoning?.slice(0, MAX_REASONING_STORED),
            // Keep only serializable process metadata. Transport/error summaries and abandoned
            // request IDs are not reasoning or a successful turn; live messages may re-render
            // with requestKey in React state without ever saving that ID to the browser.
            activity: message.activity?.filter((event) => !event.id.startsWith('pending-')).slice(-48).map((event) => event.kind === 'reasoning' || event.id === 'reasoning-legacy' ? { ...event, text: event.text?.slice(0, MAX_REASONING_STORED) } : { ...event, tool: event.tool === undefined ? undefined : { name: event.tool.name, status: event.tool.status === 'running' ? 'interrupted' : event.tool.status, ok: event.tool.ok, summary: event.tool.summary.slice(0, 1000) } }),
            failed: message.failed === true,
        }));

        window.localStorage.setItem(STORAGE_PREFIX + uuid, JSON.stringify(slim));
    } catch {
        // 隐私模式或配额不足时静默放弃，不影响对话本身。
    }
};

/** 会话按服务器隔离存在浏览器本地，刷新、重开、切换服务器再回来都保留。 */
export const chatHistory = { load: loadHistory, save: saveHistory };

/** 用户自己的输入按纯文本显示，避免 `*` `#` 被当成格式。 */
function PlainText({ text }: { text: string }) {
    return <p className={'aia:whitespace-pre-wrap aia:break-words aia:text-sm aia:leading-relaxed'}>{text}</p>;
}

/** 空对话时的开场白 + 引导问题（问题按预设自适应，不预设游戏类型）。 */
function Welcome({
    questions,
    onAsk,
    disabled,
}: {
    questions: string[];
    onAsk: (question: string) => void;
    disabled: boolean;
}) {
    return (
        <div className={'aia:flex aia:gap-2.5'}>
            <span className={AVATAR}>
                <Sparkles className={'aia:size-3.5'} />
            </span>

            <div className={'aia:max-w-[85%] aia:rounded-md aia:rounded-tl-sm aia:bg-secondary/50 aia:px-4 aia:py-3'}>
                <p className={'aia:text-sm aia:leading-relaxed'}>
                    你好，我是这台服务器的运维助手，会自己读日志和配置来定位问题。你可以这样问我：
                </p>
                <div className={'aia:mt-2 aia:flex aia:flex-col aia:gap-1.5'}>
                    {questions.map((question) => (
                        <button
                            key={question}
                            type={'button'}
                            disabled={disabled}
                            className={
                                'aia:cursor-pointer aia:rounded-sm aia:border aia:border-border aia:bg-card ' +
                                'aia:px-3 aia:py-2 aia:text-left aia:text-sm aia:text-foreground ' +
                                'aia:transition-colors hover:aia:border-primary/60 hover:aia:bg-primary/5 ' +
                                'aia:disabled:cursor-not-allowed aia:disabled:opacity-50'
                            }
                            onClick={() => onAsk(question)}
                        >
                            {question}
                        </button>
                    ))}
                </div>
                <p className={'aia:mt-2 aia:text-[11px] aia:text-muted-foreground'}>也可以直接粘贴控制台报错。</p>
            </div>
        </div>
    );
}

/** 一条消息：用户靠右纯文本，AI 靠左带 Markdown、工具轨迹、用量与操作。 */
function Message({
    uuid,
    message,
    isLast,
    pending,
    onRetry,
    onSettled,
    active,
}: {
    uuid: string;
    message: ChatMessage;
    isLast: boolean;
    pending: boolean;
    onRetry: () => void;
    onSettled: (text: string) => void;
    active: boolean;
}) {
    if (message.role === 'user') {
        return (
            <div className={'aia:flex aia:justify-end'}>
                <div
                    className={
                        'aia:max-w-[82%] aia:rounded-md aia:rounded-br-sm aia:bg-primary aia:px-4 aia:py-2.5 ' +
                        'aia:text-primary-foreground'
                    }
                >
                    <PlainText text={message.content} />
                </div>
            </div>
        );
    }

    const activity = messageActivity(message);
    const live = active && message.requestKey !== undefined && message.received === 0;
    const waiting = active && message.requestKey !== undefined && message.received !== undefined && message.received > 0;

    return (
        <div className={'aia:flex aia:justify-start aia:gap-2.5'}>
            <span className={AVATAR}>
                <Sparkles className={'aia:size-3.5'} />
            </span>

            <div className={'aia:max-w-[82%] aia:rounded-md aia:rounded-tl-sm aia:bg-secondary/50 aia:px-4 aia:py-2.5'}>
                <Activity
                    activity={activity}
                    active={live || waiting || message.failed === true}
                    readPaths={message.readPaths ?? (message.trace ?? []).filter((tool) => tool.name === 'read_file').map((tool) => tool.summary)}
                />
                {message.content !== '' && <Reply text={message.content} />}

                {live && waiting === false && (
                    <p role={'status'} className={'aia:flex aia:items-center aia:gap-1.5 aia:text-xs aia:text-muted-foreground'}>
                        <Sparkles className={'aia:size-3.5'} />AI 正在分析…
                    </p>
                )}

                {message.failed === true && (
                    <p role={'alert'} className={'aia:mt-1.5 aia:text-xs aia:text-destructive'}>本轮未完成，以上内容不可作为最终结论；可以点击重试。</p>
                )}

                {message.proposal != null && (
                    <ProposalCard uuid={uuid} proposal={message.proposal} onSettled={onSettled} />
                )}

                {message.truncated === true && (
                    <p className={'aia:mt-1.5 aia:text-[11px] aia:text-warning'}>
                        本次回复达到单次输出上限，内容可能不完整。可以继续追问「请接着上面说完」，或联系管理员调高上限。
                    </p>
                )}

                <div
                    className={
                        'aia:mt-2 aia:flex aia:flex-wrap aia:items-center aia:gap-3 aia:text-[11px] ' +
                        'aia:text-muted-foreground'
                    }
                >
                    <CopyOnClick text={message.content} showInNotification={false}>
                        <span className={'aia:cursor-pointer aia:transition-colors hover:aia:text-foreground'}>
                            复制
                        </span>
                    </CopyOnClick>

                    {isLast && !pending && (
                        <button
                            type={'button'}
                            className={
                                'aia:flex aia:cursor-pointer aia:items-center aia:gap-1 aia:transition-colors ' +
                                'hover:aia:text-foreground'
                            }
                            onClick={onRetry}
                        >
                            <RefreshCw className={'aia:size-3'} />
                            重试
                        </button>
                    )}

                    {(message.charged ?? 0) > 0 && (
                        <span>
                            {message.charged} 积分 · {message.tokens ?? 0} Token
                        </span>
                    )}

                    {message.model !== undefined && message.model !== '' && <span>{message.model}</span>}

                    {message.elapsedMs !== undefined && <span>{(message.elapsedMs / 1000).toFixed(1)} 秒</span>}
                </div>
            </div>
        </div>
    );
}

export const transport = { chat };

export default function AssistantScreen() {
    // 服务器页的地址是 /server/<id>/ai-assistant；用面板的路由上下文拿 uuid，比自己切路径稳。
    const uuid = useCurrentServerUuid() ?? '';

    const state = useQuery({
        queryKey: ['ext-ai-assistant', 'state', uuid],
        queryFn: () => fetchState(uuid),
        enabled: uuid !== '',
        retry: false,
    });

    const [messages, setMessages] = useState<ChatMessage[]>(() => loadHistory(uuid));
    const [input, setInput] = useState('');
    const [withLogs, setWithLogs] = useState(true);
    // 用户主动附加的文件：只有这里勾选的才会被读取。
    const [attachedFiles, setAttachedFiles] = useState<FileEntry[]>([]);
    const [attachedDirs, setAttachedDirs] = useState<FileEntry[]>([]);
    const [pending, setPending] = useState(false);
    const [balance, setBalance] = useState<number | null>(null);

    const bottom = useRef<HTMLDivElement | null>(null);
    const inputRef = useRef<HTMLTextAreaElement | null>(null);
    const streamRef = useRef<AbortController | null>(null);
    const generation = useRef(0);

    useEffect(() => () => streamRef.current?.abort(), []);
    useEffect(() => {
        if (streamRef.current !== null) scrollDown();
    }, [messages]);

    const draft = useRef<ChatMessage[]>([]);
    useEffect(() => {
        // Never persist an intermediate entry while a reply is still running. Commit the
        // completed or explicit failed turn once; failed presentation data is filtered out
        // of history without deleting the preceding successful answers.
        if (!pending && draft.current !== messages) {
            draft.current = messages;
            saveHistory(uuid, messages);
        }
    }, [uuid, messages, pending]);
    useEffect(() => {
        // Switching chats must not carry the previous server's rendered entries.
        streamRef.current?.abort();
        generation.current++;
        draft.current = [];
        setMessages(loadHistory(uuid));
        setPending(false);
        setInput('');
    }, [uuid]);

    const scrollDown = (): void => {
        requestAnimationFrame(() => bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }));
    };

    // 输入框随内容长高，最多 8 行。
    useEffect(() => {
        const element = inputRef.current;

        if (element === null) {
            return;
        }

        element.style.height = 'auto';
        element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
    }, [input]);

    const clearChat = (): void => {
        streamRef.current?.abort();
        streamRef.current = null;
        generation.current++;
        draft.current = [];
        setPending(false);
        setMessages([]);

        try {
            window.localStorage.removeItem(STORAGE_PREFIX + uuid);
        } catch {
            // 忽略
        }

        toast.success('已清空对话，AI 不再参考之前的上下文。');
    };

    const sendWith = async (history: ChatMessage[], text: string): Promise<void> => {
        const content = text.trim();

        if (content === '' || pending) {
            return;
        }

        const serverUuid = uuid;
        const sequence = ++generation.current;
        const requestKey = `${sequence}-${Date.now()}`;
        draft.current = messages;
        streamRef.current?.abort();
        const controller = new AbortController();
        streamRef.current = controller;
        const snapshots = history.filter((message) => message.failed !== true && (message.role === 'user' || message.role === 'assistant'));
        if (snapshots.length > 0 && snapshots[snapshots.length - 1].role === 'assistant') snapshots.pop();
        const next: ChatMessage[] = [...snapshots, { role: 'user', content }];
        // React state owns the live entry, including its request-bound spinner. Only the
        // previous successful snapshots are sent to the model; the presentation-only
        // in-progress entry is not a turn that can overwrite the stored conversation.
        let assistant: ChatMessage = { role: 'assistant', content: '', requestKey, received: 0, activity: [], trace: [], readPaths: [] };
        let received = 0;
        const current = (): boolean => generation.current === sequence && uuid === serverUuid;
        const publish = (active: ChatMessage): void => {
            if (current()) setMessages([...snapshots, { role: 'user', content }, active]);
        };
        setMessages([...snapshots, { role: 'user', content }, assistant]);
        setInput('');
        setPending(true);
        scrollDown();

        const show = (result: ChatResult, progress: boolean): ChatMessage => {
            const lastEventId = result.events && result.events.length > 0
                ? result.events[result.events.length - 1]?.id
                : undefined;
            const events: ActivityEvent[] = (result.events ?? []).map((event) => ({
                ...event,
                ...(event.kind === 'tool' && event.tool !== undefined ? {
                    tool: {
                        ...event.tool,
                        status: progress && event.id === lastEventId ? 'running' : event.tool.ok === false ? 'failed' : 'completed',
                        summary: progress && event.id === lastEventId ? '正在执行…' : event.tool.summary,
                    },
                } : {}),
                ...(event.kind === 'reasoning' && progress && event.id === lastEventId ? { text: `${(event.text ?? '').trimEnd()}…` } : {}),
            }));
            const readPaths = progress ? [...(assistant.readPaths ?? [])] : (result.read_paths ?? assistant.readPaths ?? []);
            // 按服务端快照替换，避免重复进度回调重复追加。reasoning/trace 是参考信息，不是 reply。
            return {
                role: 'assistant',
                content: result.reply,
                proposal: progress ? null : result.proposal,
                charged: progress ? 0 : result.charged,
                tokens: result.usage?.total_tokens ?? 0,
                usage: result.usage,
                model: result.model,
                elapsedMs: result.elapsed_ms,
                truncated: !progress && result.truncated,
                trace: result.trace,
                reasoning: result.reasoning,
                events,
                readPaths,
                requestKey,
                received: result.events !== undefined ? 1 : received,
            };
        };

        try {
            const result = await chat(
                serverUuid,
                next,
                withLogs,
                attachedFiles.map((item) => item.path),
                attachedDirs.map((item) => item.path),
                (progress: ChatResult | undefined) => {
                    if (!current() || progress === undefined) return;
                    if (progress.events === undefined && typeof progress.reply === 'string' && progress.reply.startsWith(assistant.content)) {
                        received++;
                        assistant = { ...assistant, received, content: progress.reply };
                    } else {
                        assistant = show(progress, true);
                    }
                    publish(assistant);
                    scrollDown();
                },
                controller.signal,
            );
            const final = show(result, false);
            if (current()) {
                setMessages([...snapshots, { role: 'user', content }, final]);
                setBalance(result.balance);
            }
            scrollDown();
        } catch (cause) {
            // 保留已展示的思考/失败轨迹，明确标为未完成；下次请求不带这条不完整消息。
            if (current()) {
                const detail = describeError(cause);
                if (controller.signal.aborted) {
                    toast.info('已停止本轮请求；不完整回答不会用于后续对话。');
                } else {
                    toast.error(detail);
                }
                setMessages([...snapshots, { role: 'user', content }, {
                    ...assistant,
                    content: '',
                    failed: true,
                    truncated: false,
                    activity: [...(assistant.activity ?? []), ...(controller.signal.aborted ? [{ id: `pending-${requestKey}`, kind: 'reasoning' as const, text: `请求已停止。${received > 0 ? '之前收到的内容可能不完整，未用于后续上下文。' : ''}`, at: Date.now() }] : [{ id: `pending-${requestKey}`, kind: 'reasoning' as const, text: detail, at: Date.now() }])],
                }]);
                // 失败轮次已单独展示，输入框保持清空；用户点「重试」即可原样重发。
            }
        } finally {
            if (current()) {
                streamRef.current = null;
                setPending(false);
            }
        }
    };

    const send = (text: string): Promise<void> => sendWith(messages, text);

    /** 重试最后一条提问：丢掉那次回答，重新问一遍。 */
    const retryLast = (): void => {
        const lastUser = messages.map((message, index) => ({ message, index })).filter(
            (item) => item.message.role === 'user'
        ).pop();

        if (lastUser === undefined) {
            return;
        }

        const history = messages.slice(0, lastUser.index);
        setMessages(history);
        void sendWith(history, lastUser.message.content);
    };

    const settle = (index: number, text: string): void => {
        setMessages((current) =>
            current
                .map((message, position) => (position === index ? { ...message, proposal: null } : message))
                .concat({ role: 'assistant', content: text })
        );
        scrollDown();
    };

    if (uuid === '') {
        return (
            <ServerContentBlock title={'AI助手'}>
                <Alert type={'danger'}>无法识别当前服务器，请从服务器页面重新进入。</Alert>
            </ServerContentBlock>
        );
    }

    if (state.isLoading) {
        return (
            <ServerContentBlock title={'AI助手'}>
                <Spinner size={'large'} centered />
            </ServerContentBlock>
        );
    }

    if (state.isError || state.data === undefined) {
        return (
            <ServerContentBlock title={'AI助手'}>
                <Alert type={'danger'} title={'读取配置失败'}>
                    {describeError(state.error)}
                </Alert>
            </ServerContentBlock>
        );
    }

    const data = state.data;

    if (!data.enabled) {
        return (
            <ServerContentBlock title={'AI助手'}>
                <Alert type={'info'} title={'此服务器未开放 AI 助手'}>
                    {data.scope === 'tags' && data.tags.length > 0
                        ? `当前仅对标签「${data.tags.join('、')}」的预设开放，如需使用请联系管理员。`
                        : '如需使用，请联系管理员开启。'}
                </Alert>
            </ServerContentBlock>
        );
    }

    const currentBalance = balance ?? data.charge.balance;
    const overLimit = input.length > MAX_MESSAGE_LENGTH;

    return (
        <ServerContentBlock title={'AI助手'}>
            <div className={'aia:flex aia:flex-col aia:gap-3'}>
                {!data.has_key && !data.user_ai.has_key && (
                    <Alert type={'danger'} title={'AI 服务暂不可用'}>
                        平台尚未完成 AI 接口配置，请联系管理员处理；你也可以在右上角「使用我的 API」中填写自己的密钥后继续使用。
                    </Alert>
                )}

                {data.user_ai.has_key && (
                    <Alert type={'success'} title={'正在使用你提供的 API 密钥'}>
                        相关调用费用由你自行承担，不计入平台积分；操作权限仍受平台规则限制。
                    </Alert>
                )}

                {data.charge.enabled && currentBalance !== null && currentBalance <= 0 && (
                    <Alert type={'warning'} title={'积分余额不足'}>
                        当前余额不足以发起新的对话，可在「我的积分」中查看明细；也可在右上角「使用我的 API」中填写自己的密钥。
                    </Alert>
                )}

                {/* 对话卡片：固定高度、内部滚动，与控制台终端同一视觉规格 */}
                <div
                    className={
                        'aia:flex aia:h-[calc(100dvh-17rem)] aia:min-h-[22rem] aia:max-h-[64rem] aia:flex-col ' +
                        'aia:overflow-hidden aia:rounded-sm aia:border aia:border-border aia:bg-card aia:shadow-md'
                    }
                >
                    {/* 卡片顶部工具条：额度信息在左，操作在右，不额外占用页面标头 */}
                    <div
                        className={
                            'aia:flex aia:flex-wrap aia:items-center aia:justify-between aia:gap-2 ' +
                            'aia:border-b aia:border-border aia:px-3 aia:py-2'
                        }
                    >
                        <span className={'aia:text-xs aia:text-muted-foreground'}>
                            {data.user_ai.has_key ? (
                                <span className={'aia:text-success'}>使用我的额度</span>
                            ) : (
                                '平台额度'
                            )}
                            {data.charge.enabled && currentBalance !== null && ` · 余额 ${currentBalance}`}
                            {data.daily.limit > 0 &&
                                data.daily.remaining !== null &&
                                ` · 今日剩余 ${data.daily.remaining} 次`}
                            {data.daily.tokens_limit > 0 &&
                                data.daily.tokens_remaining !== null &&
                                ` · 剩余 ${data.daily.tokens_remaining} Token`}
                        </span>

                        <div className={'aia:flex aia:shrink-0 aia:items-center aia:gap-2'}>
                            <MyAiDialog uuid={uuid} state={data.user_ai} onSaved={() => void state.refetch()} />

                            {messages.length > 0 && (
                                <ToolbarButton onClick={clearChat}>
                                    <Trash2 className={'aia:size-3.5'} />
                                    清空对话
                                </ToolbarButton>
                            )}
                        </div>
                    </div>

                    <div className={'aia:flex-1 aia:overflow-y-auto aia:px-4 aia:py-4'}>
                        <div className={'aia:flex aia:flex-col aia:gap-4'}>
                            {messages.length === 0 && (
                                <Welcome
                                    questions={quickQuestions(data.server.egg)}
                                    onAsk={(question) => void send(question)}
                                    disabled={pending}
                                />
                            )}

                            {messages.map((message, index) => (
                                <Message
                                    key={index}
                                    uuid={uuid}
                                    message={message}
                                    isLast={index === messages.length - 1}
                                    pending={pending}
                                    onRetry={retryLast}
                                    onSettled={(text) => settle(index, text)}
                                    active={pending && index === messages.length - 1}
                                />
                            ))}

                            <div ref={bottom} />
                        </div>
                    </div>

                    {/* 输入区：贴在卡片底部，与终端命令行同一位置关系 */}
                    <div className={'aia:border-t aia:border-border aia:bg-popover/40 aia:px-3 aia:py-2.5'}>
                        {data.can_read && (
                            <AttachPicker
                                uuid={uuid}
                                files={attachedFiles}
                                dirs={attachedDirs}
                                onFiles={setAttachedFiles}
                                onDirs={setAttachedDirs}
                            />
                        )}

                        <div
                            className={
                                'aia:flex aia:items-end aia:gap-2 aia:rounded-sm aia:border aia:border-border ' +
                                'aia:bg-card aia:p-1.5 aia:transition-colors focus-within:aia:border-primary'
                            }
                        >
                            <textarea
                                ref={inputRef}
                                rows={1}
                                value={input}
                                placeholder={'描述问题，或粘贴控制台报错…'}
                                aria-label={'输入问题'}
                                disabled={pending}
                                className={
                                    'aia:max-h-40 aia:min-h-9 aia:flex-1 aia:resize-none aia:border-0 aia:bg-transparent ' +
                                    'aia:px-2 aia:py-2 aia:text-sm aia:text-foreground aia:outline-none ' +
                                    'aia:placeholder:text-muted-foreground aia:disabled:cursor-not-allowed ' +
                                    'aia:disabled:opacity-60'
                                }
                                onChange={(event) => setInput(event.target.value)}
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                                        event.preventDefault();
                                        void send(input);
                                    }
                                }}
                            />

                            <button
                                type={'button'}
                                aria-label={pending ? '停止本轮请求' : '发送'}
                                disabled={!pending && (input.trim() === '' || overLimit)}
                                className={
                                    'aia:mb-0.5 aia:flex aia:size-9 aia:shrink-0 aia:cursor-pointer aia:items-center ' +
                                    'aia:justify-center aia:rounded-sm aia:bg-primary aia:text-primary-foreground ' +
                                    'aia:transition-colors hover:aia:bg-primary/85 ' +
                                    'aia:disabled:cursor-not-allowed aia:disabled:opacity-40'
                                }
                                onClick={() => pending ? streamRef.current?.abort() : void send(input)}
                            >
                                {pending ? <Square className={'aia:size-3.5 aia:fill-current'} /> : <Send className={'aia:size-4'} />}
                            </button>
                        </div>

                        <div
                            className={
                                'aia:mt-2 aia:flex aia:flex-wrap aia:items-center aia:justify-between aia:gap-2 ' +
                                'aia:text-[11px] aia:text-muted-foreground'
                            }
                        >
                            <Switch
                                checked={withLogs}
                                onChange={setWithLogs}
                                label={'附带日志、mods 列表与崩溃报告'}
                                className={'aia:text-[11px]'}
                            />

                            <span>
                                {overLimit && (
                                    <span className={'aia:text-destructive'}>
                                        超出长度上限 {input.length}/{MAX_MESSAGE_LENGTH} ·{' '}
                                    </span>
                                )}
                                {data.search_credits > 0 && `联网搜索每次扣 ${data.search_credits} 积分 · `}
                                Enter 发送 · Shift + Enter 换行
                            </span>
                        </div>
                    </div>
                </div>
            </div>
        </ServerContentBlock>
    );
}
