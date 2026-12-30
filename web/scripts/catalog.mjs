// Schreibt das Fragenbuch als JSON für den Server.
import { writeFileSync } from "node:fs";
import { QUESTIONS, SIZES } from "../src/catalog.ts";
const questions = Object.fromEntries(QUESTIONS.map((q) => [q.id, { cat: q.cat, label: q.label, tool: q.tool, base: q.base ?? "", expert: q.expert ?? "" }]));
writeFileSync(new URL("../../app/catalog.json", import.meta.url), JSON.stringify({ questions, sizes: SIZES }) + "\n");
