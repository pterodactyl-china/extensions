<?php

declare(strict_types=1);
require __DIR__.'/../../.panel/vendor/autoload.php';
require __DIR__.'/../src/Services/ToolText.php';
use AiAssistant\Services\ToolText;
function verifyCase(bool $ok,string $message):void{if(!$ok)throw new RuntimeException($message);}
$wire = file_get_contents(__DIR__.'/fixtures/relay.txt'); // Captured mixed-width bars mean the same protocol.
$raw = str_replace(chr(239).chr(189).chr(156), '|', $wire); // Normalized stored value.
echo 'markup=',json_encode(ToolText::isMarkup($raw)),' calls=',json_encode(ToolText::calls($raw,[['function'=>['name'=>'list_dir']],['function'=>['name'=>'grep']]]),JSON_UNESCAPED_UNICODE),PHP_EOL;

    $defs=[['function'=>['name'=>'list_dir']],['function'=>['name'=>'read_file']],['function'=>['name'=>'grep']],['function'=>['name'=>'web_search']]];
    $found=ToolText::calls($raw,$defs);
    verifyCase(count($found)===2,'two calls in source order: '.json_encode($found,JSON_UNESCAPED_UNICODE));
    verifyCase($found[0]['name']==='list_dir'&&json_decode($found[0]['arguments'],true)===['path'=>'Pal/Saved/Config/LinuxServer'],'list_dir path: '.json_encode($found[0],JSON_UNESCAPED_UNICODE));
    verifyCase($found[1]['name']==='grep'&&json_decode($found[1]['arguments'],true)===['pattern'=>'version|build|Version','path'=>'Manifest_DebugFiles_Linux.txt'],'grep regex and path: '.json_encode($found[1],JSON_UNESCAPED_UNICODE));
    verifyCase(!str_contains(ToolText::cleanMarkup($raw),'DSML')&&!str_contains(ToolText::cleanMarkup($raw),'invoke'),'protocol not shown: '.ToolText::cleanMarkup($raw));
$single='<|DSML|calls><|DSML|invoke name="list_dir"><|DSML|parameter name="path" string="true">config</|DSML|parameter></|DSML|invoke></|DSML|calls>';
verifyCase(count(ToolText::calls($single,$defs))===1,'single-pipe wrapper');
verifyCase(ToolText::calls($single,[])===[],'disabled tools');
verifyCase(ToolText::calls('ordinary text',$defs)===[],'ordinary text');
verifyCase(ToolText::cleanMarkup('普通正文 <3')==='普通正文 <3','angle bracket not changed');
// Some relays drop the DSML bars entirely; the leftover <invoke>/<parameter> tags must never
// reach the user as a final answer, while ordinary prose before them is preserved.
$bare = "我先看一下服务器目录，确认版本信息来源。\n<invoke name=\"list_dir\">\n<parameter name=\"path\"></parameter>\n</invoke>";
verifyCase(ToolText::isMarkup($bare),'bare invoke tags are protocol');
verifyCase(ToolText::cleanMarkup($bare)==='我先看一下服务器目录，确认版本信息来源。','bare invoke tags removed from answer: '.ToolText::cleanMarkup($bare));
$broken=['<|calls><|invoke name="list_dir"><|parameter name="path">config','<|calls><|invoke name="list_dir"><|parameter name="path">x</|parameter></|invoke>','<|calls><|invoke name="list_dir"><|parameter name="path">x</|invoke></|calls>','<|calls><|invoke name="list_dir"><|parameter name="path">x</|parameter><|invoke name="grep"><|parameter name="pattern">y</|parameter></|invoke></|invoke></|calls>','<|calls><|invoke name="list_dir"><|parameter name="path">x</|parameter><|parameter name="path">y</|parameter></|invoke></|calls>'];
foreach($broken as $b){verifyCase(ToolText::calls($b,$defs)===[],'invalid/nested/repeated argument/truncated call should not execute: '.json_encode($b));verifyCase(!str_contains(ToolText::cleanMarkup($b),'DSML'),'DSML must not appear in raw output');}
echo "Verified normalized DSML boundaries: passed.\n";
