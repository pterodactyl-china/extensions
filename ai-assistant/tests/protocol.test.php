<?php

declare(strict_types=1);

require __DIR__.'/../../.panel/vendor/autoload.php';
require __DIR__.'/../src/Services/ChatStream.php';
require __DIR__.'/../src/Services/ToolCall.php';
require_once __DIR__.'/../src/Services/ToolText.php';
require __DIR__.'/../src/Services/Guard.php';
require __DIR__.'/../src/Services/AiSettings.php';
require __DIR__.'/../src/Services/PromptGuard.php';
require __DIR__.'/../src/Http/Controllers/AssistantController.php';

use AiAssistant\Http\Controllers\AssistantController;
use AiAssistant\Services\ChatStream;
use AiAssistant\Services\PromptGuard;
use AiAssistant\Services\ToolCall;

$tests = 0;
function assertSameValue(mixed $expected, mixed $actual, string $message): void
{
    if ($actual !== $expected) {
        throw new RuntimeException($message.': '.json_encode(['expected' => $expected, 'actual' => $actual], JSON_UNESCAPED_UNICODE));
    }
}
function check(bool $condition, string $message): void
{
    if (!$condition) throw new RuntimeException($message);
}
function throws(callable $callback, string $message): void
{
    try { $callback(); } catch (RuntimeException) { return; }
    throw new RuntimeException($message);
}
function eventStream(array $chunks, string $protocol = 'openai'): array
{
    $stream = new ChatStream($protocol);
    foreach ($chunks as $chunk) $stream->accept(200, $chunk);
    return $stream->result();
}
function frame(array $data): string
{
    return 'data: '.json_encode($data, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR)."\n\n";
}
function part(array $data, string $protocol = 'openai'): array
{
    return eventStream([is_string($data) ? $data : frame($data)], $protocol);
}
function take(string $name): void
{
    global $tests;
    $tests++;
    echo '.';
}

$controller = (new ReflectionClass(AssistantController::class))->newInstanceWithoutConstructor();

$partition = new ReflectionMethod(AssistantController::class, 'partitionOutput');
(new ReflectionProperty(AssistantController::class, 'promptGuard'))->setValue($controller, new PromptGuard());
$finish = new ReflectionMethod(AssistantController::class, 'finishOutput');
$factory = new ReflectionMethod(AssistantController::class, 'newOutputLedger');
$cases = [
    ['<think>先分析'."\n".'协议示例&nbsp;</think>'."\n".'<b>建议。</b>', '先分析'."\n".'协议示例&nbsp;', chr(10).'<b>建议。</b>', 'indent'],
    ['   '."\n".'思考'."\n".'<|DSML|x|>'."\n".'</think>'."\n".'  结论'."\n", '思考'."\n".'<|DSML|x|>', '结论', '控制标记与正文独立'],
    // 孤立 control 文本不是完整工具块。误打出的协议说明保持可读，且不会生成待确认操作。
];
foreach ($cases as [$input, $reason, $body, $label]) {
    $ledger = $factory->invoke($controller);
    $partition->invokeArgs($controller, [$input, &$ledger]);
    $proposal = null;
    $reply = $finish->invokeArgs($controller, [&$ledger, &$proposal]);
    assertSameValue($reason, trim($ledger['reasoning']), $label.' thought');
    assertSameValue(trim($body), trim($reply), $label.' prose');
    assertSameValue(null, $proposal, $label.' no actions');
    take($label);
}

$a = part(['choices' => [['delta' => ['content' => '回'], 'finish_reason' => null]]]);
$b = part(['choices' => [['delta' => ['content' => '', 'tool_calls' => []]]]]);
assertSameValue('回', $a['content'], 'ordinary text');
assertSameValue('', $b['content'], 'empty content delta on tool fragment not analysis');
assertSameValue([], $b['tool_calls'], 'empty tool fragment not a tool call');
take('普通文本与空片段');
take('普通文本与空片段');

// 用结构字段构造与真实 SSE JSON 等价的事件。
$chunks = [];
$event = fn (array $delta): string => frame(['choices' => [['delta' => $delta, 'finish_reason' => null]]]);
$chunks[] = $event(['reasoning_content' => '读配置']);
$chunks[] = $event(['tool_calls' => [['index' => 0, 'id' => 'call_a', 'type' => 'function', 'function' => ['name' => 'list_dir', 'arguments' => '{"pa']]]]);
$chunks[] = $event(['tool_calls' => [['index' => 0, 'function' => ['arguments' => 'th":"config"}']]]]);
$chunks[] = $event(['tool_calls' => [['index' => 0, 'id' => null, 'function' => ['name' => null, 'arguments' => ' ']]]]);
$chunks[] = $event(['tool_calls' => [['index' => 1, 'id' => 'call_b', 'function' => ['name' => 'read_file', 'arguments' => '{"path":"中文.txt","offset":3}']]]]);
$chunks[] = $event(['tool_calls' => [['index' => 1, 'id' => '', 'function' => ['name' => 'read_file', 'arguments' => ' ']]]]);
$chunks[] = frame(['choices'=>[['delta'=>[],'finish_reason'=>'tool_calls']], 'usage'=>['prompt_tokens'=>20,'completion_tokens'=>15,'total_tokens'=>35]]);
$stream = new ChatStream();
$wire = implode('', $chunks)."data: [DONE]\r\n\r\n";
$stream = new ChatStream();
$wire = implode('', $chunks)."data: [DONE]\r\n\r\n";

foreach (str_split($wire, 7) as $slice) $stream->accept(200, $slice);
$result = $stream->result();
assertSameValue([['id'=>'call_a','name'=>'list_dir','arguments'=>'{"path":"config"} ','stream_index'=>0], ['id'=>'call_b','name'=>'read_file','arguments'=>'{"path":"中文.txt","offset":3} ','stream_index'=>1]], $result['tool_calls'], '多个交错分段调用，continuation 空身份/重复函数名不改变调用');
assertSameValue('读配置', $result['reasoning'], '分开的 thought');
assertSameValue('', $result['content'], '调用回合不混合思考正文');
assertSameValue('tool_calls', $result['finish'], '完成状态');
take('两个索引/跨块JSON及思考分离');

$reasonOnly = part(['choices' => [['delta' => ['reasoning_content' => '思考还未完成'], 'finish_reason' => 'length']]]);
assertSameValue('', $reasonOnly['content'], '推理不能冒充正文');
assertSameValue('思考还未完成', $reasonOnly['reasoning'], '保留思考内容');
assertSameValue(true, $reasonOnly['truncated'], '长度截断状态');
take('仅思考达到限制');

$slices = ['<th','ink>',' 先查','资料','</th','ink>',''."\n".'最终',' 回答', '  示例 <think>x</think>'];
$events = array_map(static fn (string $slice): string => frame(['choices'=>[['delta'=>['content'=>$slice]]]]), $slices);
$result = eventStream($events);
assertSameValue('先查资料', trim($result['reasoning']), '跨增量内联思考');
assertSameValue('最终 回答 示例 <think>x</think>', trim(preg_replace('/\s+/', ' ', $result['content']) ?? ''), '其余正文保持原样');
take('内联思考分片');

foreach ([
    ['<｜' . 'DSML｜calls></｜' . 'DSML｜calls>', 'calls'],
    ['<|' . 'DSML|calls></|' . 'DSML|calls>', 'calls'],
] as [$dsml, $end]) {
    $partition = new ReflectionMethod(AssistantController::class, 'partitionOutput');
    $method = new ReflectionMethod(AssistantController::class, 'finishOutput');
    $inst = (new ReflectionClass(AssistantController::class))->newInstanceWithoutConstructor();
    $ledger = ['visible'=>'', 'reasoning'=>'', 'marker'=>false, 'fence'=>null, 'proposal'=>null, 'blocked'=>false];
    $partition->invokeArgs($controller, [$dsml, &$ledger]);
    $action = null;
    assertSameValue('', $ledger['visible'], 'DSML 本体不进入正文');
    assertSameValue(true, $ledger['marker'], 'DSML 已被隔离');
    assertSameValue(false, $ledger['blocked'], '未重复生成待确认提案');
    assertSameValue(null, $ledger['proposal'], '孤立或空控制块不执行');
    check($end !== 'calls' || ($ledger['proposal'] ?? null) === null, '没有参数不执行');
    assertSameValue('', $ledger['visible'], '控制块本体不进入正文');
    if ($end === 'list_dir') {
        $method->invokeArgs($controller, [&$ledger, &$action]);
        assertSameValue('command', $action['type'] ?? null, '转换后具备原生待确认卡片');
    }
    take('DSML语法定界');
}

$nested = '<｜' . 'DSML｜calls><｜' . 'DSML｜invoke name="list_dir"><｜' . 'DSML｜parameter name="path" string="true">config<｜' . 'DSML｜invoke name="x"></｜' . 'DSML｜parameter></｜' . 'DSML｜invoke></｜' . 'DSML｜calls>';
$unknown = new ReflectionClass(AssistantController::class);

$ledger = (new ReflectionMethod($unknown->name, 'newOutputLedger'))->invoke($controller);
(new ReflectionMethod(AssistantController::class, 'partitionOutput'))->invokeArgs($controller, [$nested, &$ledger]);
assertSameValue('', trim($ledger['visible']), 'DSML 包内标签不显示');
check(($ledger['proposal']['type'] ?? null) !== 'command', '非法 XML 值不会生成执行命令');
take('DSML value quoting');
foreach (['<tool_call>{"name":"list_dir","arguments":{"path":"."}}</tool_call>', '<tool_call><function=list_dir><parameter=path>.</parameter></function></tool_call>', '<｜tool▁calls▁begin｜>{"name":"list_dir"}<｜tool▁calls▁end｜>'] as $rawTool) {
    $ledger = $factory->invoke($controller);
    $partition->invokeArgs($controller, [$rawTool, &$ledger]);
    assertSameValue('', $ledger['visible'], '不允许把模型原生函数标记当成最终正文');
}
take('本机原生函数文本不泄漏');
$allExample = ['visible'=>'', 'reasoning'=>'', 'marker'=>false, 'fence'=>['language'=>'text', 'text'=>'示例：<think>说明</think>'.chr(10).'<｜DSML｜calls> 不是调用'.chr(10)], 'proposal'=>null, 'blocked'=>false];
assertSameValue('```text'.chr(10).'示例：<think>说明</think>'.chr(10).'<｜DSML｜calls> 不是调用', trim((new ReflectionMethod(AssistantController::class, 'finishOutput'))->invokeArgs($controller, [&$allExample, &$proposal])), '代码块原样展示');take('协议示例在代码围栏中不被执行');
$ledger = $factory->invoke($controller);
$partition->invokeArgs($controller, ['<｜｜DSML｜｜calls>'.chr(10).'<｜｜DSML｜｜invoke name="list_dir"><｜｜DSML｜｜parameter name="path" string="true">.</｜｜DSML｜｜parameter></｜｜DSML｜｜invoke></｜｜DSML｜｜calls>', &$ledger]);
$action = null;
$safeReply = (new ReflectionMethod(AssistantController::class, 'finishOutput'))->invokeArgs($controller, [&$ledger, &$action]);
check(!str_contains($safeReply, 'DSML'), '双全角 DSML 不能出现在回答里');
assertSameValue(null, $action, '协议文本不能被当作待确认操作保存');
take('双全角 DSML 不产生可执行提案');

$invalid = [
    [['name' => 'list_dir', 'arguments' => '{"path":"server'], '损坏参数'],
    [['name' => 'list_dir', 'arguments' => '{}'], '缺参数'],
    [['name' => 'list_dir', 'arguments' => '{"path":[]}'], '错误类型'],
    [['name' => 'not_a_tool', 'arguments' => '{}'], '额外工具'],
];
foreach ($invalid as [$call, $reason]) {
    throws(static fn () => ToolCall::decode($call, [[ 'function'=>['name'=>'list_dir', 'parameters'=>['type'=>'object','required'=>['path'],'properties'=>['path'=>['type'=>'string']]] ]]]), $reason.' 不正确拒绝');
    take($reason);
}
assertSameValue(['path'=>'Pal/Saved'], ToolCall::decode(['name'=>'list_dir','arguments'=>'{"path":"Pal/Saved"}'], [[ 'function'=>['name'=>'list_dir', 'parameters'=>['required'=>['path'],'properties'=>['path'=>['type'=>'string']]] ]]]), '合法 JSON 调用');
take('参数白名单');

$errorStream = new ChatStream();
$errorStream->accept(200, frame(['error'=>['message'=>'rate limit at provider']]));
throws(static fn () => $errorStream->result(), '流内错误不能当作完成');
take('流内错误');
$broken = new ChatStream();
$broken->accept(200, "data: {not-json}\n\n");
throws(static fn () => $broken->result(), '无法解析的响应必须暴露');
take('损坏流');
(new ReflectionProperty(AssistantController::class, 'guard'))->setValue($controller, (new ReflectionClass(\AiAssistant\Services\Guard::class))->newInstanceWithoutConstructor());
$dangerProposal = new ReflectionMethod(AssistantController::class, 'commandProposal');
$command = $dangerProposal->invoke($controller, "stop\nreload");
check($command['dangerous'] === true, '命令提案危险标记');

$stream = new ChatStream('anthropic');
foreach ([
    ['type'=>'message_start','message'=>['usage'=>['input_tokens'=>8,'output_tokens'=>0]]],
    ['type'=>'content_block_start','index'=>0,'content_block'=>['type'=>'thinking','thinking'=>'']],
    ['type'=>'content_block_delta','index'=>0,'delta'=>['type'=>'thinking_delta','thinking'=>'我检查一下']],
    ['type'=>'content_block_delta','index'=>0,'delta'=>['type'=>'signature_delta','signature'=>'not-display']],
    ['type'=>'content_block_delta','index'=>0,'delta'=>['type'=>'text_delta','text'=>'你好']],
    ['type'=>'content_block_stop','index'=>0],
    ['type'=>'message_delta','delta'=>['stop_reason'=>'end_turn'],'usage'=>['output_tokens'=>5]],
] as $item) $stream->accept(200,frame($item));
$a = $stream->result();
assertSameValue('我检查一下', $a['reasoning'], 'Anthropic 思考');
assertSameValue('你好', $a['content'], 'Anthropic 正文');
check(!str_contains(json_encode($a), 'not-display'), '无思考签名输出');
assertSameValue(5, $a['usage']['output_tokens'], 'Anthropic usage');
take('原生响应块');
$stream = new ChatStream('openai');
$stream->accept(200, frame(['choices'=>[['delta'=>['reasoning_content'=>'待查','content'=>null]]]]));
$stream->accept(200, frame(['choices'=>[['delta'=>['reasoning_content'=>null,'content'=>null]]]]));
$stream->accept(200, frame(['choices'=>[['delta'=>['content'=>'确认']]]]));
$a = $stream->result();
assertSameValue('待查', $a['reasoning'], '不能把 null 误当作思考文本');
assertSameValue('确认', $a['content'], '后续 content 增量不能丢失');
$stream = new ChatStream('openai');
$stream->accept(200, frame(['choices'=>[['delta'=>['content'=>'<th']]]]));
$stream->accept(200, frame(['choices'=>[['delta'=>['content'=>'ink>思路</think>回答']]]]));
$a = $stream->result();
assertSameValue('思路', $a['reasoning'], '跨 SSE 帧思考进入独立字段');
assertSameValue('回答', $a['content'], '跨 SSE 帧的正文只包含回答');
take('独立思考与正文，null 不覆盖');
$a = part(['candidates'=>[['content'=>['parts'=>[['text'=>'检查中','thought'=>true],['text'=>'结论']]],'finishReason'=>'STOP']],'usageMetadata'=>['promptTokenCount'=>4,'candidatesTokenCount'=>6,'totalTokenCount'=>10]], 'gemini');
assertSameValue('检查中', $a['reasoning'], 'Gemini thought');
assertSameValue('结论', $a['content'], 'Gemini answer');
assertSameValue(10, $a['usage']['totalTokenCount'], 'Gemini usage');
take('Gemini 思考区块');
// Multiple calls and malformed call parameters are identified separately.
$partial = part(['choices'=>[['delta'=>['tool_calls'=>[['index'=>0,'function'=>['name'=>'list_dir','arguments'=>'{}']],['index'=>1,'function'=>['name'=>'','arguments'=>'{}']]]]]]]);
assertSameValue(1, count($partial['tool_calls']), '无法执行的缺名分片应在解析层丢弃，保留真实调用');
assertSameValue('list_dir', $partial['tool_calls'][0]['name'], '真实调用不受影响');
take('缺名调用不进行盲执行');
// SSE heartbeats and unknown provider metadata are not errors unless an explicit error is present.

echo "\n{$tests} tests passed\n";
