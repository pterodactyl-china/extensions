import { useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import {
    Alert,
    Badge,
    Button,
    Card,
    Dialog,
    ProgressBar,
    Switch,
    toast,
} from '@pterodactyl/sdk';
import { FileArchive, PackagePlus, RefreshCw, Trash2 } from 'lucide-react';
import {
    describeInstallError,
    enableExtension,
    fetchInstalledExtensions,
    installExtensionPackage,
    type InstalledExtension,
    type InstalledExtensionSummary,
} from './api';
import { orderByDependencies } from './planner';
import { PackageManifestError, readPackageManifest, type PackageMeta } from './zip';

const ACCEPT = '.zip,.pteroext,application/zip';
const MAX_FILE_BYTES = 50 * 1024 * 1024;

type ItemStatus = 'idle' | 'checking' | 'uploading' | 'success' | 'error' | 'skipped';

interface BatchItem {
    id: number;
    file: File;
    status: ItemStatus;
    message: string | null;
    result: InstalledExtension | null;
    meta: PackageMeta | null;
}

interface RunSummary {
    success: number;
    failed: number;
    skipped: number;
    enable: boolean;
}

interface PlanNode {
    id: number;
    meta: PackageMeta;
    row: BatchItem;
}

interface ExternalDependencyState {
    ok: boolean;
    message?: string;
}

const isPackageFile = (name: string): boolean => /\.(zip|pteroext)$/i.test(name);

const fileKey = (file: File): string => `${file.name}:${file.size}:${file.lastModified}`;

const formatBytes = (bytes: number): string => {
    if (bytes < 1024) {
        return `${bytes} B`;
    }

    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} KB`;
    }

    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

const StatusBadge = ({ status }: { status: ItemStatus }) => {
    switch (status) {
        case 'checking':
            return (
                <Badge tone={'info'} variant={'soft'}>
                    检查中…
                </Badge>
            );
        case 'uploading':
            return (
                <Badge tone={'info'} variant={'soft'}>
                    安装中…
                </Badge>
            );
        case 'success':
            return (
                <Badge tone={'success'} variant={'soft'}>
                    已安装
                </Badge>
            );
        case 'skipped':
            return (
                <Badge tone={'warning'} variant={'soft'}>
                    已跳过
                </Badge>
            );
        case 'error':
            return (
                <Badge tone={'danger'} variant={'soft'}>
                    失败
                </Badge>
            );
        default:
            return (
                <Badge tone={'neutral'} variant={'soft'}>
                    等待安装
                </Badge>
            );
    }
};

function FileRow({
    item,
    disabled,
    onRemove,
}: {
    item: BatchItem;
    disabled: boolean;
    onRemove: (id: number) => void;
}) {
    const messageClass =
        item.status === 'success'
            ? 'bti:text-success'
            : item.status === 'skipped'
              ? 'bti:text-warning'
              : 'bti:text-destructive';

    return (
        <li
            className={
                'bti:flex bti:items-start bti:gap-3 bti:rounded-sm bti:border bti:border-border ' +
                'bti:bg-card bti:px-3 bti:py-2.5'
            }
        >
            <FileArchive
                aria-hidden={'true'}
                className={'bti:mt-0.5 bti:size-4 bti:shrink-0 bti:text-muted-foreground'}
            />
            <div className={'bti:min-w-0 bti:flex-1'}>
                <div className={'bti:flex bti:flex-wrap bti:items-center bti:gap-x-2 bti:gap-y-1'}>
                    <span className={'bti:break-all bti:text-sm bti:font-medium bti:text-foreground'}>
                        {item.file.name}
                    </span>
                    <span className={'bti:text-xs bti:text-muted-foreground'}>
                        {formatBytes(item.file.size)}
                    </span>
                </div>
                {item.meta !== null && (
                    <p className={'bti:mt-0.5 bti:break-words bti:text-xs bti:text-muted-foreground'}>
                        {item.meta.id} · v{item.meta.version}
                        {item.meta.dependencies.length > 0 &&
                            ` · 依赖 ${item.meta.dependencies.join('、')}`}
                    </p>
                )}
                {item.message !== null && (
                    <p className={`bti:mt-1 bti:break-words bti:text-xs ${messageClass}`}>
                        {item.message}
                    </p>
                )}
            </div>
            <div className={'bti:flex bti:shrink-0 bti:items-center bti:gap-2'}>
                <StatusBadge status={item.status} />
                <Button
                    type={'button'}
                    size={'xsmall'}
                    isSecondary
                    color={'grey'}
                    disabled={disabled || item.status === 'uploading' || item.status === 'checking'}
                    aria-label={`移除 ${item.file.name}`}
                    className={'bti:h-7 bti:w-7 bti:p-0'}
                    onClick={() => onRemove(item.id)}
                >
                    <Trash2 aria-hidden={'true'} size={14} />
                </Button>
            </div>
        </li>
    );
}

export default function BatchInstallerDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
    const [items, setItems] = useState<BatchItem[]>([]);
    const [enable, setEnable] = useState(true);
    const [replace, setReplace] = useState(false);
    const [isRunning, setIsRunning] = useState(false);
    const [progress, setProgress] = useState({ done: 0, total: 0 });
    const [summary, setSummary] = useState<RunSummary | null>(null);
    const [dragging, setDragging] = useState(false);
    const nextId = useRef(1);
    const inputRef = useRef<HTMLInputElement>(null);

    const addFiles = (files: File[]): void => {
        if (files.length === 0) {
            return;
        }

        const rejected: string[] = [];
        const accepted: File[] = [];
        const existing = new Set(items.map((item) => fileKey(item.file)));

        for (const file of files) {
            if (!isPackageFile(file.name)) {
                rejected.push(file.name);
                continue;
            }

            if (file.size > MAX_FILE_BYTES) {
                rejected.push(`${file.name}（超过 50MB）`);
                continue;
            }

            const key = fileKey(file);

            if (existing.has(key)) {
                continue;
            }

            existing.add(key);
            accepted.push(file);
        }

        if (rejected.length > 0) {
            const preview = rejected.slice(0, 3).join('、');

            toast.error(
                `已忽略 ${rejected.length} 个文件：${preview}${rejected.length > 3 ? ' 等' : ''}。只支持不超过 50MB 的 .zip / .pteroext`
            );
        }

        if (accepted.length === 0) {
            return;
        }

        setSummary(null);
        setProgress({ done: 0, total: 0 });
        setItems((current) => [
            ...current,
            ...accepted.map((file) => ({
                id: nextId.current++,
                file,
                status: 'idle' as const,
                message: null,
                result: null,
                meta: null,
            })),
        ]);
    };

    const handleInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
        addFiles(Array.from(event.currentTarget.files ?? []));
        // Allow selecting the same file again after removing it.
        event.currentTarget.value = '';
    };

    const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
        event.preventDefault();
        setDragging(false);

        if (!isRunning) {
            addFiles(Array.from(event.dataTransfer.files));
        }
    };

    const removeItem = (id: number): void => {
        if (isRunning) {
            return;
        }

        setItems((current) => current.filter((item) => item.id !== id));
    };

    const clearAll = (): void => {
        if (isRunning) {
            return;
        }

        setItems([]);
        setSummary(null);
        setProgress({ done: 0, total: 0 });

        if (inputRef.current !== null) {
            inputRef.current.value = '';
        }
    };

    const pending = items.filter(
        (item) => item.status === 'idle' || item.status === 'error' || item.status === 'skipped'
    );
    const idleCount = items.filter((item) => item.status === 'idle').length;
    const failedCount = items.filter((item) => item.status === 'error').length;
    const skippedCount = items.filter((item) => item.status === 'skipped').length;
    const successCount = items.filter((item) => item.status === 'success').length;
    const runningItem = items.find((item) => item.status === 'uploading') ?? null;

    const startInstall = async (): Promise<void> => {
        if (isRunning || pending.length === 0) {
            return;
        }

        const batch = pending;
        const batchRowIds = new Set(batch.map((item) => item.id));

        setIsRunning(true);
        setSummary(null);
        setProgress({ done: 0, total: batch.length });
        setItems((current) =>
            current.map((item) =>
                batchRowIds.has(item.id)
                    ? { ...item, status: 'checking', message: null, result: null }
                    : item
            )
        );

        let success = 0;
        let failed = 0;
        let skipped = 0;
        let done = 0;

        const markRow = (id: number, patch: Partial<BatchItem>): void => {
            setItems((current) =>
                current.map((row) => (row.id === id ? { ...row, ...patch } : row))
            );
        };

        const advance = (): void => {
            done++;
            setProgress({ done, total: batch.length });
        };

        // 1. Read each package's extension.json in the browser so dependencies can be planned.
        const parsed: Array<{ row: BatchItem; meta: PackageMeta }> = [];

        for (const row of batch) {
            let meta = row.meta;

            if (meta === null) {
                try {
                    meta = await readPackageManifest(row.file);
                } catch (cause) {
                    failed++;
                    markRow(row.id, {
                        status: 'error',
                        message: `无法读取安装包：${
                            cause instanceof PackageManifestError || cause instanceof Error
                                ? cause.message
                                : '未知错误'
                        }`,
                    });
                    advance();
                    continue;
                }
            }

            parsed.push({ row, meta });
            markRow(row.id, { meta });
        }

        // 2. Topological sort: dependencies in this batch are installed and enabled first.
        const planNodes: PlanNode[] = parsed.map(({ row, meta }) => ({ id: row.id, meta, row }));
        const { ordered, errors } = orderByDependencies(planNodes);
        const batchExtensionIds = new Set(parsed.map((item) => item.meta.id));
        const stateById = new Map<string, 'ok' | 'bad'>();

        for (const node of planNodes) {
            const reason = errors.get(node.id);

            if (reason !== undefined) {
                failed++;
                markRow(node.id, { status: 'error', message: reason, result: null });
                advance();
            }
        }

        // 3. Dependencies outside the batch: when enabling, make sure they are enabled first.
        let installedMap: Map<string, InstalledExtensionSummary> | null | undefined;
        const autoEnabled = new Map<string, ExternalDependencyState>();

        const loadInstalled = async (): Promise<Map<string, InstalledExtensionSummary> | null> => {
            if (installedMap !== undefined) {
                return installedMap;
            }

            try {
                const list = await fetchInstalledExtensions();
                installedMap = new Map(list.map((extension) => [extension.id, extension]));
            } catch {
                installedMap = null;
            }

            return installedMap;
        };

        const checkExternalDependencies = async (
            node: PlanNode,
            autoEnabledNow: string[]
        ): Promise<string | null> => {
            for (const dependencyId of node.meta.dependencies) {
                if (dependencyId === node.meta.id) {
                    continue;
                }

                if (batchExtensionIds.has(dependencyId)) {
                    if (stateById.get(dependencyId) !== 'ok') {
                        return `依赖扩展 ${dependencyId} 未安装成功，已跳过。修正后点「重试未完成项」会先重试依赖。`;
                    }

                    continue;
                }

                if (!enable) {
                    continue;
                }

                const installed = await loadInstalled();

                if (installed === null) {
                    // Cannot list extensions (or no read permission): let the panel validate it.
                    continue;
                }

                const dependency = installed.get(dependencyId);

                if (dependency === undefined || dependency.installed === false) {
                    return `缺少依赖扩展 ${dependencyId}：它未安装，且不在本次批量中。请把 ${dependencyId} 的安装包也加进来，或先安装并启用它。`;
                }

                if (dependency.enabled) {
                    continue;
                }

                const previous = autoEnabled.get(dependencyId);

                if (previous !== undefined) {
                    if (previous.ok) {
                        continue;
                    }

                    return previous.message ?? `依赖扩展 ${dependencyId} 启用失败。`;
                }

                try {
                    await enableExtension(dependencyId);
                    installed.set(dependencyId, { ...dependency, enabled: true });
                    autoEnabled.set(dependencyId, { ok: true });
                    autoEnabledNow.push(dependencyId);
                } catch (cause) {
                    const message = `依赖扩展 ${dependencyId} 未启用，自动启用失败：${describeInstallError(cause)}`;
                    autoEnabled.set(dependencyId, { ok: false, message });

                    return message;
                }
            }

            return null;
        };

        // 4. Install in dependency order, skipping dependents when a dependency failed.
        for (const node of ordered) {
            const autoEnabledNow: string[] = [];
            const skipReason = await checkExternalDependencies(node, autoEnabledNow);

            if (skipReason !== null) {
                skipped++;
                stateById.set(node.meta.id, 'bad');
                markRow(node.id, { status: 'skipped', message: skipReason, result: null });
                advance();
                continue;
            }

            markRow(node.id, {
                status: 'uploading',
                message:
                    autoEnabledNow.length > 0
                        ? `正在安装，已自动启用依赖 ${autoEnabledNow.join('、')}`
                        : null,
                result: null,
            });

            try {
                const result = await installExtensionPackage(node.row.file, { enable, replace });
                const name = result.name ?? result.id;
                const stateText = result.enabled ? '已启用' : '已安装未启用';
                const dependencyNote =
                    autoEnabledNow.length > 0
                        ? `；已自动启用依赖 ${autoEnabledNow.join('、')}`
                        : '';

                success++;
                stateById.set(node.meta.id, 'ok');
                markRow(node.id, {
                    status: 'success',
                    message: `${name} v${result.version} · ${stateText}${dependencyNote}`,
                    result,
                });
            } catch (cause) {
                failed++;
                stateById.set(node.meta.id, 'bad');
                markRow(node.id, {
                    status: 'error',
                    message: describeInstallError(cause),
                    result: null,
                });
            } finally {
                advance();
            }
        }

        setIsRunning(false);
        setSummary({ success, failed, skipped, enable });

        if (failed === 0 && skipped === 0) {
            toast.success(`批量安装完成：成功 ${success} 个。`);
        } else {
            toast.error(
                `批量安装完成：成功 ${success} 个，失败 ${failed} 个${skipped > 0 ? `，跳过 ${skipped} 个` : ''}。`
            );
        }
    };

    const total = progress.total;
    const percent = total > 0 ? Math.round((progress.done / total) * 100) : 0;
    const currentNumber = runningItem === null ? progress.done : Math.min(progress.done + 1, total);

    const startLabel = isRunning
        ? `正在处理 ${currentNumber}/${total}`
        : pending.length === 0
          ? items.length > 0
              ? '全部完成'
              : '开始安装'
          : idleCount === 0
            ? `重试未完成项（${pending.length}）`
            : `开始安装（${pending.length}）`;

    return (
        <Dialog
            open={open}
            title={'批量安装'}
            description={
                '一次选择多个扩展包（.zip / .pteroext），读取依赖并自动按「被依赖的扩展在前」的顺序安装和启用。'
            }
            onClose={onClose}
            preventExternalClose={isRunning}
            hideCloseIcon={isRunning}
        >
            <div className={'bti:grid bti:gap-4'}>
                {summary !== null && (
                    <Alert
                        type={
                            summary.failed === 0 && summary.skipped === 0
                                ? 'success'
                                : summary.success === 0
                                  ? 'danger'
                                  : 'warning'
                        }
                        title={
                            summary.failed === 0 && summary.skipped === 0
                                ? '批量安装完成'
                                : summary.success === 0
                                  ? '安装失败'
                                  : '部分安装完成'
                        }
                    >
                        <div
                            className={
                                'bti:flex bti:flex-wrap bti:items-center bti:justify-between bti:gap-3'
                            }
                        >
                            <span>
                                {summary.failed === 0 && summary.skipped === 0
                                    ? `成功安装${summary.enable ? '并启用' : ''} ${summary.success} 个扩展。刷新页面后可在扩展列表看到它们。`
                                    : `成功 ${summary.success} 个，失败 ${summary.failed} 个${
                                          summary.skipped > 0 ? `，跳过 ${summary.skipped} 个` : ''
                                      }。查看下方原因，修正后点「重试未完成项」。`}
                            </span>
                            {summary.success > 0 && (
                                <Button
                                    type={'button'}
                                    size={'xsmall'}
                                    isSecondary
                                    color={'grey'}
                                    onClick={() => window.location.reload()}
                                >
                                    <RefreshCw
                                        aria-hidden={'true'}
                                        size={13}
                                        className={'bti:mr-1.5 bti:inline'}
                                    />
                                    刷新页面
                                </Button>
                            )}
                        </div>
                    </Alert>
                )}

                <Card
                    title={'安装包'}
                    actions={
                        <div className={'bti:flex bti:items-center bti:gap-2'}>
                            <span className={'bti:text-xs bti:text-muted-foreground'}>
                                {items.length > 0 ? `已选 ${items.length} 个` : '未选择文件'}
                            </span>
                            {items.length > 0 && (
                                <Button
                                    type={'button'}
                                    size={'xsmall'}
                                    isSecondary
                                    color={'grey'}
                                    disabled={isRunning}
                                    onClick={clearAll}
                                >
                                    <Trash2
                                        aria-hidden={'true'}
                                        size={13}
                                        className={'bti:mr-1 bti:inline'}
                                    />
                                    清空列表
                                </Button>
                            )}
                        </div>
                    }
                >
                    <div
                        onDragOver={(event) => {
                            event.preventDefault();

                            if (!isRunning) {
                                setDragging(true);
                            }
                        }}
                        onDragLeave={(event) => {
                            if (event.currentTarget === event.target) {
                                setDragging(false);
                            }
                        }}
                        onDrop={handleDrop}
                        className={
                            'bti:flex bti:flex-col bti:items-center bti:justify-center bti:gap-2 ' +
                            'bti:rounded-sm bti:border bti:border-dashed bti:px-4 bti:py-8 bti:text-center ' +
                            'bti:transition-colors ' +
                            (dragging
                                ? 'bti:border-primary bti:bg-primary/5'
                                : 'bti:border-border bti:bg-muted/30')
                        }
                    >
                        <PackagePlus
                            aria-hidden={'true'}
                            className={'bti:size-8 bti:text-muted-foreground'}
                        />
                        <p className={'bti:m-0 bti:text-sm bti:text-foreground'}>
                            把扩展包拖到这里，或
                            <button
                                type={'button'}
                                disabled={isRunning}
                                onClick={() => inputRef.current?.click()}
                                className={
                                    'bti:ml-1 bti:cursor-pointer bti:border-0 bti:bg-transparent bti:p-0 ' +
                                    'bti:text-primary bti:underline bti:disabled:cursor-not-allowed bti:disabled:opacity-50'
                                }
                            >
                                选择多个文件
                            </button>
                        </p>
                        <p className={'bti:m-0 bti:text-xs bti:text-muted-foreground'}>
                            支持 .zip / .pteroext，单个文件不超过 50MB，可一次选择或拖入多个。
                        </p>
                        <input
                            ref={inputRef}
                            type={'file'}
                            multiple
                            accept={ACCEPT}
                            className={'bti:hidden'}
                            disabled={isRunning}
                            onChange={handleInputChange}
                        />
                    </div>

                    {items.length > 0 && (
                        <ul
                            className={
                                'bti:mt-4 bti:flex bti:list-none bti:flex-col bti:gap-2 bti:p-0 bti:m-0'
                            }
                        >
                            {items.map((item) => (
                                <FileRow
                                    key={item.id}
                                    item={item}
                                    disabled={isRunning}
                                    onRemove={removeItem}
                                />
                            ))}
                        </ul>
                    )}
                </Card>

                <Card title={'安装选项'}>
                    <div className={'bti:grid bti:gap-4'}>
                        <Switch
                            checked={enable}
                            onChange={setEnable}
                            disabled={isRunning}
                            label={'安装后启用'}
                            description={
                                '新装扩展立即启用并执行迁移；关闭则只安装到扩展列表，之后可以手动启用。'
                            }
                        />
                        <Switch
                            checked={replace}
                            onChange={setReplace}
                            disabled={isRunning}
                            label={'覆盖已安装扩展'}
                            description={
                                '安装包里扩展 ID 已存在时直接替换文件；已启用的扩展会保持启用。'
                            }
                        />
                    </div>
                    <p
                        className={
                            'bti:mt-3 bti:text-xs bti:leading-relaxed bti:text-muted-foreground'
                        }
                    >
                        安装前会在浏览器读取每个包里的 extension.json 并按依赖排序；依赖包先安装并启用，
                        依赖失败时后面的扩展会被跳过。开启「安装后启用」时，如果依赖扩展已安装但未启用，
                        会自动先启用它；依赖未安装且不在本次列表中时会提示缺失。安装完成后需要刷新页面。
                    </p>
                </Card>

                <div className={'bti:flex bti:flex-col bti:gap-3'}>
                    {isRunning && (
                        <div className={'bti:flex bti:flex-col bti:gap-1.5'}>
                            <ProgressBar value={percent} label={'批量安装进度'} />
                            <p className={'bti:m-0 bti:text-xs bti:text-muted-foreground'}>
                                {runningItem === null
                                    ? `正在检查安装包与依赖（${progress.done} / ${progress.total}）…`
                                    : `正在安装：${runningItem.file.name}（${progress.done} / ${progress.total}）`}
                            </p>
                        </div>
                    )}

                    <div
                        className={
                            'bti:flex bti:flex-wrap bti:items-center bti:justify-between bti:gap-3'
                        }
                    >
                        <p className={'bti:m-0 bti:text-xs bti:text-muted-foreground'}>
                            {items.length > 0
                                ? `共 ${items.length} 个：成功 ${successCount} · 失败 ${failedCount} · 跳过 ${skippedCount} · 待安装 ${idleCount}`
                                : '还没有选择安装包。'}
                        </p>
                        <Button
                            type={'button'}
                            onClick={() => void startInstall()}
                            disabled={pending.length === 0 || isRunning}
                            isLoading={isRunning}
                        >
                            {startLabel}
                        </Button>
                    </div>
                </div>
            </div>
        </Dialog>
    );
}
