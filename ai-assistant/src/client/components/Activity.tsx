import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, CircleAlert, LoaderCircle, Wrench } from 'lucide-react';
import type { ActivityEvent, ChatMessage } from '../api';
import { Reply } from './Reply';

/** Preserve the sequence of reasoning/tool/model-call fragments across page refreshes. */
export function messageActivity(message: ChatMessage): ActivityEvent[] {
    if (message.activity !== undefined) {
        return message.activity;
    }
    const result: ActivityEvent[] = [];
    if (message.reasoning !== undefined && message.reasoning.trim() !== '') {
        result.push({ id: 'reasoning-legacy', kind: 'reasoning', text: message.reasoning, at: 0 });
    }
    for (const [index, tool] of (message.trace ?? []).entries()) {
        result.push({ id: `tool-legacy-${index}`, kind: 'tool', tool, at: 0 });
    }
    return result;
}

/** Keep the normal response compact. Detailed observation is only made accessible on request. */
export function Activity({ activity, active, defaultOpen = false, readPaths = [] }: { activity: ActivityEvent[]; active?: boolean; defaultOpen?: boolean; readPaths?: (string | { path: string; ok?: boolean })[] }) {
    // 处理中与失败轮次保持展开，结束后用户可自行折叠。
    const [expanded, setExpanded] = useState(active === true || defaultOpen);
    const [openItems, setOpenItems] = useState<Set<string>>(() => new Set());
    const toolCount = activity.filter((item) => item.kind === 'tool' && item.tool?.name !== 'read_file').length;
    const groups = useMemo(
        () => activity.reduce<{ after: number; events: ActivityEvent[] }[]>((all, event) => {
            if (event.kind === 'tool' && event.tool?.name === 'read_file') return all;
            const after = event.after ?? -1;
            const tail = all[all.length - 1];
            if (tail !== undefined && tail.after === after) {
                tail.events.push(event);
            } else {
                all.push({ after, events: [event] });
            }
            return all;
        }, []),
        [activity]
    );
    const wasActive = useRef(active === true || defaultOpen);
    useEffect(() => {
        if (active === true) setExpanded(true);
        else if (defaultOpen) setExpanded(true);
        else if (wasActive.current) setExpanded(false);
        wasActive.current = active === true || defaultOpen;
    }, [active, defaultOpen, activity.length]);

    if (activity.length === 0 && active !== true && readPaths.length === 0) {
        return null;
    }
    const running = activity.find((item) => item.id.startsWith('tool-') && item.tool?.status === 'running');
    const failed = readPaths.find((item) => typeof item !== 'string' && item.ok === false);

    return (
        <section aria-label={'思考与工具调用'} className={'aia:mb-2 aia:text-xs'}>
            <button
                type={'button'}
                aria-expanded={expanded}
                className={'aia:flex aia:w-full aia:cursor-pointer aia:items-center aia:gap-1.5 aia:rounded-sm aia:px-1 aia:py-1 aia:text-left aia:text-muted-foreground hover:aia:bg-background/50 hover:aia:text-foreground'}
                onClick={() => setExpanded((value) => !value)}
            >
                {expanded ? <ChevronDown className={'aia:size-3.5'} /> : <ChevronRight className={'aia:size-3.5'} />}
                {active && (expanded ? running !== undefined : activity.length === 0) ? <LoaderCircle className={'aia:size-3.5 aia:animate-spin'} /> : <Wrench className={'aia:size-3.5'} />}
                <span>{active ? '正在处理' : '处理过程'}</span>
                <span className={'aia:ml-auto aia:font-mono aia:text-[10px] aia:text-muted-foreground'}>
                    {activity.length > 0 || readPaths.length > 0 ? `思考 ${activity.filter((item) => item.kind === 'reasoning').length} · 工具 ${toolCount}` : ''}
                </span>
            </button>
            {active && expanded && activity.length === 0 && (
                <p role={'status'} className={'aia:px-6 aia:py-1.5 aia:text-muted-foreground'}>正在等待模型响应…</p>
            )}
            {expanded && readPaths.length > 0 && (
                <div className={'aia:mt-1 aia:rounded-sm aia:bg-background/55 aia:px-2.5 aia:py-1.5 aia:text-[11px]'}>
                    <div className={'aia:flex aia:items-center aia:gap-1.5'}>
                        {failed !== undefined ? <CircleAlert className={'aia:size-3.5 aia:text-destructive'} /> : <Wrench className={'aia:size-3'} />}
                        <span className={'aia:font-mono'}>read_file</span>
                        <span className={'aia:text-muted-foreground'}>{failed !== undefined ? '部分失败' : '已读取'}</span>
                        <span className={'aia:ml-auto aia:text-[10px] aia:text-muted-foreground'}>{readPaths.length} 个文件</span>
                    </div>
                    {readPaths.slice(-12).map((entry, index) => {
                        const path = typeof entry === 'string' ? entry : entry.path;
                        return <div key={path + index} className={'aia:mt-0.5 aia:break-all aia:pl-4.5 aia:font-mono ' + (typeof entry !== 'string' && entry.ok === false ? 'aia:text-destructive' : 'aia:text-muted-foreground')}>{path}{typeof entry !== 'string' && entry.ok === false ? ' · 读取失败' : ''}</div>;
                    })}
                </div>
            )}
            {expanded && groups.map(({ after, events }, groupIndex) => (
                <div key={`${after}-${events[0].id}`} className={'aia:mt-1 aia:flex aia:flex-col aia:gap-2'}>
                    {after >= 0 && (
                        <div className={'aia:flex aia:items-center aia:gap-1.5 aia:px-1 aia:text-[11px] aia:text-muted-foreground'}>
                            <span className={'aia:h-px aia:flex-1 aia:bg-border'} />
                            已完成一轮，继续分析
                            <span className={'aia:h-px aia:flex-1 aia:bg-border'} />
                        </div>
                    )}
                    {events.map((event) => {
                        if (event.kind === 'tool') {
                            const tool = event.tool;
                            if (tool === undefined) return null;
                            return (
                                <div data-tool={'true'} key={event.id} className={'aia:flex aia:items-center aia:gap-1.5 aia:rounded-sm aia:bg-background/55 aia:px-2.5 aia:py-1.5 aia:text-[11px]'}>
                                    {tool.status === 'running' ? <LoaderCircle className={'aia:size-3 aia:shrink-0 aia:animate-spin'} /> : tool.status === 'failed' || tool.ok === false ? <CircleAlert className={'aia:size-3.5 aia:shrink-0 aia:text-destructive'} /> : <Wrench className={'aia:size-3 aia:shrink-0'} />}
                                    <span className={'aia:shrink-0 aia:font-mono aia:text-foreground'}>{tool.name}</span>
                                    <span className={'aia:min-w-0 aia:flex-1 aia:truncate aia:text-muted-foreground'} title={tool.summary}>
                                        {tool.status === 'running' ? '正在执行…' : tool.summary}
                                    </span>
                                    {tool.status !== 'running' && <span className={'aia:shrink-0 aia:text-[10px] aia:text-muted-foreground'}>{tool.status === 'failed' || tool.ok === false ? '失败' : '已完成'}</span>}
                                </div>
                            );
                        }
                        if (event.text === undefined || event.text.trim() === '') return null;
                        const open = openItems.has(event.id);
                        return (
                            <div data-reasoning={'true'} key={event.id} className={'aia:rounded-sm aia:border-l-2 aia:border-primary/45 aia:bg-background/25 aia:px-3 aia:py-1.5'}>
                                <div className={'aia:flex aia:items-center aia:justify-between aia:gap-3 aia:text-[11px] aia:text-muted-foreground'}>
                                    <span>思考</span>
                                    <button
                                        type={'button'}
                                        className={'aia:cursor-pointer hover:aia:text-foreground'}
                                        aria-expanded={open}
                                        onClick={() => setOpenItems((current) => {
                                            const next = new Set(current);
                                            if (!next.delete(event.id)) next.add(event.id);
                                            return next;
                                        })}
                                    >
                                        {open ? '收起' : '展开'}
                                    </button>
                                </div>
                                <div className={'aia:break-words aia:whitespace-pre-wrap aia:text-secondary-foreground ' + (open ? 'aia:mt-1' : 'aia:mt-0.5 aia:max-h-12 aia:overflow-hidden aia:text-muted-foreground')}><Reply text={event.text.trim()} /></div>
                            </div>
                        );
                    })}
                </div>
            ))}
        </section>
    );
}
