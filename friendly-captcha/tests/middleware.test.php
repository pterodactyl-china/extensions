<?php

declare(strict_types=1);

// Friendly Captcha 校验：成功/无效/服务不可达(fail-open)/缺字段。
require __DIR__.'/../../.panel/vendor/autoload.php';
spl_autoload_register(static function (string $class): void {
    if (str_starts_with($class, 'FriendlyCaptcha\\')) {
        $file = __DIR__.'/../src/'.str_replace('\\', '/', substr($class, strlen('FriendlyCaptcha\\'))).'.php';
        if (is_file($file)) require $file;
    }
});

use FriendlyCaptcha\Http\Middleware\VerifyFriendlyCaptcha;
use GuzzleHttp\Client;
use GuzzleHttp\Handler\MockHandler;
use GuzzleHttp\HandlerStack;
use GuzzleHttp\Psr7\Response;

$rc = new ReflectionClass(VerifyFriendlyCaptcha::class);
$verify = $rc->getMethod('verify');
$verify->setAccessible(true);
$clientProp = $rc->getProperty('client');
$clientProp->setAccessible(true);

// 绕过构造器，只注入测试用 Guzzle Client（校验逻辑不依赖 dispatcher/extensions）。
$make = static function (array $responses) use ($rc, $clientProp): object {
    $instance = $rc->newInstanceWithoutConstructor();
    $mock = new MockHandler($responses);
    $clientProp->setValue($instance, new Client(['handler' => HandlerStack::create($mock)]));
    return $instance;
};

// 1) 校验成功
$mw = $make([new Response(200, [], json_encode(['success' => true]))]);
if ($verify->invoke($mw, 'site', 'key', 'solution', 'global') !== true) throw new RuntimeException('success 应为 true');

// 2) 解算无效
$mw = $make([new Response(200, [], json_encode(['success' => false]))]);
if ($verify->invoke($mw, 'site', 'key', 'solution', 'global') !== false) throw new RuntimeException('invalid 应为 false');

// 3) 服务不可达 → fail-open（null）
$mw = $make([new Response(500, [], 'server error')]);
if ($verify->invoke($mw, 'site', 'key', 'solution', 'global') !== null) throw new RuntimeException('500 应 fail-open');

// 4) 缺字段 → false
$mw = $make([]);
if ($verify->invoke($mw, '', 'key', '', 'global') !== false) throw new RuntimeException('缺字段应为 false');

echo "Friendly Captcha middleware: passed.\n";
