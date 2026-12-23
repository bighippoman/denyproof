// The test harness locates its module root via the _generated directory.
// This tiny hand-written reference removes the need for a cloud project or codegen.
import { makeFunctionReference } from "convex/server";
import type { GenericId } from "convex/values";

export const rename = makeFunctionReference<
  "mutation",
  { id: GenericId<"documents">; title: string },
  "forbidden" | "saved"
>("documents:rename");
