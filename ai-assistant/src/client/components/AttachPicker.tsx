import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Checkbox, toast } from '@pterodactyl/sdk';
import { ToolbarButton } from './ToolbarButton';
import { Paperclip } from 'lucide-react';
import { MAX_ATTACH_DIRS, MAX_ATTACH_FILES, describeError, listFiles, type FileEntry } from '../api';

/** 根目录没有对应的目录项，用一个 path 为「.」的虚拟条目表示（空串容易被当成空值）。 */
const ROOT_ENTRY: FileEntry = { name: '（根目录）', path: '.', is_file: false, size: 0 };

const sizeLabel = (size: number): string => (size > 1024 ? `${Math.round(size / 1024)} KB` : `${size} B`);

/** 目录/文件选择器：只在白名单目录内浏览，勾选后随请求一起发送。 */
export function AttachPicker({
    uuid,
    files,
    dirs,
    onFiles,
    onDirs,
}: {
    uuid: string;
    files: FileEntry[];
    dirs: FileEntry[];
    onFiles: (items: FileEntry[]) => void;
    onDirs: (items: FileEntry[]) => void;
}) {
    const [open, setOpen] = useState(false);
    const [dir, setDir] = useState('');

    const listing = useQuery({
        queryKey: ['ext-ai-assistant', 'files', uuid, dir],
        queryFn: () => listFiles(uuid, dir),
        enabled: open,
        retry: false,
    });

    const filePaths = files.map((item) => item.path);
    const dirPaths = dirs.map((item) => item.path);
    const items = listing.data?.items ?? [];
    const visibleFiles = items.filter((item) => item.is_file === true);

    const toggleFile = (entry: FileEntry): void => {
        if (filePaths.includes(entry.path)) {
            onFiles(files.filter((item) => item.path !== entry.path));

            return;
        }

        if (files.length >= MAX_ATTACH_FILES) {
            toast.error(`一次最多附加 ${MAX_ATTACH_FILES} 个文件。`);

            return;
        }

        onFiles([...files, entry]);
    };

    const toggleDir = (entry: FileEntry): void => {
        if (dirPaths.includes(entry.path)) {
            onDirs(dirs.filter((item) => item.path !== entry.path));

            return;
        }

        if (dirs.length >= MAX_ATTACH_DIRS) {
            toast.error(`一次最多勾选 ${MAX_ATTACH_DIRS} 个文件夹。`);

            return;
        }

        onDirs([...dirs, entry]);
    };

    const toggleRoot = (): void => {
        if (dirPaths.includes('.')) {
            onDirs(dirs.filter((item) => item.path !== '.'));

            return;
        }

        if (dirs.length >= MAX_ATTACH_DIRS) {
            toast.error(`一次最多勾选 ${MAX_ATTACH_DIRS} 个目录。`);

            return;
        }

        onDirs([...dirs, ROOT_ENTRY]);
    };

    /** 全选当前目录里的文件（受总数上限约束）。 */
    const selectAll = (): void => {
        const next = [...files];

        for (const item of visibleFiles) {
            if (next.length >= MAX_ATTACH_FILES) {
                break;
            }

            if (!next.some((row) => row.path === item.path)) {
                next.push(item);
            }
        }

        const added = next.length - files.length;
        onFiles(next);

        if (added === 0 && visibleFiles.length > 0) {
            toast.error(`最多只能选 ${MAX_ATTACH_FILES} 个文件。`);
        }
    };

    /** 反选：把当前目录里已选的取消、未选的选上。 */
    const invert = (): void => {
        onFiles(visibleFiles.filter((item) => !filePaths.includes(item.path)).slice(0, MAX_ATTACH_FILES));
    };

    const chips = [
        ...files.map((entry) => ({ entry, kind: 'file' as const })),
        ...dirs.map((entry) => ({ entry, kind: 'dir' as const })),
    ];

    return (
        <div className={'aia:relative aia:flex aia:flex-wrap aia:items-center aia:gap-1.5 aia:pb-1.5'}>
            {chips.map(({ entry, kind }) => (
                <span
                    key={`${kind}:${entry.path}`}
                    className={
                        'aia:flex aia:items-center aia:gap-1 aia:rounded-sm aia:border aia:px-2 aia:py-0.5 ' +
                        'aia:font-mono aia:text-[11px] ' +
                        (kind === 'dir'
                            ? 'aia:border-warning/50 aia:bg-warning/10 aia:text-foreground'
                            : 'aia:border-primary/40 aia:bg-primary/10 aia:text-foreground')
                    }
                >
                    {kind === 'dir' ? '目录 · ' : '文件 · '}
                    {entry.path === '.' ? '（根目录）' : entry.path}
                    <button
                        type={'button'}
                        aria-label={`移除 ${entry.path === '.' ? '根目录' : entry.path}`}
                        className={
                            'aia:cursor-pointer aia:text-muted-foreground aia:transition-colors ' +
                            'hover:aia:text-destructive'
                        }
                        onClick={() => (kind === 'dir' ? toggleDir(entry) : toggleFile(entry))}
                    >
                        ×
                    </button>
                </span>
            ))}

            <ToolbarButton className={'aia:gap-1'} onClick={() => setOpen(!open)}>
                <Paperclip className={'aia:size-3.5'} />
                {open ? '收起' : '附件'}
            </ToolbarButton>

            {open && (
                <div
                    className={
                        'aia:absolute aia:bottom-full aia:left-0 aia:z-30 aia:mb-2 aia:w-96 aia:max-w-full ' +
                        'aia:rounded-sm aia:border aia:border-border aia:bg-card aia:p-2 aia:shadow-lg'
                    }
                >
                    <div className={'aia:flex aia:items-center aia:gap-2 aia:text-xs'}>
                        <code className={'aia:min-w-0 aia:truncate aia:text-muted-foreground'}>
                            /{dir === '' ? '（根目录）' : dir}
                        </code>

                        {dir === '' && (
                            <label
                                className={
                                    'aia:flex aia:shrink-0 aia:cursor-pointer aia:items-center aia:gap-1 ' +
                                    'aia:text-[11px] aia:text-muted-foreground'
                                }
                            >
                                <Checkbox checked={dirPaths.includes('.')} onChange={toggleRoot} />
                                勾选根目录
                            </label>
                        )}

                        <span className={'aia:flex-1'} />

                        {listing.data?.parent != null && (
                            <button
                                type={'button'}
                                className={
                                    'aia:cursor-pointer aia:text-xs aia:text-muted-foreground hover:aia:text-foreground'
                                }
                                onClick={() => setDir(listing.data?.parent ?? '')}
                            >
                                上一级
                            </button>
                        )}
                    </div>

                    <div className={'aia:mt-2 aia:max-h-56 aia:overflow-y-auto'}>
                        {listing.isLoading && (
                            <p className={'aia:px-2 aia:py-1 aia:text-xs aia:text-muted-foreground'}>读取中…</p>
                        )}

                        {listing.isError && (
                            <p className={'aia:px-2 aia:py-1 aia:text-xs aia:text-warning'}>
                                {describeError(listing.error)}
                            </p>
                        )}

                        {items.map((entry) => {
                            const isFile = entry.is_file === true;
                            const checked = isFile ? filePaths.includes(entry.path) : dirPaths.includes(entry.path);

                            return (
                                <div
                                    key={entry.path}
                                    className={
                                        'aia:flex aia:items-center aia:gap-1 aia:rounded-sm aia:px-1 hover:aia:bg-secondary/60'
                                    }
                                >
                                    <label
                                        className={
                                            'aia:flex aia:min-w-0 aia:flex-1 aia:cursor-pointer aia:items-center ' +
                                            'aia:gap-2 aia:px-1 aia:py-1'
                                        }
                                    >
                                        <Checkbox
                                            checked={checked}
                                            onChange={() => (isFile ? toggleFile(entry) : toggleDir(entry))}
                                        />
                                        <span
                                            className={'aia:truncate aia:text-xs ' + (isFile ? 'aia:font-mono' : '')}
                                        >
                                            {entry.name}
                                            {isFile ? '' : '/'}
                                        </span>
                                        {!isFile && (
                                            <span
                                                className={
                                                    'aia:shrink-0 aia:rounded-sm aia:bg-secondary/60 aia:px-1 ' +
                                                    'aia:text-[10px] aia:text-muted-foreground'
                                                }
                                            >
                                                文件夹
                                            </span>
                                        )}
                                    </label>

                                    {isFile ? (
                                        <span
                                            className={
                                                'aia:shrink-0 aia:pr-1 aia:text-[10px] aia:text-muted-foreground'
                                            }
                                        >
                                            {sizeLabel(entry.size)}
                                        </span>
                                    ) : (
                                        <button
                                            type={'button'}
                                            className={
                                                'aia:shrink-0 aia:cursor-pointer aia:px-1 aia:text-[11px] ' +
                                                'aia:text-muted-foreground hover:aia:text-primary'
                                            }
                                            onClick={() => setDir(entry.path)}
                                        >
                                            进入 ▸
                                        </button>
                                    )}
                                </div>
                            );
                        })}

                        {!listing.isLoading && items.length === 0 && (
                            <p className={'aia:px-2 aia:py-1 aia:text-xs aia:text-muted-foreground'}>
                                这个目录没有可读文件。
                            </p>
                        )}
                    </div>

                    <div
                        className={
                            'aia:mt-2 aia:space-y-1 aia:border-t aia:border-border aia:pt-2 aia:text-[11px] ' +
                            'aia:text-muted-foreground'
                        }
                    >
                        <div className={'aia:flex aia:items-center aia:gap-2'}>
                            <button
                                type={'button'}
                                className={
                                    'aia:cursor-pointer aia:rounded-sm aia:border aia:border-border aia:bg-card ' +
                                    'aia:px-2 aia:py-0.5 hover:aia:border-primary/60 hover:aia:text-foreground'
                                }
                                onClick={selectAll}
                            >
                                全选当前目录
                            </button>
                            <button
                                type={'button'}
                                className={
                                    'aia:cursor-pointer aia:rounded-sm aia:border aia:border-border aia:bg-card ' +
                                    'aia:px-2 aia:py-0.5 hover:aia:border-primary/60 hover:aia:text-foreground'
                                }
                                onClick={invert}
                            >
                                反选
                            </button>
                            <button
                                type={'button'}
                                className={'aia:ml-auto aia:cursor-pointer hover:aia:text-foreground'}
                                onClick={() => setOpen(false)}
                            >
                                完成
                            </button>
                        </div>

                        <p>
                            已选 {files.length} 个文件 · {dirs.length} 个目录。勾选文件夹只把文件名给 AI，
                            不读内容；点「进入」可浏览下一级。
                        </p>
                    </div>
                </div>
            )}
        </div>
    );
}
