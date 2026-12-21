<?php

declare(strict_types=1);

// 备用模型配置解析：每行 provider|model|base_url|api_key，支持多服务商与留空回退。
require __DIR__.'/../../.panel/vendor/autoload.php';
spl_autoload_register(static function (string $class): void {
    if (str_starts_with($class, 'AiAssistant\\')) {
        $file = __DIR__.'/../src/'.str_replace('\\', '/', substr($class, strlen('AiAssistant\\'))).'.php';
        if (is_file($file)) require $file;
    }
});

use AiAssistant\Services\AiSettings;

$settings = new class extends AiSettings {
    public array $values = [];
    public function __construct() {}
    public function get(string $key, mixed $fallback = null): mixed
    {
        return $this->values[$key] ?? $fallback;
    }
};
$settings->values = [
    'api_key' => 'platform-key',
    'fallback_models' => "codebuddy|deepseek-v4-pro||\n"
        ."deepseek|deepseek-chat|https://api.deepseek.com|sk-own\n"
        ."# 注释行\n"
        ."incomplete-line\n",
];

$controller = new ReflectionClass(AiAssistant\Http\Controllers\AssistantController::class);
$method = $controller->getMethod('fallbackModels');
$method->setAccessible(true);

// 用一个不调用构造器的实例，只测解析方法。
$instance = $controller->newInstanceWithoutConstructor();
$property = $controller->getProperty('settings');
$property->setAccessible(true);
$property->setValue($instance, $settings);

$result = $method->invoke($instance);
if (count($result) !== 2) throw new RuntimeException('应解析出 2 个备用模型，实际 '.count($result));
if ($result[0]['provider'] !== 'codebuddy' || $result[0]['model'] !== 'deepseek-v4-pro') throw new RuntimeException('第一个备用模型解析错误');
if ($result[0]['api_key'] !== 'platform-key') throw new RuntimeException('留空 Key 应回退平台 Key');
if ($result[1]['base_url'] !== 'https://api.deepseek.com' || $result[1]['api_key'] !== 'sk-own') throw new RuntimeException('自带地址与 Key 解析错误');

// 备用模型只用于服务商故障切换：判断哪些错误算「不可访问」。
$unavailable = $controller->getMethod('isProviderUnavailable');
$unavailable->setAccessible(true);
foreach (['AI 接口返回 429：模型繁忙', 'AI 接口返回 500：服务不可用', 'connection timed out', 'AI 接口返回 401：Key 无效'] as $msg) {
    if ($unavailable->invoke($instance, $msg) !== true) throw new RuntimeException("应识别为服务商不可访问: {$msg}");
}
foreach (['模型没有返回内容', '模型仍以文本返回工具标记'] as $msg) {
    if ($unavailable->invoke($instance, $msg) !== false) throw new RuntimeException("不应切换备用模型: {$msg}");
}

$controllerSource = file_get_contents(__DIR__.'/../src/Http/Controllers/AssistantController.php');
if (!str_contains($controllerSource, 'retryWithFallbacks') || !str_contains($controllerSource, 'isProviderUnavailable($exception->getMessage())')) {
    throw new RuntimeException('catch 中未接入服务商故障切换');
}

echo "备用模型配置解析: passed.\n";
