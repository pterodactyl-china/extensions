<?php

declare(strict_types=1);
// Read-only transport fault made by the bundled fixture, not a live server query.
require __DIR__.'/../../.panel/vendor/autoload.php';
require __DIR__.'/../src/Services/ToolText.php';
require __DIR__.'/../src/Services/ToolCall.php';
use AiAssistant\Services\ToolText;
$defs=[['type'=>'function','function'=>['name'=>'list_dir']],['type'=>'function','function'=>['name'=>'grep']]];
$saved=file_get_contents(__DIR__.'/fixtures/relay.txt');
$wire=str_replace([chr(239).chr(189).chr(156), '｜'], '|', $saved);
$seen=ToolText::tokenize($wire)[0];
if(count($seen)!==12) throw new RuntimeException('Unexpected wire token count');
$normalized=ToolText::cleanMarkup($wire);
if ($normalized !== '') throw new RuntimeException('Unexpected markup fragments in reply');
$calls=ToolText::calls($wire,$defs);
if(count($calls)!==2 || $calls[1]['name']!=='grep' || !str_contains($calls[1]['arguments'],'"pattern":"version|build|Version"')) throw new RuntimeException('Named argument values must not become calls');
if(ToolText::calls($wire,[])!==[] ) throw new RuntimeException('Empty server toolset must reject protocol calls');
echo "DSML values remain data, not calls: passed.\n";
