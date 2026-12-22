<?php

declare(strict_types=1);

namespace FriendlyCaptcha;

use FriendlyCaptcha\Http\Middleware\VerifyFriendlyCaptcha;
use Illuminate\Routing\Router;
use Pterodactyl\Extensions\ExtensionProvider;
use Pterodactyl\Services\Extensions\ExtensionSettingDefinition;
use Pterodactyl\Services\Extensions\ExtensionSettingsDefinition;

/**
 * Friendly Captcha：把面板的 recaptcha 中间件别名指向自己的验证器，
 * 从而替换登录、找回密码、重置密码表单上的 Google reCAPTCHA。
 *
 * 不修改任何面板核心文件；配置通过扩展设置由管理员在后台维护。
 */
class FriendlyCaptchaProvider extends ExtensionProvider
{
    public function boot(): void
    {
        // 在 boot 阶段覆盖 bootstrap/app.php 里的 'recaptcha' 别名，
        // 确保所有中间件别名注册完成后再替换，避免被核心定义覆盖回去。
        $this->app->make(Router::class)->aliasMiddleware('recaptcha', VerifyFriendlyCaptcha::class);

        $this->registerSettings(new ExtensionSettingsDefinition($this->settings(), [
            ExtensionSettingDefinition::make('enabled', 'friendly_captcha_enabled', false, [], 'enabled')
                ->field('toggle')
                ->label('启用 Friendly Captcha')
                ->help('替换登录、找回密码与重置密码表单上的 Google reCAPTCHA。请在面板 .env 里保持 RECAPTCHA_ENABLED=false，以隐藏核心的 Google 控件。')
                ->frontend()
                ->public()
                ->frontendType('boolean'),

            ExtensionSettingDefinition::make('sitekey', 'friendly_captcha_sitekey', '', ['string', 'max:255'], 'sitekey')
                ->label('Sitekey')
                ->help('在 Friendly Captcha 后台创建的应用程序 Sitekey。')
                ->frontend()
                ->public(),

            ExtensionSettingDefinition::make('api_key', 'friendly_captcha_api_key', '', [], 'api_key')
                ->label('API Key')
                ->help('服务端校验用的 API Key，加密存储，不会下发到前端。')
                ->secret(),

            ExtensionSettingDefinition::make('endpoint', 'friendly_captcha_endpoint', 'global', [], 'endpoint')
                ->field('select', [
                    ['value' => 'global', 'label' => 'Global（默认）'],
                    ['value' => 'eu', 'label' => 'EU（仅德国地区）'],
                ])
                ->label('API 端点')
                ->help('解算与校验使用的 Friendly Captcha 区域。')
                ->frontend()
                ->public(),
        ]));
    }
}
