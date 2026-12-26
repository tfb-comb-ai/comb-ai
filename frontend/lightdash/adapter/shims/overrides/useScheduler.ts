// @ts-nocheck
// SHUZI-SHIM



import { SchedulerJobStatus, type ApiJobStatusResponse } from "@lightdash/common";
import { inertHook } from "@/lightdash/adapter/shims/inert";
import { lightdashApi } from "../../../api";

export const getSchedulerJobStatus = async (jobId: string) =>
  lightdashApi<ApiJobStatusResponse["results"]>({
    url: `/schedulers/job/${jobId}/status`,
    method: "GET",
    body: undefined,
  });

export const pollJobStatus = async (jobId: string) => {
  if (!jobId) throw new Error("Cannot poll job status: jobId is required");
  for (;;) {
    const data = await getSchedulerJobStatus(jobId);
    if (data.status === SchedulerJobStatus.COMPLETED) return data.details;
    if (data.status === SchedulerJobStatus.ERROR)
      throw new Error(data.details?.error || "Job failed");
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
};

export const useFetchRunLogs = inertHook;
export const usePaginatedSchedulers = inertHook;
export const useResourceSchedulerRuns = inertHook;
export const useScheduler = inertHook;
export const useSchedulerRuns = inertHook;
export const useSendNowScheduler = inertHook;
export const useSendNowSchedulerByUuid = inertHook;
