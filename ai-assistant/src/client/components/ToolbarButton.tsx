import type { ReactNode } from 'react';
import { Button } from '@pterodactyl/sdk';

/**
 * Toolbar controls share a baseline even when one is a text button and another is a
 * standard grey button. Both are regular buttons on the same size token: a toolbar
 * must not use the tiny dropdown-link styling for only one of them.
 */
export function ToolbarButton({
    children,
    onClick,
    className = '',
    ...props
}: {
    children: ReactNode;
    onClick?: () => void;
    className?: string;
    disabled?: boolean;
    'aria-label'?: string;
}) {
    return (
        <Button
            type={'button'}
            color={'grey'}
            size={'xsmall'}
            onClick={onClick}
            {...props}
            className={'aia:inline-flex aia:h-7 aia:shrink-0 aia:items-center aia:justify-center aia:gap-1 aia:px-2 aia:py-0 aia:leading-none ' + className}
        >
            {children}
        </Button>
    );
}
