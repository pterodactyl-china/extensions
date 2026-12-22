<?php

declare(strict_types=1);

namespace FriendlyCaptcha\Http\Middleware;

use Closure;
use GuzzleHttp\Client;
use GuzzleHttp\Exception\GuzzleException;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Pterodactyl\Events\Auth\FailedCaptcha;
use Pterodactyl\Services\Extensions\ExtensionRepository;
use Symfony\Component\HttpKernel\Exception\HttpException;

/**
 * 校验 Friendly Captcha 解算结果。
 *
 * 通过覆盖面板的 recaptcha 中间件别名生效。验证成功或 Friendly Captcha
 * 服务不可达时放行（官方推荐 fail-open），解算无效时返回 400。
 */
class VerifyFriendlyCaptcha
{
    private const ENDPOINTS = [
        'global' => 'https://global.frcapi.com/api/v2/captcha/siteverify',
        'eu' => 'https://eu.frcapi.com/api/v2/captcha/siteverify',
    ];

    public function __construct(
        private readonly \Illuminate\Contracts\Events\Dispatcher $dispatcher,
        private readonly ExtensionRepository $extensions,
        private readonly ?Client $client = null,
    ) {}

    /** @param Closure(Request): \Symfony\Component\HttpFoundation\Response $next */
    public function handle(Request $request, Closure $next): mixed
    {
        $settings = $this->extensions->settings('friendly-captcha');

        if (! $settings->get('enabled', false)) {
            return $next($request);
        }

        $verified = $this->verify(
            sitekey: (string) $settings->get('sitekey', ''),
            apiKey: (string) $settings->get('api_key', ''),
            solution: $this->solution($request),
            endpoint: (string) $settings->get('endpoint', 'global'),
        );

        if ($verified !== false) {
            return $next($request);
        }

        $this->dispatcher->dispatch(
            new FailedCaptcha($request->ip() ?? 'unknown', 'friendlycaptcha'),
        );

        throw new HttpException(Response::HTTP_BAD_REQUEST, 'Failed to validate the captcha.');
    }

    /** 前端控件写入 frc-captcha-response，兼容旧客户端的 g-recaptcha-response。 */
    private function solution(Request $request): string
    {
        foreach (['frc-captcha-response', 'g-recaptcha-response'] as $field) {
            $value = $request->input($field);
            if (is_string($value) && $value !== '') {
                return $value;
            }
        }

        return '';
    }

    /**
     * true=通过，false=无效，null=服务不可达（放行）。
     *
     * @phpstan-return bool|null
     */
    private function verify(string $sitekey, string $apiKey, string $solution, string $endpoint): ?bool
    {
        if ($solution === '' || $apiKey === '') {
            return false;
        }

        try {
            $client = $this->client ?? new Client(['timeout' => 5, 'connect_timeout' => 2]);
            $response = $client->post(self::ENDPOINTS[$endpoint] ?? self::ENDPOINTS['global'], [
                'headers' => [
                    'X-API-Key' => $apiKey,
                    'Accept' => 'application/json',
                ],
                'json' => [
                    'response' => $solution,
                    'sitekey' => $sitekey,
                ],
            ]);
        } catch (GuzzleException) {
            return null;
        }

        if ($response->getStatusCode() !== 200) {
            return null;
        }

        $decoded = json_decode($response->getBody()->__toString(), true);

        return is_array($decoded) && ($decoded['success'] ?? false) === true;
    }
}
