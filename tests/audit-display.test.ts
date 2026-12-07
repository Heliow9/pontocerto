import { expect, it } from "vitest";
import { auditChanges } from "../apps/web/src/audit-display";

it("shows changes from a partial audit update without implying other fields were deleted", () => {
  expect(auditChanges('{"name":"Ana","active":true}', '{"active":false}')).toEqual([
    { key: "active", label: "Ativo", before: true, after: false },
  ]);
});

it("shows the original values for a deleted record", () => {
  expect(auditChanges('{"name":"Ana"}', null)).toEqual([
    { key: "name", label: "Nome", before: "Ana", after: undefined },
  ]);
});
