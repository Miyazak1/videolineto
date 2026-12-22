import { createHash } from "node:crypto";
// Compare COPY data as PostgreSQL text, without interpreting values or executing SQL.
export function dumpFingerprint(sql) {
  const lines = sql.replaceAll("\r\n", "\n").split("\n"), tables = {};
  for (let i = 0; i < lines.length; i++) {
    const match = /^COPY ([A-Za-z0-9_.]+) (\(.+\)) FROM stdin;$/.exec(lines[i]);
    if (!match) continue;
    const name = match[1], columns = match[2], rows = [];
    if (Object.hasOwn(tables, name)) throw new Error("duplicate COPY table");
    while (++i < lines.length && lines[i] !== "\\.") rows.push(lines[i]);
    if (i === lines.length) throw new Error("unterminated COPY data");
    rows.sort();
    tables[name] = { rows: rows.length, digest: createHash("sha256").update(JSON.stringify([columns, rows])).digest("hex") };
  }
  if (!Object.keys(tables).length) throw new Error("no supported COPY data");
  const sorted = Object.fromEntries(Object.entries(tables).sort(([a], [b]) => a.localeCompare(b)));
  return { tables: sorted, tableCount: Object.keys(sorted).length,
    rowCount: Object.values(sorted).reduce((n, table) => n + table.rows, 0),
    digest: createHash("sha256").update(JSON.stringify(sorted)).digest("hex") };
}
