/**
 * The `argument` tool's one parameter schema serves every cataloged operation of the argument domain (sci-skills-alignment
 * ticket 14, round 2): a parameter name the tool declares with one type and the catalog with another would turn the model's
 * value into one the catalog refuses. Same name, same type.
 */
import { operationOptions, operationsOfDomain } from "@argelanderspace/contracts";
import { describe, expect, test } from "vitest";
import { createArgumentTool } from "../src/copilot-argument-tool.js";

interface Node {
  type?: string;
  enum?: string[];
  anyOf?: Node[];
}
const kindOf = (node: Node): string => {
  let inner = node;
  if (node.anyOf) {
    const live = node.anyOf.filter((b) => b.type !== "null");
    inner = live.length === 1 ? (live[0] as Node) : { type: "object" };
  }
  if (inner.enum) return "enum";
  if (inner.type === "object" || inner.type === "array") return "json";
  return inner.type ?? "json";
};

describe("the argument tool's parameters and the catalog's", () => {
  test("every parameter of an operation of the argument domain is declared by the tool, with the same type", () => {
    const tool = createArgumentTool({
      argument: {} as never,
      viewAction: async () => ({}) as never,
      admitting: () => true,
      runId: "r",
      journal: {} as never,
    });
    const declared = (tool as unknown as { parameters: { properties: Record<string, Node> } })
      .parameters.properties;
    const conflicts: string[] = [];
    for (const op of operationsOfDomain("argument"))
      for (const option of operationOptions(op)) {
        const node = declared[option.param];
        if (!node) conflicts.push(`${op.name}.${option.param}: not declared by the tool`);
        else if (kindOf(node) !== option.kind)
          conflicts.push(
            `${op.name}.${option.param}: tool ${kindOf(node)}, catalog ${option.kind}`
          );
      }
    expect(conflicts).toEqual([]);
  });
});
