import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@pterodactyl/sdk';
import { PackagePlus } from 'lucide-react';
import BatchInstallerDialog from './BatchInstallerDialog';

/** The Extensions page's own Install button: UploadCloud icon, or its label as a fallback. */
const findInstallButton = (): HTMLButtonElement | null => {
    const icon = document.querySelector('svg.lucide-upload-cloud');
    const byIcon = icon?.closest('button');

    if (byIcon instanceof HTMLButtonElement) {
        return byIcon;
    }

    return (
        Array.from(document.querySelectorAll('button')).find((button) =>
            /^(Install|安装)$/i.test((button.textContent ?? '').trim())
        ) ?? null
    );
};

/**
 * Injects a "批量安装" button next to the Install button on Admin > Extensions and opens the
 * batch window. It mounts through the page's `panel.extensions.before` slot and portals the
 * button into the existing toolbar, so there is no separate navigation page.
 */
export default function BatchInstallerLauncher() {
    const [host, setHost] = useState<HTMLSpanElement | null>(null);
    const [open, setOpen] = useState(false);

    useEffect(() => {
        let element: HTMLSpanElement | null = null;

        const attach = (): void => {
            const install = findInstallButton();
            const actions = install?.parentElement;

            if (!(actions instanceof HTMLElement)) {
                return;
            }

            if (element === null) {
                element = document.createElement('span');
                element.setAttribute('data-batch-installer-trigger', '');
                element.className = 'bti:inline-flex';
            }

            if (element.parentElement !== actions) {
                actions.appendChild(element);
            }

            setHost((current) => (current === element ? current : element));
        };

        attach();

        const observer = new MutationObserver(attach);
        observer.observe(document.body, { childList: true, subtree: true });

        return () => {
            observer.disconnect();
            element?.remove();
        };
    }, []);

    return (
        <>
            {host !== null &&
                createPortal(
                    <Button
                        type={'button'}
                        isSecondary
                        color={'grey'}
                        onClick={() => setOpen(true)}
                    >
                        <PackagePlus
                            aria-hidden={'true'}
                            size={14}
                            className={'bti:mr-1.5 bti:inline'}
                        />
                        批量安装
                    </Button>,
                    host
                )}
            <BatchInstallerDialog open={open} onClose={() => setOpen(false)} />
        </>
    );
}
