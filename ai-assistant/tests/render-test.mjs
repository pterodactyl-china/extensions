import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, transformWithOxc } from 'vite';

// Compile the real local components with the classic SDK button skin in an offline SSR
// fixture. Does not authenticate to the Panel or call an upstream provider.
const directory = dirname(fileURLToPath(import.meta.url));
const project = join(directory, '..');
const react = await import(pathToFileURL(join(project, 'node_modules/react/index.js')).href);
const dom = await import(pathToFileURL(join(project, 'node_modules/react-dom/server.node.js')).href);
globalThis.__AIA_TEST_REACT__ = react;
globalThis.__AIA_TEST_DOM__ = dom;
globalThis.__AIA_RENDER__ = { queryResult: { isLoading: false, data: { items: [
    { name: 'server.properties', path: 'server.properties', is_file: true, size: 24 },
    { name: 'config', path: 'config', is_file: false, size: 0 },
] } }, dialog: { open: false, show() {}, hide() {} }, screen: null };
const source = readFileSync(join(project, '..', '.panel/resources/scripts/themes/classic/skins/buttons.ts'), 'utf8')
    .replace(/^import .*$/gm, '').replace(/satisfies CompleteSkin<.*$/, '');
const compiledSkin = (await transformWithOxc(source, 'buttons.ts', { lang: 'ts' })).code.replace('export const button', 'const button');
await build({
    configFile: false, root: project, publicDir: false, logLevel: 'error', define: { 'process.env.NODE_ENV': '"development"' },
    ssr: { noExternal: true },
    resolve: { alias: {
        'react-dom': join(project, 'node_modules/react-dom/index.js'),
        '@tanstack/react-query': join(directory, 'query-fixture.tsx'),
        '@pterodactyl/sdk': join(directory, 'sdk-fixture.tsx'),
        '@pterodactyl/sdk/vite': join(directory, 'sdk-fixture.tsx'),
        'lucide-react': join(directory, 'icons-fixture.tsx'),
    } },
    plugins: [{
        name: 'panel-skin-test', enforce: 'pre',
        load(id) {
            if (id === join(directory, 'sdk-fixture.tsx')) return [
                "import * as React from 'react';",
                compiledSkin, 'const skins = { button: button };',
                'const Button = props => { const color=props.color??"primary",size=props.size??"small",secondary=props.isSecondary===true; const k=skins.button; const cls=[k.root.base,k.root.variants.color[color],k.root.variants.size[size],...(k.root.compoundVariants??[]).filter(v=>v.secondary===secondary&&v.color===color).map(v=>v.class),props.className].filter(Boolean).join(" "); return React.createElement("button",{type:props.type??"button",disabled:props.disabled,onClick:props.onClick,"aria-label":props["aria-label"],className:cls,"data-color":color,"data-size":size},React.createElement("span",{className:k.label.base},props.children)); };',
                'Button.Text = props => React.createElement(Button,{...props,color:"grey"}); export { Button };',
                'export const Dialog = props=>props.open ? React.createElement("div",{role:"dialog",children:props.children}) : null;',
                'Dialog.Footer = props=>React.createElement("div",{...props});',
                'export const useDialogState=()=>globalThis.__AIA_RENDER__.dialog;',
                'export const toast={success(){},error(){},info(){}};',
                'export const Input=()=>null; export const Select=()=>null;',
                'export const Checkbox=props=>React.createElement("input",{type:"checkbox",readOnly:true,checked:props.checked});',
                'export const Switch=()=>null;',
                'export const CopyOnClick=props=>props.children;',
                'export const Alert=props=>React.createElement("div",null,props.title);',
                'export const Spinner=()=>null;',
                'export const useCurrentServerUuid=()=>"fixture";',
                'export function defineExtensionConfig(config) { return config; }',
                'export const defineConfig = config => config;',
                'export const ServerContentBlock=props=>React.createElement("main",null,props.title,props.children);',
                'const get=async()=>({data:{data:{}}});',
                'export const http={get,post:get};',
                'export const BotIcon=()=>(null); export const ChevronDown=BotIcon, ChevronRight=BotIcon, LoaderCircle=BotIcon, CircleAlert=BotIcon, Wrench=BotIcon;',
            ].join('\n');
            if (id === join(directory, 'query-fixture.tsx')) return 'export const useQuery=()=>globalThis.__AIA_RENDER__.queryResult;';
            if (id === join(directory, 'icons-fixture.tsx')) return 'const Icon=()=>(null); export const RefreshCw=Icon, Send=Icon, Sparkles=Icon, Square=Icon, Trash2=Icon, Paperclip=Icon, ChevronDown=Icon, ChevronRight=Icon, CircleAlert=Icon, Wrench=Icon, LoaderCircle=Icon; export default Icon;';
            if (id.endsWith('.css')) return '';
            return null;
        },
    }],
    build: {
        outDir: join(directory, '.browser-test'), emptyOutDir: true, minify: false, ssr: true, target: 'esnext', sourcemap: false,
        lib: { entry: join(directory, 'frontend-harness.tsx'), formats: ['es'], fileName: 'frontend' },
        rolldownOptions: { external: [/^react(?:\/|$)/, /^react-dom(?:\/|$)/], output: { entryFileNames: 'frontend.mjs' } },
    },
});
