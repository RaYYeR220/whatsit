// ts-resolve.mjs — Node 24 resolve hook so Lens-style pure modules run under
// native type stripping: extensionless relative imports ("./WhatsitObjectData")
// resolve to the sibling ".ts" file.
// Run: node --import ./Tests/node/ts-resolve.mjs --test Tests/node/
import { register } from "node:module";

const hook = `
export async function resolve(specifier, context, nextResolve) {
  const relative = specifier.startsWith("./") || specifier.startsWith("../");
  if (relative && !/\\.[cm]?[jt]s$/.test(specifier)) {
    try {
      return await nextResolve(specifier + ".ts", context);
    } catch (e) {
      // fall through to the default resolution
    }
  }
  return nextResolve(specifier, context);
}
`;

register("data:text/javascript," + encodeURIComponent(hook), import.meta.url);
