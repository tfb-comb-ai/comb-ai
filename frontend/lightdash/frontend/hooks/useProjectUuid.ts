// @ts-nocheck
import { useParams } from 'react-router';
import { validate as isUuidString } from 'uuid';
import useEmbed from '../ee/providers/Embed/useEmbed';
import { useOptionalProjectRoute } from './useProjectRoute';
import { useProjects } from './useProjects';












export function useProjectUuid() {
    const projectRoute = useOptionalProjectRoute();
    const { projectUuid: projectIdentifierFromParams } = useParams<{
        projectUuid: string;
    }>();
    const { projectUuid: embedProjectUuid } = useEmbed();

    const isParamSlug =
        !projectRoute &&
        !!projectIdentifierFromParams &&
        !isUuidString(projectIdentifierFromParams);
    const { data: projects } = useProjects({ enabled: isParamSlug });
    const projectUuidFromParams = isParamSlug
        ? projects?.find(
              (project) => project.slug === projectIdentifierFromParams,
          )?.projectUuid
        : projectIdentifierFromParams;

    return (
        projectRoute?.projectUuid || projectUuidFromParams || embedProjectUuid
    );
}
