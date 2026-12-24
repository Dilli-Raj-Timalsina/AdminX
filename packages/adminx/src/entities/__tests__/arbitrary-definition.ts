import * as fc from "fast-check";

import { exampleEntities } from "../../__tests__/example-entities";
import { EXAMPLE_DEFINITION } from "../schema";

const names = ["key", "name", "fields", "dbConfig", "type", "inputOptions", "selectOptions", "saveOptions", "pattern"];
const more = ["indexes", "timestamps", "relations", "display", "unique", "varchar", "string", "id", "[", "constructor"];
const references = ["references", "onDelete", "cascade", "titleFields", "users", "books", "uuid", "nullable"];
const word = fc.constantFrom(...names, ...more, ...references);

const { value } = fc.letrec((tie) => ({
  value: fc.oneof(
    { maxDepth: 6 },
    fc.oneof(word, fc.string(), fc.double(), fc.boolean(), fc.constant(null)),
    fc.array(tie("value"), { maxLength: 4 }),
    fc.dictionary(fc.oneof({ weight: 5, arbitrary: word }, { weight: 1, arbitrary: fc.string() }), tie("value")),
  ),
}));

/** Any JSON, with many of the names that definitions use. */
const json = value.map((any) => JSON.parse(JSON.stringify(any)));

/** A real definition with one part replaced, which gets past the first checks. */
const damagedDefinition = fc
  .tuple(fc.constantFrom(...exampleEntities, EXAMPLE_DEFINITION), fc.nat(), json)
  .map(([entity, at, replacement]) => {
    const copy = JSON.parse(JSON.stringify(entity));
    const places: Array<[any, string]> = [];
    const visit = (node: any) => {
      for (const name of Object.keys(node)) {
        places.push([node, name]);
        if (typeof node[name] === "object" && node[name] !== null) visit(node[name]);
      }
    };
    visit(copy);
    const [parent, name] = places[at % places.length];
    parent[name] = replacement;
    return copy;
  });

/** JSON that is, or is a little or a lot unlike, an entity definition. */
export const arbitraryDefinition = fc.oneof(json, damagedDefinition);
