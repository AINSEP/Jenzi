import { defineApp } from "@chassis/core";

/**
 * The prototype's seed app: the debate's recommended wedge —
 * a paid membership / professional directory. One resource to start.
 */
export const exampleApp = defineApp({
  name: "Member Directory",
  providers: { db: "sqlite" },
  resources: [
    {
      name: "member",
      fields: [
        { name: "name", type: "string", required: true },
        { name: "email", type: "string", required: true },
        { name: "headline", type: "string" },
        { name: "joined_at", type: "datetime" },
      ],
    },
  ],
});
