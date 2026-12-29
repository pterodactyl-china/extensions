import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 用 Node 内置的类型剥离直接测试组件里的真实解析/回写函数。
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'src/client/CronBuilder.tsx'), 'utf8');
const logic = source.slice(source.indexOf('type Mode ='), source.indexOf('interface Props'));
const temporary = join(root, '.cron-logic-test.ts');
writeFileSync(temporary, `${logic}\nexport { parse, toParts, describe };\n`);

try {
    const { parse, toParts, describe } = await import(`${pathToFileURL(temporary).href}?t=${Date.now()}`);

    const cases = [
        ['59', '18', '27', '9', '*', 'yearly', '每年 9 月 27 日 18:59 执行'],
        ['0', '3', '*', '*', '*', 'daily', '每天 03:00 执行'],
        ['*/15', '*', '*', '*', '*', 'interval', '每 15 分钟执行一次'],
        ['0', '*', '*', '*', '*', 'hourly', '每小时的第 00 分执行'],
        ['30', '6', '*', '*', '1,3,5', 'weekly', '每周周一、周三、周五 06:30 执行'],
        ['0', '2', '15', '*', '*', 'monthly', '每月 15 日 02:00 执行'],
    ];

    for (const [minute, hour, dom, month, dow, mode, expectedDescribe] of cases) {
        const parts = [minute, hour, dom, month, dow];
        const state = parse(parts);
        if (state === null) throw new Error(`无法解析: ${parts.join(' ')}`);
        if (state.mode !== mode) throw new Error(`模式错误: ${parts.join(' ')} -> ${state.mode}`);
        if (toParts(state).join(' ') !== parts.join(' ')) throw new Error(`回写不一致: ${parts.join(' ')}`);
        if (describe(state) !== expectedDescribe) throw new Error(`描述错误: ${describe(state)}`);
    }

    // 认不出的组合仍返回 null，编辑时会直接显示原始字段而不是默认示例。
    if (parse(['0', '9', '*', '1,6', '1-5']) !== null) throw new Error('复杂表达式应保持 null');

    console.log('Cron parse/toParts/describe: passed.');
} finally {
    unlinkSync(temporary);
}
