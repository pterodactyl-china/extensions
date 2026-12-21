import { http } from '@pterodactyl/sdk';

const base = (uuid: string): string => `/api/client/servers/${uuid}/extensions/ai-assistant`;

export interface AssistantState {
    enabled: boolean;
    scope: 'all' | 'tags';
    tags: string[];
    allow_execute: boolean;
    allow_files: boolean;
    allow_dirs: string[];
    rate_limit: number;
    /** 免费额度：0 表示不限 */
    daily: {
        limit: number;
        remaining: number | null;
        tokens_limit: number;
        tokens_remaining: number | null;
    };
    has_key: boolean;
    command_rules: number;
    /** 当前用户 + 当前服务器是否真的可以执行命令 */
    can_execute: boolean;
    /** 当前用户 + 当前服务器是否真的可以写文件 */
    can_write: boolean;
    /** 是否有文件读取权限（决定能否分析 mods） */
    can_read: boolean;
    /** 用户自带的 AI 凭据（BYOK） */
    user_ai: {
        has_key: boolean;
        provider: string;
        model: string;
        base_url: string;
        providers: { value: string; label: string; url: string }[];
        /** 用户自带的搜索服务（后台没配也能用） */
        search_provider: string;
        search_base_url: string;
        has_search_key: boolean;
    };
    charge: {
        enabled: boolean;
        tokens_per_credit: number;
        balance: number | null;
    };
    /** 每次联网搜索扣多少积分（0 = 不扣） */
    search_credits: number;
    provider: string;
    model: string;
    server: {
        name: string;
        egg: string | null;
        tags: string[];
    };
}

/** 待确认操作：确认前不会执行任何东西。 */
export interface Proposal {
    id: string;
    type: 'command' | 'file';
    commands?: string[];
    path?: string;
    lines?: number;
    bytes?: number;
    preview?: string;
    /** 写入目标是否已存在（true = 会覆盖） */
    exists?: boolean;
    allowed: boolean;
    /** 高风险命令（停机 / 权限 / 封禁 / 插件管理），需要额外勾选确认 */
    dangerous?: boolean;
    reason: string | null;
    expires_at: string;
}

/** Agent 的工具调用轨迹（列表目录 / 读文件 / 搜索…）。 */
export interface ToolTrace {
    name: string;
    status?: 'running' | 'completed' | 'failed' | 'interrupted';
    /** 旧版本响应使用 ok，继续支持读取历史轨迹。 */
    ok?: boolean;
    summary: string;
}

export interface ActivityEvent {
    id: string;
    kind: 'reasoning' | 'tool';
    text?: string;
    tool?: ToolTrace;
    at: number;
    after?: number;
}


export interface ChatMessage {
    role: 'user' | 'assistant';
    content: string;
    proposal?: Proposal | null;
    charged?: number;
    tokens?: number;
    /** 本次的 token 明细，用于回复下方展示 */
    usage?: ChatUsage;
    /** 实际使用的模型 */
    model?: string;
    /** 端到端耗时（毫秒） */
    elapsedMs?: number;
    /** 输出被单次上限截断 */
    truncated?: boolean;
    /** 模型链式工具调用期间产生的轨迹，随上下文一起保存。 */
    trace?: ToolTrace[];
    events?: ActivityEvent[];
    /** 模型独立思考文本（不是最终回答）。 */
    reasoning?: string;
    readPaths?: (string | { path: string; ok?: boolean })[];
    /** 按发生顺序保留思考、工具、重试片段。 */
    activity?: ActivityEvent[];
    /** 当前仍待完成的这一轮请求的 key，和回调计数一起防止串轮。 */
    requestKey?: string;
    received?: number;
    failed?: boolean;
}

export interface ChatUsage {
    prompt_tokens: number;
    completion_tokens: number;
    /** 输入侧命中缓存的部分 */
    cached_tokens: number;
    /** 输入侧写入缓存的部分（Anthropic 等支持） */
    cache_write_tokens: number;
    /** 输出侧用于思考的 token */
    reasoning_tokens: number;
    total_tokens: number;
}

export interface ChatResult {
    reply: string;
    /** 独立于最终回答的思考文本；旧面板不返回时为空。 */
    reasoning?: string;
    proposal: Proposal | null;
    usage: ChatUsage;
    charged: number;
    balance: number | null;
    /** 本次用的是用户自己的 Key（不扣积分） */
    own_key: boolean;
    /** 实际使用的模型 */
    model: string;
    /** 端到端耗时（毫秒） */
    elapsed_ms: number;
    /** 输出达到单次上限被截断 */
    truncated: boolean;
    /** 本轮调用了哪些工具 */
    trace?: ToolTrace[];
    events?: ActivityEvent[];
    read_paths?: { path: string; ok?: boolean }[];
}

/** 保存自己的 AI 凭据：用自己的 Key 时不扣积分。 */
export const saveMyAi = async (
    uuid: string,
    input: {
        provider: string;
        model: string;
        base_url: string;
        api_key?: string;
        search_provider?: string;
        search_base_url?: string;
        search_api_key?: string;
    }
): Promise<void> => {
    await http.post(`${base(uuid)}/my-ai`, input);
};

export const clearMyAi = async (uuid: string): Promise<void> => {
    await http.delete(`${base(uuid)}/my-ai`);
};

/** 用用户自己的 Key 拉模型列表。 */
export const myAiModels = async (
    uuid: string,
    input: { provider: string; base_url: string; api_key?: string }
): Promise<string[]> =>
    (await http.post<{ data: { models: string[] } }>(`${base(uuid)}/my-ai/models`, input)).data.data.models;

/** 用用户自己的 Key 测试一条最小请求。 */
export const myAiTest = async (
    uuid: string,
    input: { provider: string; base_url: string; model: string; api_key?: string }
): Promise<{ model: string; ms: number; reply: string }> =>
    (await http.post<{ data: { model: string; ms: number; reply: string } }>(`${base(uuid)}/my-ai/test`, input))
        .data.data;

export const fetchState = async (uuid: string): Promise<AssistantState> =>
    (await http.get<{ data: AssistantState }>(base(uuid))).data.data;

export const fetchLogs = async (uuid: string): Promise<string> =>
    (await http.get<{ data: { text: string } }>(`${base(uuid)}/logs`)).data.data.text;

/** 只保留字符串路径：勾选状态里可能混入缺失 path 的条目。 */
const paths = (items: string[]): string[] => items.filter((item): item is string => typeof item === 'string');

/**
 * 后端 `AssistantController` 的硬限制：一次最多带 12 条消息，单条最多 4000 字符。
 * 前端存的历史更长（刷新后能接着聊），所以发送前必须裁剪，否则整条请求会被 422 拒绝。
 */
export const MAX_HISTORY = 12;
export const MAX_MESSAGE_LENGTH = 4000;

/** 附件上限：与后端校验一致（文件读内容，目录只列文件名）。 */
export const MAX_ATTACH_FILES = 5;
export const MAX_ATTACH_DIRS = 3;

/** 对话请求体：发送前按后端上限裁剪历史，避免整条请求被 422 拒绝。 */
const chatPayload = (
    messages: ChatMessage[],
    withLogs: boolean,
    files: string[],
    dirs: string[]
): Record<string, unknown> => ({
    messages: messages.slice(-MAX_HISTORY).map((message) => ({
        role: message.role,
        content: message.content.slice(0, MAX_MESSAGE_LENGTH),
    })),
    with_logs: withLogs,
    files: paths(files).slice(0, MAX_ATTACH_FILES),
    dirs: paths(dirs).slice(0, MAX_ATTACH_DIRS),
});

/** 解析 SSE 帧：一段可能含多帧，也可能在中间截断，按换行边界缓冲。 */
const readSseFrames = async (
    response: Response,
    onFrame: (frame: { type?: string; data?: ChatResult; message?: string }) => void,
    signal?: AbortSignal
): Promise<void> => {
    if (response.body === null) {
        throw new Error('浏览器不支持流式读取，请刷新后重试。');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const handle = (chunk: string): void => {
        buffer += chunk;
        let end = buffer.indexOf('\n\n');

        while (end !== -1) {
            const block = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            const line = block.split('\n').find((item) => item.startsWith('data:'));

            if (line !== undefined) {
                let frame: { type?: string; data?: ChatResult; message?: string };

                try {
                    frame = JSON.parse(line.slice(5).trim()) as { type?: string; data?: ChatResult; message?: string };
                } catch {
                    // 片段无法解析才忽略，不吞掉 onFrame 抛出的业务错误。
                    end = buffer.indexOf('\n\n');

                    continue;
                }

                onFrame(frame);
            }

            end = buffer.indexOf('\n\n');
        }
    };

    while (true) {
        const { done, value } = await reader.read();

        if (done) {
            break;
        }

        handle(decoder.decode(value, { stream: true }));

        if (signal?.aborted === true) {
            await reader.cancel();

            return;
        }
    }

    handle(decoder.decode());
};

export const chat = async (
    uuid: string,
    messages: ChatMessage[],
    withLogs: boolean,
    files: string[] = [],
    dirs: string[] = [],
    onProgress?: (result: ChatResult) => void,
    signal?: AbortSignal
): Promise<ChatResult> => {
    const payload = chatPayload(messages, withLogs, files, dirs);

    // 有进度回调时走 SSE：思考与工具调用在生成过程中就能显示。
    if (onProgress !== undefined && typeof fetch === 'function') {
        const response = await fetch(`${base(uuid)}/chat/stream`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'X-Requested-With': 'XMLHttpRequest' },
            body: JSON.stringify(payload),
            signal,
        });

        if (!response.ok || response.body === null) {
            throw new Error(await response.text().catch(() => '请求失败，请稍后重试。'));
        }

        const state: { final: ChatResult | null; progress: ChatResult | null } = { final: null, progress: null };

        await readSseFrames(response, (frame) => {
            if (frame.type === 'progress' && frame.data !== undefined) {
                state.progress = frame.data;
                onProgress(frame.data);
            } else if (frame.type === 'result' && frame.data !== undefined) {
                state.final = frame.data;
            } else if (frame.type === 'error') {
                throw new Error(frame.message ?? '请求失败，请稍后重试。');
            }
        }, signal);

        if (state.final === null) {
            const detail = state.progress?.reasoning?.trim() ?? '';

            throw new Error(detail !== ''
                ? '连接在完成前中断；已收到的思考过程保留在上方，请重试或缩小问题范围。'
                : '流式连接结束但没有收到结果，请重试。');
        }

        return state.final;
    }

    return (await chatTransport.post<{ data: ChatResult }>(`${base(uuid)}/chat`, payload, { signal, timeout: 120_000 })).data.data;
};

/** 仅供回归测试/宿主注入传输，不作为业务接口。 */
export const chatTransport = { post: http.post } as { post: typeof http.post };

/** 「附加文件」选择器用：列出允许读取的目录。 */
export interface FileEntry {
    name: string;
    path: string;
    is_file: boolean;
    size: number;
}

export interface FileListing {
    dir: string;
    parent: string | null;
    dirs: string[];
    items: FileEntry[];
}

export const listFiles = async (uuid: string, dir: string): Promise<FileListing> =>
    (
        await http.get<{ data: FileListing }>(`${base(uuid)}/files`, {
            params: dir === '' ? {} : { dir },
        })
    ).data.data;

export interface ApplyResult {
    type: 'command' | 'file';
    commands?: string[];
    path?: string;
    bytes?: number;
}

/** 确认执行：命令会二次校验白名单，文件会二次校验目录。 */
export const applyProposal = async (uuid: string, id: string, acknowledge = false): Promise<ApplyResult> =>
    (await http.post<{ data: ApplyResult }>(`${base(uuid)}/apply`, { id, acknowledge })).data.data;

export const rejectProposal = async (uuid: string, id: string): Promise<void> => {
    await http.post(`${base(uuid)}/reject`, { id });
};

/* ---------- 后台配置 ---------- */

const admin = '/api/admin/extensions/ai-assistant';

export interface AdminConfig {
    providers: { value: string; label: string; url: string }[];
    provider: string;
    model: string;
    base_url: string;
    has_key: boolean;
    scope: 'all' | 'tags';
    tags: string[];
    allow_execute: boolean;
    command_mode: 'all' | 'whitelist';
    allow_files: boolean;
    file_allow_dirs: string[];
    file_read_dirs: string[];
    command_allow: string;
    charge_enabled: boolean;
    tokens_per_credit: number;
    rate_limit: number;
    daily_limit: number;
    daily_token_limit: number;
    max_tokens: number;
    fallback_models: string;
    max_tokens_guest: number;
    timeout: number;
    enabled: boolean;
    search_provider: string;
    search_base_url: string;
    search_fallback: boolean;
    search_credits: number;
    search_has_key: boolean;
    economy_available: boolean;
    system_prompt: string;
    tools_disabled: string;
    custom_tools: string;
}

export interface TagOption {
    id: number;
    slug: string;
    name: string;
}

export interface SaveConfigInput {
    provider?: string;
    model?: string;
    base_url?: string;
    api_key?: string;
    scope?: 'all' | 'tags';
    tags?: string[];
    allow_execute?: boolean;
    command_mode?: 'all' | 'whitelist';
    allow_files?: boolean;
    file_allow_dirs?: string[];
    file_read_dirs?: string[];
    command_allow?: string;
    charge_enabled?: boolean;
    tokens_per_credit?: number;
    rate_limit?: number;
    daily_limit?: number;
    daily_token_limit?: number;
    max_tokens?: number;
    fallback_models?: string;
    max_tokens_guest?: number;
    timeout?: number;
    enabled?: boolean;
    search_provider?: string;
    search_api_key?: string;
    search_base_url?: string;
    search_fallback?: boolean;
    search_credits?: number;
    system_prompt?: string;
    tools_disabled?: string;
    custom_tools?: string;
}

export const fetchAdminConfig = async (): Promise<AdminConfig> =>
    (await http.get<{ data: AdminConfig }>(`${admin}/config`)).data.data;

export const fetchTagOptions = async (): Promise<TagOption[]> =>
    (await http.get<{ data: TagOption[] }>(`${admin}/tags`)).data.data;

/** 拉取提供商支持的模型（OpenAI 兼容的 /models）。 */
export const fetchModels = async (input: {
    provider: string;
    base_url: string;
    api_key?: string;
}): Promise<string[]> =>
    (await http.post<{ data: { models: string[] } }>(`${admin}/models`, input)).data.data.models;

export const testConnection = async (input: {
    provider: string;
    base_url: string;
    model: string;
    api_key?: string;
}): Promise<{ model: string; ms: number; reply: string }> =>
    // 面板的 http 默认 20 秒，CodeBuddy 首包常超过这个时间。
    (await http.post<{ data: { model: string; ms: number; reply: string } }>(`${admin}/test`, input, { timeout: 120_000 })).data.data;

/** 自动探测可用地址（CodeBuddy 的模型路由域名随实例变化）。 */
export const detectEndpoint = async (input: {
    provider: string;
    api_key?: string;
}): Promise<{ base_url: string; models: string[] }> =>
    (await http.post<{ data: { base_url: string; models: string[] } }>(`${admin}/detect`, input)).data.data;

export const saveAdminConfig = async (input: SaveConfigInput): Promise<void> => {
    await http.patch(`${admin}/config`, input);
};

/**
 * 把接口错误翻译成人能看懂的一段话。
 *
 * 面板的 `httpErrorToHuman` 只认 JSON:API 的 `errors[].detail` 与 `error`，
 * 而本扩展的后端统一用 Laravel 的 `message` 字段返回中文原因（余额不足、频率限制、
 * 注入拦截等），所以这里优先取 `message` / `errors`，拿不到再退回通用文案。
 */
export const describeError = (error: unknown): string => {
    const response = (
        error as {
            response?: {
                status?: number;
                data?: { message?: unknown; errors?: Record<string, string[] | string> };
            };
        }
    ).response;

    const data = response?.data;
    const rawMessage = typeof data?.message === 'string' ? data.message : null;
    const firstError = data?.errors === undefined ? null : Object.values(data.errors)[0];
    const detail = Array.isArray(firstError) ? firstError[0] : firstError;

    const text =
        rawMessage !== null && rawMessage !== 'The given data was invalid.'
            ? rawMessage
            : (detail ?? rawMessage);

    if (text !== null && text !== undefined && text !== '') {
        return response?.status === undefined ? text : `${text}（HTTP ${response.status}）`;
    }

    // 没有响应体（断网、超时）时 axios 会给一句英文，这里换成人话。
    return error instanceof Error && error.message !== '' ? error.message : '请求失败，请查看面板日志。';
};

