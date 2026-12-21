<?php

declare(strict_types=1);

namespace AiAssistant\Services;

/** 为交给模型的文本划定边界，与调用者自称的角色无关。 */
class PromptInput
{
    public const USER_OPEN = '<user_input>';

    /** 把用户文本当数据包裹；用户可控片段无法闭合该边界。 */
    public function untrusted(string $text): string
    {
        // 合法标签无法从边界内部重新打开；普通含尖括号的诊断文本保持原样，除非形似本边界标记。
        $safe = preg_replace(
            '~[<\[]\s*(/?)\s*(user_input|tool_result|server_log|server_files|server_dirs|system)\s*[>\]]~iu',
            '($1$2)',
            $text,
        ) ?? $text;

        return self::USER_OPEN."\n".$safe."\n</user_input>";
    }

    /** 只认用户对话块，不把系统指令或数据里的角色标签算作用户提示。 */
    public function hasUserPrompt(array $messages): bool
    {
        foreach ($messages as $message) {
            if (($message['role'] ?? '') === 'user' && str_starts_with(ltrim((string) ($message['content'] ?? '')), self::USER_OPEN)) {
                return true;
            }
        }

        return false;
    }
}
