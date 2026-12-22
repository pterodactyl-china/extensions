import { definePterodactylExtension, http } from '@pterodactyl/sdk';
import FriendlyCaptchaWidget from './FriendlyCaptchaWidget';
import { captchaSession, resetSession, waitForSolution } from './session';

/** 需要携带解算 token 的 POST 端点。 */
const CAPTCHA_ENDPOINTS = ['/auth/login', '/auth/password', '/auth/password/reset'] as const;

interface HttpRequestConfig {
    url?: string;
    data?: unknown;
}

interface HttpResponseConfig {
    config?: { url?: string };
}

const isCaptchaRequest = (url: string | undefined): boolean => {
    if (!url) return false;
    const path = url.replace(/^https?:\/\/[^\/]+/, '').split('?')[0].replace(/\/+$/, '');
    return (CAPTCHA_ENDPOINTS as readonly string[]).includes(path);
};

export default definePterodactylExtension({
    setup({ config, slots }) {
        if (config.enabled !== true) return;
        if (typeof config.sitekey !== 'string' || config.sitekey === '') return;

        captchaSession.sitekey = config.sitekey;
        captchaSession.endpoint = config.endpoint === 'eu' ? 'eu' : 'global';

        // 把解算 token 附加到需要验证码的认证请求上。
        http.interceptors.request.use(async (requestConfig: HttpRequestConfig) => {
            if (!isCaptchaRequest(requestConfig.url)) return requestConfig;

            // 等待后台解算完成；超时返回空 token，由后端给出常规错误。
            const token = await waitForSolution();
            requestConfig.data = {
                ...(typeof requestConfig.data === 'object' && requestConfig.data !== null ? requestConfig.data : {}),
                'frc-captcha-response': token,
            };
            return requestConfig;
        });

        // 一个解答只能校验一次：每次认证尝试后重置控件，下次获得新的谜题。
        const reset = (response: HttpResponseConfig | { config?: { url?: string } }): void => {
            if (isCaptchaRequest(response.config?.url)) resetSession();
        };
        http.interceptors.response.use(
            (response: HttpResponseConfig) => {
                reset(response);
                return response;
            },
            (error: { config?: { url?: string } }) => {
                reset(error);
                return Promise.reject(error);
            },
        );

        // 登录：表单卡片内、提交按钮下方。
        slots.register('auth.login.form.after', FriendlyCaptchaWidget);
        // 找回密码与重置密码：页面级 slot。
        slots.register('auth.password.after', FriendlyCaptchaWidget);
        slots.register('auth.passwordReset.after', FriendlyCaptchaWidget);
    },
});
