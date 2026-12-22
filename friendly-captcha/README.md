# Friendly Captcha

用注重隐私的 Friendly Captcha 替换面板登录、找回密码、重置密码表单上的 Google reCAPTCHA。
Friendly Captcha 不跟踪用户、无 Cookie，在后台完成工作量证明，用户通常无感知。

不修改任何面板核心文件，全部通过扩展机制挂载。

## 准备

- Pterodactyl 面板 v2（2.0-develop），已启用扩展（默认开启）
- PHP 8.3+
- 一个 Friendly Captcha 应用（在后台获取 Sitekey 与 API Key）

## 构建

SDK 尚未发布到 npm，需把面板克隆到本仓库根目录的 `.panel`：

```sh
git clone --branch 2.0-develop https://github.com/pterodactyl/panel .panel
```

在扩展目录内：

```sh
npm ci
npm run build
npm run typecheck
```

## 安装

在面板宿主机器上：

```sh
php artisan p:extension:install /path/to/friendly-captcha.zip --enable
php artisan queue:restart
# 重新加载 php-fpm / 面板
```

之后可在「管理 > 扩展」中停用或卸载。

## 配置

1. 在面板 `.env` 中设置 `RECAPTCHA_ENABLED=false`（隐藏核心的 Google 控件）。
2. 在「管理 > 扩展 > Friendly Captcha > 设置」中：
   - **启用 Friendly Captcha** — 开
   - **Sitekey** — Friendly Captcha 后台应用的 Sitekey
   - **API Key** — 服务端校验用，加密存储，不会下发前端
   - **API 端点** — Global（默认）或 EU（仅德国地区）
3. 重新加载面板。

## 行为说明

- 校验走 Friendly Captcha siteverify API v2；一个解算只能校验一次，每次认证尝试后控件会自动重置。
- Friendly Captcha 服务不可达时放行请求（fail-open，官方推荐），避免故障时把所有用户锁在外面。
  解算无效时返回 HTTP 400，与核心 reCAPTCHA 中间件一致。
- 控件在登录表单卡片内、提交按钮下方；密码页因面板只提供页面级 slot，会把控件挂载到卡片内
  「返回登录」链接上方。
