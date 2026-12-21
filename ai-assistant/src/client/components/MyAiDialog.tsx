import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { Button, Dialog, Input, Select, toast, useDialogState } from '@pterodactyl/sdk';
import {
    clearMyAi,
    describeError,
    myAiModels,
    myAiTest,
    saveMyAi,
    type AssistantState,
} from '../api';
import { ToolbarButton } from './ToolbarButton';

const SEARCH_PROVIDERS = [
    { value: '', label: '不使用（跟随平台）' },
    { value: 'deepseek', label: 'DeepSeek 官方搜索' },
    { value: 'tavily', label: 'Tavily' },
    { value: 'serper', label: 'Serper（Google）' },
    { value: 'custom', label: '自定义接口（{query} 占位）' },
];

function Field({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <label className={'aia:grid aia:gap-1'}>
            <span className={'aia:text-[11px] aia:text-muted-foreground'}>{label}</span>
            {children}
        </label>
    );
}

/**
 * 用户自带的 AI 凭据：填了自己的 Key 就花自己的额度，不扣平台积分。
 *
 * 用面板原生 Dialog 渲染：浮层位置、滚动与关闭行为都交给面板，扩展不再自己算坐标。
 */
export function MyAiDialog({
    uuid,
    state,
    onSaved,
}: {
    uuid: string;
    state: AssistantState['user_ai'];
    onSaved: () => void;
}) {
    const dialog = useDialogState();

    const [provider, setProvider] = useState(state.provider === '' ? 'deepseek' : state.provider);
    const [model, setModel] = useState(state.model);
    const [baseUrl, setBaseUrl] = useState(
        state.base_url !== ''
            ? state.base_url
            : (state.providers.find((item) => item.value === (state.provider || 'deepseek'))?.url ?? '')
    );
    const [key, setKey] = useState('');
    const [searchProvider, setSearchProvider] = useState(state.search_provider);
    const [searchBaseUrl, setSearchBaseUrl] = useState(state.search_base_url);
    const [searchKey, setSearchKey] = useState('');
    const [models, setModels] = useState<string[]>([]);
    const [busy, setBusy] = useState<string | null>(null);
    const [tested, setTested] = useState<string | null>(null);
    const [failed, setFailed] = useState<string | null>(null);

    /** 切换提供商时自动带出对应接口地址（用户手动改过就不覆盖）。 */
    const changeProvider = (value: string): void => {
        const previous = state.providers.find((item) => item.value === provider)?.url ?? '';
        const next = state.providers.find((item) => item.value === value)?.url ?? '';

        setProvider(value);

        if (baseUrl.trim() === '' || baseUrl.trim() === previous) {
            setBaseUrl(next);
        }

        setModels([]);
        setTested(null);
        setFailed(null);
    };

    const loadModels = async (): Promise<void> => {
        setBusy('models');
        setTested(null);
        setFailed(null);

        try {
            const list = await myAiModels(uuid, {
                provider,
                base_url: baseUrl.trim(),
                api_key: key.trim() === '' ? undefined : key.trim(),
            });

            setModels(list);

            if (list.length > 0 && !list.includes(model)) {
                setModel(list[0]);
            }

            toast.success(`已获取 ${list.length} 个模型。`);
        } catch (cause) {
            setFailed(describeError(cause));
        } finally {
            setBusy(null);
        }
    };

    const runTest = async (): Promise<void> => {
        setBusy('test');
        setTested(null);
        setFailed(null);

        try {
            const result = await myAiTest(uuid, {
                provider,
                base_url: baseUrl.trim(),
                model: model.trim(),
                api_key: key.trim() === '' ? undefined : key.trim(),
            });

            setTested(`可用：${result.model} · ${result.ms} ms · 回复「${result.reply}」`);
        } catch (cause) {
            setFailed(describeError(cause));
        } finally {
            setBusy(null);
        }
    };

    const save = async (): Promise<void> => {
        setBusy('save');

        try {
            await saveMyAi(uuid, {
                provider,
                model: model.trim(),
                base_url: baseUrl.trim(),
                api_key: key.trim() === '' ? undefined : key.trim(),
                search_provider: searchProvider,
                search_base_url: searchBaseUrl.trim(),
                search_api_key: searchKey.trim() === '' ? undefined : searchKey.trim(),
            });

            toast.success('已保存，接下来的对话使用你的额度，不扣积分。');
            setKey('');
            setSearchKey('');
            dialog.hide();
            onSaved();
        } catch (cause) {
            toast.error(describeError(cause));
        } finally {
            setBusy(null);
        }
    };

    const clear = async (): Promise<void> => {
        setBusy('clear');

        try {
            await clearMyAi(uuid);
            toast.success('已清除，改回平台额度。');
            dialog.hide();
            onSaved();
        } catch (cause) {
            toast.error(describeError(cause));
        } finally {
            setBusy(null);
        }
    };

    return (
        <>
            <ToolbarButton
                className={state.has_key ? 'aia:text-success' : ''}
                onClick={dialog.show}
            >
                {state.has_key ? '我的额度 · 已启用' : '使用我的 API'}
            </ToolbarButton>

            <Dialog
                open={dialog.open}
                onClose={dialog.hide}
                title={'使用我的 API'}
                description={'填自己的 Key 后，对话消耗的是你的额度，不扣平台积分。'}
            >
                <div className={'aia:grid aia:gap-2'}>
                    <Field label={'提供商'}>
                        <Select
                            id={'aia-my-provider'}
                            value={provider}
                            options={state.providers.map((item) => ({ value: item.value, label: item.label }))}
                            onChange={(value) => changeProvider(String(value))}
                        />
                    </Field>

                    <Field label={'接口地址'}>
                        <Input
                            type={'text'}
                            placeholder={'https://xxx/v1（部分提供商必填）'}
                            value={baseUrl}
                            onChange={(event: ChangeEvent<HTMLInputElement>) => setBaseUrl(event.target.value)}
                        />
                    </Field>

                    <Field label={'API Key'}>
                        <Input
                            type={'password'}
                            placeholder={state.has_key ? '已保存，留空不修改' : '粘贴你的 Key'}
                            value={key}
                            onChange={(event: ChangeEvent<HTMLInputElement>) => setKey(event.target.value)}
                        />
                    </Field>

                    <Field label={'模型'}>
                        <div className={'aia:flex aia:items-center aia:gap-2'}>
                            <div className={'aia:min-w-0 aia:flex-1'}>
                                {models.length > 0 ? (
                                    <Select
                                        id={'aia-my-model'}
                                        value={model}
                                        options={models.map((id) => ({ value: id, label: id }))}
                                        onChange={(value) => setModel(String(value))}
                                    />
                                ) : (
                                    <Input
                                        type={'text'}
                                        placeholder={'点「获取模型」或手动填写'}
                                        value={model}
                                        onChange={(event: ChangeEvent<HTMLInputElement>) => setModel(event.target.value)}
                                    />
                                )}
                            </div>
                            <Button
                                type={'button'}
                                size={'small'}
                                className={'aia:shrink-0'}
                                isLoading={busy === 'models'}
                                disabled={busy !== null && busy !== 'models'}
                                onClick={() => void loadModels()}
                            >
                                获取模型
                            </Button>
                        </div>
                    </Field>
                </div>

                <div className={'aia:mt-3 aia:border-t aia:border-border aia:pt-3'}>
                    <p className={'aia:text-[11px] aia:text-muted-foreground'}>
                        搜索（可选）：平台没配的话，填自己的 Key 也能联网搜索
                        {state.has_search_key && <span className={'aia:text-success'}> · 已启用你自己的搜索</span>}
                    </p>

                    <div className={'aia:mt-1 aia:grid aia:gap-2'}>
                        <Select
                            id={'aia-my-search'}
                            value={searchProvider}
                            options={SEARCH_PROVIDERS}
                            onChange={(value) => setSearchProvider(String(value))}
                        />

                        <Input
                            type={'password'}
                            placeholder={state.has_search_key ? '已保存，留空不修改' : '搜索服务的 API Key'}
                            value={searchKey}
                            onChange={(event: ChangeEvent<HTMLInputElement>) => setSearchKey(event.target.value)}
                        />

                        <Input
                            type={'text'}
                            placeholder={
                                searchProvider === 'custom'
                                    ? '必填：https://api.example.com/search?q={query}'
                                    : '搜索接口地址（留空用默认）'
                            }
                            value={searchBaseUrl}
                            onChange={(event: ChangeEvent<HTMLInputElement>) => setSearchBaseUrl(event.target.value)}
                        />
                    </div>
                </div>

                <div className={'aia:mt-3 aia:flex aia:flex-wrap aia:items-center aia:gap-2'}>
                    <Button.Text
                        type={'button'}
                        size={'small'}
                        isLoading={busy === 'test'}
                        disabled={busy !== null && busy !== 'test'}
                        onClick={() => void runTest()}
                    >
                        测试连接
                    </Button.Text>
                    {tested !== null && <span className={'aia:text-[11px] aia:text-success'}>{tested}</span>}
                    {failed !== null && <span className={'aia:text-[11px] aia:text-warning'}>{failed}</span>}
                </div>

                <Dialog.Footer>
                    {state.has_key && (
                        <Button.Text
                            type={'button'}
                            isLoading={busy === 'clear'}
                            disabled={busy !== null && busy !== 'clear'}
                            onClick={() => void clear()}
                        >
                            改回平台
                        </Button.Text>
                    )}
                    <Button.Text type={'button'} disabled={busy !== null} onClick={dialog.hide}>
                        取消
                    </Button.Text>
                    <Button
                        type={'button'}
                        isLoading={busy === 'save'}
                        disabled={busy !== null && busy !== 'save'}
                        onClick={() => void save()}
                    >
                        保存
                    </Button>
                </Dialog.Footer>
            </Dialog>
        </>
    );
}
