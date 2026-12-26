

import { reportEditAllowed, reportExportAllowed } from "../../export-gate";
import {
  DbtProjectType,
  DuckdbConnectionType,
  WarehouseTypes,
  DbtVersionOptionLatest,
  LightdashMode,
  ProjectType,
  type Project,
  type HealthState,
  type Organization,
  type ResolvedProjectColorPalette,
  type ApiTableGroupsResults,
} from "@lightdash/common";
import { weekChartColors } from "@/lib/comb-week";
import { lightdashError } from "../errors";
import { registerHandler } from "../router";
import { assertProject, parse, type Session } from "./session";


export const DEFAULT_PALETTE = [
  "#5470c6",
  "#fc8452",
  "#91cc75",
  "#fac858",
  "#ee6666",
  "#73c0de",
  "#3ba272",
  "#9a60b4",
  "#ea7ccc",
  "#33cbcc",
];



export const chartPalette = (): { colors: string[]; darkColors: string[] | null } => {
  const week = weekChartColors();
  return week
    ? { colors: week.light, darkColors: week.dark }
    : { colors: DEFAULT_PALETTE, darkColors: null };
};

export const resolvedPalette = (): ResolvedProjectColorPalette => ({
  ...chartPalette(),
  paletteUuid: null,
  paletteName: "默认",
  source: { type: "default" },
});

const LOGIN_OFF = { enabled: false, loginPath: "" };

export function health(): HealthState {
  const state: HealthState = {
    healthy: true,
    requiresMigration: false,
    mode: LightdashMode.DEFAULT,
    version: "shuzi",
    mobile: { minimumSupportedVersion: { android: null, ios: null } },
    localDbtEnabled: false,
    isAuthenticated: true,
    requiresOrgRegistration: false,
    hasEmailClient: false,
    hasPlaygroundProjects: false,
    hasEmailWhitelabel: false,
    hasMicrosoftTeams: false,
    isServiceAccountEnabled: false,
    isOrganizationWarehouseCredentialsEnabled: false,
    isAthenaWarehouseIamRoleAuthEnabled: false,
    isSaveCredentialsFormEnabled: false,
    latest: {},

    rudder: { writeKey: undefined, dataPlaneUrl: undefined },
    sentry: {
      frontend: { dsn: "" },
      release: "",
      environment: "",
      tracesSampleRate: 0,
      profilesSampleRate: 0,
    },
    auth: {
      disablePasswordAuthentication: false,
      google: {
        oauth2ClientId: undefined,
        loginPath: "",
        googleDriveApiKey: undefined,
        enabled: false,
        enableGCloudADC: false,
      },
      okta: LOGIN_OFF,
      oneLogin: LOGIN_OFF,
      azuread: LOGIN_OFF,
      oidc: LOGIN_OFF,
      pat: { maxExpirationTimeInDays: undefined },
      snowflake: { enabled: false },
      databricks: { enabled: false },
    },
    siteUrl: typeof window === "undefined" ? "" : window.location.origin,
    intercom: { appId: "", apiBase: "" },
    pylon: { appId: "" },
    headway: { enabled: false },
    staticIp: "",
    signupUrl: undefined,
    helpMenuUrl: undefined,
    query: {
      maxLimit: 100_000,
      defaultLimit: 500,
      csvCellsLimit: 100_000,
      queryMaxLimit: 100_000,
      csvMaxLimit: 100_000,
      maxPageSize: 2_500,
      retryQueryOnTransientErrors: false,
    },
    dashboard: { maxTilesPerTab: 50, maxTabsPerDashboard: 20, disableSentryTracking: true },
    pivotTable: { maxColumnLimit: 60 },
    hasSlack: false,
    hasGithub: false,
    hasGitlab: false,
    hasJira: false,
    hasLinear: false,
    hasHeadlessBrowser: false,
    hasExtendedUsageAnalytics: false,
    hasCacheAutocompleResults: false,
    appearance: { overrideColorPalette: undefined, overrideColorPaletteName: undefined },
    hasBrandfetch: false,
    isCustomRolesEnabled: false,
    embedding: { enabled: false, events: undefined },
    ai: { isAmbientAiEnabled: false, threadDumpEnabled: false },

    echarts6: { enabled: false },
    funnelBuilder: { enabled: false },
    softDelete: { enabled: false, retentionDays: 30 },
    dashboardComments: { enabled: false },
    preAggregates: { enabled: false },
    dataApps: { previewOrigin: null, sampleDataEnabled: false },
  };
  return state;
}




const CODE_WRITE = ["code.edit", "code.review", "code.admin"];

export function abilityRules(session: Session) {
  const { space } = session.ctx();
  const conditions = { projectUuid: space.id };
  const rules: { action: string; subject: string; conditions?: object }[] = [
    { action: "view", subject: "Project", conditions },
    { action: "view", subject: "Explore", conditions },
    { action: "view", subject: "SavedChart", conditions },
    { action: "view", subject: "Dashboard", conditions },
    { action: "view", subject: "Space", conditions },
  ];


  if (reportExportAllowed()) rules.push({ action: "manage", subject: "ExportCsv", conditions });



  if (reportExportAllowed() && space.permissions.includes("models.export"))
    rules.push({ action: "view", subject: "UnderlyingData", conditions });
  const canCode = CODE_WRITE.some((permission) => space.permissions.includes(permission));


  if (session.ctx().preview)
    rules.push(
      { action: "manage", subject: "Explore", conditions },
      { action: "create", subject: "Explore", conditions },
    );
  if (!space.archived && space.permissions.includes("reports.edit") && canCode)

    for (const subject of [
      "Explore",
      "SavedChart",
      "Dashboard",
      "Space",
      "CustomSqlTableCalculations",
    ])
      rules.push(

        ...((subject === "SavedChart" || subject === "Dashboard") && !reportEditAllowed()
          ? []
          : [{ action: "manage", subject, conditions }]),
        { action: "create", subject, conditions },
      );
  return rules;
}

function user(session: Session) {
  const { space, userId, userName } = session.ctx();
  const now = new Date();
  return {
    userUuid: userId,
    userId: 0,
    firstName: userName || userId,
    lastName: "",
    email: undefined,
    organizationUuid: space.tenant_id,
    organizationName: space.name,
    isTrackingAnonymized: true,
    isMarketingOptedIn: false,
    isSetupComplete: true,
    isActive: true,
    createdAt: now,
    updatedAt: now,
    timezone: null,
    avatarUrl: null,
    avatarGradient: null,
    abilityRules: abilityRules(session),
  };
}

export function register(session: Session): Array<() => void> {
  return [
    registerHandler("/health", async () => health()),
    registerHandler("/user", async () => ({ ...user(session), impersonation: null })),
    registerHandler("/user/account", async () => {
      const { space } = session.ctx();
      const u = user(session);
      return {
        organization: { organizationUuid: space.tenant_id, name: space.name },
        authentication: { type: "session", source: "" },
        user: { ...u, id: u.userUuid, type: "registered" },
      };
    }),
    registerHandler("/org", async (): Promise<Organization> => {
      const { space } = session.ctx();
      const org: Organization = {
        organizationUuid: space.tenant_id,
        name: space.name,
        chartColors: chartPalette().colors,
        chartDarkColors: chartPalette().darkColors ?? undefined,
        defaultProjectUuid: space.id,
        needsProject: false,
      };
      return org;
    }),
    registerHandler("/org/color-palettes", async () => []),
    registerHandler("/feature-flag/*", async (req) => ({
      id: parse(req).segments[1],
      enabled: false,
    })),
    registerHandler("/projects/*", async (req): Promise<Project> => {
      const { segments } = parse(req);
      assertProject(session, segments[1]);
      const { space } = session.ctx();
      return {
        projectUuid: space.id,
        organizationUuid: space.tenant_id,
        name: space.name,
        type: ProjectType.DEFAULT,

        dbtConnection: { type: DbtProjectType.NONE, hideRefreshButton: true },

        warehouseConnection: {
          type: WarehouseTypes.DUCKDB,
          connectionType: DuckdbConnectionType.ANALYTICS,
          database: "memory",
          schema: "main",
        },
        dbtVersion: DbtVersionOptionLatest.LATEST,
        schedulerTimezone: "UTC",

        queryTimezone: null,
        useProjectTimezoneInFilters: false,
        schedulerFailureNotifyRecipients: false,
        schedulerFailureIncludeContact: false,
        schedulerFailureContactOverride: null,
        createdByUserUuid: null,
        hasDefaultUserSpaces: false,
        colorPaletteUuid: null,
        expiresAt: null,
        agentSqlScope: null,
      };
    }),
    registerHandler("/projects/*/colorPalette", async (req) => {
      assertProject(session, parse(req).segments[1]);
      return resolvedPalette();
    }),
    registerHandler("/projects/*/queryTimezoneSettings", async (req) => {
      assertProject(session, parse(req).segments[1]);

      return { queryTimezone: null, canOverride: false };
    }),
    registerHandler("/projects/*/hasDefaultUserSpaces", async () => false),
    registerHandler("/projects/*/parameters", async (req) => {
      assertProject(session, parse(req).segments[1]);
      return {};
    }),
    registerHandler("/projects/*/table-groups", async (req): Promise<ApiTableGroupsResults> => {
      assertProject(session, parse(req).segments[1]);
      if (req.method !== "GET")
        throw lightdashError("NotSupportedError", 405, "表分组配置只支持读取");

      return {};
    }),
  ];
}
