// Copies the Flow view's shared files from the repomap package into media/, so the panel draws exactly what the
// browser page draws. media/flow.js, media/flow.css and media/d3.min.js are generated: edit them in
// devtools/cli/src/repomap/static/ instead.
const fs = require("fs");
const path = require("path");

const from = path.join(__dirname, "..", "..", "cli", "src", "repomap", "static");
const to = path.join(__dirname, "..", "media");
for (const name of ["flow.js", "flow.css", "d3.min.js", "d3-LICENSE.txt"]) {
  fs.copyFileSync(path.join(from, name), path.join(to, name));
}
console.log(`copied the Flow view from ${path.relative(process.cwd(), from)} to ${path.relative(process.cwd(), to)}`);
