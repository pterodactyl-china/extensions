import { http, httpErrorToHuman } from '@pterodactyl/sdk';

export interface InstallOptions {
    enable: boolean;
    replace: boolean;
}

export interface InstalledExtension {
    id: string;
    name?: string | null;
    version: string;
    enabled?: boolean;
}

export interface InstalledExtensionSummary {
    id: string;
    name?: string | null;
    version?: string | null;
    installed?: boolean;
    enabled: boolean;
    state?: string;
    error?: string | null;
}

/** Lists installed extensions (requires the admin extensions read permission). */
export const fetchInstalledExtensions = async (): Promise<InstalledExtensionSummary[]> => {
    const response = await http.get<{ data: InstalledExtensionSummary[] }>('/api/admin/extensions');

    return response.data.data;
};

/** Enables an installed extension through the panel's admin API. */
export const enableExtension = async (id: string): Promise<void> => {
    await http.post(`/api/admin/extensions/${encodeURIComponent(id)}/enable`, {}, { timeout: 0 });
};

/** Uploads one extension package through the panel's existing admin install endpoint. */
export const installExtensionPackage = async (file: File, options: InstallOptions): Promise<InstalledExtension> => {
    const body = new FormData();
    body.append('package', file);
    body.append('enable', options.enable ? 'true' : 'false');
    body.append('replace', options.replace ? 'true' : 'false');

    // Installations can run migrations, so don't let the 20s default timeout cut one off.
    const response = await http.post<{ data: InstalledExtension }>('/api/admin/extensions', body, { timeout: 0 });

    return response.data.data;
};

type UnknownRecord = Record<string, unknown>;

const asRecord = (value: unknown): UnknownRecord | null =>
    typeof value === 'object' && value !== null ? (value as UnknownRecord) : null;

/** The 409 conflict payload the install endpoint returns when the extension id is already installed. */
const conflictMessage = (data: unknown): string | null => {
    const errors = asRecord(data)?.errors;

    if (!Array.isArray(errors)) {
        return null;
    }

    const meta = asRecord(asRecord(errors[0])?.meta);

    if (meta === null) {
        return null;
    }

    const id = typeof meta.identifier === 'string' ? meta.identifier : '该扩展';
    const installed = typeof meta.installed_version === 'string' ? ` v${meta.installed_version}` : '';
    const version = typeof meta.version === 'string' ? ` v${meta.version}` : '';

    return `已安装 ${id}${installed}，不能直接覆盖为${version || '新版本'}。打开「覆盖已安装扩展」后点「重试失败项」即可替换。`;
};

/** A concise Chinese reason for a failed upload/install. */
export const describeInstallError = (cause: unknown): string => {
    const response = asRecord(asRecord(cause)?.response);
    const status = typeof response?.status === 'number' ? response.status : null;

    if (status === 409) {
        return conflictMessage(response?.data) ?? '该扩展已安装；打开「覆盖已安装扩展」后重试。';
    }

    if (status === 413) {
        return '安装包超过服务器允许的上传大小限制。';
    }

    if (status === 401 || status === 403) {
        return '没有安装或启用扩展的权限，请使用管理员账号。';
    }

    const message = httpErrorToHuman(cause);

    const requiresEnabled = message.match(/^Extension "([^"]+)" requires enabled extension "([^"]+)" ([^.]*)\.$/);

    if (requiresEnabled !== null) {
        return `扩展 ${requiresEnabled[1]} 依赖 ${requiresEnabled[2]}（版本要求 ${requiresEnabled[3]}），但后者未启用或版本不满足。请先安装并启用 ${requiresEnabled[2]}。`;
    }

    const themeParent = message.match(/^Theme "([^"]+)" extends "([^"]+)", which is not an enabled theme\.$/);

    if (themeParent !== null) {
        return `主题 ${themeParent[1]} 依赖父主题 ${themeParent[2]}，后者未安装或未启用。请先安装并启用 ${themeParent[2]}。`;
    }

    return message;
};
