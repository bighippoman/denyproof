import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  documents: defineTable({ owner: v.string(), title: v.string() }),
  outbox: defineTable({ documentId: v.id("documents") }),
});
