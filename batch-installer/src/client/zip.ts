export interface PackageMeta {
    id: string;
    name: string;
    version: string;
    /** Required extension ids, including a theme's parent when it extends one. */
    dependencies: string[];
}

export class PackageManifestError extends Error {}

interface ZipEntry {
    name: string;
    method: number;
    flags: number;
    compressedSize: number;
    uncompressedSize: number;
    localOffset: number;
}

const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;

const decodeName = (bytes: Uint8Array): string => new TextDecoder('utf-8').decode(bytes);

const normalizePath = (name: string): string => name.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '');

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const findEntries = (buffer: ArrayBuffer): ZipEntry[] => {
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);

    if (bytes.length < 22) {
        throw new PackageManifestError('文件不是有效的 ZIP 包');
    }

    // The end-of-central-directory record is at the end, after an optional comment up to 64 KiB.
    let eocd = -1;
    const min = Math.max(0, bytes.length - 22 - 65535);

    for (let i = bytes.length - 22; i >= min; i--) {
        if (view.getUint32(i, true) === 0x06054b50) {
            eocd = i;
            break;
        }
    }

    if (eocd < 0) {
        throw new PackageManifestError('文件不是有效的 ZIP 包');
    }

    const total = view.getUint16(eocd + 10, true);
    const directoryOffset = view.getUint32(eocd + 16, true);

    if (total === 0xffff || directoryOffset === 0xffffffff) {
        throw new PackageManifestError('暂不支持 ZIP64 格式的安装包');
    }

    const entries: ZipEntry[] = [];
    let offset = directoryOffset;

    for (let index = 0; index < total; index++) {
        if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) {
            throw new PackageManifestError('ZIP 中央目录损坏');
        }

        const flags = view.getUint16(offset + 8, true);
        const method = view.getUint16(offset + 10, true);
        const compressedSize = view.getUint32(offset + 20, true);
        const uncompressedSize = view.getUint32(offset + 24, true);
        const nameLength = view.getUint16(offset + 28, true);
        const extraLength = view.getUint16(offset + 30, true);
        const commentLength = view.getUint16(offset + 32, true);
        const localOffset = view.getUint32(offset + 42, true);

        if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
            throw new PackageManifestError('暂不支持 ZIP64 格式的安装包');
        }

        const nameEnd = offset + 46 + nameLength;

        if (nameEnd > bytes.length) {
            throw new PackageManifestError('ZIP 中央目录损坏');
        }

        entries.push({
            name: normalizePath(decodeName(bytes.subarray(offset + 46, nameEnd))),
            flags,
            method,
            compressedSize,
            uncompressedSize,
            localOffset,
        });

        offset = nameEnd + extraLength + commentLength;
    }

    return entries;
};

const readEntry = async (buffer: ArrayBuffer, entry: ZipEntry): Promise<string> => {
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);

    if ((entry.flags & 0x1) !== 0) {
        throw new PackageManifestError('安装包已加密，无法读取 extension.json');
    }

    if (entry.uncompressedSize > MAX_MANIFEST_BYTES) {
        throw new PackageManifestError('extension.json 过大');
    }

    const local = entry.localOffset;

    if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50) {
        throw new PackageManifestError('ZIP 文件头损坏');
    }

    const nameLength = view.getUint16(local + 26, true);
    const extraLength = view.getUint16(local + 28, true);
    const start = local + 30 + nameLength + extraLength;
    const end = start + entry.compressedSize;

    if (end > bytes.length) {
        throw new PackageManifestError('ZIP 文件内容不完整');
    }

    const compressed = bytes.subarray(start, end);
    let data: Uint8Array;

    if (entry.method === 0) {
        data = compressed;
    } else if (entry.method === 8) {
        if (typeof DecompressionStream === 'undefined') {
            throw new PackageManifestError('当前浏览器不支持解压 ZIP，请更换新版浏览器');
        }

        try {
            const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
            data = new Uint8Array(await new Response(stream).arrayBuffer());
        } catch {
            throw new PackageManifestError('无法解压 extension.json');
        }
    } else {
        throw new PackageManifestError(`不支持的 ZIP 压缩方式（${entry.method}）`);
    }

    return decodeName(data).replace(/^\uFEFF/, '');
};

/**
 * Reads `extension.json` out of an extension package in the browser to discover its id and
 * required extensions before uploading the package. Accepts the same layouts as the panel:
 * extension.json at the archive root, or under one top-level folder.
 */
export const readPackageManifest = async (file: File): Promise<PackageMeta> => {
    const buffer = await file.arrayBuffer();
    const entries = findEntries(buffer);
    const files = entries.filter((entry) => !entry.name.endsWith('/'));

    let manifestEntry = files.find((entry) => entry.name === 'extension.json') ?? null;

    if (manifestEntry === null) {
        const candidates = files.filter((entry) => /^[^/]+\/extension\.json$/.test(entry.name));
        manifestEntry = candidates.length === 1 ? candidates[0]! : null;
    }

    if (manifestEntry === null) {
        throw new PackageManifestError('包内没有找到 extension.json');
    }

    let manifest: unknown;

    try {
        manifest = JSON.parse(await readEntry(buffer, manifestEntry));
    } catch (error) {
        if (error instanceof PackageManifestError) {
            throw error;
        }

        throw new PackageManifestError('extension.json 不是有效的 JSON');
    }

    if (!isRecord(manifest)) {
        throw new PackageManifestError('extension.json 不是 JSON 对象');
    }

    const { id, name, version, type, theme, requires } = manifest;

    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,47}$/.test(id)) {
        throw new PackageManifestError('extension.json 缺少合法的 id');
    }

    if (typeof version !== 'string' || version === '') {
        throw new PackageManifestError('extension.json 缺少 version');
    }

    const dependencies = new Set<string>();

    if (isRecord(requires) && isRecord(requires.extensions)) {
        for (const dependency of Object.keys(requires.extensions)) {
            if (dependency !== '') {
                dependencies.add(dependency);
            }
        }
    }

    if (type === 'theme' && isRecord(theme) && typeof theme.extends === 'string' && theme.extends !== '' && theme.extends !== 'classic') {
        dependencies.add(theme.extends);
    }

    return {
        id,
        name: typeof name === 'string' && name !== '' ? name : id,
        version,
        dependencies: Array.from(dependencies),
    };
};
