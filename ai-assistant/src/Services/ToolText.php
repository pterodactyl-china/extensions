<?php

declare(strict_types=1);

namespace AiAssistant\Services;

/**
 * 归一化把 DSML 写进正文的兼容接口：只解析调用元数据，
 * 执行边界仍由现有 ToolCall 结构与工具白名单决定。
 */
final class ToolText
{
    /** 查找前先归一化全角竖线与省略号。 */
    private static function normalized(string $text): string
    {
        return str_replace(chr(239).chr(189).chr(156), '|', $text);
    }

    public static function isMarkup(string $text): bool
    {
        $text = self::normalized($text);
        if (str_contains($text, '<||DSML||') || str_contains($text, '<|DSML|')) return true;

        // 裸 <invoke>/<tool_call> 只在带函数名且成对出现时才算工具协议；
        // 正文里提到这类标签（例如解释说明）不应被当成工具调用。
        if (preg_match('/<\/?(?:invoke|tool_call|function_call)\b[^>]*\bname\s*=\s*["\'][^"\']+["\'][^>]*>/i', $text) !== 1) return false;
        return preg_match('/<\/?(?:invoke|tool_call|function_call|calls|parameter)\b[^>]*>/i', $text) === 1;
    }

    /**
     * 完整的工具调用以 invoke 起始，可位于 `calls` 内；
     * 内层标签只在其直接父标签内收集，畸形/截断的调用绝不部分执行，
     * 参数值中的字符串一律当数据传递。
     */
    public static function tokenize(string $raw): array
    {
        $text = self::normalized($raw);
        $pos = 0;
        $len = strlen($text);
        $tags = [];
        $textOnly = '';
        while ($pos < $len) {
            $lt = strpos($text, '<', $pos);
            if ($lt === false) { $textOnly .= substr($text, $pos); break; }
            $textOnly .= substr($text, $pos, $lt - $pos);
            $gt = strpos($text, '>', $lt + 1);
            if ($gt === false) { $textOnly .= substr($text, $lt); break; }
            $head = trim(substr($text, $lt + 1, $gt - $lt - 1));
            $close = str_starts_with($head, '/');
            if ($close) $head = ltrim(substr($head, 1));
            $head = ltrim($head, '| ');
            if (str_starts_with(strtoupper($head), 'DSML')) $head = ltrim(substr($head, 4), '| ');
            $name = '';
            for ($i = 0; $i < strlen($head) && ctype_alpha($head[$i]); $i++) $name .= $head[$i];
            $kind = strtolower($name);
            if (in_array($kind, ['calls', 'invoke', 'parameter', 'tool_call', 'function_call'], true)) {
                $attrs = trim(substr($head, strlen($name)), '| ');
                $tags[] = ['name' => $kind, 'attrs' => $attrs, 'open' => $lt, 'after' => $gt + 1, 'close' => $close, 'prefix' => $textOnly, 'head' => $head];
                $textOnly = '';
                $pos = $gt + 1;
            } else { $textOnly .= '<'; $pos = $lt + 1; }
        }
        return [$tags, $textOnly];
    }

    /** @return list<array{id:string,name:string,arguments:string}> */
    public static function calls(string $text, array $definitions): array
    {
        $calls = [];
        if (!self::isMarkup($text)) return $calls;
        [$tags] = self::tokenize($text);
        $count = count($tags);
        if (count($definitions) === 0) return [];
        for ($i = 0; $i < $count; $i++) {
            if ($tags[$i]['close']) continue;
            $kind = $tags[$i]['name'];
            if ($kind === 'calls') {
                $allowed = ['invoke', 'tool_call', 'function_call'];
                for ($j = $i + 1; $j < $count && !$tags[$j]['close']; $j++) {
                    $child = $tags[$j];
                    if (!in_array($child['name'], $allowed, true)) break;
                                        $name = self::getAttr($child['attrs']);
                    if ($name === null) break;
                    $params = [];
                    $endInvocation = false;
                    $next = $j + 1;
                    while ($next < $count && $tags[$next]['name'] === 'parameter' && !$tags[$next]['close']) {
                        $key = self::getAttr($tags[$next]['attrs']);
                        $close = $next + 1;
                        $valueStart = $tags[$next]['after'];
                        if ($key === null || $close >= $count || $tags[$close]['name'] !== 'parameter' || !$tags[$close]['close']) break 2;
                        $params[$key] = trim(substr($text, $valueStart, $tags[$close]['open'] - $valueStart));
                        $next += 2;
                    }
                    if ($params === [] || !self::allowed($name, $definitions)) break;
                    $j = $next;
                    if ($j >= $count || $tags[$j]['name'] !== $child['name'] || !$tags[$j]['close']) break;
                    $calls[] = ['id' => 'text-call-' . count($calls), 'name' => $name, 'arguments' => json_encode($params, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)];
                }
            } elseif ($kind === 'invoke' || $kind === 'tool_call' || $kind === 'function_call') {
                $wrap = $i;
                if ($kind === 'invoke' && $wrap + 1 < $count && $tags[$wrap + 1]['name'] === 'parameter' && strpos($tags[$wrap + 1]['attrs'], 'name="') !== false) { $i++; $kind = 'parameter'; continue; }
                $name = self::getAttr($tags[$i]['attrs']);
                if ($name === null || !self::allowed($name, $definitions)) continue;
                $params = [];
                for ($j = $i + 1; $j < $count && $tags[$j]['name'] === 'parameter'; $j += 2) {
                    $close = $j + 1;
                    $key = self::getAttr($tags[$j]['attrs']);
                    if ($close >= $count || !$tags[$close]['close'] || $tags[$close]['name'] !== 'parameter' || $tags[$j]['close'] || $key === null) break;
                    $valueStart = $tags[$j]['after'];
                    $params[$key] = trim(substr($text, $valueStart, $tags[$close]['open'] - $valueStart));
                }
                if ($params !== []) $calls[] = ['id' => 'text-call-' . count($calls), 'name' => $name, 'arguments' => json_encode($params, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)];
            }
        }
        return $calls;
    }

    public static function isExample(string $text): bool
    {
        return str_contains($text, '```text') || str_contains($text, "```\n");
    }

    /** 对聊天隐藏协议标记；绝不暴露截断的不完整标记。 */
    public static function cleanMarkup(string $text): string
    {
        $text = self::normalized($text);
        if (!self::isMarkup($text)) return $text;
        $cursor = 0;
        $output = '';
        while ($cursor < strlen($text)) {
            $start = self::findNext($text, $cursor);
            if ($start === null) { $output .= substr($text, $cursor); break; }
            $output .= substr($text, $cursor, $start - $cursor);
            $close = self::skipBlock($text, $start);
            $cursor = $close;
        }
        // 若只剩不完整标签，丢弃剩余的协议文本。
        if (self::isMarkup($output)) return '';
        return trim($output);
    }

    private static function findNext(string $text, int $offset): ?int
    {
        $found = null;

        foreach (['<|DSML|', '<||DSML||', '<|calls', '<|invoke', '<|parameter', '<|tool_call', '<|function_call', '<||calls', '<||invoke', '<||parameter'] as $needle) {
            $at = strpos($text, $needle, $offset);

            if ($at !== false && ($found === null || $at < $found)) {
                $found = $at;
            }
        }

        // 兼容接口有时去掉竖线，只留下 <invoke ...>、<parameter ...>、</invoke>。
        if (preg_match('/<\/?(?:invoke|parameter|tool_call|function_call|calls)\b[^>]*>/i', $text, $hit, PREG_OFFSET_CAPTURE, $offset) === 1) {
            $at = $hit[0][1];

            if ($found === null || $at < $found) {
                $found = $at;
            }
        }

        return $found;
    }

    private static function skipBlock(string $text, int $start): int
    {
        [$tags] = self::tokenize(substr($text, $start));
        foreach ($tags as $tag) {
            if ($tag['name'] === 'calls' && $tag['close']) return $start + $tag['after'];
        }
        foreach ($tags as $tag) {
            if (($tag['name'] === 'invoke' || $tag['name'] === 'tool_call') && $tag['close']) return $start + $tag['after'];
        }

        // 无竖线的 <invoke ...>...</invoke>：tokenize 认不出，直接找同名闭合标签。
        if (preg_match('/^<\s*(invoke|tool_call|function_call|calls)\b[^>]*>/i', substr($text, $start), $open) === 1) {
            if (preg_match('/<\/\s*'.preg_quote($open[1], '/').'\s*>/i', $text, $close, PREG_OFFSET_CAPTURE, $start + strlen($open[0])) === 1) {
                return $close[0][1] + strlen($close[0][0]);
            }
        }

        // 没有闭合标记时不泄漏残缺协议文本，剩余内容留给回退处理。
        return strlen($text);
    }

    private static function getAttr(string $attributes): ?string
    {
        $parts = explode('"', $attributes);
        if (count($parts) >= 2 && trim($parts[0]) === 'name=') return preg_replace('/[^a-z_0-9-]/i', '', $parts[1]);
        return null;
    }

    private static function attribute(string $header, string $wanted): ?string
    {
        if (preg_match('/\bname="([a-zA-Z0-9_-]+)"/', $header, $hit) === 1) return $hit[1];
        return null;
    }

    private static function allowed(string $name, array $definitions): bool
    {
        foreach ($definitions as $definition) {
            if (($definition['function']['name'] ?? '') === $name) return true;
        }
        return false;
    }
}
