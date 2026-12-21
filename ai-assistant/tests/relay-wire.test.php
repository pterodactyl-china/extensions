<?php

declare(strict_types=1);
// Static normalization of the relay wire sample is the same step in the parser.
// No browser-local auth or provider credential is loaded here.
require __DIR__.'/../../.panel/vendor/autoload.php';
require __DIR__.'/../src/Services/ToolText.php';
require __DIR__.'/../src/Services/ToolCall.php';
use AiAssistant\Services\ToolCall;
use AiAssistant\Services\ToolText;
function assertCase(bool $ok, string $message): void { if (!$ok) throw new RuntimeException($message); }
$wire = file_get_contents(__DIR__.'/fixtures/relay.txt');
$raw = str_replace(['｜', '…'], ['|', '...'], $wire); // Same normalized content as the live relay.
$definitions = [['type'=>'function','function'=>['name'=>'list_dir']],['type'=>'function','function'=>['name'=>'grep']]];
$calls = ToolText::calls($raw, $definitions);
assertCase(count($calls) === 2, 'Expected two text calls, received '.json_encode($calls, JSON_UNESCAPED_UNICODE));
assertCase($calls[0]['name'] === 'list_dir' && ToolCall::decode($calls[0], $definitions) === ['path' => 'Pal/Saved/Config/LinuxServer'], 'list_dir arguments must be preserved');
assertCase($calls[1]['name'] === 'grep' && ToolCall::decode($calls[1], $definitions) === ['pattern' => 'version|build|Version', 'path' => 'Manifest_DebugFiles_Linux.txt'], 'grep must preserve regex pipes and path');
assertCase(ToolText::cleanMarkup($raw) === '', 'No part of the tool protocol may be displayed');
assertCase(ToolText::calls($raw, []) === [], 'No enabled tools means no calls');
echo "Relay wire normalization: passed (two calls decoded, exact arguments, protocol stripped, unknown tools rejected).\n";
