<?php

declare(strict_types=1);

// Provider 的 boot 必须把 recaptcha 别名覆盖为 Friendly Captcha 验证器，
// 并注册四项后台设置（enabled/sitekey/api_key/endpoint）。
require __DIR__.'/../../.panel/vendor/autoload.php';
spl_autoload_register(static function (string $class): void {
    if (str_starts_with($class, 'FriendlyCaptcha\\')) {
        $file = __DIR__.'/../src/'.str_replace('\\', '/', substr($class, strlen('FriendlyCaptcha\\'))).'.php';
        if (is_file($file)) require $file;
    }
});

use FriendlyCaptcha\Http\Middleware\VerifyFriendlyCaptcha;

$source = file_get_contents(__DIR__.'/../src/FriendlyCaptchaProvider.php');
if ($source === false) throw new RuntimeException('Provider 文件缺失');
if (!str_contains($source, "aliasMiddleware('recaptcha', VerifyFriendlyCaptcha::class)")) {
    throw new RuntimeException('boot 未覆盖 recaptcha 中间件别名');
}
if (!str_contains($source, 'registerSettings')) {
    throw new RuntimeException('未注册后台设置');
}
foreach (['enabled', 'sitekey', 'api_key', 'endpoint'] as $key) {
    if (!str_contains($source, "'{$key}'")) throw new RuntimeException("缺少设置项: {$key}");
}
if (!str_contains($source, '->secret()')) {
    throw new RuntimeException('api_key 必须加密存储');
}
if (!class_exists(VerifyFriendlyCaptcha::class)) {
    throw new RuntimeException('验证器类不可加载');
}

// 验证器类确实实现了 handle 入口。
$rc = new ReflectionClass(VerifyFriendlyCaptcha::class);
if (!$rc->hasMethod('handle')) throw new RuntimeException('验证器缺少 handle 方法');

echo "Friendly Captcha provider: passed.\n";
