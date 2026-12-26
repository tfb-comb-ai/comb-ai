




SELECT m.tenant_id,
       w.name AS space,
       m.id AS model,
       m.draft ->> 'name' AS model_name,
       held.key AS cube,
       held.value ->> 'dataset_id' AS source_id,
       held.value ->> 'version' AS reading,
       d.version_id AS latest,
       d.created_at AS latest_at,
       (SELECT jsonb_object_agg(t.key, t.value -> 'table') FROM jsonb_each(old.tables) t)
         IS DISTINCT FROM
       (SELECT jsonb_object_agg(t.key, t.value -> 'table') FROM jsonb_each(p.tables) t)
         AS structure_changed
FROM semantic_model m
JOIN semantic_model_release r ON r.id = m.published_release_id
JOIN cube_model_artifact a ON a.id = r.artifact_id
JOIN cube_snapshot_set s ON s.id = COALESCE(m.current_snapshot_set_id, a.snapshot_set_id)
CROSS JOIN LATERAL jsonb_each(s.bindings) held
JOIN data_version d ON d.source_id = held.value ->> 'dataset_id'
                   AND d.is_current AND d.status = 'ready'
                   AND d.version_id > held.value ->> 'version'
JOIN cube_snapshot_publication p ON p.source_id = d.source_id AND p.version_id = d.version_id
LEFT JOIN cube_snapshot_publication old ON old.source_id = d.source_id
                                       AND old.version_id = held.value ->> 'version'
LEFT JOIN workspace w ON w.id = m.space_id
WHERE m.deleted_at IS NULL
ORDER BY m.tenant_id, w.name, m.id, held.key;
