<?php

declare(strict_types=1);
// A downed node during a text-tool round must not keep enumerating the same files.
putenv('AIA_TEST_DSML=1');
putenv('AIA_TEST_NODE_DOWN=1');
try {
    require __DIR__.'/controller.test.php';
} catch (RuntimeException $failure) {
    echo 'fixture detail: ',$failure->getMessage(),"\n";
    $fixtureRoot = Illuminate\Support\Facades\Http::getFacadeRoot();
    $fixture = new ReflectionProperty($fixtureRoot, 'recorded');
    $recorded = $fixture->getValue($fixtureRoot);
    echo 'recorded: ', count($recorded), ' of ', json_encode(array_keys($recorded)), PHP_EOL;

    exit(1);
}
