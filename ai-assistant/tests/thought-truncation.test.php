<?php

declare(strict_types=1);

// 推理模型把 token 全花在思考、正文被截断时，应给出可操作提示而不是半截思考。
require __DIR__.'/../../.panel/vendor/autoload.php';
require __DIR__.'/../src/Services/PromptInput.php';
require __DIR__.'/../src/Services/AiClient.php';

$source = file_get_contents(__DIR__.'/../src/Services/AiClient.php');
if (!str_contains($source, "thought_only")) {
    throw new RuntimeException('缺少思考兜底标记');
}

$controller = file_get_contents(__DIR__.'/../src/Http/Controllers/AssistantController.php');
if (!str_contains($controller, '没有生成正文')) {
    throw new RuntimeException('缺少截断提示');
}
if (!str_contains($controller, '$maxTokens = 0;')) {
    throw new RuntimeException('回复输出应不设上限');
}

echo "AI 思考截断提示: passed.\n";
