import { useState } from 'react';
import { Button, Checkbox, toast } from '@pterodactyl/sdk';
import { applyProposal, describeError, rejectProposal, type Proposal } from '../api';

/** 待确认卡片：命令列出来，文件给路径 + 行数 + 预览，确认后才执行。 */
export function ProposalCard({
    uuid,
    proposal,
    onSettled,
}: {
    uuid: string;
    proposal: Proposal;
    onSettled: (text: string) => void;
}) {
    const [pending, setPending] = useState(false);
    // 高风险命令必须再勾一次，避免「顺手点确认」把服务器停了。
    const [ack, setAck] = useState(false);

    const confirm = async (): Promise<void> => {
        setPending(true);

        try {
            const result = await applyProposal(uuid, proposal.id, ack);

            if (result.type === 'file') {
                const text = `已写入 ${result.path}（${result.bytes ?? 0} 字节）。`;
                toast.success(text);
                onSettled(text);
            } else {
                const commands = result.commands ?? [];
                toast.success('命令已发送。');
                onSettled(`已发送命令：${commands.join('；')}`);
            }
        } catch (cause) {
            toast.error(describeError(cause));
        } finally {
            setPending(false);
        }
    };

    const cancel = async (): Promise<void> => {
        setPending(true);

        try {
            await rejectProposal(uuid, proposal.id);
            onSettled('已取消该操作，没有对服务器做任何改动。');
        } catch (cause) {
            toast.error(describeError(cause));
        } finally {
            setPending(false);
        }
    };

    return (
        <div
            className={
                'aia:mt-2 aia:space-y-2 aia:rounded-sm aia:border aia:border-warning/60 aia:bg-warning/10 aia:p-3'
            }
        >
            <p className={'aia:text-xs aia:font-medium aia:text-warning'}>待确认操作（确认前不会执行）</p>

            {proposal.type === 'command' ? (
                <div className={'aia:space-y-1'}>
                    {(proposal.commands ?? []).map((command) => (
                        <code
                            key={command}
                            className={
                                'aia:block aia:overflow-x-auto aia:rounded-sm aia:bg-background/60 aia:px-2 aia:py-1 ' +
                                'aia:font-mono aia:text-xs'
                            }
                        >
                            {command}
                        </code>
                    ))}
                </div>
            ) : (
                <div className={'aia:space-y-2'}>
                    <p className={'aia:text-sm'}>
                        将写入 <code className={'aia:font-mono aia:text-xs'}>{proposal.path}</code>
                    </p>

                    <p
                        className={
                            'aia:text-xs ' + (proposal.exists === true ? 'aia:text-warning' : 'aia:text-muted-foreground')
                        }
                    >
                        {proposal.lines} 行 · {proposal.bytes} 字节 ·{' '}
                        {proposal.exists === true ? '目标文件已存在，将被覆盖' : '目标文件不存在，将新建'}
                    </p>
                    <pre
                        className={
                            'aia:max-h-48 aia:overflow-auto aia:rounded-sm aia:bg-background/60 aia:p-2 aia:font-mono ' +
                            'aia:text-xs'
                        }
                    >
                        {proposal.preview}
                    </pre>
                </div>
            )}

            {proposal.reason !== null && <p className={'aia:text-xs aia:text-warning'}>{proposal.reason}</p>}

            {proposal.dangerous === true && (
                <label
                    className={
                        'aia:flex aia:cursor-pointer aia:items-start aia:gap-2 aia:rounded-sm aia:border ' +
                        'aia:border-destructive/40 aia:bg-destructive/10 aia:p-2 aia:text-xs aia:text-destructive'
                    }
                >
                    <Checkbox checked={ack} onChange={setAck} className={'aia:mt-0.5'} />
                    我知道这会停机、改动权限或封禁玩家，仍要执行
                </label>
            )}

            <div className={'aia:flex aia:flex-wrap aia:items-center aia:justify-end aia:gap-2'}>
                <Button.Text type={'button'} size={'xsmall'} disabled={pending} onClick={() => void cancel()}>
                    取消
                </Button.Text>
                <Button
                    type={'button'}
                    size={'small'}
                    isLoading={pending}
                    disabled={!proposal.allowed || (proposal.dangerous === true && !ack)}
                    onClick={() => void confirm()}
                >
                    {proposal.type === 'file' ? '确认写入' : '确认执行'}
                </Button>
            </div>
        </div>
    );
}
