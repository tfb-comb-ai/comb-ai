












export const FEISHU_JSSDK_URL = "https://lf-scm-cn.feishucdn.com/lark/op/h5-js-sdk-1.5.44.js";
export const FEISHU_JSSDK_INTEGRITY =
  "sha384-LshLiNJQmIA2YxKDTjIjiXxpv5wB8e2sqFSyBMwKB/QvpuYFM0RD6jxwHVSJRqui";


const TIMEOUT_MS = 8000;





export function isFeishuClient(userAgent: string, scope?: Record<string, unknown>): boolean {
  if (/\b(lark|feishu)\//i.test(userAgent)) return true;
  return Boolean(scope && (scope.h5sdk || (scope.tt && typeof scope.tt === "object")));
}

type RequestAccess = (options: {
  appID: string;
  scopeList: string[];
  success: (result: { code?: string }) => void;
  fail: (error: unknown) => void;
}) => void;

type FeishuWindow = Window & {
  h5sdk?: {
    ready: (callback: () => void) => void;
    error?: (callback: (e: unknown) => void) => void;
  };
  tt?: { requestAccess?: RequestAccess };
};

function loadScript(doc: Document): Promise<void> {
  const existing = doc.querySelector<HTMLScriptElement>(`script[src="${FEISHU_JSSDK_URL}"]`);
  if (existing?.dataset.loaded) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = existing ?? doc.createElement("script");
    script.addEventListener("load", () => {
      script.dataset.loaded = "1";
      resolve();
    });
    script.addEventListener("error", () => reject(new Error("feishu jssdk failed to load")));
    if (!existing) {
      script.src = FEISHU_JSSDK_URL;
      script.integrity = FEISHU_JSSDK_INTEGRITY;
      script.crossOrigin = "anonymous";
      script.referrerPolicy = "no-referrer";
      doc.head.appendChild(script);
    }
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}





export async function requestFeishuCode(
  appId: string,
  win: FeishuWindow = window as FeishuWindow,
): Promise<string | null> {
  try {
    if (!win.h5sdk) await withTimeout(loadScript(win.document), TIMEOUT_MS);
    const code = await withTimeout(
      new Promise<string | null>((resolve) => {
        const ask = () => {
          const requestAccess = win.tt?.requestAccess;
          if (!requestAccess) return resolve(null);
          requestAccess({
            appID: appId,
            scopeList: [],
            success: (result) => resolve(result?.code || null),
            fail: () => resolve(null),
          });
        };
        if (win.h5sdk) {
          win.h5sdk.error?.(() => resolve(null));
          win.h5sdk.ready(ask);
        } else ask();
      }),
      TIMEOUT_MS,
    );
    return code;
  } catch {
    return null;
  }
}
