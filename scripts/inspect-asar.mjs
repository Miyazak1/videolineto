import fs from "node:fs";
const file = process.argv[2];
const fd = fs.openSync(file, "r");
const prefix = Buffer.alloc(16);
fs.readSync(fd, prefix, 0, 16, 0);
const headerSize = prefix.readUInt32LE(4);
const jsonSize = prefix.readUInt32LE(12);
const bytes = Buffer.alloc(jsonSize);
fs.readSync(fd, bytes, 0, jsonSize, 16);
const header = JSON.parse(bytes.toString());
const base = 8 + headerSize;
function read(path) {
  let entry = header;
  for (const part of path.split("/")) entry = entry?.files?.[part];
  if (!entry) return null;
  if (entry.unpacked)
    return fs.readFileSync(`${file}.unpacked/${path}`, "utf8");
  const data = Buffer.alloc(entry.size);
  fs.readSync(fd, data, 0, data.length, base + Number(entry.offset));
  return data.toString();
}
if (process.argv[3] === "--inventory") {
  const rows = [];
  function walk(entry, path = "") {
    for (const [name, e] of Object.entries(entry.files ?? {})) {
      const p = path ? `${path}/${name}` : name;
      if (e.files) walk(e, p);
      else rows.push({ path: p, size: e.size ?? 0, unpacked: !!e.unpacked });
    }
  }
  walk(header);
  console.log(
    JSON.stringify(
      {
        roots: Object.keys(header.files),
        files: rows.length,
        bytes: rows.reduce((s, r) => s + r.size, 0),
        dshBytes: rows
          .filter((r) => r.path.startsWith("dsh/"))
          .reduce((s, r) => s + r.size, 0),
        rows: rows.filter(
          (r) =>
            r.path.endsWith("dsh-desktop-host/lib/cli.js") ||
            r.path.endsWith("dsh-client-connection/package.json"),
        ),
      },
      null,
      2,
    ),
  );
} else if (["--extract-dsh", "--extract-app"].includes(process.argv[3])) {
  const path = await import("node:path");
  const destination = path.resolve(process.argv[4]);
  if (
    !destination.toLowerCase().startsWith("e:\\codexdata\\build\\videoline\\")
  )
    throw Error("Extraction outside task build root");
  let count = 0;
  const app = process.argv[3] === "--extract-app";
  function extract(entry, rel = "") {
    for (const [name, e] of Object.entries(entry.files ?? {})) {
      const p = rel ? `${rel}/${name}` : name;
      if (e.files) extract(e, p);
      else {
        const target = path.resolve(destination, p);
        if (!target.startsWith(destination + path.sep))
          throw Error("Unsafe archive path");
        if (e.link || /\.map$|\.d\.ts$|\.md$/i.test(p)) continue;
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const data = e.unpacked
          ? fs.readFileSync(`${file}.unpacked/${app ? "" : "dsh/"}${p}`)
          : (() => {
              const b = Buffer.alloc(e.size);
              fs.readSync(fd, b, 0, b.length, base + Number(e.offset));
              return b;
            })();
        fs.writeFileSync(target, data);
        count++;
      }
    }
  }
  extract(
    app
      ? {
          files: Object.fromEntries(
            Object.entries(header.files).filter(([name]) => name !== "dsh"),
          ),
        }
      : header.files.dsh,
  );
  console.log(JSON.stringify({ destination, count }));
} else if (process.argv[3]) console.log(read(process.argv[3]));
else {
  const selected = [
    "package.json",
    "dsh/node_modules/@deepseek-ai/dsh/package.json",
    "dsh/node_modules/@deepseek-ai/dsh-desktop-host/package.json",
  ];
  console.log(
    JSON.stringify(
      selected.map((path) => ({
        path,
        data: JSON.parse(read(path) ?? "null"),
      })),
      null,
      2,
    ),
  );
}
fs.closeSync(fd);
