<?php

declare(strict_types=1);

// 复现并锁定：推理模型只输出思考、正文为空时，不能把思考当正文，也不能提示「输出上限」。
require __DIR__.'/../../.panel/vendor/autoload.php';
spl_autoload_register(static function (string $class): void {
    if (str_starts_with($class, 'AiAssistant\\')) {
        $file = __DIR__.'/../src/'.str_replace('\\', '/', substr($class, strlen('AiAssistant\\'))).'.php';
        if (is_file($file)) require $file;
    }
});

use AiAssistant\Http\Controllers\AssistantController;
use AiAssistant\Services\AiClient;
use AiAssistant\Services\PromptGuard;

// 1) structuredResult：只有思考时，content 必须为空、thought_only=true（思考不当正文）。
$ai = new AiClient();
$sr = new ReflectionMethod($ai, 'structuredResult');
$sr->setAccessible(true);
$result = $sr->invoke($ai, [
    'content' => '',
    'reasoning' => '用户想关掉遥测日志，我需要先确认服务器目录结构。',
    'tool_calls' => [],
    'truncated' => false,
    'usage' => ['prompt_tokens' => 10, 'completion_tokens' => 20],
], 'CodeBuddy');
if (($result['content'] ?? '') !== '') throw new RuntimeException('思考不应被塞进正文');
if (($result['thought_only'] ?? false) !== true) throw new RuntimeException('应标记 thought_only');

// 2) finishOutput：只有思考、无正文时，文案不能再说「输出上限」。
$rc = new ReflectionClass(AssistantController::class);
$controller = $rc->newInstanceWithoutConstructor();
$pg = $rc->getProperty('promptGuard');
$pg->setAccessible(true);
$pg->setValue($controller, new PromptGuard());
$factory = $rc->getMethod('newOutputLedger');
$factory->setAccessible(true);
$finish = $rc->getMethod('finishOutput');
$finish->setAccessible(true);

$ledger = $factory->invoke($controller);
$ledger['reasoning'] = '模型只思考了：需要检查配置文件。';
$proposal = null;
$reply = $finish->invokeArgs($controller, [&$ledger, &$proposal]);
if (str_contains($reply, '输出上限')) throw new RuntimeException('取消上限后不应提示输出上限: '.$reply);
if (!str_contains($reply, '只产生了思考')) throw new RuntimeException('应明确提示只有思考: '.$reply);

// 3) 控制器终极兜底：finishOutput 返回「没有返回可显示的最终回答」但有思考时，必须替换。
$controllerSource = file_get_contents(__DIR__.'/../src/Http/Controllers/AssistantController.php');
if (!str_contains($controllerSource, "str_contains(\$reply, '没有返回可显示的最终回答')")) {
    throw new RuntimeException('缺少空白回答的终极兜底');
}

$aiSource = file_get_contents(__DIR__.'/../src/Services/AiClient.php');
// 收尾请求必须关闭思考（WorkBuddy 做法），否则推理模型正文为空。
if (!str_contains($aiSource, "'reasoning_effort' => 'none'")) {
    throw new RuntimeException('收尾请求未关闭思考');
}
// 工具轮必须保留思考（用于决策调用哪些工具），不能被禁用。
$toolRound = substr($aiSource, strpos($aiSource, 'chatWithToolsCodeBuddy'), 1200);
if (str_contains($toolRound, "'thinking'")) {
    throw new RuntimeException('工具轮不应禁用思考');
}

echo "思考文本转最终回答: passed.\n";
