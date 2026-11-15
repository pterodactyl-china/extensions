import { createRoot, type Root } from 'react-dom/client';
import { CronBuilder } from './CronBuilder';

/**
 * 面板里五个 cron 字段的 label。
 *
 * 只认这五组文案，不再按「第几个文本框」猜——否则任何有六个输入框的弹窗
 * （比如文件传输的新建弹窗）都会被误当成计划任务。
 */
const CRON_LABEL_SETS = [
    ['minute', 'hour', 'day of month', 'month', 'day of week'],
    // 面板汉化后的实际文案。
    ['分钟', '小时', '每月第几日', '月', '每周星期几'],
    // 其它汉化版本的写法。
    ['分钟', '小时', '每月第几天', '月', '每周星期几'],
    ['分钟', '小时', '日', '月', '星期'],
    ['分钟', '小时', '天', '月', '星期'],
];

const mounted = new Map<HTMLElement, Root>();

/** 去掉空白、星号、冒号这类装饰字符，避免「分钟 *」这种写法对不上。 */
const normalise = (value: string): string => value.replace(/[\s*＊·:：()（）]/g, '').toLowerCase();

/** 按 label 文案找输入框：label[for] → 对应的 input。 */
function byLabel(scope: HTMLElement, text: string): HTMLInputElement | null {
    const wanted = normalise(text);
    const label = Array.from(scope.querySelectorAll('label')).find(
        (item) => normalise(item.textContent ?? '') === wanted
    );

    const id = label?.getAttribute('for');

    if (id === null || id === undefined || id === '') {
        return null;
    }

    const found = scope.querySelector(`#${CSS.escape(id)}`);

    return found instanceof HTMLInputElement ? found : null;
}

/**
 * 结构兜底：标题像计划任务，且弹窗里正好有五个「值只由 cron 字符组成」的输入框。
 *
 * 这样即使面板换了文案、或者被翻译成别的语言，也能认出来；
 * 而像文件传输那种输入框里是主机名、账号的弹窗不会被误判。
 */
function byShape(scope: HTMLElement): HTMLInputElement[] | null {
    const heading = scope.querySelector('h1, h2, h3, [role="heading"]');
    const title = (heading?.textContent ?? '').trim().toLowerCase();

    if (title === '' || !/计划|任务|schedule|task/.test(title)) {
        return null;
    }

    const candidates = Array.from(scope.querySelectorAll('input')).filter(
        (element): element is HTMLInputElement =>
            element instanceof HTMLInputElement &&
            element.type === 'text' &&
            /^[\d*,\/\-]+$/.test(element.value.trim())
    );

    return candidates.length === 5 ? candidates : null;
}

function findCronInputs(scope: HTMLElement): HTMLInputElement[] | null {
    for (const labels of CRON_LABEL_SETS) {
        const found = labels.map((text) => byLabel(scope, text));

        if (found.every((item): item is HTMLInputElement => item !== null)) {
            return found;
        }
    }

    return byShape(scope);
}

/** React 受控组件收原生事件，用原型上的 setter 写入才能被侦测到。 */
function writeValue(input: HTMLInputElement, value: string): void {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;

    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
}

function mount(dialog: HTMLElement): void {
    if (mounted.has(dialog)) {
        return;
    }

    const inputs = findCronInputs(dialog);

    if (inputs === null) {
        return;
    }

    // 每个字段包在 div 里，五个 div 的父级就是那行 grid。
    const grid = inputs[0].parentElement?.parentElement;

    if (!(grid instanceof HTMLElement) || grid.parentElement === null) {
        return;
    }

    const host = document.createElement('div');
    host.setAttribute('data-ext-cron-builder', 'panel');
    grid.parentElement.insertBefore(host, grid);

    const root = createRoot(host);
    mounted.set(dialog, root);

    root.render(
        <CronBuilder
            grid={grid}
            read={() => inputs.map((input) => input.value)}
            apply={(parts) => {
                inputs.forEach((input, index) => writeValue(input, parts[index] ?? '*'));
            }}
        />
    );
}

function scan(): void {
    for (const [dialog, root] of mounted) {
        if (!document.contains(dialog)) {
            root.unmount();
            mounted.delete(dialog);
        }
    }

    document.querySelectorAll<HTMLElement>('[role="dialog"]').forEach((dialog) => {
        // 已经挂过的不再重复扫描。
        if (dialog.querySelector('[data-ext-cron-builder]') !== null) {
            return;
        }

        mount(dialog);
    });
}

/** 计划任务弹窗是动态挂载的，用 MutationObserver 跟随。 */
export function installCronBuilder(): void {
    let scheduled = false;

    const schedule = (): void => {
        if (scheduled) {
            return;
        }

        scheduled = true;
        window.requestAnimationFrame(() => {
            scheduled = false;
            scan();
        });
    };

    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });

    schedule();
}
