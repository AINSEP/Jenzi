import type { AdminMember as LocalAdminMember } from "@/lib/api";
import { useMembers, type MembersController } from "../features/members/hooks/use-members.hooks";
import type { MembersPort } from "../features/members/hooks/members-port.hooks";

import { recipesAuthorsPort } from "./authors-port.adapter";

/**
 * @file The shim this spike needed that the mission didn't predict going in: the Members SCREEN
 * does not consume `@jini-ai/admin/core`'s `AdminMembersPort` — it consumes a local,
 * already-drifted lookalike (`features/members/hooks/members-port.hooks.ts`'s `MembersPort`), whose
 * `AdminMember` comes from `@/lib/api`, not the package. Two concrete divergences, found by trying
 * to plug `recipesAuthorsPort` straight in and hitting a type error:
 *
 * 1. **Envelope wrapping.** The real port returns bare values (`listMembers(): Promise<readonly
 *    AdminMember[]>`, `disableMember(): Promise<AdminMember>`). The local port wraps every response
 *    in a one-key object (`{ members }`, `{ member }`) — because `members-dependencies.hooks.ts`'s
 *    real implementation is a thin pass-through over `api.listMembers()` etc., and `lib/api.ts`
 *    mirrors Tovu's HTTP response envelopes exactly. A port meant to be transport-agnostic ended up
 *    with a transport-shaped consumer.
 * 2. **An extra required field.** The local `AdminMember` (`lib/api.ts:1024`) has `workspaceId:
 *    string`, which does not exist anywhere on the package's `AdminMember` (`ports/members.ts:18`).
 *    `toLocalMember` below has to invent a placeholder value for a field the real port's contract
 *    never asked an adapter to produce.
 *
 * This is the part of the spike worth flagging loudest: even after writing a correct adapter
 * against the package's actual, real, imported port type, it could not be handed to the existing
 * screen's hook without a second translation layer — because the screen was never actually built
 * against that type. "Zero consumers" (the mission's framing) undersold it slightly: it is not just
 * that nothing calls these ports, it is that the one screen shaped closely enough to plug into
 * would need this shim even for a screen apps/admin owns and built itself.
 */

const DUMMY_WORKSPACE_ID = "dummy-recipes-app";

function toLocalMember(member: Awaited<ReturnType<typeof recipesAuthorsPort.listMembers>>[number]): LocalAdminMember {
  return { ...member, workspaceId: DUMMY_WORKSPACE_ID };
}

const shimPort: MembersPort = {
  async listMembers() {
    const members = await recipesAuthorsPort.listMembers();
    return { members: members.map(toLocalMember) };
  },
  async getMember(id) {
    return { member: toLocalMember(await recipesAuthorsPort.getMember(id)) };
  },
  async disableMember(id) {
    return { member: toLocalMember(await recipesAuthorsPort.disableMember(id)) };
  },
  async requestMemberMagicLink(input) {
    return recipesAuthorsPort.requestMemberMagicLink(input);
  },
};

/**
 * Drop-in replacement for `features/members/hooks/use-members.hooks.ts`'s `useWiredMembers` —
 * same `MembersController` shape, backed by the dummy Recipes app's authors instead of
 * `@/lib/api`'s live/mock member fixtures. Registered in `panels.tsx`'s `members` panel entry for
 * this spike (`useMembersHook={useWiredRecipesAuthorsMembers}`).
 */
export function useWiredRecipesAuthorsMembers(): MembersController {
  return useMembers({ port: shimPort });
}
