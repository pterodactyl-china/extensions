import { useEffect, useRef } from 'react';
import { FriendlyCaptchaSDK, type WidgetHandle } from '@friendlycaptcha/sdk';
import { captchaSession, completeSolve, failSolve } from './session';

export default function FriendlyCaptchaWidget() {
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        // 密码页只有页面级 slot，控件会落在表单卡片下方。把控件移动到卡片内
        // 「返回登录」链接上方——与面板自带（已禁用的）验证码位置一致。
        // 被移动的节点在 React 树之外创建：React 绝不能删除或重新挂载它渲染的节点。
        const anchor = container.ownerDocument.querySelector("a[href='/auth/login']");
        const anchorBlock = anchor?.closest('div');
        const mountParent = anchorBlock?.parentElement;
        const external = Boolean(mountParent && anchorBlock && !mountParent.contains(container));

        const element: HTMLElement = external ? container.ownerDocument.createElement('div') : container;
        element.style.marginTop = '1rem';
        if (external && mountParent && anchorBlock) {
            mountParent.insertBefore(element, anchorBlock);
        }

        const sdk = new FriendlyCaptchaSDK({ apiEndpoint: captchaSession.endpoint });
        const widget: WidgetHandle = sdk.createWidget({
            element,
            sitekey: captchaSession.sitekey,
        });
        captchaSession.widget = widget;

        const onComplete = (event: Event): void => {
            completeSolve((event as CustomEvent<{ response?: string }>).detail?.response ?? '');
        };
        const onError = (): void => failSolve();
        const onExpire = (): void => {
            captchaSession.solution = null;
            widget.reset();
        };

        element.addEventListener('frc:widget.complete', onComplete);
        element.addEventListener('frc:widget.error', onError);
        element.addEventListener('frc:widget.expire', onExpire);

        return () => {
            element.removeEventListener('frc:widget.complete', onComplete);
            element.removeEventListener('frc:widget.error', onError);
            element.removeEventListener('frc:widget.expire', onExpire);
            (widget as unknown as { destroy?: () => void }).destroy?.();
            if (external) element.remove();
            if (captchaSession.widget === widget) captchaSession.widget = null;
            captchaSession.solution = null;
        };
    }, []);

    return <div ref={containerRef} />;
}
