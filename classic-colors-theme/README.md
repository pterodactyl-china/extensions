# 面板配色

保持 Pterodactyl 面板 Classic 主题的原生界面、布局与字体，只额外提供一组配色设置，
用来直接修改面板的主题色。面板自带的 Classic 主题不能在后台改配色，这个主题把
主色、背景、卡片、文字、边框、输入框、焦点环和状态色接到了「管理 > 主题」的设置面板里。

默认值与面板 Classic 深色主题一致，装好后不调任何设置就是原版外观。

## 安装

从[最新版本](https://github.com/pterodactyl-china/extensions/releases/latest)下载 `classic-colors-theme.zip`：

```sh
php artisan p:extension:install /path/to/classic-colors-theme.zip --enable
php artisan p:theme:activate classic-colors-theme
```

然后进入 **管理 > 主题 > 面板配色** 调整颜色。恢复默认外观：

```sh
php artisan p:theme:reset
```

## 设置

| 分组 | 设置项 | 默认值 | 说明 |
| --- | --- | --- | --- |
| 基础配色 | 主色 | `#236bdd` | 按钮、链接、选中项与进度条 |
| 基础配色 | 主色上的文字 | `#f5f7fa` | 主色按钮与强调元素上的文字；主色较亮时改成深色 |
| 基础配色 | 强调色 | `#04b6d4` | 次级高亮与装饰元素 |
| 基础配色 | 页面背景 | `#33404c` | 页面最底层背景 |
| 基础配色 | 卡片与面板背景 | `#3f4d5a` | 卡片、侧栏的基准色；浮层与次级背景会从它派生 |
| 基础配色 | 主要文字 | `#cad1d9` | 标题、正文 |
| 基础配色 | 次要文字 | `#7b8793` | 说明、占位符、表头 |
| 基础配色 | 边框与分割线 | `#515f6c` | 卡片、表格、输入框边框 |
| 基础配色 | 输入框背景 | `#515f6c` | 输入框、文本域、下拉框 |
| 基础配色 | 焦点环 | `#60a5fa` | 键盘焦点轮廓与链接高亮环 |
| 状态色 | 成功 | `#00c758` | 成功状态 |
| 状态色 | 警告 | `#fac800` | 警告状态 |
| 状态色 | 提醒 | `#c75e00` | 需要用户注意的次级状态 |
| 状态色 | 危险 / 错误 | `#fb2c36` | 删除、停止、错误提示 |
| 状态色 | 状态色上的文字 | `#1f2933` | 成功、警告背景上的文字 |

浮层（弹窗、下拉菜单）、侧栏强调背景和次级按钮背景会基于「卡片与面板背景」自动提亮，
不需要分别设置。主题只声明深色配色，与面板 Classic 一致。

## 开发

```sh
npm install
npm run build        # 产出 dist/theme.css 与 dist/theme.json
npm run dev
```

`src/theme.css` 是纯 CSS（没有 Tailwind 指令，也没有 `@import`），构建会原样输出。

```sh
php ../../artisan p:extension:dev . --enable
php ../../artisan p:theme:activate classic-colors-theme
```
