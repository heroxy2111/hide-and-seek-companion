// Legt die gebaute Oberfläche in den Webordner. Dateien des Servers bleiben dabei unberührt.
import { cpSync, rmSync } from "node:fs";
const from = new URL("../dist/", import.meta.url), to = new URL("../../public/", import.meta.url);
for (const old of ["assets", "data", "index.html"]) rmSync(new URL(old, to), { recursive: true, force: true });
cpSync(from, to, { recursive: true });
