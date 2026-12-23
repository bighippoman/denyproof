import { mutationGeneric } from "convex/server";
import { v } from "convex/values";

export const rename = mutationGeneric({
  args: { id: v.id("documents"), title: v.string() },
  handler: async (ctx, { id, title }) => {
    const user = await ctx.auth.getUserIdentity();
    const document = await ctx.db.get(id);
    if (!user || !document || user.subject !== document.owner) return "forbidden";
    await ctx.db.patch(id, { title });
    await ctx.db.insert("outbox", { documentId: id });
    return "saved";
  },
});
