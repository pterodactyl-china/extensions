<?php

declare(strict_types=1);

namespace AiAssistant\Services;

/** Boundaries for text supplied to the model, independent of the caller's claimed role. */
class PromptInput
{
    public const USER_OPEN = '<user_input>';

    /** Wrap user-authored text as data; user-controlled fragments cannot close the envelope. */
    public function untrusted(string $text): string
    {
        // Valid tags cannot be re-opened from inside this envelope. Do not modify ordinary
        // diagnostic text containing angle brackets unless it looks like our boundary.
        $safe = preg_replace(
            '~[<\[]\s*(/?)\s*(user_input|tool_result|server_log|server_files|server_dirs|system)\s*[>\]]~iu',
            '($1$2)',
            $text,
        ) ?? $text;

        return self::USER_OPEN."\n".$safe."\n</user_input>";
    }

    /** User conversation blocks only, not system instructions or role labels under data. */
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
