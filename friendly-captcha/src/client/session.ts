export interface CaptchaSession {
    sitekey: string;
    endpoint: 'global' | 'eu';
    /** 当前尚未使用的解算 token；解算中为 null。 */
    solution: string | null;
    /** 当前挂载的控件，供请求拦截在每次尝试后重置。 */
    widget: { reset: () => void } | null;
    /** 等待解算完成的请求拦截器。 */
    waiters: Array<(token: string) => void>;
}

export const captchaSession: CaptchaSession = {
    sitekey: '',
    endpoint: 'global',
    solution: null,
    widget: null,
    waiters: [],
};

/** 控件解算完成，唤醒所有等待中的请求。 */
export const completeSolve = (token: string): void => {
    captchaSession.solution = token;
    const waiters = captchaSession.waiters.splice(0);
    waiters.forEach((resolve) => resolve(token));
};

/** 控件报错：让请求以空 token 继续，由后端给出常规错误。 */
export const failSolve = (): void => {
    captchaSession.solution = null;
    const waiters = captchaSession.waiters.splice(0);
    waiters.forEach((resolve) => resolve(''));
};

/** 清掉已使用的 token 并让控件重新解算（一个解答只能校验一次）。 */
export const resetSession = (): void => {
    captchaSession.solution = null;
    captchaSession.widget?.reset();
};

/** 等待解算完成；超时返回空串。 */
export const waitForSolution = (timeoutMs = 30_000): Promise<string> => {
    const { solution } = captchaSession;
    if (solution !== null) {
        return Promise.resolve(solution);
    }

    return new Promise((resolve) => {
        let timeout: ReturnType<typeof setTimeout> | undefined;
        const finish = (token: string): void => {
            clearTimeout(timeout);
            captchaSession.waiters = captchaSession.waiters.filter((waiter) => waiter !== finish);
            resolve(token);
        };

        timeout = setTimeout(() => finish(''), timeoutMs);
        captchaSession.waiters.push(finish);
    });
};
