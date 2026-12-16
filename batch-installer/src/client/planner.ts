import type { PackageMeta } from './zip';

export interface PlanItem {
    id: number;
    meta: PackageMeta;
}

export interface Plan<T extends PlanItem> {
    /** Items in install order: dependencies before the extensions that require them. */
    ordered: T[];
    /** Items that cannot be installed because of duplicate ids, self-dependencies or cycles. */
    errors: Map<number, string>;
}

const itemIndex = <T extends PlanItem>(nodes: T[]): Map<T, number> => new Map(nodes.map((node, index) => [node, index]));

/**
 * Topological sort over the selected packages. Dependencies found in the batch go first while
 * unrelated packages keep their original order. Versions are left to the panel to validate.
 */
export function orderByDependencies<T extends PlanItem>(items: T[]): Plan<T> {
    const errors = new Map<number, string>();
    const counts = new Map<string, number>();

    for (const item of items) {
        counts.set(item.meta.id, (counts.get(item.meta.id) ?? 0) + 1);
    }

    const byId = new Map<string, T>();
    const nodes: T[] = [];

    for (const item of items) {
        const id = item.meta.id;
        const count = counts.get(id) ?? 1;

        if (count > 1) {
            errors.set(item.id, `扩展 ID "${id}" 在本次列表里出现了 ${count} 次，请只保留一个版本。`);
            continue;
        }

        if (item.meta.dependencies.includes(id)) {
            errors.set(item.id, `扩展 "${id}" 不能依赖自身（requires.extensions / theme.extends）。`);
            continue;
        }

        byId.set(id, item);
        nodes.push(item);
    }

    const index = itemIndex(nodes);
    const indegree = new Map<T, number>();
    const dependents = new Map<T, T[]>();

    for (const node of nodes) {
        indegree.set(node, 0);
        dependents.set(node, []);
    }

    for (const node of nodes) {
        const batchDependencies = new Set<T>();

        for (const dependencyId of node.meta.dependencies) {
            const dependency = byId.get(dependencyId);

            if (dependency !== undefined && dependency !== node) {
                batchDependencies.add(dependency);
            }
        }

        indegree.set(node, batchDependencies.size);

        for (const dependency of batchDependencies) {
            dependents.get(dependency)!.push(node);
        }
    }

    const ready = nodes.filter((node) => indegree.get(node) === 0);
    const ordered: T[] = [];

    while (ready.length > 0) {
        ready.sort((left, right) => (index.get(left) ?? 0) - (index.get(right) ?? 0));
        const current = ready.shift()!;
        ordered.push(current);

        for (const dependent of dependents.get(current) ?? []) {
            const remaining = (indegree.get(dependent) ?? 0) - 1;
            indegree.set(dependent, remaining);

            if (remaining === 0) {
                ready.push(dependent);
            }
        }
    }

    const orderedIds = new Set(ordered.map((node) => node.id));

    for (const node of nodes) {
        if (!orderedIds.has(node.id)) {
            errors.set(node.id, '检测到循环依赖（requires.extensions 或主题继承），无法确定安装顺序。');
        }
    }

    return { ordered, errors };
}
