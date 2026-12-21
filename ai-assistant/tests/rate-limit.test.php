<?php

declare(strict_types=1);

// 限流错误必须给出可读文案，不能把上游原始 JSON 抛给用户。
require __DIR__.'/../../.panel/vendor/autoload.php';
require __DIR__.'/../src/Services/PromptInput.php';
require __DIR__.'/../src/Services/AiClient.php';

$client = new AiAssistant\Services\AiClient();
$method = new ReflectionMethod($client, 'describeFailure');
$method->setAccessible(true);

$body = '{"code":14003,"msg":"too many requests","retry_policy":{"retry_after":30},'
    .'"displayMsg":{"zh":"模型繁忙，请换模型或稍后重试"}}';
$text = $method->invoke($client, 429, $body);

if (!str_contains($text, '模型繁忙') || str_contains($text, '14003') || str_contains($text, '{')) {
    throw new RuntimeException('429 错误文案不可读: '.$text);
}

// 等待时间超过阈值时只提示，不阻塞请求。
$unknown = $method->invoke($client, 429, 'rate limited');
if (!str_contains($unknown, '触发限流')) {
    throw new RuntimeException('未知限流响应缺少提示: '.$unknown);
}

// 限流时改为切换备用模型，不再等待饱和模型。
$source = file_get_contents(__DIR__.'/../src/Services/AiClient.php');
if (!str_contains($source, 'CODEBUDDY_FALLBACKS') || !str_contains($source, '429')) {
    throw new RuntimeException('限流缺少备用模型切换');
}

echo "AI 限流错误文案: passed.\n";
