
import type { ApiCompiledQueryResults, MetricQuery, SummaryExplore } from "@lightdash/common";
import type { CompiledQuery } from "@/lib/contracts.gen";
import { inSpace } from "@/lib/space-scope";
import { toSummaryExplores } from "../../cube/explore";
import { toNativeQuery } from "../../cube/query";
import { queryDataReady } from "../../query-readiness";
import { PREVIEW_PREFIX } from "../../preview";
import { registerHandler } from "../router";
import { assertProject, parse, type Session } from "./session";

export function register(session: Session): Array<() => void> {
  return [
    registerHandler("/projects/*/explores", async (req): Promise<SummaryExplore[]> => {
      assertProject(session, parse(req).segments[1]);

      const { preview } = session.ctx();
      if (preview)
        return toSummaryExplores([preview.model]).map((e) => ({
          ...e,
          name: PREVIEW_PREFIX + e.name,
        }));

      const here = session.ctx().space.id;
      return toSummaryExplores(
        (await session.published()).filter((m) => inSpace(m.space_id, here)),
      );
    }),
    registerHandler("/projects/*/explores/*", async (req) => {
      const { segments } = parse(req);
      assertProject(session, segments[1]);
      return (await session.explore(decodeURIComponent(segments[3]))).explore;
    }),
    registerHandler(
      "/projects/*/explores/*/compileQuery",
      async (req): Promise<ApiCompiledQueryResults> => {
        const { segments, body } = parse(req);
        assertProject(session, segments[1]);
        const target = await session.explore(decodeURIComponent(segments[3]));
        if (!queryDataReady(target.explore)) return { query: "", parameterReferences: [] };
        const native = toNativeQuery(body as MetricQuery, target);


        const { measures, dimensions, timeDimensions } = native.query;
        if (!measures?.length && !dimensions?.length && !timeDimensions?.length)
          return { query: "", parameterReferences: [] };
        const compiled = target.preview
          ? await session.backend.send<CompiledQuery>("POST", `${target.preview.path}/sql`, {
              ...native,
              artifact_id: target.preview.artifactId,
              ...(target.preview.viewAs ? { view_as: target.preview.viewAs } : {}),
            })
          : await session.backend.send<CompiledQuery>("POST", "/query/sql", native);
        return { query: compiled.sql, parameterReferences: [] };
      },
    ),
  ];
}
