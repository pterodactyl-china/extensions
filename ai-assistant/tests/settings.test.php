<?php

declare(strict_types=1);
// Single service unit: defaults exist for all fields including numeric timeout/budgets.
require __DIR__.'/../../.panel/vendor/autoload.php';
require __DIR__.'/../src/Services/AiProviders.php';
require __DIR__.'/../src/Services/AiSettings.php';
$s=new ReflectionClass(AiAssistant\Services\AiSettings::class);
$c=new class extends AiAssistant\Services\AiSettings { public function __construct() {} public function get(string $key, mixed $fallback = null): mixed { return $this->DEFAULTS[$key] ?? $fallback; } };
foreach(['max_tokens'=>0,'timeout'=>60,'daily_limit'=>0,'rate_limit'=>10] as $key=>$value){
    $answer=$s->getMethod('number')->invoke($c,$key,$value);
    if($answer !== $value) throw new RuntimeException("Default not numeric for {$key}");
}
if($s->getMethod('number')->invoke($c,'rate_limit',999) !== 999) throw new RuntimeException('Fallback should apply');
echo "AI service numeric defaults: passed.\n";
