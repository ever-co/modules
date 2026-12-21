// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

// One statement keeps all three collections on the same catalog snapshot.
// Name comparisons use text so identifiers longer than NAMEDATALEN are never truncated.
export const postgresCatalog = `
WITH selected AS (
  SELECT c.oid, c.relname::text AS name,
    c.relkind = 'r' AND c.relpersistence = 'p'
    AND NOT EXISTS (
      SELECT FROM pg_catalog.pg_inherits h WHERE c.oid IN (h.inhrelid, h.inhparent)
    ) AS ordinary
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname::text = $1 AND c.relkind IN ('r','p','f')
    AND ($2::text[] IS NULL OR c.relname::text = ANY($2::text[]))
), attributes AS (
  SELECT a.attrelid, a.attnum, a.attname::text AS name,
    pg_catalog.format_type(a.atttypid, a.atttypmod)
      || CASE WHEN a.attidentity = 'a' THEN ' IDENTITY ALWAYS'
              WHEN a.attidentity = 'd' THEN ' IDENTITY BY DEFAULT' ELSE '' END
      || CASE WHEN a.attgenerated = '' THEN '' ELSE ' GENERATED ' || a.attgenerated::text END
      || CASE WHEN a.attcollation = 0 THEN '' ELSE ' COLLATE ' || a.attcollation::regcollation::text END
      AS type, NOT a.attnotnull AS nullable,
    pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS "defaultSql"
  FROM pg_catalog.pg_attribute a JOIN selected t ON t.oid = a.attrelid
  LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE a.attnum > 0 AND NOT a.attisdropped
), rules AS (
  SELECT k.conrelid AS parent, k.conname::text AS name, k.conkey AS keys,
    CASE k.contype WHEN 'p' THEN 'primary' WHEN 'f' THEN 'foreign'
      WHEN 'u' THEN 'unique' WHEN 'c' THEN 'check' END AS kind,
    pg_catalog.pg_get_constraintdef(k.oid) ||
      CASE WHEN k.contype IN ('p','u') THEN ' ' || pg_catalog.pg_get_indexdef(k.conindid)
           ELSE '' END AS definition
  FROM pg_catalog.pg_constraint k JOIN selected t ON t.oid = k.conrelid
  WHERE k.contype <> 'n' OR NOT k.convalidated
  UNION ALL
  SELECT i.indrelid, x.relname::text, i.indkey::smallint[], 'index',
    pg_catalog.pg_get_indexdef(i.indexrelid)
  FROM pg_catalog.pg_index i JOIN selected t ON t.oid = i.indrelid
  JOIN pg_catalog.pg_class x ON x.oid = i.indexrelid
  WHERE NOT EXISTS (
    SELECT FROM pg_catalog.pg_constraint k
    WHERE k.conindid = i.indexrelid AND k.conrelid = i.indrelid AND k.contype IN ('p','u','x')
  )
)
SELECT n.nspname::text AS namespace, to_jsonb(ARRAY(
  SELECT jsonb_build_object(
    'name', t.name,
    'ordinary', t.ordinary AND NOT EXISTS (
      SELECT FROM pg_catalog.pg_index i WHERE i.indrelid = t.oid
        AND NOT (i.indisvalid AND i.indisready AND i.indislive)
    ),
    'columns', ARRAY(
      SELECT to_jsonb(a) - 'attnum' - 'attrelid' FROM attributes a
      WHERE a.attrelid = t.oid ORDER BY a.attnum
    ),
    'constraints', ARRAY(
      SELECT jsonb_build_object(
        'name', r.name, 'kind', r.kind, 'definition', r.definition,
        'columns', ARRAY(
          SELECT a.name FROM unnest(r.keys) WITH ORDINALITY AS key(num, pos)
          JOIN attributes a ON a.attrelid = t.oid AND a.attnum = key.num ORDER BY key.pos
        )
      ) FROM rules r WHERE r.parent = t.oid ORDER BY r.name
    )
  ) FROM selected t ORDER BY t.name
)) AS tables
FROM pg_catalog.pg_namespace n WHERE n.nspname::text = $1
`;
