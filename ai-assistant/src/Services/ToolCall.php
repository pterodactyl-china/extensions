<?php

declare(strict_types=1);

namespace AiAssistant\Services;

use RuntimeException;

/** Validates the complete function call before dispatching it. Invalid JSON is a model error, never an empty-argument call. */
final class ToolCall
{
    /**
     * @param  list<array<string, mixed>>  $definitions
     * @return array<string, mixed>
     */
    public static function decode(array $call, array $definitions): array
    {
        $name = $call['name'] ?? '';
        $schema = null;
        foreach ($definitions as $definition) {
            if (($definition['function']['name'] ?? '') === $name) {
                $schema = $definition['function']['parameters'] ?? [];
                break;
            }
        }
        if (!is_array($schema)) {
            throw new RuntimeException('模型请求了未开放的工具，未执行。');
        }
        try {
            $args = json_decode((string) ($call['arguments'] ?? ''), true, 32, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new RuntimeException('工具参数不是完整的 JSON，未执行，请重试。');
        }
        if (!is_array($args) || array_is_list($args) && $args !== []) {
            throw new RuntimeException('工具参数必须是 JSON 对象，未执行。');
        }
        foreach ((array) ($schema['required'] ?? []) as $key) {
            if (!array_key_exists($key, $args)) {
                throw new RuntimeException('工具缺少必填参数，未执行。');
            }
        }
        foreach ((array) ($schema['properties'] ?? []) as $key => $property) {
            if (!array_key_exists($key, $args)) {
                continue;
            }
            $valid = match ($property['type'] ?? null) {
                'string' => is_string($args[$key]),
                'integer' => is_int($args[$key]) && $args[$key] >= ($property['minimum'] ?? PHP_INT_MIN),
                'boolean' => is_bool($args[$key]),
                default => true,
            };
            if (!$valid) {
                throw new RuntimeException("工具参数 {$key} 类型不正确，未执行。");
            }
        }

        return $args;
    }
}
