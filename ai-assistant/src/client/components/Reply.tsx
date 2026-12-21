import { useState } from 'react';
import type { ReactNode } from 'react';
import { toast } from '@pterodactyl/sdk';

/** 行内格式：`code`、**加粗**、*斜体*。 */
function Inline({ text }: { text: string }) {
    const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*)/g);

    return (
        <>
            {parts.map((part, index) => {
                if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
                    return (
                        <code
                            key={index}
                            className={
                                'aia:rounded aia:bg-background/60 aia:px-1 aia:py-0.5 aia:font-mono aia:text-[12px]'
                            }
                        >
                            {part.slice(1, -1)}
                        </code>
                    );
                }

                if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
                    return (
                        <strong key={index} className={'aia:font-semibold'}>
                            {part.slice(2, -2)}
                        </strong>
                    );
                }

                if (part.length > 2 && part.startsWith('*') && part.endsWith('*')) {
                    return (
                        <em key={index} className={'aia:italic'}>
                            {part.slice(1, -1)}
                        </em>
                    );
                }

                return <span key={index}>{part}</span>;
            })}
        </>
    );
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
    const [copied, setCopied] = useState(false);

    const copy = async (): Promise<void> => {
        try {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
        } catch {
            toast.error('复制失败，请手动选择。');
        }
    };

    return (
        <div className={'aia:mt-2 aia:overflow-hidden aia:rounded-sm aia:border aia:border-border'}>
            <div className={'aia:flex aia:items-center aia:justify-between aia:bg-background/60 aia:px-2 aia:py-1'}>
                <span className={'aia:font-mono aia:text-[11px] aia:text-muted-foreground'}>
                    {lang === '' ? 'code' : lang}
                </span>
                <button
                    type={'button'}
                    className={
                        'aia:cursor-pointer aia:text-[11px] aia:text-muted-foreground aia:transition-colors ' +
                        'hover:aia:text-foreground'
                    }
                    onClick={() => void copy()}
                >
                    {copied ? '已复制' : '复制'}
                </button>
            </div>
            <pre className={'aia:overflow-x-auto aia:bg-secondary/40 aia:p-3 aia:font-mono aia:text-xs'}>
                {code.trimEnd()}
            </pre>
        </div>
    );
}

/**
 * 轻量 Markdown：代码块、无序/有序列表、标题、引用、加粗与行内代码。
 * 不引入第三方解析器，避免给面板增加依赖。
 */
export function Reply({ text }: { text: string }) {
    const nodes: ReactNode[] = [];
    const lines = text.split('\n');
    let index = 0;
    let list: string[] = [];
    let ordered = false;
    let seq = 0;

    const flushList = (): void => {
        if (list.length === 0) {
            return;
        }

        const Tag = ordered ? 'ol' : 'ul';

        nodes.push(
            <Tag
                key={`list-${seq++}`}
                className={
                    (ordered ? 'aia:list-decimal' : 'aia:list-disc') +
                    ' aia:my-1.5 aia:pl-5 aia:text-sm aia:leading-relaxed aia:marker:text-muted-foreground'
                }
            >
                {list.map((item, position) => (
                    <li key={position}>
                        <Inline text={item} />
                    </li>
                ))}
            </Tag>
        );

        list = [];
    };

    while (index < lines.length) {
        const line = lines[index];
        const trimmed = line.trim();

        // 代码块
        if (trimmed.startsWith('```')) {
            flushList();
            ordered = false;

            const lang = trimmed.replace(/^```/, '').split(/\s+/)[0] ?? '';
            const code: string[] = [];
            index++;

            while (index < lines.length && !lines[index].trim().startsWith('```')) {
                code.push(lines[index]);
                index++;
            }

            index++;
            nodes.push(<CodeBlock key={`code-${seq++}`} code={code.join('\n')} lang={lang} />);

            continue;
        }

        // 分隔线
        if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
            flushList();
            ordered = false;
            nodes.push(<hr key={`hr-${seq++}`} className={'aia:my-3 aia:border-border'} />);
            index++;

            continue;
        }

        // 标题
        const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);

        if (heading !== null) {
            flushList();
            ordered = false;

            const size = heading[1].length <= 2 ? 'aia:text-base' : 'aia:text-sm';

            nodes.push(
                <p key={`h-${seq++}`} className={`${size} aia:mt-2.5 aia:mb-0.5 aia:font-semibold aia:text-foreground`}>
                    <Inline text={heading[2]} />
                </p>
            );
            index++;

            continue;
        }

        // 引用
        if (trimmed.startsWith('>')) {
            flushList();
            ordered = false;
            nodes.push(
                <p
                    key={`q-${seq++}`}
                    className={
                        'aia:my-1 aia:border-l-2 aia:border-border aia:pl-3 aia:text-sm aia:leading-relaxed ' +
                        'aia:text-muted-foreground'
                    }
                >
                    <Inline text={trimmed.replace(/^>\s?/, '')} />
                </p>
            );
            index++;

            continue;
        }

        // 无序列表
        const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);

        if (bullet !== null) {
            if (ordered) {
                flushList();
                ordered = false;
            }

            list.push(bullet[1]);
            index++;

            continue;
        }

        // 有序列表
        const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);

        if (numbered !== null) {
            if (!ordered) {
                flushList();
                ordered = true;
            }

            list.push(numbered[1]);
            index++;

            continue;
        }

        flushList();
        ordered = false;

        if (trimmed === '') {
            index++;

            continue;
        }

        nodes.push(
            <p key={`p-${seq++}`} className={'aia:whitespace-pre-wrap aia:break-words aia:text-sm aia:leading-relaxed'}>
                <Inline text={line} />
            </p>
        );
        index++;
    }

    flushList();

    return <div className={'aia:space-y-1'}>{nodes}</div>;
}
