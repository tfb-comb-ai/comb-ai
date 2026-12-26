// @ts-nocheck
import { parse as parseYaml } from 'yaml';
import { type ApiSuccess } from '../../types/api/success';
import { type ContentAsCodeDirectAccess } from '../../types/contentAsCode/directAccess';
import { type ChartTypeIcon } from './chartTypeIcons';
import { type DataAppTemplate, type DataAppVizSchema } from './types';

export const currentDataAppCodeVersion = 1 as const;

export const MAX_DECLARED_DEPENDENCIES = 60;
export const MAX_LOCKFILE_BYTES = 2 * 1024 * 1024;




export type DataAppManifestExternalConnection = {
    alias: string;
    connectionSlug: string;
};

export type DataAppManifest = {
    codeVersion: 1;





    appUuid?: string;
    projectUuid?: string;




    slug?: string;
    version: number;
    name: string;
    description: string;


    icon?: ChartTypeIcon | null;


    template: Exclude<DataAppTemplate, 'custom'> | null;




    vizSchema?: DataAppVizSchema;




    externalConnections?: DataAppManifestExternalConnection[];




    spaceSlug?: string;





    access?: ContentAsCodeDirectAccess;
    downloadedAt: string;
    scaffoldingVersion?: string;
};

export type DataAppCodeFile = {
    path: string;
    contentBase64: string;
};

export type DataAppDependencies = {
    packageJson: string;
    lockfile: string;
};

export type DataAppCode = {
    manifest: DataAppManifest;
    files: DataAppCodeFile[];



    dependencies?: DataAppDependencies;
};

export type DataAppContextFile = {
    path: string;
    contentBase64: string;
};

export type DataAppThemeContext = {
    instructions: DataAppContextFile | null;
    assets: DataAppContextFile[];
    skippedAssetCount: number;
};

export type DataAppContext = {


    semanticLayer: DataAppContextFile;


    semanticLayerFiles?: DataAppContextFile[];
    parameters: DataAppContextFile | null;
    promptHistory: DataAppContextFile;
    theme: DataAppThemeContext;
};

export type DataAppCodeDownload = DataAppCode & { context: DataAppContext };

export type ApiGetAppCodeResponse = ApiSuccess<DataAppCodeDownload>;

export type ApiGetDataAppAuthoringContextResponse = ApiSuccess<DataAppContext>;

export type ImportAppCodeRequestBody = {
    code: DataAppCode;


    targetAppUuid?: string;
    spaceUuid?: string;


    createNew?: boolean;


    force?: boolean;
};

export type ApiImportAppCodeResponse = ApiSuccess<{
    appUuid: string;
    version: number;


    action: 'create' | 'append' | 'unchanged';

    slug: string;



    warnings?: string[];
}>;

export type DataAppDepsValidationResult = {

    customDeps: Record<string, string>;
};






const SEMVER_ATOM = String.raw`(?:[<>]=?|=|~|\^)?\s*v?(?:\d+|[xX*])(?:\.(?:\d+|[xX*]))?(?:\.(?:\d+|[xX*]))?(?:-[0-9A-Za-z][0-9A-Za-z.-]*)?(?:\+[0-9A-Za-z][0-9A-Za-z.-]*)?`;
const SEMVER_RANGE_PART = `${SEMVER_ATOM}(?:\\s+(?:-\\s+)?${SEMVER_ATOM})*`;
const SEMVER_RANGE_RE = new RegExp(
    `^\\s*${SEMVER_RANGE_PART}(?:\\s*\\|\\|\\s*${SEMVER_RANGE_PART})*\\s*$`,
);
const NPM_PACKAGE_NAME_RE =
    /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

function isRegistrySemverSpec(spec: string): boolean {
    if (spec.startsWith('npm:')) {



        const rest = spec.slice(4);
        const lastAt = rest.lastIndexOf('@');
        if (lastAt <= 0) return false;
        return (
            NPM_PACKAGE_NAME_RE.test(rest.slice(0, lastAt)) &&
            SEMVER_RANGE_RE.test(rest.slice(lastAt + 1))
        );
    }
    return SEMVER_RANGE_RE.test(spec);
}





const LOCKFILE_TARBALL_RE = /\btarball:\s*['"]?(https?:\/\/[^\s'",}]+)/g;









function validateLockfileShape(lockfile: string): void {
    let parsed: unknown;
    try {
        parsed = parseYaml(lockfile);
    } catch {
        throw new Error(
            'Invalid dependencies: lockfile is not valid YAML — regenerate it with pnpm',
        );
    }
    if (
        !parsed ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed) ||
        !('lockfileVersion' in parsed)
    ) {
        throw new Error(
            'Invalid dependencies: lockfile does not look like a pnpm lockfile (missing lockfileVersion) — regenerate it with pnpm',
        );
    }
}

function validateLockfileTarballHosts(
    lockfile: string,
    allowedHosts: string[],
): void {
    const allowed = new Set(allowedHosts.map((h) => h.toLowerCase()));
    for (const match of lockfile.matchAll(LOCKFILE_TARBALL_RE)) {
        let host: string;
        try {
            host = new URL(match[1]).hostname.toLowerCase();
        } catch {
            throw new Error(
                `Invalid dependencies: lockfile contains an unparseable tarball URL: "${match[1]}"`,
            );
        }
        if (!allowed.has(host)) {
            throw new Error(
                `Invalid dependencies: lockfile resolves a package from "${host}", which is not an allowed registry host`,
            );
        }
    }
}

export type LockfilePackage = { name: string; version: string };






export function parseLockfilePackageKey(key: string): LockfilePackage | null {

    const base = key.replace(/\(.*\)$/, '');
    const at = base.lastIndexOf('@');

    if (at <= 0) return null;
    const name = base.slice(0, at);
    const version = base.slice(at + 1);
    if (!name || !version || version.includes('/')) return null;
    return { name, version };
}







export function extractLockfilePackages(lockfile: string): LockfilePackage[] {
    let parsed: unknown;
    try {
        parsed = parseYaml(lockfile);
    } catch {
        return [];
    }
    if (!parsed || typeof parsed !== 'object') return [];
    const { packages } = parsed as Record<string, unknown>;
    if (!packages || typeof packages !== 'object') return [];

    const seen = new Set<string>();
    const out: LockfilePackage[] = [];
    for (const key of Object.keys(packages)) {
        const pkg = parseLockfilePackageKey(key);
        if (pkg) {
            const dedupeKey = `${pkg.name}@${pkg.version}`;
            if (!seen.has(dedupeKey)) {
                seen.add(dedupeKey);
                out.push(pkg);
            }
        }
    }
    return out;
}








export function sanitizeAppPackageJsonScripts(
    packageJson: string,
    templateScripts: Record<string, string>,
    templateDevDependencies: Record<string, string>,
): string {
    let parsed: Record<string, unknown>;
    try {
        parsed = JSON.parse(packageJson) as Record<string, unknown>;
    } catch {

        return packageJson;
    }
    return JSON.stringify(
        {
            name: parsed.name,
            version: parsed.version,
            dependencies: parsed.dependencies,
            devDependencies: templateDevDependencies,
            scripts: templateScripts,
        },
        null,
        4,
    ).concat('\n');
}








export function computeCustomDependencies(
    packageJson: string,
    templateDependencies: Record<string, string>,
): Record<string, string> {
    let parsed: unknown;
    try {
        parsed = JSON.parse(packageJson);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(
            `Invalid dependencies: packageJson is not valid JSON: ${msg}`,
        );
    }

    if (
        !parsed ||
        typeof parsed !== 'object' ||
        !('dependencies' in parsed) ||
        typeof (parsed as Record<string, unknown>).dependencies !== 'object' ||
        (parsed as Record<string, unknown>).dependencies === null ||
        Array.isArray((parsed as Record<string, unknown>).dependencies)
    ) {
        throw new Error(
            'Invalid dependencies: packageJson must have a "dependencies" object',
        );
    }

    const declared = (parsed as { dependencies: Record<string, unknown> })
        .dependencies;
    const entries = Object.entries(declared);

    if (entries.length > MAX_DECLARED_DEPENDENCIES) {
        throw new Error(
            `Invalid dependencies: declared dependency count (${entries.length}) exceeds maximum (${MAX_DECLARED_DEPENDENCIES})`,
        );
    }

    for (const [name, spec] of entries) {
        if (typeof spec !== 'string') {
            throw new Error(
                `Invalid dependencies: version spec for "${name}" must be a string`,
            );
        }
        if (!isRegistrySemverSpec(spec)) {
            throw new Error(
                `Invalid dependencies: spec for "${name}" is not a registry semver spec: "${spec}"`,
            );
        }
    }

    const customDeps: Record<string, string> = {};
    for (const [name, spec] of entries) {

        if (typeof spec === 'string' && templateDependencies[name] !== spec) {
            customDeps[name] = spec;
        }
    }
    return customDeps;
}














export function validateDataAppDependencies(
    deps: unknown,
    opts: {
        templateDependencies: Record<string, string>;


        allowedTarballHosts?: string[];
    },
): DataAppDepsValidationResult {
    if (!deps || typeof deps !== 'object')
        throw new Error('Invalid dependencies: not an object');

    const d = deps as Partial<DataAppDependencies>;

    if (typeof d.packageJson !== 'string' || d.packageJson.length === 0)
        throw new Error(
            'Invalid dependencies: packageJson must be a non-empty string',
        );
    if (typeof d.lockfile !== 'string' || d.lockfile.length === 0)
        throw new Error(
            'Invalid dependencies: lockfile must be a non-empty string',
        );
    if (Buffer.byteLength(d.lockfile, 'utf-8') > MAX_LOCKFILE_BYTES)
        throw new Error(
            `Invalid dependencies: lockfile exceeds ${MAX_LOCKFILE_BYTES / 1024 / 1024} MB limit`,
        );
    validateLockfileShape(d.lockfile);
    if (opts.allowedTarballHosts !== undefined) {
        validateLockfileTarballHosts(d.lockfile, opts.allowedTarballHosts);
    }

    const customDeps = computeCustomDependencies(
        d.packageJson,
        opts.templateDependencies,
    );


    for (const name of Object.keys(customDeps)) {
        if (!d.lockfile.includes(name)) {
            throw new Error(
                `Invalid dependencies: "${name}" is declared in package.json but not found in pnpm-lock.yaml. The build sandbox installs with pnpm — run 'pnpm install --lockfile-only' to update the lockfile, then upload again`,
            );
        }
    }

    return { customDeps };
}




const MAX_DATA_APP_SLUG_LENGTH = 255;
const DATA_APP_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;








export function isValidDataAppSlug(slug: string): boolean {
    return (
        typeof slug === 'string' &&
        slug.length > 0 &&
        slug.length <= MAX_DATA_APP_SLUG_LENGTH &&
        DATA_APP_SLUG_RE.test(slug)
    );
}

const isSafeRelPath = (p: string): boolean => {
    if (typeof p !== 'string' || p.length === 0 || p.startsWith('/'))
        return false;


    return p
        .split('/')
        .every(
            (segment) =>
                segment.length > 0 && segment !== '.' && segment !== '..',
        );
};

export function validateDataAppCode(
    value: unknown,
    opts?: { templateDependencies?: Record<string, string> },
): DataAppCode {
    const v = value as Partial<DataAppCode>;
    if (!v || typeof v !== 'object')
        throw new Error('Invalid app bundle: not an object');
    if (!v.manifest || typeof v.manifest !== 'object')
        throw new Error('Invalid app bundle: missing manifest');
    if (!Array.isArray(v.files))
        throw new Error('Invalid app bundle: missing files');
    for (const f of v.files) {
        if (!f || typeof f !== 'object')
            throw new Error('Invalid app bundle: file entry is not an object');
        if (!isSafeRelPath(f?.path))
            throw new Error(
                `Invalid app bundle: unsafe file path "${f?.path}"`,
            );
        if (typeof f?.contentBase64 !== 'string')
            throw new Error(
                `Invalid app bundle: file "${f?.path}" missing content`,
            );
    }

    if (v.dependencies !== undefined) {
        const d = v.dependencies as Partial<DataAppDependencies>;
        if (!d || typeof d !== 'object')
            throw new Error(
                'Invalid app bundle: dependencies must be an object',
            );
        if (typeof d.packageJson !== 'string')
            throw new Error(
                'Invalid app bundle: dependencies.packageJson must be a string',
            );
        if (typeof d.lockfile !== 'string')
            throw new Error(
                'Invalid app bundle: dependencies.lockfile must be a string',
            );

        if (opts?.templateDependencies !== undefined) {
            validateDataAppDependencies(v.dependencies, {
                templateDependencies: opts.templateDependencies,
            });
        }
    }

    return v as DataAppCode;
}
