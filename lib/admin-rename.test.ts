import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestDb, type TestDb } from "@/test/db";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/db", async () => ({ db: () => holder.db, schema: await import("@/db/schema") }));

import { schema } from "@/db";
import { user } from "@/test/fixtures";
import { renameMember } from "./admin";

const tdb = () => holder.db as TestDb;
const admin = user({ id: "admin", isAdmin: true });

describe("renameMember and the first name others see", () => {
  beforeEach(async () => {
    holder.db = await makeTestDb();
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  it("clears a first name the new name no longer contains, for the member to confirm", async () => {
    await tdb().insert(schema.users).values({ id: "m1", displayName: "Anna Kowalski", firstName: "Rude", firstNameCheck: false });
    await renameMember(admin, "m1", "Anna Kowalski");
    const [m] = await tdb().select().from(schema.users);
    expect(m).toMatchObject({ displayName: "Anna Kowalski", firstName: null, firstNameCheck: true });
  });

  it("keeps a first name that is still part of the name, even after the family name", async () => {
    await tdb().insert(schema.users).values({ id: "m1", displayName: "Kim Minjun", firstName: "Min-jun", firstNameCheck: false });
    await renameMember(admin, "m1", "Kim Min-jun");
    const [m] = await tdb().select().from(schema.users);
    expect(m).toMatchObject({ displayName: "Kim Min-jun", firstName: "Min-jun", firstNameCheck: false });
  });
});
