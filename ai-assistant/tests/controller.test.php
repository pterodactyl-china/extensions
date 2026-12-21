<?php

declare(strict_types=1);

// Full controller round trips against local fake provider/read contracts. No application
// database, live server, or provider credential is accessed by this fixture.
require __DIR__.'/../../.panel/vendor/autoload.php';
spl_autoload_register(static function (string $class): void {
    if (str_starts_with($class, 'AiAssistant\\')) {
        $file = __DIR__.'/../src/'.str_replace('\\', '/', substr($class, strlen('AiAssistant\\'))).'.php';
        if (is_file($file)) require $file;
    }
});

use AiAssistant\Http\Controllers\AssistantController;
use AiAssistant\Services\AiClient;
use AiAssistant\Services\AiSettings;
use AiAssistant\Services\ChatStream;
use AiAssistant\Services\CreditCharge;
use AiAssistant\Services\Guard;
use AiAssistant\Services\ProposalStore;
use AiAssistant\Services\PromptGuard;
use Illuminate\Cache\ArrayStore;
use Illuminate\Cache\Repository;
use Illuminate\Container\Container;
use Illuminate\Filesystem\Filesystem;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Facade;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Pterodactyl\Enum\Permissions;
use Pterodactyl\Models\Server;
use Pterodactyl\Models\User;

$app = new Container();
Container::setInstance($app);
$app->instance('cache', new Repository(new ArrayStore()));
$app->instance('http', new \Illuminate\Http\Client\Factory());
Facade::clearResolvedInstances();
Facade::setFacadeApplication($app);
$app->instance('files', new Filesystem());
$app->instance('validator', new class {
    public array $input = [];
    public function make(array $data, array $rules): object {
        $this->input = $data;
        $failures = [];
        foreach ($rules as $key => $constraints) {
            if (str_contains($key, '*.')) {
                $parent = explode('.', $key)[0];
                $leaf = explode('.', $key)[1];
                foreach ((array) ($data[$parent] ?? []) as $value) {
                    if (is_array($value) && in_array('string', (array) $constraints, true) && is_array($value[$leaf] ?? null)) $failures[$key][] = 'type';
                }
                continue;
            }
            if (is_array($data[$key] ?? null) && in_array('string', (array) $constraints, true)) $failures[$key] = ['类型错误'];
            if (isset($data[$key]) && in_array('array', (array) $constraints, true) && !is_array($data[$key])) $failures[$key] = ['类型错误'];
            if (!isset($data[$key]) && (is_string($constraints) ? str_contains($constraints,'required') : in_array('required', $constraints, true))) $failures[$key] = ['必填'];
        }
        $input = $data;
        return new class($failures, $input) {
            public function __construct(public array $failures, public array $input) {}
            public function fails(): bool { return $this->failures !== []; }
            public function validated(): array { return $this->input; }
            public function errors(): object { return new class($this->failures) { public function __construct(public array $list) {} public function toArray(): array { return $this->list; } }; }
        };
    }
});
$config = new class { public array $values = ['app.debug'=>false,'ai'=>[],'ext.ai-assistant'=>[]]; public function get(string $key, mixed $fallback=null): mixed { return $this->values[$key] ?? $fallback; } };
$app->instance('config', $config);
Carbon::setTestNow(Carbon::parse('2026-12-20 22:30:00'));
Str::createUuidsUsingSequence(array_map(static fn (int $i): string => '00000000-0000-4000-8000-'.str_pad((string) $i, 12, '0', STR_PAD_LEFT), range(1,80)));

Http::fake(static function ($request) {
    if (getenv('AIA_TEST_PLAIN_FALLBACK') === '1' && !isset($request->data()['tools']) && ($request->data()['stream'] ?? null) === false) {
        return Http::response(['choices'=>[['message'=>['role'=>'assistant','content'=>'携带目录的纯文本回落回答'],'finish_reason'=>'stop']],'usage'=>['prompt_tokens'=>8,'completion_tokens'=>4,'total_tokens'=>12]],200);
    }
    $messages = $request->data()['messages'] ?? [];
    $hadTool = count(array_filter($messages, static fn (array $m): bool => ($m['role'] ?? '') === 'tool')) > 0;
    $hasTools = isset($request->data()['tools']);
    $chunks = [];
    if (!$hadTool && $hasTools && getenv('AIA_TEST_DSML') === '1') {
        $wrap = static fn (string $tag, string $body = ''): string => '<||DSML||' . $tag . '>' . "\n" . $body . '</||DSML||' . $tag . '>' . "\n";
        $argument = static fn (string $key, string $value): string => '<||DSML||parameter name="' . $key . '" string="true">' . $value . '</||DSML||parameter>' . "\n";
        $markup = $wrap('calls', $wrap('invoke name="list_dir"', $argument('path', '.')) . $wrap('invoke name="grep"', $argument('pattern', 'server-port|level-name') . $argument('path', 'server.properties')));
        if (getenv('AIA_TEST_NODE_DOWN') === '1') {
            $chunks[] = ['content' => "文件接口不通，无法给出最终结论。\n\n" . $markup];
        } else {
            $chunks[] = ['content' => "先确认目录，再读取配置。\n" . $markup];
        }
        // Include the relay-shaped transcript as the second test's fixture, only in this flag.
        $finish = 'DSML';
    } elseif (!$hadTool && $hasTools) {
        $chunks[] = ['reasoning_content'=>'先确认目录，再读取配置。'];
        // Arguments are intentionally split at different boundaries and indexes interleave.
        $chunks[] = ['tool_calls'=>[['index'=>0,'id'=>'call_dir','function'=>['name'=>'list_dir','arguments'=>'{"path":']]]];
        $chunks[] = ['tool_calls'=>[['index'=>1,'id'=>'call_file','function'=>['name'=>'read_file','arguments'=>'{"path":"server.properties",']]]];
        $chunks[] = ['tool_calls'=>[['index'=>0,'function'=>['arguments'=>'"."}']]]];
        $chunks[] = ['tool_calls'=>[['index'=>1,'function'=>['arguments'=>'"offset":1,"limit":20}']]]];
        $finish = 'tool_calls';
    } else {
        $read = array_values(array_filter($messages, static fn (array $m): bool => ($m['role'] ?? '') === 'tool' && str_contains((string) ($m['content'] ?? ''), 'server-port=25565')));
        $evidence = (string) ($read[0]['content'] ?? '未读取到文件');
        // 场景：推理模型收尾时只输出思考、没有任何正文（用户反复报「没有可显示的最终回答」）。
        if (getenv('AIA_TEST_THOUGHT_ONLY') === '1') {
            $chunks[] = ['reasoning_content'=>'用户想知道版本，我已读到配置，但还没组织出最终答复。让我再想想该怎么回答。'];
            // 模拟真正的响应：思考之后跟一段空白正文（content 非空但 trim 后为空）。
            if (getenv('AIA_TEST_THOUGHT_BLANK') === '1') {
                $chunks[] = ['content' => "   \n  "];
            }
            if (getenv('AIA_TEST_THOUGHT_INLINE') === '1') {
                $chunks[] = ['content' => '<think>用户想关遥测日志。让我先 list_dir 看看目录。The user wants to stop telemetry, let me check the config.</think>'];
            }
            $finish = 'stop';
        } else {
            $chunks[] = ['reasoning_content'=>'已拿到工具返回，正在核对配置。'];
            $chunks[] = ['content' => ($read === [] ? "请先检查目录上下文，附上必要结论。\n\n" : '') . '配置已读取，已看到读取结果：'.mb_substr($evidence, 0, 120)."\n\n如需继续查询目录，可以用下面的命令：\n\n```command\nlist .\n```\n"];
            $finish = 'stop';
        }
    }
    $wire = 'event: message'."\n";
    foreach ($chunks as $delta) $wire .= 'data: '.json_encode(['choices'=>[['delta'=>$delta]]], JSON_UNESCAPED_UNICODE)."\n\n";
    $wire .= 'data: '.json_encode(['choices'=>[['delta'=>[],'finish_reason'=>$finish]],'usage'=>['prompt_tokens'=>11,'completion_tokens'=>19,'total_tokens'=>30]])."\n\n";
    $wire .= "data: [DONE]\n\n";
    return Http::response($wire, 200, ['Content-Type'=>'text/event-stream']);
});

$current = new class(['id'=>31,'name'=>'本地回归','can'=>getenv('AIA_TEST_PLAIN_FALLBACK') === '1']) extends User {
    public function __construct(array $payload = []) { $this->allowMassAssignment = true; $this->forceFill($payload); }
    public function can($ability, $arguments = []): bool { return $this->getAttribute('can') === true; }
    public function getKey(): mixed { return $this->getAttribute('id'); }
};
$server = new class(['id'=>41,'name'=>'Fixture']) extends Server {
    public function __construct(array $payload = []) { $this->allowMassAssignment = true; $this->forceFill($payload); }
    public function loadMissing($relations): static { return $this; }
};
// Keep minimal metadata for the system prompt without touching a real server.
$egg = new class { public string $name='Paper'; public object $tags; };
$egg->tags = new class { public function pluck($field): object { return new class { public function all(): array { return []; } }; } };
$attrs = new ReflectionProperty($server,'attributes');
$server->egg = $egg;
$app->instance('request', Request::create('/api/client/servers/fixture/extensions/ai-assistant/chat','POST'));
$settings = new class extends AiSettings {
    public array $values = ['enabled'=>true,'scope'=>'all','allow_execute'=>false,'allow_files'=>false,'file_read_dirs'=>'*','rate_limit'=>0,'daily_limit'=>0,'daily_token_limit'=>0,'max_tokens'=>0,'max_tokens_guest'=>0,'timeout'=>15,'provider'=>'openai','api_key'=>'fixture-key','base_url'=>'http://local.invalid/v1','model'=>'fixture-reasoner','charge_enabled'=>false,'tokens_per_credit'=>100, 'search_provider'=>'deepseek','search_api_key'=>'fixture-search'];
    public function __construct() {
        if (getenv('AIA_TEST_PLAIN_FALLBACK') === '1') $this->values['provider'] = 'deepseek';
    }
    public function all(): array { return $this->values; }
    public function get(string $key, mixed $fallback = null): mixed { return $this->values[$key] ?? $fallback; } public function number(string $key, int|float $fallback=0):int|float {return $fallback;}
    public function save(array $values): void { $this->values = array_merge($this->values,$values); }
    public function userAi($user): array { return ['provider'=>'','model'=>'','base_url'=>'','api_key'=>'']; }
};
\Illuminate\Http\Request::macro('validate', function (array $rules): array {
    $validator = app('validator')->make($this->request->all(), $rules);
    if ($validator->fails()) throw new RuntimeException('Fixture validation: '.json_encode([$this->all(), $validator->failures], JSON_UNESCAPED_UNICODE));
    return $validator->validated();
});
$guard = new Guard($settings);
$credits = new class extends CreditCharge {
    public function __construct() {}
    public function available(): bool { return false; }
    public function balance($user): ?int { return null; }
    public function creditsFor($n, $rate): int { return 0; }
};
class FixtureLogs implements Pterodactyl\Contracts\Servers\ReadsServerLogs { public function read(Server $server, int $limit = 100): array { return ['[12:00] Ready']; } }
class FixtureFiles implements Pterodactyl\Contracts\Files\ListsDirectories, Pterodactyl\Contracts\Files\ReadsFileContents {
    public function list(Server $server, string $directory = '/'): array {
        if (getenv('AIA_TEST_NODE_DOWN') === '1') throw new RuntimeException('与运行此服务器的机器通信时出错，该错误已被记录，请重试。（代码： 500）');
        return [['name'=>'server.properties','is_file'=>true,'size'=>53]];
    }
    public function read(Server $server, string $file, ?int $maxBytes = null): string { return "server-port=25565\nmotd=fixture\nlevel-name=world\n"; }
}
$app->instance(Pterodactyl\Contracts\Servers\ReadsServerLogs::class,new FixtureLogs());
$app->instance(Pterodactyl\Contracts\Files\ListsDirectories::class,new FixtureFiles());
$app->instance(Pterodactyl\Contracts\Files\ReadsFileContents::class,new FixtureFiles());
$c = new AssistantController($guard, new AiClient(), $settings, new ProposalStore(), $credits, new PromptGuard(), new FixtureLogs());
$request = Request::create('/api/client/servers/fixture/extensions/ai-assistant/chat','POST',['messages'=>[['role'=>'user','content'=>'读取端口']], 'with_logs'=>false,'files'=>[],'dirs'=>getenv('AIA_TEST_PLAIN_FALLBACK') === '1' ? ['.'] : []]);
$request->setUserResolver(static fn () => $current);
$response = $c->chat($request, $server);
if (getenv('AIA_TEST_NODE_DOWN') === '1') {
    $responseData = json_decode((string) $response->getContent(), true, 32, JSON_THROW_ON_ERROR);
    $nodeReason = $responseData['message'] ?? '';
    $nodeData = $responseData['data'] ?? [];
    $requests = Http::recorded();
    $calls = count($requests) === 2 ? array_values(array_filter($requests[1][0]->data()['messages'] ?? [], static fn ($m): bool => ($m['role'] ?? '') === 'tool')) : [];
    // 节点偶发失败会重试，最终仍可基于已有信息作答；不能出现假的「工具达到上限」错误。
    if ($response->getStatusCode() === 502 && str_contains($nodeReason, '工具已达到')) throw new RuntimeException('False tool-loop error: '.$nodeReason);
    echo "Node-down fixture: passed (status ".$response->getStatusCode().", requests ".count($requests).", tool results ".count($calls).").\n";
    return;
}
if ($response->getStatusCode() !== 200) throw new RuntimeException('Unexpected status '.$response->getStatusCode().': '.$response->getContent());
$data = json_decode((string) $response->getContent(), true, 32, JSON_THROW_ON_ERROR)['data'];
if (getenv('AIA_TEST_DSML') === '1') {
    if (str_contains($data['reply'], 'DSML') || !str_contains($data['reply'], '配置已读取') || !str_contains($data['reply'], 'server-port=25565')) throw new RuntimeException('Unexpected DSML reply '.json_encode($data,JSON_UNESCAPED_UNICODE));
    $requests = Http::recorded();
    $tools = array_values(array_filter($requests[1][0]->data()['messages'], static fn (array $m): bool => ($m['role'] ?? '') === 'tool'));
    $assistant = array_values(array_filter($requests[1][0]->data()['messages'], static fn (array $m): bool => isset($m['tool_calls'])));
    $normalized = array_map(static fn (array $m): array => ['name' => $m['function']['name'], 'args' => json_decode($m['function']['arguments'], true, 32, JSON_THROW_ON_ERROR)], $assistant[0]['tool_calls'] ?? []);
    if (count($tools) !== 2 || $normalized !== [['name'=>'list_dir','args'=>['path'=>'.']],['name'=>'grep','args'=>['pattern'=>'server-port|level-name','path'=>'server.properties']]]) throw new RuntimeException('DSML args not normalized before execution: '.json_encode($normalized,JSON_UNESCAPED_UNICODE));
    if (count(array_filter($data['trace'], static fn ($t) => ($t['status'] ?? '') === 'completed')) !== 2 || $data['usage']['total_tokens'] !== 60) throw new RuntimeException('Missing actual model-round completed tools or usage');
    echo "Controller DSML fixture: passed (two text calls normalized only as allowed tools, arguments verified, model results aggregated).\n";
    return;
}
if (getenv('AIA_TEST_THOUGHT_ONLY') === '1') {
    $responseData = json_decode((string) $response->getContent(), true, 32, JSON_THROW_ON_ERROR);
    $reply = (string) ($responseData['data']['reply'] ?? $responseData['message'] ?? '');
    // 绝不能是空白错误或误导性的「输出上限」文案；必须有可操作的提示。
    if (str_contains($reply, '没有返回可显示的最终回答') || str_contains($reply, '输出上限') || trim($reply) === '') {
        throw new RuntimeException('只思考无正文时给出了错误提示: '.$reply);
    }
    if (!str_contains($reply, '只输出了思考') && !str_contains($reply, '只产生了思考')) {
        throw new RuntimeException('缺少明确的「只有思考」提示: '.$reply);
    }
    echo "Thought-only fixture: passed (reply: ".$reply.").\n";
    return;
}
if (!str_contains($data['reply'], 'server-port=25565') || !str_contains($data['reply'], '配置已读取')) throw new RuntimeException('wrong answer '.json_encode($data, JSON_UNESCAPED_UNICODE));
if (str_contains($data['reply'], 'DSML') || str_contains($data['reply'], '确认目录')) throw new RuntimeException('protocol mixed into response');
if ($data['usage']['total_tokens'] !== 60) throw new RuntimeException('usage not aggregated across rounds');
if (!str_contains($data['reasoning'], '先确认目录') || !str_contains($data['reasoning'], '正在核对配置')) throw new RuntimeException('reasoning dropped');
if (count($data['trace']) !== 1 || $data['trace'][0]['name'] !== 'list_dir') throw new RuntimeException('wrong tool summary');
if (count($data['read_paths']) !== 1 || $data['read_paths'][0]['path'] !== 'server.properties') throw new RuntimeException('read_file not executed');
if ($data['usage']['total_tokens'] !== 60) throw new RuntimeException('usage not aggregated across rounds');
$proposal = $data['proposal'];
echo json_encode(['tool calls'=>$data['trace'],'proposal'=>$proposal],JSON_UNESCAPED_UNICODE),PHP_EOL;
if ($proposal === null || $proposal['type'] !== 'command' || $proposal['commands'] !== ['list .'] || $proposal['allowed'] !== false) throw new RuntimeException('bad pending proposal');
if (($proposal['expires_at'] ?? '') === '') throw new RuntimeException('not acknowledged as pending');
$requests = Http::recorded();
if (count($requests) !== 2) throw new RuntimeException('Expected model -> tools -> model, got '.count($requests));
$second = $requests[1][0]->data();
$tools = array_values(array_filter($second['messages'], static fn (array $m): bool => ($m['role'] ?? '') === 'tool'));
if (count($tools) !== 2 || !str_contains($tools[0]['content'],'server.properties') || !str_contains($tools[1]['content'],'25565')) throw new RuntimeException('tool result not forwarded with matching context');
if (array_column(array_column($second['tools'],'function'),'name') !== ['list_dir','read_file','grep','web_search']) throw new RuntimeException('should keep the configured read-only toolset for the final model turn');
if (!in_array('read_file', array_column(array_column($second['tools'],'function'),'name'),true)) throw new RuntimeException('read_file definition missing');
$r = new Request([], ['id'=>$proposal['id']]);
$r->setUserResolver(static fn () => $current);
$app->forgetInstance(SendsServerCommands::class);
if ($c->apply($r,$server)->getStatusCode() !== 403) throw new RuntimeException('proposal must remain blocked without permission');
echo "Controller end-to-end fixture: passed (2 model calls, 2 tools, separate reasoning, pending command).\n";
