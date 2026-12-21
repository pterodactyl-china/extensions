<?php

declare(strict_types=1);

namespace AiAssistant\Services;

use RuntimeException;

/** 把各家流式/非流式响应归一为可见正文、思考过程与完整工具调用。 */
final class ChatStream
{
    /** @var array{content: string, reasoning: string, calls: array<int, array{id: string, name: string, arguments: string}>, finish: ?string, usage: array<string,mixed>, failure: ?string, malformed: int} */
    private array $state = ['content' => '', 'reasoning' => '', 'calls' => [], 'finish' => null, 'usage' => [], 'failure' => null, 'malformed' => 0];
    /** @var array<int, array{id: string, name: string, arguments: string}> 原始槽位也覆盖不连续的回退索引。 */
    private array $identifiedSlots = [];

    private string $jsonBuffer = '';

    private string $visibleMode = '';

    private string $reasoningMode = '';

    /** @param 'openai'|'anthropic'|'gemini' $protocol */
    public function __construct(private readonly string $protocol = 'openai') {}

    /** 读取 HTTP 层错误、流式事件，或（JSON 模式的 OpenAI）纯 JSON。 */
    public function accept(int $status, string $body, bool $allowJson = false): void
    {
        if ($status < 200 || $status >= 300) {
            $body = trim($body);
            $error = json_decode($body, true);
            $detail = is_array($error) ? (data_get($error, 'error.message') ?? data_get($error, 'message') ?? $body) : $body;
            $this->state['failure'] = mb_substr((string) $detail, 0, 300);

            return;
        }
        if ($body === '') {
            return;
        }
        if ($allowJson && str_starts_with(ltrim($body), '{')) {
            $this->jsonEvent($body);

            return;
        }
        // SSE 帧可能以 CR、LF、CRLF 结尾，或截断在 UTF-8 序列/标记中间；逐行增量组帧，整行齐全后才解析 JSON。
        $this->jsonBuffer .= str_replace(["\r\n", "\r"], "\n", $body);
        while (($end = strpos($this->jsonBuffer, "\n")) !== false) {
            $this->line(substr($this->jsonBuffer, 0, $end));
            $this->jsonBuffer = substr($this->jsonBuffer, $end + 1);
        }
    }

    private function line(string $line): void
    {
        $line = trim($line);
        if ($line === '' || str_starts_with($line, ':') || str_starts_with($line, 'event:') || str_starts_with($line, 'id:') || str_starts_with($line, 'retry:')) {
            return;
        }
        if (!str_starts_with($line, 'data:')) {
            return;
        }
        $payload = trim(substr($line, 5));
        if ($payload === '[DONE]' || $payload === '') {
            return;
        }
        $this->jsonEvent($payload);
    }

    private function jsonEvent(string $payload): void
    {
        $event = json_decode($payload, true);
        if (!is_array($event)) {
            $this->state['malformed']++;

            return;
        }
        if (isset($event['error']) || isset($event['type']) && in_array($event['type'], ['error', 'response.failed'], true)) {
            $this->state['failure'] = mb_substr((string) (data_get($event, 'error.message') ?? data_get($event, 'message') ?? 'AI 流式响应返回错误。'), 0, 300);

            return;
        }
        if (isset($event['usage']) && is_array($event['usage'])) {
            $this->state['usage'] = $event['usage'];
        }
        if (isset($event['message']) && is_array($event['message'])) {
            // 部分 Anthropic 兼容接口返回完整消息事件，而非增量事件。
            $this->block($event['message']);
        }
        if ($this->protocol === 'anthropic' || $this->protocol === 'gemini') {
            $this->block($event['delta'] ?? $event);
        }

        if ($this->protocol === 'openai' && (isset($event['choices']) || isset($event['usage']) || isset($event['error']))) {
            $choice = $event['choices'][0] ?? null;
            if (!is_array($choice)) {
                return;
            }
            if (is_string($choice['finish_reason'] ?? null) && $choice['finish_reason'] !== '') {
                $this->state['finish'] = $choice['finish_reason'];
            }
            $wireChoice = $choice['delta'] ?? $choice['message'] ?? [];
            if (is_array($wireChoice) && isset($wireChoice['content']) && is_string($wireChoice['content'])) {
                $this->inlineThoughts($wireChoice['content']);
                unset($wireChoice['content']);
            }
            $this->block($wireChoice);
            if (isset($event['error'])) {
                $this->state['failure'] = mb_substr((string) (data_get($event, 'error.message') ?? 'AI 流式响应返回错误。'), 0, 300);
            }

            return;
        }
        if ($this->protocol === 'gemini') {
            $candidate = $event['candidates'][0] ?? null;
            if (is_array($candidate)) {
                if (is_string($candidate['finishReason'] ?? null)) {
                    $this->state['finish'] = $candidate['finishReason'];
                }
                foreach ((array) ($candidate['content']['parts'] ?? []) as $part) {
                    if (is_array($part)) {
                        $this->block($part);
                        if (isset($part['functionCall'])) {
                            $call = $part['functionCall'];
                            $this->state['calls'][] = ['id' => (string) ($part['id'] ?? 'call_'.count($this->state['calls'])), 'name' => (string) ($call['name'] ?? ''), 'arguments' => (string) json_encode($call['args'] ?? [], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)];
                        }
                    }
                }
            }
            if (isset($event['usageMetadata']) && is_array($event['usageMetadata'])) {
                $this->state['usage'] = ['prompt_tokens' => $event['usageMetadata']['promptTokenCount'] ?? 0, 'completion_tokens' => $event['usageMetadata']['candidatesTokenCount'] ?? 0, 'total_tokens' => $event['usageMetadata']['totalTokenCount'] ?? 0] + $event['usageMetadata'];
            }
        }
    }

    /** 处理单个内容块（展示刻意与服务商无关）。 */
    private function block(array $block): void
    {
        $type = (string) ($block['type'] ?? '');
        if ($type === 'content_block_start') {
            $this->block($block['content_block'] ?? []);
        }
        if ($type === 'content_block_delta') {
            $this->block($block['delta'] ?? []);
        }
        if ($type === 'message_delta') {
            if (is_string($block['delta']['stop_reason'] ?? null)) {
                $this->state['finish'] = $block['delta']['stop_reason'];
            }
            if (isset($block['usage']) && is_array($block['usage'])) {
                $this->state['usage'] = $block['usage'];
            }
        }
        if ($type === 'signature_delta') {
            return; // 服务商校验签名不是可读的思考内容。
        }
        if ($type === 'message_start' && isset($block['message']['usage'])) {
            $this->state['usage'] = $block['message']['usage'];
        }
        if (isset($block['thoughtSignature']) && !isset($block['text'])) {
            return;
        }
        if (in_array($type, ['thinking', 'reasoning', 'thought'], true) || ($block['thought'] ?? false) === true) {
            foreach (['thinking', 'reasoning_content', 'reasoning', 'content', 'text'] as $field) {
                if (is_string($block[$field] ?? null)) {
                    $this->state['reasoning'] .= $block[$field];
                }
            }
        } else {
            // 兼容 OpenAI 模型的行内 <think> 标记，但不把缩进的示例标签当真；
            // 同一载荷里忽略其它思考/正文别名，避免重复。
            if (isset($block['reasoning_content']) || isset($block['reasoning']) || isset($block['thinking'])) {
                foreach (['reasoning_content', 'reasoning', 'thinking'] as $field) {
                    if (is_string($block[$field] ?? null)) {
                        $this->state['reasoning'] .= $block[$field];
                    }
                }
            } else {
                $raw = $block['content'] ?? $block['text'] ?? '';
                if (is_string($raw)) {
                    $this->inlineThoughts($raw);
                }
            }
        }
        foreach (['tool_calls', 'function_call', 'functionCall'] as $field) {
            $batch = $block[$field] ?? null;
            if (is_array($batch) && isset($batch['name'])) {
                $this->addCall(count($this->state['calls']), $batch);
            } elseif (is_array($batch)) {
                foreach ($batch as $key => $call) {
                    if (!is_array($call)) continue;
                    if (!isset($call['name']) && $field !== 'tool_calls') continue;
                    $this->addCall((int) (is_int($key) ? $key : count($this->state['calls'])), $call);
                }
            }
        }
        // Anthropic 的 tool_use 块可能被拆成多个 JSON 增量。
        if ($type === 'tool_use' || $type === 'input_json_delta' || $type === 'server_tool_use') {
            $this->anthropicBlock($block);
        }
    }

    /** 行内思考标记可能跨多个 SSE 增量；其文本要与可见回复分开保存。 */
    private function inlineThoughts(string $chunk): void
    {
        if ($this->visibleMode === 'body') {
            $this->state['content'] .= $chunk;
            return;
        }
        $this->reasoningMode .= $chunk;
        if ($this->visibleMode === '') {
            $open = implode('', ['<', 't', 'h', 'i', 'n', 'k', '>']);
            if (strlen($this->reasoningMode) >= 7 && substr($this->reasoningMode, 0, 7) === $open) {
                $this->reasoningMode = strval(substr($this->reasoningMode, 7));
                if (str_starts_with($this->reasoningMode, "\n")) $this->reasoningMode = strval(substr($this->reasoningMode, 1));
                $this->visibleMode = 'thought';
            } elseif (strlen($this->reasoningMode) < 7 && str_starts_with($open, $this->reasoningMode)) {
                return; // 只暂存真实的标签前缀，不暂存整段回复。
            } else {
                $this->state['content'] .= $this->reasoningMode;
                $this->reasoningMode = '';
                $this->visibleMode = 'body';
                return;
            }
        }
        if ($this->visibleMode === 'thought') {
            if (str_contains($this->reasoningMode, '</think>')) {
                [$thought, $body] = explode('</think>', $this->reasoningMode, 2);
                $this->state['reasoning'] .= rtrim($thought);
                $this->state['content'] .= ltrim($body);
                $this->reasoningMode = '';
                $this->visibleMode = 'body';
            } elseif (preg_match('/<\/think>$|<\/thin$|<\/thi$|<\/th$|<\/t$/i', $this->reasoningMode) === 1) {
                return; // 保留尚未接收完整的结束标记，继续缓冲。
            } else {
                $this->state['reasoning'] .= $this->reasoningMode;
                $this->reasoningMode = '';
            }
        }
    }

    private function anthropicBlock(array $block): void
    {
        $index = (int) ($block['index'] ?? max(0, count($this->state['calls']) - 1));
        if (($block['type'] ?? '') === 'tool_use' || ($block['type'] ?? '') === 'server_tool_use') {
            $this->state['calls'][$index] = ['id' => (string) ($block['id'] ?? 'call_'.$index), 'name' => (string) ($block['name'] ?? ''), 'arguments' => ''];
            if (is_array($block['input'] ?? null) && $block['input'] !== []) {
                $this->state['calls'][$index]['arguments'] = json_encode($block['input'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
            }
        }
        if (($block['type'] ?? '') === 'input_json_delta' && isset($this->state['calls'][$index]) && is_string($block['partial_json'] ?? null)) {
            $this->state['calls'][$index]['arguments'] .= $block['partial_json'];
        }
    }

    /** ID/name can arrive once, arguments can be split over arbitrarily many chunks, including UTF-8. */
    private function addCall(int $fallbackIndex, array $call): void
    {
        $index = is_int($call['index'] ?? null) ? $call['index'] : $fallbackIndex;
        $this->identifiedSlots[$index] ??= ['id' => '', 'name' => '', 'arguments' => ''];
        $this->state['calls'][$index] ??= ['id' => '', 'name' => '', 'arguments' => ''];
        // 续帧的 id/name 可能是 null、空串或重复名称；只有索引一致才算同一调用，绝不是替换。
        if (is_string($call['id'] ?? null) && $call['id'] !== '') {
            $this->state['calls'][$index]['id'] = $call['id'];
        }
        $function = $call['function'] ?? $call;
        if (is_array($function)) {
            if (is_string($function['name'] ?? null) && $function['name'] !== '') {
                if ($this->state['calls'][$index]['name'] === '') $this->state['calls'][$index]['name'] = $function['name'];
                elseif ($this->state['calls'][$index]['name'] !== $function['name']) $this->state['calls'][$index]['name'] .= $function['name'];
            }
            $arguments = $function['arguments'] ?? null;
            if (is_string($arguments)) {
                $this->state['calls'][$index]['arguments'] .= $arguments;
            } elseif (is_array($arguments)) {
                $this->state['calls'][$index]['arguments'] .= json_encode($arguments, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
            }
        }
    }

    /** @return array{content: string, reasoning: string, tool_calls: list<array{id: string, name: string, arguments: string}>, finish: ?string, usage: array<string,mixed>, truncated: bool} */
    public function result(): array
    {
        if ($this->jsonBuffer !== '') {
            $this->line($this->jsonBuffer);
            $this->jsonBuffer = '';
        }
        if ($this->reasoningMode !== '') {
            if ($this->visibleMode === 'thought') {
                $this->state['reasoning'] .= $this->reasoningMode;
            } else {
                $this->state['content'] .= $this->reasoningMode;
            }
            $this->reasoningMode = '';
        }
        if ($this->state['failure'] !== null) {
            throw new RuntimeException('AI 返回错误：'.$this->state['failure']);
        }
        if ($this->state['malformed'] > 0) {
            throw new RuntimeException('AI 返回了无法解析的响应，请重试或检查兼容接口配置。');
        }
        $calls = [];
        foreach ($this->state['calls'] as $index => $call) {
            $origin = $this->identifiedSlots[$index] ?? [];
            if ($call['name'] === '' && isset($origin['name']) && $origin['id'] !== '') {
                $call = array_merge($call, $origin, ['id' => $call['id'] === '' ? $origin['id'] : $call['id']]);
            }
            // 无名片段无法执行：网关有时在真实调用之外多发的空壳调用（只有 id/type、没有函数名）；
            // 丢弃它可保留真正的调用，避免整轮失败，与空 tool_calls 数组的处理一致。
            if ($call['name'] === '') {
                continue;
            }
            if (trim($call['arguments']) === '') {
                $call['arguments'] = '{}';
            }
            if ($call['id'] === '') {
                $call['id'] = 'call_'.count($calls).'_'.bin2hex(random_bytes(6));
            }
            $call['stream_index'] = $index;
            $calls[] = $call;
        }
        return [
            'content' => $this->state['content'],
            'reasoning' => $this->state['reasoning'],
            'tool_calls' => $calls,
            'finish' => $this->state['finish'],
            'usage' => $this->state['usage'],
            'truncated' => in_array($this->state['finish'], ['length', 'max_tokens', 'MAX_TOKENS'], true),
        ];
    }
}
