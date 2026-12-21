<?php
// Offline edge cases: explicit directory scope and native function markup.
require __DIR__.'/../../.panel/vendor/autoload.php';
require __DIR__.'/../src/Services/Guard.php';
require __DIR__.'/../src/Services/AiSettings.php';
require __DIR__.'/../src/Services/Tools.php';
final class PrivateSettingsProbe extends AiAssistant\Services\AiSettings {
    public array $values;
    public function __construct(array $values) { $this->values = $values; }
    public function get(string $k, mixed $fallback=null): mixed { return $this->values[$k] ?? $fallback; }
    public function number(string $k, int|float $fallback=0): int|float { return $this->values[$k] ?? $fallback; }
}
final class ListProbe implements Pterodactyl\Contracts\Files\ListsDirectories {
    public array $paths = [];
    public function list(Pterodactyl\Models\Server $server, string $directory = '/'): array {
        $this->paths[] = $directory;
        return [['name'=>'server.properties','is_file'=>true,'size'=>30],['name'=>'.env','is_file'=>true,'size'=>12],['name'=>'id_rsa','is_file'=>true,'size'=>42],['name'=>'world','is_file'=>false],['name'=>'plugins','is_file'=>false],['name'=>'.git','is_file'=>false],['name'=>'secrets','is_file'=>false]];
    }
}
$app = new Illuminate\Container\Container();
Illuminate\Container\Container::setInstance($app);
$app->instance(Pterodactyl\Contracts\Files\ListsDirectories::class, new ListProbe());
$list = app(Pterodactyl\Contracts\Files\ListsDirectories::class);
$server = (new ReflectionClass(Pterodactyl\Models\Server::class))->newInstanceWithoutConstructor();
foreach (['*' => true, '.' => false, 'plugins' => false] as $scope => $rootList) {
    $guard = new AiAssistant\Services\Guard(new PrivateSettingsProbe(['file_read_dirs'=>$scope, 'command_mode'=>'all']));
    $tools = new AiAssistant\Services\Tools($guard);
    $output = $tools->run('list_dir', ['path'=>'.'], $server, 24000);
    echo json_encode(['scope'=>$scope, 'output'=>$output], JSON_UNESCAPED_UNICODE),PHP_EOL;
    if (($output['ok'] ?? null) !== $rootList || ($rootList && (!str_contains($output['content'], 'server.properties') || str_contains($output['content'], '.env') || str_contains($output['content'], 'id_rsa') || str_contains($output['content'], '.git/') || str_contains($output['content'], 'secrets/')))) {
        throw new RuntimeException('Incorrect root enumeration or sensitive directory exposed for scope '.$scope.': '.json_encode($output,JSON_UNESCAPED_UNICODE));
    }
    if ($rootList && end($list->paths) !== '') throw new RuntimeException('Root not sent to SDK');
    echo json_encode(['scope'=>$scope,'listing'=>$output['content']],JSON_UNESCAPED_UNICODE),PHP_EOL;
}
$guard = new AiAssistant\Services\Guard(new PrivateSettingsProbe(['file_read_dirs'=>'*', 'command_mode'=>'all']));
$tools = new AiAssistant\Services\Tools($guard);
// Secret-pattern folder names are intentionally conservative; ordinary directory and
// explicit root-relative paths are covered instead.
$output = $tools->run('list_dir',['path'=>'plugins'],$server,24000);
if (!$output['ok'] || !str_contains($list->paths[count($list->paths)-1],'plugins')) throw new RuntimeException('Explicit normal directory should be listed');
$output = $tools->run('list_dir',['path'=>'.key'],$server,24000);
if ($output['ok']) throw new RuntimeException('A literal secret-like name must not be mistakenly auto-listed'); // It is ambiguous with a .key filename
foreach (['.git','.ssh','server.key','id_rsa'] as $blocked) {
    $check = $tools->run('list_dir',['path'=>'children/'.$blocked],$server,24000);
    if ($check['ok']) throw new RuntimeException('Protected directory allowed: '.$blocked.' '.json_encode($check,JSON_UNESCAPED_UNICODE));
}
$dot = $tools->run('list_dir',['path'=>'./plugins'],$server,24000);
if (!$dot['ok'] || !str_contains($dot['content'],'server.properties')) throw new RuntimeException('Root-relative regular directory rejected');
echo "Directory scope edge cases passed.\n";
